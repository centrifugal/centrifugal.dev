// Water in a horizontal spinning drum: shallow water equations on the drum wall.
//
// The layer is described by the radius of its free surface rs(angle, z). Any
// state from a flat pool to a ring pinned to the wall is such a function while
// the drum is less than half full. The grid turns with the drum, so the lifters
// are just a fixed bed, and the ring of a full spin barely moves over the grid.
//
// Per unit of angle and z the amount of water is a = (bed^2 - rs^2) / 2.
// The absolute angular velocity w and the axial velocity v obey
//   r^2 dw/dt = (w^2 rs - g sin) d(rs)/d(angle) - g rs cos - friction
//       dv/dt = (w^2 rs - g sin) d(rs)/dz - friction
// A steady state of a fast drum is then the exact circle with its centre
// g / w^2 above the axis, and of a slow one a horizontal level.

export const NA = 160;
export const NZ = 24;
export const Z0 = 0.3;

const TAU = Math.PI * 2;
const DA = TAU / NA;
const THIN = 1e-5;

// Same shape as wallRadius() in the shader.
export function wallRadius(angle) {
  const p = TAU / 3;
  const a = Math.abs(((((angle + p / 2) % p) + p) % p) - p / 2);
  const t = Math.min(1, Math.max(0, (a - 0.045) / 0.125));
  return 1 - 0.17 * (1 - t * t * (3 - 2 * t));
}

// Radius of the surface from its square. Near the axis the root gets endlessly
// steep: a little water would move the surface a lot and the waves there would
// outrun any time step. A straight line continues it below RL.
const RL = 0.34;
const CREST = 0.42; // a crest closer to the axis than this breaks into drops
const POOL = 0.24;  // the same right above the lowest point, where the pool is
function level(q) {
  return q > RL * RL ? Math.sqrt(q) : Math.max(0.12, RL + (q - RL * RL) / (2 * RL));
}

export function createWater({ depth, gravity, fill, grip = 1.5, thickness = 1, shake = [0.055, 0.045, 0.03, 0.055, 0.045] }) {
  const DZ = (depth - Z0) / NZ;
  const n = NA * NZ;
  const bed = new Float32Array(NA);
  for (let i = 0; i < NA; i++) bed[i] = wallRadius((i + 0.5) * DA);
  const a = new Float32Array(n);
  const foam = new Float32Array(n);
  const wet = new Float32Array(n);
  const rs = new Float32Array(n);
  const w = new Float32Array(n);      // on the face between i and i + 1
  const v = new Float32Array(n);      // on the face between j and j + 1
  const w2 = new Float32Array(n);
  const v2 = new Float32Array(n);
  const fa = new Float32Array(n);
  const fz = new Float32Array(n);
  const falling = new Float32Array(n); // in the air, by the angle in space
  // For drawing, the water is two layers. The film is carried by the metal and
  // lives on its grid. The pool has a grid that goes with the water and passes
  // behind the metal at its edge, so nothing in it depends on the cells that
  // the turning metal moves through it.
  const out = new Float32Array(n * 4);  // film: depth, foam, 0, wet wall
  const pool = new Float32Array(n * 4); // pool: radius of the surface, foam
  const level0 = new Float32Array(n);   // the pool, still on the grid of the metal
  const flow = new Float32Array(n * 4); // angular and axial velocity
  const sin = new Float32Array(NA);
  const cos = new Float32Array(NA);
  const total = Math.PI * fill * NZ / DA;

  const self = {
    out, pool, flow, bed, mean: 0, lowest: 0.25, drum: 0, fallen: 0, onFall: null,
  };

  // Start from a level pool with the right amount of water.
  function reset(drum) {
    let lo = 0;
    let hi = 1;
    for (let it = 0; it < 24; it++) {
      const y = (lo + hi) / 2;
      let sum = 0;
      for (let i = 0; i < NA; i++) {
        const s = -Math.sin((i + 0.5) * DA + drum);
        const r = s > 0.01 ? Math.min(bed[i], y / s) : bed[i];
        a[i] = (bed[i] * bed[i] - r * r) / 2;
        sum += a[i];
      }
      if (sum * NZ > total) lo = y; else hi = y;
    }
    for (let j = 1; j < NZ; j++) a.copyWithin(j * NA, 0, NA);
    for (let k = 0; k < n; k++) foam[k] = 0.45 * a[k];
    self.drum = drum;
  }

  function substep(dt, omega, kick) {
    // Fast water is turbulent, and that evens it out.
    const calm = 1 + 1.1 * Math.abs(omega);
    const hold = grip * (0.45 + 0.55 * Math.min(1, Math.abs(omega) / 2.5));
    for (let j = 0, k = 0; j < NZ; j++) {
      for (let i = 0; i < NA; i++, k++) rs[k] = level(bed[i] * bed[i] - 2 * a[k]);
    }
    // Velocities.
    for (let j = 0; j < NZ; j++) {
      const row = j * NA;
      for (let i = 0; i < NA; i++) {
        const k = row + i;
        const i1 = i + 1 === NA ? 0 : i + 1;
        const i0 = i === 0 ? NA - 1 : i - 1;
        const k1 = row + i1;
        const b = Math.min(bed[i], bed[i1]);
        const l = Math.min(rs[k], b);
        const r = Math.min(rs[k1], b);
        const h = b - (l < r ? l : r);
        const s = (sin[i] + sin[i1]) / 2;
        const c = (cos[i] + cos[i1]) / 2;
        const wk = w[k];
        if (h < 0.0015) {
          w2[k] = omega;
        } else {
          const rm = (l + r) / 2;
          let push = wk * wk * rm - gravity * s;
          if (push < 0.2) push = 0.2;
          const arm = (b + rm) / 2;
          const force = (push * (r - l) / DA - gravity * rm * c - shakeX * rm * s) / (arm * arm);
          const rel = wk - omega;
          const dw = rel > 0 ? wk - w[row + i0] : w[k1] - wk;
          const up = j + 1 < NZ ? w[k + NA] : wk;
          const dn = j > 0 ? w[k - NA] : wk;
          const av = (v[k] + (j > 0 ? v[k - NA] : 0)) / 2;
          const dz = av > 0 ? wk - dn : up - wk;
          const visc = thickness * (calm * (w[k1] + w[row + i0] - 2 * wk) + calm * (up + dn - 2 * wk));
          // A thin film sticks to the wall.
          // The wall drags the layer next to it. Deep water slips over that layer,
          // so the drum carries up a sheet and not the whole pool.
          const drag = (hold * (1 + 0.35 * Math.abs(rel))) / (0.45 + 2.6 * h) + 0.05 / (h + 0.002);
          const x = wk + dt * (force - (rel * dw) / DA - (av * dz) / DZ + visc + drag * omega);
          const q = x / (1 + dt * drag);
          w2[k] = q > 9 ? 9 : q < -7 ? -7 : q;
        }
        if (j + 1 < NZ) {
          const ku = k + NA;
          const bi = bed[i];
          const hz = bi - Math.min(rs[k], rs[ku]);
          if (hz < 0.0015) v2[k] = 0;
          else {
            const wm = (wk + w[ku]) / 2;
            let push = wm * wm * rs[k] - gravity * sin[i];
            if (push < 0.2) push = 0.2;
            const rel = wm - omega;
            const dvx = rel > 0 ? v[k] - v[row + i0] : v[row + i1] - v[k];
            const visc = thickness * 1.2 * (v[row + i0] + v[row + i1] - 2 * v[k]);
            const drag = (0.16 * hold) / (0.45 + 2.6 * hz) + 0.05 / (hz + 0.002);
            // Lifters do not push evenly along the drum.
            const stir = (1 - bed[i]) * kick[j] * rel;
            const x = v[k] + dt * (push * (rs[ku] - rs[k]) / DZ - (rel * dvx) / DA + visc + stir + shakeZ);
            const q = x / (1 + dt * drag);
            v2[k] = q > 4 ? 4 : q < -4 ? -4 : q;
          }
        } else v2[k] = 0;
      }
    }
    w.set(w2);
    v.set(v2);

    // Fluxes, upwind, never more than a cell holds.
    const ca = dt / DA;
    const cz = dt / DZ;
    for (let j = 0; j < NZ; j++) {
      const row = j * NA;
      for (let i = 0; i < NA; i++) {
        const k = row + i;
        const i1 = i + 1 === NA ? 0 : i + 1;
        const rel = (w[k] - omega) * ca;
        const from = rel > 0 ? k : row + i1;
        const b = Math.min(bed[i], bed[i1]);
        const m = Math.max(0, (b * b - rs[from] * rs[from]) / 2);
        const lim = a[from] * 0.24;
        // Steep waves break: water slides down the front, the more the
        // steeper it is. This also keeps the grid free of sawtooth.
        const sl = Math.min(rs[row + i1], b) - Math.min(rs[k], b);
        const steep = Math.abs(sl) / DA;
        let nu = 0.012 + 0.10 * Math.max(0, steep - 0.5) + 0.5 * Math.max(0, 0.36 - Math.min(rs[k], rs[row + i1]));
        // Explicit diffusion is stable only below this, deep water needs less.
        const top = 0.2 * (DA * DA / dt) * Math.min(rs[k], rs[row + i1]);
        if (nu > top) nu = top;
        let f = rel * m + (nu * sl * ca) / DA;
        if (f > lim) f = lim; else if (f < -lim) f = -lim;
        fa[k] = f;
        if (j + 1 < NZ) {
          const fromz = v[k] > 0 ? k : k + NA;
          const limz = a[fromz] * 0.24;
          const sz = Math.min(rs[k + NA], bed[i]) - Math.min(rs[k], bed[i]);
          const nz = Math.min(0.2 * (DZ * DZ / dt) * Math.min(rs[k], rs[k + NA]), 0.012 + 0.10 * Math.max(0, Math.abs(sz) / DZ - 0.5));
          let g = v[k] * cz * a[fromz] + (nz * sz * cz) / DZ;
          if (g > limz) g = limz; else if (g < -limz) g = -limz;
          fz[k] = g;
        } else fz[k] = 0;
      }
    }
    // Foam goes with the water.
    for (let k = 0; k < n; k++) w2[k] = foam[k] / (a[k] + THIN);
    for (let j = 0; j < NZ; j++) {
      const row = j * NA;
      for (let i = 0; i < NA; i++) {
        const k = row + i;
        const km = row + (i === 0 ? NA - 1 : i - 1);
        const kp = row + (i + 1 === NA ? 0 : i + 1);
        const inA = fa[km];
        const outA = fa[k];
        const inZ = j > 0 ? fz[k - NA] : 0;
        const outZ = fz[k];
        a[k] = Math.max(0, a[k] + inA - outA + inZ - outZ);
        foam[k] = Math.max(0, foam[k]
          + inA * w2[inA > 0 ? km : k] - outA * w2[outA > 0 ? k : kp]
          + (j > 0 ? inZ * w2[inZ > 0 ? k - NA : k] : 0)
          - (j + 1 < NZ ? outZ * w2[outZ > 0 ? k : k + NA] : 0));
      }
    }
  }

  // The machine shakes, and the pool never rests. Two close periods make the
  // waves grow and calm down again.
  let shakeX = 0;
  let shakeZ = 0;
  const kick = new Float32Array(NZ);
  const col = (x) => ((x % NA) + NA) % NA;

  // Water that the spin no longer holds at the top comes off and falls.
  function rain(dt, omega) {
    let fallen = 0;
    const shift = self.drum / DA;
    for (let j = 0; j < NZ; j++) {
      for (let i = 0; i < NA; i++) {
        const k = j * NA + i;
        if (sin[i] > 0.1 && a[k] > 0.007) {
          const hold = w[k] * w[k] * rs[k] - gravity * sin[i];
          if (hold < 0) {
            const d = (a[k] - 0.006) * Math.min(0.5, dt * 3.2 * (-hold / gravity + 0.1));
            a[k] -= d;
            foam[k] *= 1 - d / (a[k] + d);
            // It lands at the same x, that is at the opposite angle.
            const land = col(Math.round(-(i + 0.5 + shift) - 0.5));
            falling[j * NA + land] += d;
            fallen += d;
            if (self.onFall && Math.random() < d * 90) self.onFall((i + 2.5 * Math.random() - 0.75) * DA + self.drum, Z0 + (j + Math.random()) * DZ, rs[k], w[k]);
          }
        }
      }
    }
    // A crest that is thrown up towards the axis is too thin to hold together:
    // its top breaks into drops, which come down around the same place.
    for (let k = 0; k < n; k++) {
      if (rs[k] >= CREST) continue;
      const i = k % NA;
      const edge = CREST + (POOL - CREST) * Math.min(1, Math.max(0, (-sin[i] - 0.5) * 3));
      const top = a[k] - (bed[i] * bed[i] - edge * edge) / 2;
      if (top <= 0) continue;
      const d = top * Math.min(0.5, dt * 14);
      a[k] -= d;
      foam[k] *= 1 - d / (a[k] + d);
      const at = sin[i] > 0 ? -(i + 0.5 + shift) - 0.5 : i + shift;
      const land = col(Math.round(at + (Math.random() - 0.5) * 24));
      falling[k - i + land] += d;
      fallen += d;
      if (self.onFall && Math.random() < d * 60) self.onFall((i + Math.random()) * DA + self.drum, Z0 + ((k - i) / NA + Math.random()) * DZ, rs[k], w[k]);
    }
    const part = 1 - Math.exp(-dt / 0.4);
    for (let j = 0; j < NZ; j++) {
      for (let c = 0; c < NA; c++) {
        const q = falling[j * NA + c];
        if (q < 1e-7) continue;
        const d = q * part;
        falling[j * NA + c] -= d;
        const k = j * NA + col(Math.round(c - shift));
        a[k] += d;
        foam[k] += d * 2.5;
      }
    }
    self.fallen = fallen;
  }

  // In dry cells the surface goes on behind the metal, in line with the water
  // next to them. The water line is then where the two cross, anywhere between
  // cells. Without this it would jump from cell to cell as the grid turns.
  const REACH = 5;
  function behind(row, i, h) {
    const t = Math.min(1, Math.max(0, (h - 0.004) / 0.04));
    const thin = 1 - t * t * (3 - 2 * t);
    if (thin <= 0) return 0;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    let q0 = 0;
    let q1 = 0;
    for (let d = -REACH; d <= REACH; d++) {
      const c = col(i + d);
      const r = Math.sqrt(Math.max(0.01, bed[c] * bed[c] - 2 * a[row + c]));
      const e = Math.min(1, Math.max(0, (bed[c] - r - 0.012) / 0.06));
      const g = e * e * (3 - 2 * e) * (1 - Math.abs(d) / (REACH + 1)) ** 2;
      s0 += g; s1 += g * d; s2 += g * d * d; q0 += g * r; q1 += g * d * r;
    }
    const far = 0.10;
    if (s0 < 1e-4) return thin * far;
    // A straight line through the water nearby, weighted by its depth.
    const det = s0 * s2 - s1 * s1 + 0.02 * s0;
    const slope = (s0 * q1 - s1 * q0) / det;
    const at = (q0 - slope * s1) / s0;
    const up = Math.min(far, Math.max(0, at - (bed[i] - h)));
    const sure = Math.min(1, s0 / 0.05);
    return thin * (up * sure + far * (1 - sure));
  }

  let clock = 0;
  self.step = (dt, omega, drumEnd) => {
    if (dt <= 0) return;
    clock += dt;
    for (let j = 0; j < NZ; j++) {
      kick[j] = 9 * Math.sin(j * 0.9 + clock * 0.7) + 7 * Math.sin(j * 0.47 - clock * 1.1 + 2);
    }
    const rest = 1 / (1 + omega * omega * 0.25);
    shakeX = gravity * rest * (shake[0] * Math.sin(clock * 2.15) + shake[1] * Math.sin(clock * 1.72 + 1) + shake[2] * Math.sin(clock * 3.9));
    shakeZ = gravity * rest * (shake[3] * Math.sin(clock * 2.45 + 2) + shake[4] * Math.sin(clock * 1.93));
    const steps = Math.max(1, Math.ceil(dt / 0.0034));
    const h = dt / steps;
    for (let s = 1; s <= steps; s++) {
      const d = drumEnd - omega * (dt - h * s);
      for (let i = 0; i < NA; i++) {
        sin[i] = Math.sin((i + 0.5) * DA + d);
        cos[i] = Math.cos((i + 0.5) * DA + d);
      }
      substep(h, omega, kick);
    }
    self.drum = drumEnd;
    rain(dt, omega);

    // Totals, foam sources, output for the shader.
    let sum = 0;
    let mom = 0;
    for (let k = 0; k < n; k++) sum += a[k] + falling[k];
    const fix = 1 + (total / sum - 1) * 0.05;
    const fade = Math.exp(-dt * 0.22);
    const dry = Math.exp(-dt * 0.35);
    let mass = 0;
    for (let j = 0; j < NZ; j++) {
      const row = j * NA;
      for (let i = 0; i < NA; i++) {
        const k = row + i;
        a[k] *= fix;
        const r = level(bed[i] * bed[i] - 2 * a[k]);
        rs[k] = r;
        const h = bed[i] - r;
        mass += a[k];
        mom += a[k] * w[k];
        const km = row + (i === 0 ? NA - 1 : i - 1);
        // Breaking waves and water that is squeezed together make foam.
        const squeeze = Math.max(0, Math.abs(w[km] - w[k]) / DA - 2.2)
          + 0.6 * Math.max(0, Math.abs(v[k] - (j > 0 ? v[k - NA] : 0)) / DZ - 1.2);
        foam[k] = Math.min(a[k], foam[k] * (foam[k] > 0.55 * a[k] ? fade * (1 - dt * 1.2) : fade) + a[k] * dt * Math.min(3, squeeze * 0.28) / (1 + 0.35 * Math.abs(omega)));
        wet[k] = Math.max(wet[k] * dry, Math.min(1, h * 70));
        const o = k * 4;
        const vis = r + behind(row, i, h);
        level0[k] = vis;
        const soft = 1 - Math.exp(-dt / 0.07);
        out[o] += (Math.min(h, 0.07) - out[o]) * soft;
        out[o + 1] += ((a[k] > 1e-4 ? foam[k] / a[k] : 0) - out[o + 1]) * soft;
        flow[o] = w[k];
        flow[o + 1] = v[k];
        out[o + 3] = wet[k];
      }
    }
    self.mean = mom / Math.max(mass, 1e-3);
  };

  // Bring the pool up to date. `frame` is the angle of the grid that goes with
  // the water. The short delay hides the steps of the cells under it.
  let fresh = true;
  self.settle = (dt, frame) => {
    const soft = fresh ? 1 : 1 - Math.exp(-dt / 0.07);
    fresh = false;
    const shift = (frame - self.drum) / DA;
    const s0 = Math.floor(shift);
    const f = shift - s0;
    // Catmull-Rom: linear steps would blur the surface more at some moments.
    const w0 = ((2 - f) * f - 1) * f / 2;
    const w1 = ((3 * f - 5) * f * f + 2) / 2;
    const w2c = ((4 - 3 * f) * f + 1) * f / 2;
    const w3 = (f - 1) * f * f / 2;
    let low = 1;
    for (let i = 0; i < NA; i++) {
      const c0 = col(i + s0 - 1);
      const c1 = col(i + s0);
      const c2 = col(i + s0 + 1);
      const c3 = col(i + s0 + 2);
      for (let j = 0; j < NZ; j++) {
        const m = j * NA;
        const o = (m + i) * 4;
        const r = level0[m + c0] * w0 + level0[m + c1] * w1 + level0[m + c2] * w2c + level0[m + c3] * w3;
        pool[o] += (r - pool[o]) * soft;
        const q = out[(m + c1) * 4 + 1] * (1 - f) + out[(m + c2) * 4 + 1] * f;
        pool[o + 1] += (q - pool[o + 1]) * soft;
        if (pool[o] < low) low = pool[o];
      }
    }
    self.lowest = low;
  };

  // Surface radius, water speed along the angle and the axis at a point in space.
  const probe = { r: 1, h: 0, w: 0, v: 0 };
  self.at = (angle, z) => {
    const x = (angle - self.drum) / DA - 0.5;
    const i = Math.floor(x);
    const f = x - i;
    const y = Math.min(NZ - 1.001, Math.max(0, (z - Z0) / DZ - 0.5));
    const j = Math.floor(y);
    const g = y - j;
    const k0 = col(i) + j * NA;
    const k1 = col(i + 1) + j * NA;
    const mix = (q) => (q[k0] * (1 - f) + q[k1] * f) * (1 - g) + (q[k0 + NA] * (1 - f) + q[k1 + NA] * f) * g;
    probe.r = mix(rs);
    probe.h = bed[col(i)] * (1 - f) + bed[col(i + 1)] * f - probe.r;
    probe.w = mix(w);
    probe.v = mix(v);
    return probe;
  };

  // Push water away from a point (amount > 0) or pull it in (amount < 0).
  self.poke = (angle, z, size, amount) => {
    const r = Math.max(0.25, self.at(angle, z).r);
    for (let j = 0; j < NZ; j++) {
      const y = Z0 + (j + 0.5) * DZ - z;
      if (Math.abs(y) > size * 2.5) continue;
      for (let i = 0; i < NA; i++) {
        let q = ((i + 0.5) * DA + self.drum - angle) % TAU;
        if (q > Math.PI) q -= TAU; else if (q < -Math.PI) q += TAU;
        const x = q * r;
        const d2 = (x * x + y * y) / (size * size);
        if (d2 > 6) continue;
        const e = Math.exp(-d2);
        const k = j * NA + i;
        w[k] += (e * amount * x) / size / r;
        v[k] += (e * amount * y) / size;
        if (amount > 0.5) foam[k] += a[k] * e * 0.4;
      }
    }
  };

  reset(0);
  self.reset = reset;
  self.raw = { a, w, v, rs };
  return self;
}
