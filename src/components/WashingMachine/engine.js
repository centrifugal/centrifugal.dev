import {
  DEPTH, PLATE, FULLSCREEN_VS, NOISE_FS, SLOPE_FS, SURFACE_FS, SCENE_FS, COMPOSITE_FS, SPRITE_VS, SPRITE_FS,
  POST_FS,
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
const DROPS = 460;
const GLASS_DROPS = 190;
const GLASS_Z = 0.35; // the door
const MAX_SPRITES = AIR_BUBBLES + SUDS + DROPS + GLASS_DROPS;
const STRIDE = 10;

// Smooth copy of the water surface, see SURFACE_FS.
const SURF_W = 640;
const SURF_H = 120;

// Size of a dot of ?theme=blood in CSS pixels.
const DOT = 1.5;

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

// Blue noise: white noise without its low frequencies, flattened again a few
// times. Good enough for dots, and takes a few milliseconds.
function blueNoise(n) {
  let v = Float32Array.from({ length: n * n }, () => Math.random());
  const order = Uint16Array.from(v, (_, i) => i);
  for (let pass = 0; pass < 7; pass++) {
    const hp = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        let sum = 0;
        let ws = 0;
        for (let b = -2; b <= 2; b++) {
          for (let a = -2; a <= 2; a++) {
            const w = Math.exp(-(a * a + b * b) / 2.2);
            sum += w * v[((y + b + n) % n) * n + ((x + a + n) % n)];
            ws += w;
          }
        }
        hp[y * n + x] = v[y * n + x] - sum / ws;
      }
    }
    order.sort((a, b) => hp[a] - hp[b]);
    const next = new Float32Array(n * n);
    order.forEach((at, rank) => { next[at] = rank / (n * n); });
    v = next;
  }
  return Uint8Array.from(v, (x) => Math.floor(x * 256));
}

export function createWashingMachine(canvas, { light, still, blood, onFail }) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
  });
  if (!gl) return null;

  let programs;
  let noise;
  let slope;
  let simTex;
  let flowTex;
  let poolTex;
  let surfTex;
  let dots;
  let image;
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
    light: light && !blood ? 1 : 0, lightTo: light && !blood ? 1 : 0, fade: 0,
  };
  // Blood is thicker than water.
  const water = createWater({
    depth: DEPTH, gravity: GRAVITY, fill: FILL, grip: blood ? 3.6 : 3, thickness: blood ? 2.4 : 1,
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
    if (blood) list.push(compile(gl, FULLSCREEN_VS, POST_FS));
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
    if (blood) {
      dots = texture(gl.R8, 64, 64, 1, gl.NEAREST, gl.REPEAT);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 64, 64, gl.RED, gl.UNSIGNED_BYTE, blueNoise(64));
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    }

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
    image = null;
    resize(true);
  }

  function resize(force) {
    const real = window.devicePixelRatio || 1;
    const box = canvas.parentElement;
    // Blood: one canvas pixel is one dot, a whole number of screen pixels.
    const dot = Math.max(1, Math.round(DOT * real));
    const dpr = blood ? real / dot : Math.min(real, 2);
    const w = Math.max(1, blood ? Math.ceil(box.clientWidth * dpr) : Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, blood ? Math.ceil(box.clientHeight * dpr) : Math.round(canvas.clientHeight * dpr));
    if (blood) {
      canvas.style.width = `${w / dpr}px`;
      canvas.style.height = `${h / dpr}px`;
    }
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
    if (blood) {
      if (image) gl.deleteTexture(image);
      image = texture(gl.RGBA8, w, h, 1, gl.NEAREST, gl.CLAMP_TO_EDGE);
    }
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

  function spawnBubble(b, anywhere) {
    b.z = rnd(0.55, DEPTH - 0.25);
    b.r = 0.014 + 0.062 * Math.random() ** 2.4;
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
      b.z = Math.max(0.55, Math.min(tmp.z, DEPTH - 0.25));
      b.x = Math.cos(tmp.a) * (tmp.level - 0.03);
      b.y = Math.sin(tmp.a) * (tmp.level - 0.03);
    }
    b.vx = 0;
    b.vy = anywhere ? 0 : 0.12;
    b.vz = rnd(-0.04, 0.04);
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
  function emitDrop(x, y, z, vx, vy, vz, r) {
    const d = drops[nextDrop];
    nextDrop = (nextDrop + 1) % DROPS;
    Object.assign(d, { x, y, z, vx, vy, vz, r, life: 1.6 });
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
    const n = Math.round((7 + b.r * 120));
    for (let i = 0; i < n; i++) {
      const a = rnd(TAU);
      const v = rnd(0.25, 0.8);
      emitDrop(b.x + Math.cos(a) * b.r, b.y + Math.sin(a) * b.r, b.z,
        Math.cos(a) * v + b.vx, Math.sin(a) * v + b.vy + 0.2, rnd(-0.3, 0.3), rnd(0.002, 0.0048));
    }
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
    const rate = S.spin < 0.5 ? 16 + 130 * S.spin : 90 * (1.15 - S.spin);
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
        emitDrop(x * rnd(0.86, 1), y * rnd(0.86, 1), z,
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
    const hit = Math.min(1.8, 0.25 + Math.abs(S.w - S.flow));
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
          emitDrop(c * r - s * o, s * r + c * o, z + rnd(-0.12, 0.12),
            -s * a - c * u, c * a - s * u + rise * k, lean + rnd(-0.2, 0.2), size * (1.25 - k) + 0.002);
        }
      };
      if (rib.under === null) rib.under = h > 0.03;
      else if (!rib.under && h > 0.045) {
        rib.under = true;
        if (hit > 0.35) {
          rib.bow = 0.55;
          throwDrops(Math.round(5 + 6 * hit), 0.2 + 0.4 * hit, 0.2 + 0.3 * hit, 1.5 + 0.7 * hit, 0.3, 0.011);
        }
      } else if (rib.under && h < 0.02) {
        rib.under = false;
        rib.drip = rnd(0.7, 1.3);
        if (hit > 0.35) {
          throwDrops(Math.round(3 + 3 * hit), 0.5 + 0.5 * hit, 0.5 + 0.4 * hit, 0, 0.25, 0.009);
        }
      }
      // It ploughs on through the surface and keeps throwing up spray.
      if (rib.bow > 0) {
        rib.bow -= dt;
        if (Math.random() < dt * 22 * rib.bow) throwDrops(2 + Math.round(3 * hit), 0.2 + 0.3 * hit, 0.2 + 0.3 * hit, 1.2 + 0.6 * hit, 0.3, 0.008);
      }
      // Water runs off the lifter for a while.
      if (rib.drip > 0 && S.spin < 0.6) {
        rib.drip -= dt;
        if (Math.random() < dt * 16 * rib.drip) {
          const r = 0.82;
          const o = rnd(-0.06, 0.02);
          emitDrop(c * r - s * o, s * r + c * o, z + rnd(-0.12, 0.12),
            -s * S.w * 0.8 + rnd(-0.06, 0.06), c * S.w * 0.8 + rnd(-0.05, 0.1), rnd(-0.06, 0.06),
            0.003 + 0.006 * Math.random() ** 2);
        }
      }
    }
  }

  // Drops of the water that comes off the top of the drum.
  water.onFall = (a, z, r, w) => {
    if (z < 0.45) return;
    const d = r * rnd(0.86, 0.99);
    emitDrop(Math.cos(a) * d, Math.sin(a) * d, z,
      -Math.sin(a) * w * 0.6 * r, Math.cos(a) * w * 0.6 * r * rnd(0.5, 1.1), rnd(-0.25, 0.2), 0.0025 + 0.008 * Math.random() ** 3);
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
    holdPointer(dt);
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
    for (const b of bubbles) {
      b.age += dt;
      if (b.pop > 0) {
        b.pop += dt / 0.28;
        if (b.pop >= 1) spawnBubble(b, false);
        continue;
      }
      const d = Math.hypot(b.x, b.y) + 1e-4;
      // Lighter than what spins around them, they go to the axis in a spin.
      const pull = S.spin * (0.62 - d) * 0.5;
      const tx = -b.y * swirl + (b.x / d) * pull + 0.05 * Math.sin(t * 0.9 + b.wob);
      const ty = b.x * swirl + (b.y / d) * pull + 0.035 * (1 - S.spin) + 0.04 * Math.cos(t * 0.7 + b.wob * 2);
      b.vx += (tx - b.vx) * follow;
      b.vy += (ty - b.vy) * follow;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.z += b.vz * dt;
      if (b.z < 0.5 || b.z > DEPTH - 0.2) b.vz = -b.vz;
      b.z = clamp(b.z, 0.5, DEPTH - 0.2);
      const max = 0.80 - b.r;
      const e = Math.hypot(b.x, b.y);
      if (e > max) { b.x *= max / e; b.y *= max / e; }
      // Water pushes it away, and breaks it if it comes too fast.
      const wet = depthAt(b.x, b.y, b.z) + b.r;
      if (wet > 0 && b.age > 0.6) {
        const k = Math.min(wet, 0.9 * dt + 0.002) / Math.max(0.1, e);
        b.x -= b.x * k;
        b.y -= b.y * k;
        if (wet > 0.15) startPop(b);
      }
      if (b.age > b.life) startPop(b);
    }

    for (const s of suds) {
      s.age += dt;
      if (s.age > s.life || s.wet < -0.4) {
        if (!wetPoint(s)) continue;
        s.age = 0;
        s.life = rnd(3, 13);
        s.wet = 0;
      }
      const q = water.at(s.a, s.z);
      s.a += q.w * dt;
      s.z = clamp(s.z + q.v * dt, 0.4, DEPTH - 0.02);
      s.wet = clamp(s.wet + (q.h > 0.02 ? dt * 5 : -dt * 5), -0.5, 1);
      const r = Math.min(q.r, 0.99) - s.r * s.lift;
      s.x = Math.cos(s.a) * r;
      s.y = Math.sin(s.a) * r;
    }

    bursts(dt);
    spray(dt);
    lifters(dt);
    for (const d of drops) {
      if (d.life <= 0) continue;
      d.life -= dt;
      d.vy -= GRAVITY * 0.55 * dt;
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
      push(s.x, s.y, s.z, s.r * grow * (1 - 0.25 * S.spin) * (blood ? 0.6 : 1), 0, s.seed, 0, blood ? 1 : 0.85, 0, 0);
    }
    for (const b of bubbles) {
      const near = smooth(0.48, 0.72, b.z);
      push(b.x, b.y, b.z, b.r * smooth(0, 0.9, b.age), 0, b.seed, b.pop, near, 0, 0);
    }
    for (const d of drops) {
      if (d.life <= 0) continue;
      // Screen motion during one exposure, in drop radii.
      const m = 0.011 / d.r;
      push(d.x, d.y, d.z, d.r, 1, 0, 0, Math.min(1, d.life * 4) * 0.9,
        (d.vx - (d.x * d.vz) / d.z) * m, (d.vy - (d.y * d.vz) / d.z) * m);
    }
    order.sort((a, b) => b[2] - a[2]);
    if (!blood) for (const g of glass) {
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
    gl.uniform1f(u.uBlood, blood ? 1 : 0);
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
    gl.uniform1f(U.u.uChop, blood ? 0.10 : 0.16);
    gl.uniform1f(U.u.uCalm, S.spin);
    gl.uniform1f(U.u.uThick, blood ? 1 : 0);
    gl.uniform1f(U.u.uSwell, (1 - S.spin) * (blood ? 0.8 : 1));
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

    target(blood ? image : null, size.w, size.h);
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

    if (blood) {
      const D = programs.post;
      gl.disable(gl.BLEND);
      gl.bindVertexArray(emptyVao);
      target(null, size.w, size.h);
      gl.useProgram(D.p);
      gl.bindTexture(gl.TEXTURE_2D, dots);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, image);
      gl.uniform1i(D.u.uImage, 0);
      gl.uniform1i(D.u.uDots, 1);
      gl.uniform1f(D.u.uTime, S.time);
      gl.uniform1f(D.u.uFade, S.fade);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.bindVertexArray(null);
  }

  /* ---------- loop ---------- */

  // Lower the scene resolution when frames are late. It does not go back up
  // step by step: the picture would jump between two sizes forever.
  let slow = 0;
  let seen = 0;
  let mean = 16;
  let meanAtStart = 0;
  let adapting = true;
  let crawl = 0;
  function adapt(ms) {
    // Several frames a second: there is no GPU, a lower resolution will not help.
    crawl = ms > 200 ? crawl + 1 : 0;
    if (crawl >= 8) {
      adapting = false;
      onFail();
      return;
    }
    if (!adapting || ms > 1000) return;
    seen += 1;
    if (seen < 20) return; // first frames after a change are not typical
    mean += (ms - mean) * 0.06;
    slow += ((ms > 18.8 ? 1 : 0) - slow) * 0.06;
    if (slow < 0.45 || seen < 50) return;
    meanAtStart = meanAtStart || mean;
    if (quality < QUALITY.length - 1) {
      quality += 1;
    } else {
      adapting = false;
      if (mean > 40) {
        // Too slow even at the lowest resolution (no GPU): classic animation.
        onFail();
        return;
      }
      // Fewer pixels did not help, so the browser limits the frame rate
      // (low power mode). Full quality costs nothing then.
      if (mean > meanAtStart * 0.9) quality = 0;
    }
    slow = 0;
    seen = 0;
    resize();
  }

  function frame(now) {
    raf = 0;
    if (dead || !ready) return;
    const ms = last ? now - last : 16;
    last = now;
    step(Math.min(0.05, ms / 1000));
    adapt(ms);
    draw();
    schedule();
  }
  function schedule() {
    if (!raf && !dead && ready && !still && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function wake() {
    last = 0;
    seen = 0;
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
  ro.observe(blood ? canvas.parentElement : canvas);

  /* ---------- pointer: look around, splash, pull ---------- */

  const hand = { x: 0, y: 0, down: 0, a: 0, z: 0, hit: false };

  // Where the ray of a screen point meets the water (or the wall).
  function aim(e) {
    const r = canvas.getBoundingClientRect();
    const px = size.scale / (size.w / r.width);
    hand.x = (e.clientX - r.left - r.width / 2) / px;
    hand.y = -(e.clientY - r.top - r.height / 2) / px;
    const dx = hand.x / FOCAL - cam.x / DEPTH;
    const dy = hand.y / FOCAL - cam.y / DEPTH;
    let hit = false;
    let z = Z0 + 0.1;
    for (; z < DEPTH; z += 0.03) {
      const x = cam.x + dx * z;
      const y = cam.y + dy * z;
      const d = Math.hypot(x, y);
      if (d > 1) break;
      const a = Math.atan2(y, x);
      const q = water.at(a, z);
      if (q.h > 0.015 && d >= q.r) {
        hand.a = a;
        hand.z = z;
        hit = true;
        break;
      }
    }
    hand.hit = hit;
    return hit;
  }

  // Called from step(): the pull while the pointer is held.
  function holdPointer(dt) {
    if (!hand.down) return;
    hand.down += dt;
    if (hand.hit && hand.down > 0.22) water.poke(hand.a, hand.z, 0.34, -7 * dt);
  }

  function splash() {
    water.poke(hand.a, hand.z, 0.17, 2.6);
    const q = water.at(hand.a, hand.z);
    const c = Math.cos(hand.a);
    const s = Math.sin(hand.a);
    for (let i = 0; i < 26; i++) {
      const up = rnd(0.7, 2.1);
      const side = rnd(-0.9, 0.9);
      emitDrop(c * (q.r - 0.02), s * (q.r - 0.02), hand.z, -c * up - s * side, -s * up + c * side,
        rnd(-0.7, 0.7), 0.004 + 0.012 * Math.random() ** 2);
    }
  }

  const onMove = (e) => {
    const r = canvas.getBoundingClientRect();
    if (e.pointerType !== 'touch') {
      cam.tx = clamp((e.clientX - r.left) / r.width - 0.5, -0.5, 0.5) * 0.20;
      cam.ty = -clamp((e.clientY - r.top) / r.height - 0.5, -0.5, 0.5) * 0.12;
    }
    if (still) return;
    // Moving alone leaves the water in peace, it only moves a pull that is on.
    if (!hand.down) return;
    if (e.target === canvas) aim(e); else hand.down = 0;
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  const onDown = (e) => {
    if (still || e.button) return;
    aim(e);
    hand.down = 1e-3;
  };
  const onUp = () => { hand.down = 0; };
  canvas.addEventListener('pointerdown', onDown);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);

  const onClick = (e) => {
    if (still) return;
    aim(e);
    let popped = false;
    for (const b of bubbles) {
      const bx = ((b.x - cam.x) / b.z + cam.x / DEPTH) * FOCAL;
      const by = ((b.y - cam.y) / b.z + cam.y / DEPTH) * FOCAL;
      if (Math.hypot(bx - hand.x, by - hand.y) < (b.r * FOCAL) / b.z + 0.012) {
        startPop(b);
        popped = true;
      }
    }
    if (!popped && hand.hit) splash();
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
      S.lightTo = v && !blood ? 1 : 0;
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
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('click', onClick);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', start);
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    },
    // For measurements from the console and tests.
    debug: { S, size, gl, step, draw, bubbles, drops, glass, water, hand, get quality() { return quality; } },
  };
}
