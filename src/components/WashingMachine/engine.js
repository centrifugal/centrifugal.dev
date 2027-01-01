import {
  DEPTH, PLATE, FULLSCREEN_VS, NOISE_FS, SLOPE_FS, SURFACE_FS, SCENE_FS, COMPOSITE_FS, SPRITE_VS, SPRITE_FS,
} from './shaders';
import { createWater, NA, NZ, Z0 } from './water';

const FOCAL = DEPTH * PLATE;
const TAU = Math.PI * 2;

// Physics, in drum radii and seconds. Gravity is scaled down (slow motion),
// so that water reaches the walls at a speed that is pleasant to look at.
const GRAVITY = 5;
const FILL = 0.285;
const WASH_SPEED = 0.62;
const SPIN_SPEED = 4.4;

// Wash program, seconds.
const FIRST_WASH = 6;
const WASH = 17;
const SPIN_UP = 8;
const SPIN = 9;
const SPIN_DOWN = 7;

const AIR_BUBBLES = 74;
const SUDS = 210;
const DROPS = 900;
const SPLASH_DROPS = 400; // of them from the water, the rest is for bursts
const MAX_BUBBLE = 0.055;
const HAZE_TIME = 0.45;
const POP_TIME = 0.06; // a soap film is gone in a moment
const GLASS_DROPS = 190;
const GLASS_Z = 0.35; // the door
const MAX_SPRITES = AIR_BUBBLES + SUDS + DROPS + GLASS_DROPS;
const STRIDE = 10;

// Smooth copy of the water surface, see SURFACE_FS.
const SURF_W = 640;
const SURF_H = 120;

// Scene resolution steps, relative to the canvas.
const QUALITY = [1, 0.82, 0.68, 0.56, 0.46, 0.38];
const MAX_SCENE_PIXELS = 1.9e6;

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));

function compile(gl, vs, fs) {
  const p = gl.createProgram();
  const shaders = [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].map(([type, src]) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(p, s);
    return s;
  });
  gl.linkProgram(p);
  return { p, shaders };
}

function finish(gl, { p, shaders }) {
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    const log = shaders.map((s) => gl.getShaderInfoLog(s)).join('\n') + gl.getProgramInfoLog(p);
    throw new Error(`shader: ${log}`);
  }
  shaders.forEach((s) => gl.deleteShader(s));
  const u = {};
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) {
    const { name } = gl.getActiveUniform(p, i);
    u[name] = gl.getUniformLocation(p, name);
  }
  return { p, u };
}

export function createWashingMachine(canvas, { light, still, onFail }) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
  });
  if (!gl) return null;
  // WebGL without a GPU, drawn by the processor: about 1 frame a second.
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const renderer = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer)) return null;

  let programs;
  let noise;
  let slope;
  let simTex;
  let flowTex;
  let poolTex;
  let surfTex;
  let scene;
  let fbo;
  let buffer;
  let vao;
  let emptyVao;

  const data = new Float32Array(MAX_SPRITES * STRIDE);
  const size = { w: 0, h: 0, sw: 0, sh: 0, scale: 1 };
  const text = { x: 0.6, y: 0.4, w: 300, h: 160 }; // half size: view units, CSS pixels
  const cam = { x: 0, y: 0, tx: 0, ty: 0 };
  const S = {
    time: 0, drum: 0.35, inner: 0.9, w: WASH_SPEED, wi: -1, spin: 0, rush: 0, flow: 0, frame: 0,
    light: light ? 1 : 0, lightTo: light ? 1 : 0, fade: 0,
  };
  const water = createWater({
    depth: DEPTH, gravity: GRAVITY, fill: FILL, grip: 3,
  });
  water.reset(S.drum);
  let quality = 0;
  let raf = 0;
  let last = 0;
  let visible = true;
  let dead = false;
  let ready = false;

  /* ---------- GL setup ---------- */

  function init() {
    // Link all programs first and read the status after: drivers can then
    // compile them in parallel.
    const list = [
      compile(gl, FULLSCREEN_VS, NOISE_FS), compile(gl, FULLSCREEN_VS, SCENE_FS),
      compile(gl, FULLSCREEN_VS, COMPOSITE_FS), compile(gl, SPRITE_VS, SPRITE_FS),
      compile(gl, FULLSCREEN_VS, SLOPE_FS), compile(gl, FULLSCREEN_VS, SURFACE_FS),
    ];
    const ext = gl.getExtension('KHR_parallel_shader_compile');
    const done = () => {
      const [n, s, c, b, sl, su, po] = list.map((x) => finish(gl, x));
      programs = { noise: n, scene: s, composite: c, sprite: b, slope: sl, surface: su, post: po };
      buildResources();
      ready = true;
    };
    return new Promise((resolve, reject) => {
      const poll = () => {
        if (dead || gl.isContextLost()) return;
        if (ext && !list.every(({ p }) => gl.getProgramParameter(p, ext.COMPLETION_STATUS_KHR))) {
          setTimeout(poll, 16);
          return;
        }
        try { done(); resolve(); } catch (e) { reject(e); }
      };
      poll();
    });
  }

  function texture(format, w, h, levels, min, wrapS, wrapT = wrapS) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, levels, format, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, min === gl.NEAREST ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapS);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapT);
    return t;
  }

  // Draw into a texture, or to the canvas without one.
  function target(tex, w, h) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, tex ? fbo : null);
    if (tex) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.viewport(0, 0, w, h);
  }

  function buildResources() {
    emptyVao = gl.createVertexArray();
    fbo = gl.createFramebuffer();

    // Ripples use the slope of these textures: 8 bits give visible steps.
    const half = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
    if (!half) throw new Error('no float render targets');
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    gl.bindVertexArray(emptyVao);
    const N = 512;
    const bake = (prog, source) => {
      const t = texture(gl.RGBA16F, N, N, 10, gl.LINEAR_MIPMAP_LINEAR, gl.REPEAT);
      if (aniso) {
        gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT,
          Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      }
      target(t, N, N);
      gl.useProgram(prog.p);
      gl.uniform1f(prog.u.uSize, N);
      if (source) {
        gl.bindTexture(gl.TEXTURE_2D, source);
        gl.uniform1i(prog.u.uNoise, 0);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.generateMipmap(gl.TEXTURE_2D);
      return t;
    };
    gl.activeTexture(gl.TEXTURE0);
    noise = bake(programs.noise);
    slope = bake(programs.slope, noise);
    simTex = texture(gl.RGBA16F, NA, NZ, 1, gl.LINEAR, gl.REPEAT, gl.CLAMP_TO_EDGE);
    flowTex = texture(gl.RGBA16F, NA, NZ, 1, gl.LINEAR, gl.REPEAT, gl.CLAMP_TO_EDGE);
    poolTex = texture(gl.RGBA16F, NA, NZ, 1, gl.LINEAR, gl.REPEAT, gl.CLAMP_TO_EDGE);
    surfTex = texture(gl.RGBA16F, SURF_W, SURF_H, 1, gl.LINEAR, gl.REPEAT, gl.CLAMP_TO_EDGE);

    vao = gl.createVertexArray();
    buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    [[0, 4, 0], [1, 4, 16], [2, 2, 32]].forEach(([loc, n, off]) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, STRIDE * 4, off);
      gl.vertexAttribDivisor(loc, 1);
    });
    gl.bindVertexArray(null);
    scene = null;
    resize(true);
  }

  function resize(force) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    const q = QUALITY[quality] * Math.min(1, Math.sqrt(MAX_SCENE_PIXELS / (w * h)));
    const sw = Math.max(1, Math.round(w * q));
    const sh = Math.max(1, Math.round(h * q));
    if (!force && w === size.w && h === size.h && sw === size.sw && sh === size.sh) return;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    // On narrow screens the width limits the drum, so that the logo fits.
    Object.assign(size, { w, h, sw, sh, scale: Math.min(h, w * 1.22) });
    if (!programs) return;
    if (scene) gl.deleteTexture(scene);
    scene = texture(gl.RGBA8, sw, sh, Math.floor(Math.log2(Math.max(sw, sh))) + 1,
      gl.LINEAR_MIPMAP_LINEAR, gl.MIRRORED_REPEAT);
  }

  // Positive under water.
  function depthAt(x, y, z) {
    const q = water.at(Math.atan2(y, x), z);
    return q.h > 0.01 ? Math.hypot(x, y) - q.r : -1;
  }

  /* ---------- bubbles, suds, drops ---------- */

  const tmp = { a: 0, z: 1, level: 1 };
  // A random place on the water, more often where there is foam and at the walls.
  function wetPoint(o) {
    let best = -1;
    for (let i = 0; i < 7; i++) {
      const a = rnd(TAU);
      const z = rnd(0.45, DEPTH - 0.05);
      const q = water.at(a, z);
      if (q.h < 0.03) continue;
      const score = Math.random() + (q.h < 0.3 ? 0.9 : 0) + (z > DEPTH - 0.4 ? 0.4 : 0);
      if (score > best) { best = score; o.a = a; o.z = z; o.level = q.r; }
    }
    return best >= 0;
  }

  // Bubbles keep away from the camera, large ones more: close up they only look
  // huge. MAX_BUBBLE is the largest radius on screen, in view units.
  const nearest = (b) => Math.max(0.85, (b.r * FOCAL) / MAX_BUBBLE);
  function spawnBubble(b, anywhere) {
    b.r = 0.014 + 0.062 * Math.random() ** 2.4;
    b.z = rnd(nearest(b), DEPTH - 0.25);
    if (anywhere) {
      for (let i = 0; i < 12; i++) {
        const a = rnd(TAU);
        const d = 0.9 * Math.sqrt(Math.random());
        b.x = Math.cos(a) * d;
        b.y = Math.sin(a) * d;
        if (depthAt(b.x, b.y, b.z) < -0.1) break;
      }
    } else {
      wetPoint(tmp);
      b.z = Math.max(nearest(b), Math.min(tmp.z, DEPTH - 0.25));
      b.x = Math.cos(tmp.a) * (tmp.level - 0.03);
      b.y = Math.sin(tmp.a) * (tmp.level - 0.03);
    }
    b.vx = 0;
    b.vy = anywhere ? 0 : 0.12;
    b.vz = rnd(-0.04, 0.04);
    b.vzTo = b.vz;
    b.push = 0;
    b.seed = Math.random();
    b.life = rnd(7, 30);
    b.age = anywhere ? 1 : 0;
    b.pop = 0;
    b.wob = rnd(TAU);
    return b;
  }
  const bubbles = Array.from({ length: AIR_BUBBLES }, () => spawnBubble({}, true));

  const suds = Array.from({ length: SUDS }, () => ({
    a: 0, z: 1, r: 0.008 + 0.030 * Math.random() ** 2.2, lift: rnd(0.1, 0.9), seed: Math.random(),
    age: 1, life: 0, wet: 0, x: 0, y: 0,
  }));

  const drops = Array.from({ length: DROPS }, () => ({ life: 0 }));
  let nextDrop = 0;
  let splashed = 0;
  function emitDrop(x, y, z, vx, vy, vz, r) {
    const d = drops[nextDrop];
    nextDrop = (nextDrop + 1) % DROPS;
    return Object.assign(d, { x, y, z, vx, vy, vz, r, life: 1.6, drag: 0, haze: false, water: false });
  }

  // A drop torn off the water, if there are not too many in the air already.
  function emitSplash(...args) {
    if (splashed >= SPLASH_DROPS) return;
    splashed += 1;
    emitDrop(...args).water = true;
  }

  const glass = Array.from({ length: GLASS_DROPS }, () => ({ life: 0 }));
  // A drop that flew into the door stays on the glass where it was last seen.
  function hitGlass(d) {
    const g = glass.find((o) => o.life <= 0);
    if (!g) return;
    const k = DEPTH * PLATE;
    g.x = ((d.x - cam.x) / d.z + cam.x / DEPTH) * k;
    g.y = ((d.y - cam.y) / d.z + cam.y / DEPTH) * k;
    if (Math.abs(g.x) > size.w / size.scale / 2 || Math.abs(g.y) > size.h / size.scale / 2) return;
    g.r = clamp(d.r * k / d.z, 0.003, 0.018);
    g.life = rnd(3, 8);
    g.age = 0;
    g.v = 0;
    g.seed = Math.random();
  }

  function startPop(b) {
    if (b.pop > 0) return;
    b.pop = 0.001;
    // The film turns into a ring of mist all at once, and a few real drops.
    const n = Math.round(40 + b.r * 1300);
    const turn = rnd(TAU);
    for (let i = 0; i < n; i++) {
      const a = turn + ((i + rnd(-0.4, 0.4)) * TAU) / n;
      const mist = i % 12 > 0;
      const v = mist ? 0.1 + 1.2 * Math.random() ** 1.3 : rnd(0.15, 0.5);
      const at = b.r * (mist ? rnd(0.8, 1.04) : 1);
      const d = emitDrop(b.x + Math.cos(a) * at, b.y + Math.sin(a) * at, b.z,
        Math.cos(a) * v + b.vx, Math.sin(a) * v + b.vy + 0.1, rnd(-0.3, 0.3),
        mist ? 0.0009 + 0.0014 * Math.random() ** 2 : rnd(0.002, 0.004));
      // Mist is so light that the air stops it at once.
      if (mist) Object.assign(d, { life: rnd(0.25, 0.9), drag: 7 });
    }
    // And a faint haze between the points.
    Object.assign(emitDrop(b.x, b.y, b.z, b.vx, b.vy, 0, b.r), { life: HAZE_TIME, drag: 2, haze: true });
    // At full speed a part of it flies at the door and lands around the place
    // where the bubble was seen.
    const m = Math.round((5 + b.r * 90) * S.rush);
    for (let i = 0; i < m; i++) {
      const a = rnd(TAU);
      const d = 0.16 * Math.random() ** 0.7;
      const time = rnd(0.16, 0.42);
      const k = GLASS_Z / b.z;
      emitDrop(b.x, b.y, b.z,
        (b.x * k + Math.cos(a) * d - b.x) / time,
        (b.y * k + Math.sin(a) * d - b.y) / time + 0.275 * GRAVITY * time,
        (GLASS_Z - 0.01 - b.z) / time, 0.0016 + 0.0042 * Math.random() ** 2.5);
    }
  }

  // At full speed bubbles burst one after another, in waves.
  let burstDebt = 0;
  function bursts(dt) {
    const wave = 0.5 + 0.5 * Math.sin(S.time * 2.3) * Math.sin(S.time * 0.9 + 1);
    burstDebt += S.rush * (5 + 14 * wave) * dt;
    while (burstDebt > 1) {
      burstDebt -= 1;
      // The nearest of a few: it is the one that is seen best.
      let best = null;
      for (let i = 0; i < 3; i++) {
        const b = bubbles[Math.floor(rnd(bubbles.length))];
        if (b.pop === 0 && b.age > 0.9 && (!best || b.z < best.z)) best = b;
      }
      if (best) startPop(best);
    }
  }

  let sprayDebt = 0;
  function spray(dt) {
    // Lifters that leave the water throw some of it up.
    const rate = S.spin < 0.5 ? 5 + 152 * S.spin : 90 * (1.15 - S.spin);
    sprayDebt += rate * dt;
    while (sprayDebt > 1) {
      sprayDebt -= 1;
      const l = S.drum + Math.floor(rnd(3)) * (TAU / 3) + 0.1;
      const x = Math.cos(l) * 0.82;
      const y = Math.sin(l) * 0.82;
      const z = rnd(0.5, DEPTH - 0.1);
      const wet = depthAt(x, y, z);
      if (wet > -0.06 && wet < 0.16) {
        const w = Math.min(S.w, 2.4);
        const k = rnd(0.5, 1.25);
        emitSplash(x * rnd(0.86, 1), y * rnd(0.86, 1), z,
          -Math.sin(l) * w * k - Math.cos(l) * rnd(0.5), Math.cos(l) * w * k + rnd(0.2, 1.1),
          rnd(-0.35, 0.2), 0.003 + 0.008 * Math.random() ** 2);
      }
    }
  }

  // Lifters hit the water when they go in, and carry some of it out.
  const BANDS = 9;
  const ribs = Array.from({ length: 3 * BANDS }, () => ({ under: null, drip: 0, bow: 0 }));
  function lifters(dt) {
    // How fast the metal meets the pool. In a full spin both go together.
    const meet = Math.abs(S.w - S.flow);
    const hit = Math.min(1.8, 0.25 + meet);
    // Slow metal only pushes the water aside: a few low drops. Splashes need speed.
    const force = smooth(0.65, 1.7, meet);
    const some = (n) => Math.floor(n * (0.06 + 0.5 * force) + Math.random());
    const high = 0.35 + 0.65 * force;
    const big = 0.55 + 0.45 * force;
    for (let n = 0; n < ribs.length; n++) {
      const rib = ribs[n];
      const angle = S.drum + Math.floor(n / BANDS) * (TAU / 3);
      const z = 0.55 + ((n % BANDS) + 0.5) * ((DEPTH - 0.6) / BANDS);
      const q = water.at(angle, z);
      const h = q.h;
      const c = Math.cos(angle);
      const s = Math.sin(angle);
      // Along the motion of the lifter, off the metal, and straight up.
      const throwDrops = (count, along, up, rise, spread, size) => {
        // Drops of one splash leave together, as a torn sheet.
        const lean = rnd(-0.25, 0.25);
        for (let i = 0; i < count; i++) {
          const k = rnd(0.35, 1);
          const a = along * k + rnd(-spread, spread);
          const u = up * k;
          const r = Math.min(q.r, 0.83) - 0.01;
          const o = rnd(-0.05, 0.05);
          emitSplash(c * r - s * o, s * r + c * o, z + rnd(-0.12, 0.12),
            -s * a - c * u, c * a - s * u + rise * k, lean + rnd(-0.2, 0.2), size * (1.25 - k) + 0.002);
        }
      };
      if (rib.under === null) rib.under = h > 0.03;
      else if (!rib.under && h > 0.045) {
        rib.under = true;
        if (hit > 0.35) {
          rib.bow = 0.55;
          throwDrops(some(5 + 6 * hit), (0.2 + 0.4 * hit) * high, (0.2 + 0.3 * hit) * high, (1.5 + 0.7 * hit) * high, 0.3 * high, 0.011 * big);
        }
      } else if (rib.under && h < 0.02) {
        rib.under = false;
        rib.drip = rnd(0.7, 1.3);
        if (hit > 0.35) {
          throwDrops(some(3 + 3 * hit), (0.5 + 0.5 * hit) * high, (0.5 + 0.4 * hit) * high, 0, 0.25 * high, 0.009 * big);
        }
      }
      // It ploughs on through the surface and keeps throwing up spray.
      if (rib.bow > 0) {
        rib.bow -= dt;
        if (Math.random() < dt * 22 * rib.bow) throwDrops(some(2 + 3 * hit), (0.2 + 0.3 * hit) * high, (0.2 + 0.3 * hit) * high, (1.2 + 0.6 * hit) * high, 0.3 * high, 0.008 * big);
      }
      // Water runs off the lifter for a while.
      if (rib.drip > 0 && S.spin < 0.6) {
        rib.drip -= dt;
        if (Math.random() < dt * (5 + 11 * force) * rib.drip) {
          const r = 0.82;
          const o = rnd(-0.06, 0.02);
          emitSplash(c * r - s * o, s * r + c * o, z + rnd(-0.12, 0.12),
            -s * S.w * 0.8 + rnd(-0.06, 0.06), c * S.w * 0.8 + rnd(-0.05, 0.1), rnd(-0.06, 0.06),
            0.003 + 0.006 * Math.random() ** 2);
        }
      }
    }
  }

  // Drops of the water that comes off the top of the drum.
  water.onFall = (a, z, r, w) => {
    if (z < 0.45) return;
    // Slowly lifted water runs back in a sheet, only a little of it in drops.
    const torn = smooth(0.8, 2.2, Math.abs(S.w));
    if (Math.random() > 0.14 + 0.45 * torn) return;
    const d = r * rnd(0.86, 0.99);
    emitSplash(Math.cos(a) * d, Math.sin(a) * d, z,
      -Math.sin(a) * w * 0.6 * r, Math.cos(a) * w * 0.6 * r * rnd(0.5, 1.1), rnd(-0.25, 0.2), 0.0025 + (0.005 + 0.003 * torn) * Math.random() ** 3);
  };

  /* ---------- simulation ---------- */

  // Returns the drum speed and how far the machine is into the spin, 0..1.
  function program(t) {
    let x = t + (WASH - FIRST_WASH);
    x %= WASH + SPIN_UP + SPIN + SPIN_DOWN;
    return smooth(WASH, WASH + SPIN_UP, x) * (1 - smooth(WASH + SPIN_UP + SPIN, WASH + SPIN_UP + SPIN + SPIN_DOWN, x));
  }

  function step(dt) {
    S.time += dt;
    const t = S.time;
    const p = program(t);
    S.w = WASH_SPEED + (SPIN_SPEED - WASH_SPEED) * p ** 1.3;
    S.wi = -(1.0 + 1.9 * p);
    S.drum = (S.drum + S.w * dt) % TAU;
    S.inner = (S.inner + S.wi * dt) % TAU;
    water.step(dt, S.w, S.drum);
    S.flow += (water.mean - S.flow) * (1 - Math.exp(-dt * 6));
    S.frame = (S.frame + S.flow * dt) % TAU;
    water.settle(dt, S.frame);
    S.spin = smooth(0.8, 3.4, Math.abs(S.flow));
    S.rush = smooth(0.55, 0.95, p);
    S.light += (S.lightTo - S.light) * (1 - Math.exp(-dt * 5));
    S.fade = Math.min(1, S.fade + dt * 1.6);
    cam.x += (cam.tx - cam.x) * (1 - Math.exp(-dt * 3));
    cam.y += (cam.ty - cam.y) * (1 - Math.exp(-dt * 3));

    // Air is dragged by the drum, bubbles follow it.
    const swirl = 0.16 * S.w + 0.34 * S.w * S.spin;
    const follow = 1 - Math.exp(-dt * 1.8);
    const ease = 1 - Math.exp(-dt * 7);
    for (const b of bubbles) {
      b.age += dt;
      if (b.pop > 0) {
        b.pop += dt / POP_TIME;
        if (b.pop >= 1) spawnBubble(b, false);
        continue;
      }
      const d = Math.hypot(b.x, b.y) + 1e-4;
      const nx = b.x / d;
      const ny = b.y / d;
      // Lighter than what spins around them, they go to the axis in a spin.
      const pull = S.spin * (0.62 - d) * 0.5;
      const tx = -b.y * swirl + nx * pull + 0.05 * Math.sin(t * 0.9 + b.wob);
      const ty = b.x * swirl + ny * pull + 0.035 * (1 - S.spin) + 0.04 * Math.cos(t * 0.7 + b.wob * 2);
      b.vx += (tx - b.vx) * follow;
      b.vy += (ty - b.vy) * follow;
      // The wall and the water push it away before it touches them. Only the
      // speed changes, and not at once: a bubble that is moved looks like a jump.
      const max = 0.80 - b.r;
      const wet = depthAt(b.x, b.y, b.z) + b.r;
      const press = 0.35 * smooth(max - 0.14, max, d) + 0.6 * smooth(-0.10, 0.08, wet);
      b.push += (press - b.push) * ease;
      const out = b.vx * nx + b.vy * ny;
      const turn = (out + b.push) * Math.min(1, b.push * 3) * ease;
      if (turn > 0) {
        b.vx -= nx * turn;
        b.vy -= ny * turn;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      const near = nearest(b);
      if (b.z < near + 0.05) b.vzTo = Math.abs(b.vzTo);
      else if (b.z > DEPTH - 0.25) b.vzTo = -Math.abs(b.vzTo);
      b.vz += (b.vzTo - b.vz) * follow;
      b.z = clamp(b.z + b.vz * dt, near, DEPTH - 0.2);
      // Too deep in the water or at the wall: it breaks.
      if (b.age > 0.9 && (wet > 0.15 || d > max + 0.1)) startPop(b);
      if (b.age > b.life) startPop(b);
    }

    for (const s of suds) {
      s.age += dt;
      if (s.age > s.life || s.wet < -0.4) {
        if (!wetPoint(s)) continue;
        s.age = 0;
        s.life = rnd(3, 13);
        s.wet = 0;
        s.d = 0;
      }
      const q = water.at(s.a, s.z);
      const level = Math.min(q.r, 0.99) - s.r * s.lift;
      if (!s.d) {
        s.d = level;
        s.w = q.w;
        s.v = q.v;
        s.dv = 0;
      }
      // It floats: goes after the water with a small delay, not with every ripple.
      s.w += (q.w - s.w) * ease;
      s.v += (q.v - s.v) * ease;
      s.dv += ((level - s.d) * 90 - s.dv * 19) * dt;
      s.d += s.dv * dt;
      if (s.d > 0.99) {
        s.d = 0.99;
        s.dv = 0;
      }
      s.a += s.w * dt;
      s.z = clamp(s.z + s.v * dt, 0.4, DEPTH - 0.02);
      s.wet = clamp(s.wet + (q.h > 0.02 ? dt * 5 : -dt * 5), -0.5, 1);
      s.x = Math.cos(s.a) * s.d;
      s.y = Math.sin(s.a) * s.d;
    }

    bursts(dt);
    spray(dt);
    lifters(dt);
    splashed = 0;
    for (const d of drops) {
      if (d.life <= 0) continue;
      if (d.water) splashed += 1;
      d.life -= dt;
      d.vy -= GRAVITY * 0.55 * dt;
      if (d.drag) {
        const k = Math.exp(-d.drag * dt);
        d.vx *= k;
        d.vy *= k;
      }
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      if (d.z < GLASS_Z) hitGlass(d);
      if (Math.hypot(d.x, d.y) > 0.99 || d.z < GLASS_Z || d.z > DEPTH
        || (d.life < 1.4 && depthAt(d.x, d.y, d.z) > 0.01)) d.life = 0;
    }

    for (const g of glass) {
      if (g.life <= 0) continue;
      g.age += dt;
      if (g.age > g.life) { g.life = 0; continue; }
      // Big drops stick, then run down.
      if (g.r > 0.008) {
        g.v += ((Math.sin(g.age * 1.7 + g.seed * 9) > 0.3 ? 0.05 : 0.002) - g.v) * dt * 3;
        g.y -= g.v * dt;
      }
    }
  }

  /* ---------- drawing ---------- */

  let count = 0;
  const order = [];
  const pool = Array.from({ length: MAX_SPRITES }, () => new Float32Array(STRIDE));
  function push(x, y, z, r, kind, seed, pop, alpha, vx, vy) {
    if (alpha <= 0.004 || r <= 0) return;
    const s = pool[count++];
    s[0] = x; s[1] = y; s[2] = z; s[3] = r;
    s[4] = kind; s[5] = seed; s[6] = pop; s[7] = alpha;
    s[8] = vx; s[9] = vy;
    order.push(s);
  }

  function collect() {
    count = 0;
    order.length = 0;
    for (const s of suds) {
      const grow = smooth(0, 0.5, s.age) * smooth(0, 0.5, s.life - s.age) * Math.max(0, s.wet);
      push(s.x, s.y, s.z, Math.min(s.r, (0.7 * MAX_BUBBLE * s.z) / FOCAL) * grow * (1 - 0.25 * S.spin), 0, s.seed, 0, 0.85, 0, 0);
    }
    for (const b of bubbles) {
      push(b.x, b.y, b.z, b.r * smooth(0, 0.9, b.age), 0, b.seed, b.pop, 1, 0, 0);
    }
    for (const d of drops) {
      if (d.life <= 0) continue;
      if (d.haze) {
        const left = d.life / HAZE_TIME;
        push(d.x, d.y, d.z, d.r * (2.3 - left), 1, 2 + d.r, 0, 0.30 * left * left, 0, 0);
        continue;
      }
      // Screen motion during one exposure, in drop radii.
      const m = (d.drag ? 0.004 : 0.011) / d.r;
      push(d.x, d.y, d.z, d.r, 1, d.drag ? 1 : 0, 0, Math.min(1, d.life * (d.drag ? 2.2 : 4)) * 0.9,
        (d.vx - (d.x * d.vz) / d.z) * m, (d.vy - (d.y * d.vz) / d.z) * m);
    }
    order.sort((a, b) => b[2] - a[2]);
    for (const g of glass) {
      if (g.life <= 0) continue;
      const a = Math.min(1, g.age * 9) * Math.min(1, (g.life - g.age) * 0.8);
      push(g.x, g.y, 0, g.r, 2, g.seed, 0, a * 0.9, 0, g.v * 5);
    }
    for (let i = 0; i < count; i++) data.set(order[i], i * STRIDE);
  }

  function common(u, w, h) {
    gl.uniform2f(u.uRes, w, h);
    gl.uniform1f(u.uScale, size.scale * (h / size.h));
    gl.uniform1f(u.uLight, S.light);
  }

  function draw() {
    const { scene: A, composite: B, sprite: C } = programs;
    // Here and not in setText(): that one can run before the canvas has a size.
    const unit = (size.scale * canvas.clientWidth) / size.w;
    text.x = Math.max(0.1, text.w / unit);
    text.y = Math.max(0.1, text.h / unit);
    gl.activeTexture(gl.TEXTURE0);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(emptyVao);

    // Water surface.
    const U = programs.surface;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, simTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NA, NZ, gl.RGBA, gl.FLOAT, water.out);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D, poolTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NA, NZ, gl.RGBA, gl.FLOAT, water.pool);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, flowTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, NA, NZ, gl.RGBA, gl.FLOAT, water.flow);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, noise);
    target(surfTex, SURF_W, SURF_H);
    gl.useProgram(U.p);
    gl.uniform1i(U.u.uNoise, 0);
    gl.uniform1i(U.u.uSim, 1);
    gl.uniform1i(U.u.uPool, 5);
    gl.uniform2f(U.u.uSize, SURF_W, SURF_H);
    gl.uniform1f(U.u.uDrum, S.drum);
    gl.uniform1f(U.u.uFrame, S.frame);
    gl.uniform1f(U.u.uTime, S.time);
    gl.uniform1f(U.u.uChop, 0.16);
    gl.uniform1f(U.u.uCalm, S.spin);
    gl.uniform1f(U.u.uSwell, 1 - S.spin);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    target(scene, size.sw, size.sh);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, surfTex);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, slope);
    gl.activeTexture(gl.TEXTURE0);
    gl.useProgram(A.p);
    common(A.u, size.sw, size.sh);
    gl.uniform1i(A.u.uSim, 1);
    gl.uniform1i(A.u.uSurface, 2);
    gl.uniform1i(A.u.uSlope, 3);
    gl.uniform1i(A.u.uCurrent, 4);
    gl.uniform1i(A.u.uNoise, 0);
    gl.uniform1f(A.u.uTime, S.time);
    gl.uniform2f(A.u.uCam, cam.x, cam.y);
    gl.uniform1f(A.u.uDrum, S.drum);
    gl.uniform1f(A.u.uInner, S.inner);
    gl.uniform1f(A.u.uBlur, S.w / 60);
    gl.uniform1f(A.u.uSpin, S.spin);
    gl.uniform1f(A.u.uFrame, S.frame);
    gl.uniform1f(A.u.uFlow, S.flow);
    gl.uniform1f(A.u.uLowest, Math.max(0.1, water.lowest - 0.06));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindTexture(gl.TEXTURE_2D, scene);
    gl.generateMipmap(gl.TEXTURE_2D);

    target(null, size.w, size.h);
    gl.useProgram(B.p);
    common(B.u, size.w, size.h);
    gl.uniform1i(B.u.uScene, 0);
    gl.uniform2f(B.u.uText, text.x, text.y);
    gl.uniform1f(B.u.uFade, S.fade);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    collect();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(C.p);
    common(C.u, size.w, size.h);
    gl.uniform1i(C.u.uScene, 0);
    gl.uniform1i(C.u.uNoise, 1);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, noise);
    gl.uniform1f(C.u.uTime, S.time);
    gl.uniform2f(C.u.uCam, cam.x, cam.y);
    gl.uniform2f(C.u.uText, text.x, text.y);
    gl.uniform1f(C.u.uFade, S.fade);
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * STRIDE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
  }

  /* ---------- loop ---------- */

  // Lower the scene resolution when frames are late. It goes back up only a
  // few times: the picture would jump between two sizes forever.
  let slow = 0;
  let seen = 0;
  let mean = 16;
  let meanAtStart = 0;
  let adapting = true;
  let crawl = 0;
  let crawlTime = 0;
  let stuck = 0; // since when
  let watched = 0; // ms, together with seen
  let calm = 0;
  let retries = 2;

  // How long a frame really takes, processor and GPU together. Browsers also
  // limit the frame rate on their own, for example on a low battery: frames are
  // late then, but there is no reason to make the picture worse.
  let work = [];
  let probe = null;
  function measureWork(from) {
    if (probe) return;
    probe = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!probe) return;
    gl.flush();
    const check = () => {
      if (dead || !probe) return;
      if (!ready) { probe = null; return; }
      if (gl.getSyncParameter(probe, gl.SYNC_STATUS) !== gl.SIGNALED) {
        setTimeout(check, 1);
        return;
      }
      gl.deleteSync(probe);
      probe = null;
      work.push(performance.now() - from);
      if (work.length > 15) work.shift();
    };
    setTimeout(check, 1);
  }

  function adapt(ms) {
    // Several frames a second: there is no GPU, a lower resolution will not help.
    // An average over some seconds, and one long pause does not count as many.
    crawl += 1;
    crawlTime += Math.min(ms, 1500);
    if (crawlTime > 4000) {
      if (crawlTime / crawl > 200) {
        adapting = false;
        onFail('slow');
        return;
      }
      crawl = 0;
      crawlTime = 0;
    }
    if (!adapting || ms > 1000) return;
    seen += 1;
    watched += ms;
    if (seen < 20 && watched < 1200) return; // first frames after a change are not typical
    mean += (ms - mean) * 0.06;
    slow += ((ms > 18.8 ? 1 : 0) - slow) * 0.06;
    // The computer may have been busy with something else: after a while without
    // late frames try the full resolution again, but not forever.
    calm = slow < 0.05 && quality > 0 ? calm + ms : 0;
    if (calm > 15000 && retries > 0) {
      retries -= 1;
      calm = 0;
      seen = 0;
      watched = 0;
      meanAtStart = 0;
      quality = 0;
      resize();
      return;
    }
    if (slow < 0.45 || (seen < 50 && watched < 2500)) return;
    const typical = work.length > 5 ? [...work].sort((a, b) => a - b)[work.length >> 1] : 0;
    if (slow > 0.8 && typical > 0 && typical < 23) {
      // Every frame is late and still there was time left (the measure itself
      // adds some ms): the browser holds the frames back. Look again later.
      seen = 0;
      watched = 0;
      slow = 0;
      return;
    }
    work = [];
    meanAtStart = meanAtStart || mean;
    if (quality < QUALITY.length - 1) {
      // Very slow: do not go through all the steps.
      quality = Math.min(QUALITY.length - 1, quality + (typical > 70 ? 3 : typical > 40 ? 2 : 1));
    } else if (mean > 40) {
      // Too slow even at the lowest resolution. Other programs can cause that
      // for a moment, so the still picture comes only if it lasts.
      stuck = stuck || performance.now();
      if (performance.now() - stuck > 5000) {
        adapting = false;
        onFail('slow');
        return;
      }
    } else {
      stuck = 0;
      if (typical > 0 && typical < 30 && mean > meanAtStart * 0.9) {
        // Fewer pixels did not help and there is time left: the browser limits
        // the frame rate. Full quality costs nothing then.
        adapting = false;
        quality = 0;
      }
    }
    slow = 0;
    seen = 0;
    watched = 0;
    resize();
  }

  function frame(now) {
    raf = 0;
    if (dead || !ready) return;
    const ms = last ? now - last : 16;
    last = now;
    const from = performance.now();
    step(Math.min(0.05, ms / 1000));
    adapt(ms);
    draw();
    if (adapting && slow > 0.1) measureWork(from);
    schedule();
  }
  function schedule() {
    if (!raf && !dead && ready && !still && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function wake() {
    last = 0;
    crawl = 0;
    crawlTime = 0;
    seen = 0;
    watched = 0;
    schedule();
  }
  function drawStill() {
    if (!ready || dead) return;
    S.light = S.lightTo;
    S.fade = 1;
    draw();
  }

  const onVisibility = () => wake();
  document.addEventListener('visibilitychange', onVisibility);
  const io = new IntersectionObserver(([e]) => {
    visible = e.isIntersecting;
    if (visible) wake();
  });
  io.observe(canvas);
  const ro = new ResizeObserver(() => {
    if (!ready) return;
    resize();
    // Changing the canvas size clears it: draw now, not on the next frame.
    if (still) drawStill(); else draw();
  });
  ro.observe(canvas);

  /* ---------- pointer: look around, pop bubbles ---------- */

  const onMove = (e) => {
    const r = canvas.getBoundingClientRect();
    if (e.pointerType !== 'touch') {
      cam.tx = clamp((e.clientX - r.left) / r.width - 0.5, -0.5, 0.5) * 0.20;
      cam.ty = -clamp((e.clientY - r.top) / r.height - 0.5, -0.5, 0.5) * 0.12;
    }
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  const onClick = (e) => {
    if (still) return;
    const r = canvas.getBoundingClientRect();
    const px = (size.scale * r.width) / size.w;
    const x = (e.clientX - r.left - r.width / 2) / px;
    const y = -(e.clientY - r.top - r.height / 2) / px;
    for (const b of bubbles) {
      const bx = ((b.x - cam.x) / b.z + cam.x / DEPTH) * FOCAL;
      const by = ((b.y - cam.y) / b.z + cam.y / DEPTH) * FOCAL;
      if (Math.hypot(bx - x, by - y) < (b.r * FOCAL) / b.z + 0.012) startPop(b);
    }
  };
  canvas.addEventListener('click', onClick);

  const start = () => init().then(() => {
    if (dead) return;
    if (still) {
      // One frame of a machine that already works.
      for (let i = 0; i < 90; i++) step(1 / 30);
      drawStill();
    } else wake();
  }).catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e);
    if (!dead) onFail();
  });
  const onLost = (e) => {
    e.preventDefault();
    ready = false;
    programs = null;
    cancelAnimationFrame(raf);
    raf = 0;
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', start);
  start();

  return {
    setLight(v) {
      S.lightTo = v ? 1 : 0;
      if (still) drawStill();
    },
    // Half size of the text block in CSS pixels.
    setText(w, h) {
      text.w = w;
      text.h = h;
      if (still) drawStill();
    },
    destroy() {
      dead = true;
      cancelAnimationFrame(raf);
      io.disconnect();
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', start);
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    },
    // For measurements from the console and tests.
    debug: { get work() { return work; }, S, size, gl, step, draw, bubbles, suds, drops, glass, water, get quality() { return quality; } },
  };
}
