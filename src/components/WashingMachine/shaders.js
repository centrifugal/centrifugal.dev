// GLSL for the "real" hero (?theme=real): the inside of a washing machine drum.
//
// Space: the drum is a cylinder of radius 1 around the z axis. The camera sits
// near the axis at z = 0 and looks at the back plate at z = DEPTH. The logo is
// the raised rotor on that plate. The water comes from water.js as a texture with
// the radius of its surface over (angle on the drum, z).

import { Z0 } from './water';

export const DEPTH = 2.5;
// Radius of the back plate on screen, in units of the view scale.
export const PLATE = 0.47;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
`;

export const FULLSCREEN_VS = `${HEAD}
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// Tileable noise, baked once at start so the scene needs no procedural noise.
// R: fbm, G: large foam cells, B: small foam cells, A: ridged noise (caustics).
export const NOISE_FS = `${HEAD}
uniform float uSize;
out vec4 o;
vec2 h2(vec2 p, float per) {
  p = mod(p, per);
  vec3 a = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973) + per * 0.013);
  a += dot(a, a.yzx + 33.33);
  return fract((a.xx + a.yz) * a.zy);
}
float vnoise(vec2 x, float per) {
  vec2 i = floor(x), f = fract(x);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(h2(i, per).x, h2(i + vec2(1, 0), per).x, f.x),
             mix(h2(i + vec2(0, 1), per).x, h2(i + vec2(1, 1), per).x, f.x), f.y);
}
float fbm(vec2 u, float per) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 6; i++) { s += a * vnoise(u * per, per); per *= 2.0; a *= 0.5; }
  return s;
}
// Height of a pile of half-spheres of different sizes.
float cells(vec2 u, float per) {
  vec2 x = u * per, i = floor(x), f = fract(x);
  float best = 0.0;
  for (int b = -1; b <= 1; b++) for (int a = -1; a <= 1; a++) {
    vec2 g = vec2(a, b);
    vec2 r = h2(i + g, per);
    float rad = 0.55 + 0.4 * r.x;
    float d = length(g + 0.15 + r * 0.7 - f) / rad;
    best = max(best, sqrt(max(0.0, 1.0 - d * d)) * rad);
  }
  return best;
}
void main() {
  vec2 u = gl_FragCoord.xy / uSize;
  float r1 = 1.0 - abs(2.0 * fbm(u + 0.37, 6.0) - 1.0);
  o = vec4(fbm(u, 4.0), cells(u, 22.0), cells(u + 0.5, 56.0), r1);
}`;

// Slopes of the noise, so that the scene reads a ripple with one fetch and mip
// levels average slopes, not heights. RG: fbm, BA: foam cells.
export const SLOPE_FS = `${HEAD}
uniform sampler2D uNoise;
uniform float uSize;
out vec4 o;
void main() {
  vec2 u = gl_FragCoord.xy / uSize;
  vec2 e = vec2(1.5 / uSize, 0.0);
  vec4 dx = (texture(uNoise, u + e.xy) - texture(uNoise, u - e.xy)) * (uSize / 3.0);
  vec4 dy = (texture(uNoise, u + e.yx) - texture(uNoise, u - e.yx)) * (uSize / 3.0);
  o = vec4(dx.r, dy.r, dx.g, dy.g);
}`;

// The coarse grid of the simulation to a smooth surface with its slopes.
// R: radius, G: slope along the angle, B: slope along z, A: foam.
export const SURFACE_FS = `${HEAD}
uniform sampler2D uSim;      // film on the metal, see water.js
uniform sampler2D uPool;     // pool, in the frame of the water
uniform sampler2D uNoise;
uniform vec2 uSize;
uniform float uDrum;
uniform float uFrame;     // angle of the frame that goes with the water
uniform float uTime;
uniform float uChop;
uniform float uSwell;
uniform float uThick;     // 1 for blood: no film, a thick round edge
uniform float uCalm;      // 1 in full spin: the edge is pulled smooth
out vec4 o;
const float TAU = 6.2831853;
const float Z0 = ${Z0.toFixed(3)};
const float ZL = ${(DEPTH - Z0).toFixed(3)};
// Cubic B-spline from four linear fetches.
vec4 bspline(sampler2D tex, vec2 uv) {
  vec2 n = vec2(textureSize(tex, 0));
  vec2 x = uv * n - 0.5, i = floor(x), f = x - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 w2 = 1.0 - w0 - w1 - w3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 a = (i - 0.5 + w1 / g0) / n, b = (i + 1.5 + w3 / g1) / n;
  return g0.y * (g0.x * texture(tex, a) + g1.x * texture(tex, vec2(b.x, a.y)))
       + g1.y * (g0.x * texture(tex, vec2(a.x, b.y)) + g1.x * texture(tex, b));
}
// Radius of the surface and foam.
vec2 height(vec2 uv) {
  float lab = uv.x * TAU + uDrum;
  float rib = abs(mod(uv.x * TAU + TAU / 6.0, TAU / 3.0) - TAU / 6.0);
  float metal = 1.0 - 0.17 * (1.0 - smoothstep(0.045, 0.17, rib));
  vec4 pool = bspline(uPool, vec2((lab - uFrame) / TAU, uv.y));
  vec4 film = bspline(uSim, uv);

  // Waves smaller than the grid, carried by the water.
  float a = lab - uFrame;
  vec3 p = vec3(vec2(cos(a), sin(a)) * min(pool.r, 1.0), Z0 + uv.y * ZL);
  vec2 d = vec2(0.021, 0.013) * uTime;
  vec2 wt = vec2(p.y * p.y, p.x * p.x) / max(dot(p.xy, p.xy), 1e-3);
  float n = wt.x * texture(uNoise, p.xz * 0.34 + d).r + wt.y * texture(uNoise, p.yz * 0.34 - d).r - 0.47;
  float edge = wt.x * texture(uNoise, p.xz * 0.75 + d * 1.5).r + wt.y * texture(uNoise, p.yz * 0.75 - d * 1.5).r - 0.47;
  // Travelling waves on the pool. Long ones run faster, as in real water.
  vec2 s = vec2(cos(lab) * pool.r, p.z);
  float sw = 0.0100 * sin(dot(s, vec2(4.6, 2.1)) - 5.0 * uTime)
           + 0.0085 * sin(dot(s, vec2(-3.4, 5.9)) - 5.8 * uTime + 1.7)
           + 0.0065 * sin(dot(s, vec2(8.1, -5.2)) - 6.9 * uTime + 0.6)
           + 0.0050 * sin(dot(s, vec2(-9.6, -7.9)) - 7.9 * uTime + 4.1)
           + 0.0035 * sin(dot(s, vec2(3.0, 16.5)) - 9.1 * uTime + 2.9);
  sw *= uSwell * clamp(-sin(lab) * 1.6, 0.0, 1.0);
  // The same waves reach the metal, smaller: they lap against it.
  float deep = mix(0.35, 1.0, smoothstep(0.0, 0.25, metal - pool.r));
  float top = pool.r - (n * uChop + sw) * deep;

  // The film on the metal, torn into runs where it gets thin.
  float runs = texture(uNoise, vec2(p.z * 0.9, uv.x * 3.0)).r - 0.47;
  float skin = metal + 0.010 + 0.035 * uThick - film.r * (1.0 + 0.5 * runs) + 0.012 * runs * smoothstep(0.05, 0.0, film.r);

  // Where the two meet, the water bends up the metal: a meniscus.
  float k = mix(0.055, 0.075, uThick) * (1.0 + mix(0.9, 0.35, uThick) * edge) * (1.0 - 0.4 * uCalm);
  float m = max(k - abs(top - skin), 0.0) / k;
  float r = min(top, skin) - 0.25 * m * m * k;
  return vec2(r, mix(film.g, pool.g, smoothstep(-0.03, 0.03, skin - top)));
}
void main() {
  vec2 uv = gl_FragCoord.xy / uSize;
  vec2 e = vec2(1.0 / uSize.x, 1.0 / uSize.y);
  vec2 h = height(uv);
  float da = height(uv + vec2(e.x, 0.0)).x - height(uv - vec2(e.x, 0.0)).x;
  float dz = height(uv + vec2(0.0, e.y)).x - height(uv - vec2(0.0, e.y)).x;
  o = vec4(h.x, da / (2.0 * e.x * TAU), dz / (2.0 * e.y * ZL), h.y);
}`;

export const SCENE_FS = `${HEAD}
uniform vec2 uRes;
uniform float uScale;     // pixels in one view unit
uniform float uTime;
uniform float uLight;     // 0 dark theme, 1 light theme
uniform vec2 uCam;
uniform float uDrum;      // drum angle
uniform float uInner;     // inner logo ring angle
uniform float uBlur;      // drum rotation during one exposure, radians
uniform float uInnerBlur;
uniform float uSpin;      // 0 wash, 1 full spin
uniform float uFrame;     // angle of the frame that goes with the water
uniform float uFlow;      // mean angular velocity of the water
uniform float uLowest;    // smallest radius of the water surface
uniform float uBlood;     // 1: ?theme=blood
uniform sampler2D uSim;
uniform sampler2D uSurface;
uniform sampler2D uCurrent; // angular and axial velocity of the water
uniform sampler2D uSlope;
uniform sampler2D uNoise;
out vec4 outColor;

const float PI = 3.14159265;
const float DEPTH = ${DEPTH.toFixed(3)};
const float PLATE = ${PLATE.toFixed(3)};
const float FOCAL = PLATE * DEPTH;
const float HOLES = 90.0;
const float Z0 = ${Z0.toFixed(3)};
const float ZL = ${(DEPTH - Z0).toFixed(3)};

float gPx;                // size of one pixel at distance 1

mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float sq(float x) { return x * x; }

/* ---------- drum wall ---------- */

// Three lifters: the ribs that throw laundry (and water) up.
float lifter(float th) {
  float a = abs(mod(th + PI / 3.0, 2.0 * PI / 3.0) - PI / 3.0);
  return 1.0 - smoothstep(0.045, 0.17, a);
}
float wallRadius(float th) { return 1.0 - 0.17 * lifter(th); }

// Light that stays still in space while the drum turns through it.
float studio(float th) {
  float a = pow(0.5 + 0.5 * cos(th - 2.15), 9.0);
  float b = pow(0.5 + 0.5 * cos(th - 0.75), 22.0);
  float c = pow(0.5 + 0.5 * cos(th + 2.5), 14.0);
  float d = pow(0.5 + 0.5 * cos(th + 0.55), 26.0);
  return a + 0.75 * b + 0.4 * c + 0.5 * d;
}

vec3 coral() { return vec3(1.0, 0.115, 0.075); }

vec3 shadeWall(vec3 p, vec3 rd, float dist) {
  float thW = atan(p.y, p.x);
  float th = thW - uDrum;
  float lf = lifter(th);
  float dl = (lifter(th + 0.01) - lifter(th - 0.01)) * 50.0 * 0.17;
  vec2 er = vec2(cos(thW), sin(thW));
  vec2 et = vec2(-er.y, er.x);
  vec3 n = normalize(vec3(-er - et * dl, 0.0));

  // Pixel footprint on the wall, along the rotation and along the axis.
  float fw = gPx * dist;
  float fz = fw / max(0.06, abs(dot(rd, n)));
  float cell = 2.0 * PI / HOLES;
  float rowH = cell * 0.866;

  float row = floor(p.z / rowH);
  vec2 h;
  h.x = th / cell + 0.5 * mod(row, 2.0);
  h.x = (fract(h.x) - 0.5) * cell;
  h.y = (fract(p.z / rowH) - 0.5) * rowH;
  float R = cell * 0.25;
  float d = length(h);
  float aa = 0.5 * (fw + min(fz, rowH));
  float hole = smoothstep(R + aa, R - aa, d);
  // Exact average of a hole along its path: this is the motion streak.
  float streak = 2.0 * sqrt(max(0.0, R * R - h.y * h.y)) / cell;
  float mb = clamp((uBlur + fw) / cell * 1.6 - 0.25, 0.0, 1.0);
  hole = mix(hole, streak, mb);
  float far = clamp(fz / rowH * 1.5 - 0.4, 0.0, 1.0);
  hole = mix(hole, PI * R * R / (cell * rowH), far);
  // No holes on the slopes of a lifter and on two plain bands.
  float band = smoothstep(0.012, 0.03, abs(mod(p.z + 0.35, 0.8) - 0.4) - 0.05);
  float keep = (1.0 - smoothstep(0.02, 0.3, lf) * (1.0 - smoothstep(0.96, 1.0, lf))) * band;
  hole *= keep;

  // Pressed rim of each hole.
  float rim = smoothstep(R * 1.75, R * 1.1, d) * smoothstep(R * 0.75, R * 1.05, d);
  rim *= (1.0 - mb) * (1.0 - far) * keep;
  vec2 hd = h / max(d, 1e-4);
  vec3 nn = normalize(n + rim * 0.9 * (vec3(et, 0.0) * hd.x + vec3(0, 0, 1) * hd.y));

  // Rolled groove next to the plain bands.
  float gr = abs(abs(mod(p.z + 0.35, 0.8) - 0.4) - 0.045);
  float groove = smoothstep(0.014, 0.0, gr) * (1.0 - clamp(fz * 20.0, 0.0, 1.0));

  vec3 refl = reflect(rd, nn);
  float brushed = texture(uNoise, vec2(p.z * 9.0, th * 0.35)).r - 0.47;
  brushed *= (1.0 - far);
  float li = studio(atan(nn.y, nn.x) + PI + brushed * 0.35);
  float door = smoothstep(0.15, -0.9, refl.z);
  float depth = p.z / DEPTH;
  float fall = mix(mix(1.1, 0.34, smoothstep(0.0, 1.0, depth)), mix(1.05, 0.8, depth), uLight);

  vec3 steel = mix(vec3(0.30, 0.36, 0.44), vec3(0.78, 0.83, 0.88), uLight);
  float amb = mix(0.022, 0.50, uLight);
  float key = mix(0.30, 0.55, uLight);
  vec3 c = steel * (amb + key * li + mix(0.025, 0.10, uLight) * door + rim * (0.03 + 0.5 * li) * mix(0.55, 1.0, uLight) + brushed * mix(0.04, 0.10, uLight)) * fall;
  c *= 1.0 - groove * 0.55;
  c *= 1.0 - 0.35 * smoothstep(0.0, 0.5, lf) * (1.0 - smoothstep(0.5, 1.0, lf));

  // Metal that was under water a moment ago is darker and shines.
  float wet = texture(uSim, vec2(th / (2.0 * PI), (p.z - Z0) / ZL)).a * (1.0 - uBlood);
  float runs = smoothstep(0.35, 0.65, texture(uNoise, vec2(p.z * 1.7, th * 0.10)).r + 0.25 * (wet - 0.5));
  wet *= mix(0.45, 1.0, runs);
  c *= 1.0 - wet * mix(0.30, 0.16, uLight);
  c += vec3(0.75, 0.88, 1.0) * wet * pow(li, 3.0) * mix(0.045, 0.10, uLight) * fall;

  // Behind the holes: the dark gap between the drum and the tub.
  vec3 gap = mix(vec3(0.004, 0.006, 0.010), vec3(0.20, 0.24, 0.29), uLight);
  c = mix(c, gap, hole * mix(0.94, 0.72, uLight));

  if (uBlood > 0.5) {
    // Two inks: the drum has to be told by its holes and ribs alone, and red
    // is only for the blood and the logo.
    float up = max(0.0, dot(n, normalize(vec3(-0.35, 0.94, 0.0))));
    float l = (0.050 + 0.20 * li + 0.10 * up * up) * mix(1.15, 0.55, depth);
    l *= 1.0 - 0.75 * smoothstep(0.05, 0.5, lf) * (1.0 - smoothstep(0.5, 0.95, lf)) * step(dl, 0.0);
    l += 0.13 * smoothstep(0.90, 1.0, lf) * (1.0 - far);
    l = l * (1.0 - hole) * (1.0 - 0.7 * groove) + rim * (0.07 + 0.22 * li);
    return vec3(l * mix(0.25, 1.0, smoothstep(0.0, 0.16, DEPTH - p.z)));
  }

  // Glow of the red rotor on the metal around it.
  float g = exp(-(DEPTH - p.z) * 2.6);
  c += coral() * steel * g * mix(0.26, 0.05, uLight) * (1.0 - hole);
  // Contact shadow where the wall meets the plate.
  c *= mix(0.35, 1.0, smoothstep(0.0, 0.22, DEPTH - p.z));
  return c;
}

/* ---------- back plate and logo ---------- */

// Shapes follow static/img/logo.svg, scaled to an outer radius of 0.8.
float sdOuter(vec2 p) {
  float r = length(p);
  return max(max(r - 0.8, 0.576 - r), 0.056 - min(abs(p.x), abs(p.y)));
}
float sdInner(vec2 p) {
  float r = length(p);
  float d = max(max(r - 0.512, 0.32 - r), 0.036 - min(abs(p.x), abs(p.y)));
  return max(d, min(p.x, p.y) + 0.036);   // three segments of four
}
const float H_OUT = 0.10;
const float H_IN = 0.15;

vec3 metalDisc(float ang, float r, float power) {
  // Spun metal shows light as wedges that do not turn with the disc.
  float w = pow(abs(cos(ang - 2.05)), power) + 0.55 * pow(abs(cos(ang - 0.7)), power * 1.7);
  return vec3(w);
}

vec3 shadePlate(vec3 ro, vec3 rd, float tPlate, bool full) {
  vec3 p = ro + rd * tPlate;
  float fw = gPx * tPlate * 1.2;
  mat2 mo = rot(-uDrum), mi = rot(-uInner);

  // Walk from the top face of the rotor to the plate to find its sides.
  float hit = 0.0;        // 1 outer, 2 inner
  float side = 0.0;
  vec3 hp = p;
  float cover = 0.0;
  if (full) {
    const int N = 9;
    for (int i = 0; i <= N; i++) {
      float h = H_IN * (1.0 - float(i) / float(N));
      float t = (DEPTH - h - ro.z) / rd.z;
      vec2 q = ro.xy + rd.xy * t;
      if (sdInner(mi * q) < 0.0) { hit = 2.0; side = float(i); hp = vec3(q, DEPTH - h); break; }
      if (h <= H_OUT + 1e-3 && sdOuter(mo * q) < 0.0) {
        hit = 1.0; side = h < H_OUT - H_IN / float(N) ? 1.0 : 0.0; hp = vec3(q, DEPTH - h); break;
      }
    }
  } else {
    if (sdInner(mi * p.xy) < 0.0) hit = 2.0;
    else if (sdOuter(mo * p.xy) < 0.0) hit = 1.0;
  }

  float r = length(p.xy);
  float ang = atan(p.y, p.x);

  // The plate itself.
  vec3 steel = mix(vec3(0.20, 0.225, 0.265), vec3(0.78, 0.82, 0.86), uLight);
  float ringTex = texture(uNoise, vec2(r * 5.0, 0.37)).r - 0.47;
  vec3 c = steel * (mix(0.035, 0.60, uLight) + mix(0.20, 0.36, uLight) * metalDisc(ang, r, 10.0) + ringTex * mix(0.06, 0.16, uLight));
  // Ring of drain holes at the edge.
  vec2 pl = mo * p.xy;
  float a2 = atan(pl.y, pl.x);
  float ca = 2.0 * PI / 48.0;
  vec2 hh = vec2((fract(a2 / ca) - 0.5) * ca * 0.9, r - 0.9);
  float dh = length(hh) - 0.026;
  float drain = mix(smoothstep(fw, -fw, dh),
                    2.0 * sqrt(max(0.0, 0.026 * 0.026 - hh.y * hh.y)) / (ca * 0.9),
                    clamp(uBlur / ca * 1.5 - 0.2, 0.0, 1.0));
  c = mix(c, mix(vec3(0.005), vec3(0.25, 0.28, 0.32), uLight), drain * 0.9);

  float si = sdInner(mi * p.xy), so = sdOuter(mo * p.xy);
  // Shadow of the rotor and its red glow on the plate.
  float ao = smoothstep(0.0, 0.09, min(si, so));
  c *= mix(mix(0.35, 0.72, uLight), 1.0, ao);
  c += coral() * mix(0.10, 0.05, uLight) * exp(-max(si, 0.0) * 17.0);
  c *= mix(0.45, 1.0, smoothstep(1.0, 0.93, r));

  if (hit > 0.5) {
    bool inner = hit > 1.5;
    vec2 q = inner ? mi * hp.xy : mo * hp.xy;
    mat2 back = inner ? rot(uInner) : rot(uDrum);
    vec2 e = vec2(0.004, 0.0);
    float s0 = inner ? sdInner(q) : sdOuter(q);
    vec2 g = inner
      ? vec2(sdInner(q + e.xy) - sdInner(q - e.xy), sdInner(q + e.yx) - sdInner(q - e.yx))
      : vec2(sdOuter(q + e.xy) - sdOuter(q - e.xy), sdOuter(q + e.yx) - sdOuter(q - e.yx));
    g = back * (g / max(length(g), 1e-4));
    float bevel = smoothstep(-0.030, 0.0, s0);
    vec3 n = side > 0.5 ? vec3(g, -0.12) : normalize(vec3(g * bevel * 1.1, -1.0));
    n = normalize(n);
    vec3 rf = reflect(rd, n);
    float hr = length(hp.xy), ha = atan(hp.y, hp.x);
    // Key light from the upper left, fill from the right.
    float key = pow(max(0.0, dot(rf, normalize(vec3(-0.45, 0.75, -0.75)))), 14.0);
    float fill = pow(max(0.0, dot(rf, normalize(vec3(0.8, 0.25, -0.6)))), 8.0);
    float dif = max(0.0, dot(n, normalize(vec3(-0.4, 0.7, -0.7))));
    float wedge = metalDisc(ha, hr, 7.0).x * (1.0 - bevel);
    vec3 m;
    if (inner) {
      vec3 base = mix(vec3(0.235, 0.021, 0.016), vec3(0.88, 0.13, 0.09), uLight);
      m = base * (mix(0.34, 0.50, uLight) + 0.55 * dif + 0.35 * wedge);
      m += vec3(1.0, 0.75, 0.7) * (key * mix(0.20, 0.45, uLight) + fill * 0.06);
      if (side > 0.5) m *= mix(0.5, 0.75, uLight);
    } else {
      vec3 base = mix(vec3(0.040, 0.044, 0.056), vec3(0.27, 0.29, 0.34), uLight);
      m = base * (0.40 + 0.7 * dif + 1.5 * wedge);
      m += vec3(0.85, 0.92, 1.0) * (key * mix(0.16, 0.42, uLight) + fill * mix(0.05, 0.16, uLight)) * (0.35 + 0.65 * bevel);
      // Red light caught on the edges that face the inner ring.
      float toIn = max(0.0, dot(g, -hp.xy / max(hr, 1e-3)));
      m += coral() * mix(0.30, 0.12, uLight) * toIn * max(bevel, side > 0.5 ? 0.9 : 0.0);
    }
    c = m;
  }
  return c;
}

// What a ray sees when it leaves through the door, back to the room.
vec3 room(vec3 rd) {
  float w = smoothstep(0.25, 0.9, rd.y * 0.8 + 0.3) ;
  return mix(vec3(0.010, 0.016, 0.024) + vec3(0.13, 0.17, 0.21) * w,
             vec3(0.72, 0.78, 0.83) + 0.25 * w, uLight);
}

float hitCircle(vec2 o, vec2 d, float R) {
  float a = dot(d, d) + 1e-9, b = dot(o, d), c = dot(o, o) - R * R;
  return (-b + sqrt(max(0.0, b * b - a * c))) / a;
}

// Nearest solid. full: with lifter and rotor geometry, for what is seen directly.
float hitSolid(vec3 ro, vec3 rd, bool full, out bool plate) {
  float t = hitCircle(ro.xy, rd.xy, 1.0);
  if (full) for (int i = 0; i < 3; i++) {
    vec2 q = ro.xy + rd.xy * t;
    t = hitCircle(ro.xy, rd.xy, wallRadius(atan(q.y, q.x) - uDrum));
  }
  float tp = rd.z > 1e-4 ? (DEPTH - ro.z) / rd.z : 1e6;
  plate = tp < t;
  return min(t, tp);
}
vec3 shadeSolid(vec3 ro, vec3 rd, float t, bool plate, bool full, float base) {
  vec3 p = ro + rd * t;
  if (p.z < 0.0) return room(rd);
  return plate ? shadePlate(ro, rd, t, full) : shadeWall(p, rd, t + base);
}

/* ---------- water ---------- */

// Surface radius, its two slopes and foam.
vec4 surf(vec3 p) {
  float u = (atan(p.y, p.x) - uDrum) / (2.0 * PI);
  return textureLod(uSurface, vec2(u, (p.z - Z0) / ZL), 0.0);
}

vec3 water(vec3 ro, vec3 rd, float t, float tSolid) {
  vec3 p = ro + rd * t;
  vec4 sf = surf(p);
  float r = length(p.xy);
  vec3 er = vec3(p.xy / r, 0.0), et = vec3(-er.y, er.x, 0.0), ez = vec3(0, 0, 1);
  vec3 n0 = normalize(-er + et * (sf.g / r) + ez * sf.b);

  // Ripples and foam lie in a frame that goes with the water, seen from two
  // sides (along x and along y), so there is no seam and nothing slides.
  mat2 toW = rot(-uFrame);
  vec3 P = vec3(toW * p.xy, p.z);
  vec2 nw = toW * n0.xy;
  vec2 wt = pow(nw.yx * nw.yx, vec2(2.0));
  wt /= wt.x + wt.y + 1e-4;
  // Footprint of the pixel on the surface, longer along the motion: streaks.
  float fw = gPx * t;
  float cosV = max(0.06, -dot(rd, n0));
  vec3 g1 = vec3(toW * et.xy, 0.0) * (fw + abs(uFlow) * r * 0.016);
  vec3 g2 = normalize(vec3(toW * rd.xy, rd.z)) * fw / cosV;
  #define TEX2(tex, k, off) (wt.x * textureGrad(tex, P.xz * (k) + off, g1.xz * (k), g2.xz * (k)) + wt.y * textureGrad(tex, P.yz * (k) + 0.37 + off, g1.yz * (k), g2.yz * (k)))
  #define TEXX(tex, k, off) textureGrad(tex, P.xz * (k) + off, g1.xz * (k), g2.xz * (k))
  #define TEXY(tex, k, off) textureGrad(tex, P.yz * (k) + 0.37 + off, g1.yz * (k), g2.yz * (k))
  vec2 d1 = vec2(0.050, -0.082) * uTime, d2 = vec2(-0.120, 0.075) * uTime;
  // Details go with the local current. They would stretch without end, so two
  // copies take turns: one fades out and starts again while the other is seen.
  vec2 cur = textureLod(uCurrent, vec2((atan(p.y, p.x) - uDrum) / (2.0 * PI), (p.z - Z0) / ZL), 0.0).rg;
  vec3 drift = clamp(vec3(toW * et.xy * (cur.x - uFlow) * r, cur.y), -1.6, 1.6);
  // The turns come at different times in different places, or all the water
  // would pulse together.
  float ph = uTime / 1.6 + 2.0 * TEX2(uNoise, 0.11, vec2(0.0)).r;
  float mixB = abs(1.0 - 2.0 * fract(ph));
  vec3 P0 = P;
  vec3 PA = P0 - drift * (fract(ph) - 0.5) * 1.1, PB = P0 - drift * (fract(ph + 0.5) - 0.5) * 1.1 + 0.43;
  vec3 rip = vec3(0.0);
  float nz = 0.0;
  for (int i = 0; i < 2; i++) {
    P = i == 0 ? PA : PB;
    float part = i == 0 ? 1.0 - mixB : mixB;
    vec2 sx = TEXX(uSlope, 0.55, d1).rg + 0.7 * TEXX(uSlope, 1.25, d2).rg;
    vec2 sy = TEXY(uSlope, 0.55, d1).rg + 0.7 * TEXY(uSlope, 1.25, d2).rg;
    rip += part * vec3(wt.x * sx.x, wt.y * sy.x, wt.x * sx.y + wt.y * sy.y);
    if (uBlood < 0.5) nz += part * (TEX2(uNoise, 0.36, d1 * 0.25).r * 0.66 + TEX2(uNoise, 1.15, d2 * 0.2).r * 0.34);
  }
  P = P0;
  // An average of two patterns is flatter than each of them: give it back.
  float even = inversesqrt(mixB * mixB + (1.0 - mixB) * (1.0 - mixB));
  rip *= even;
  nz = 0.47 + (nz - 0.47) * even;
  rip.xy = rip.xy * toW;                       // back to space
  rip -= n0 * dot(rip, n0);
  float calm = 1.0 / (1.0 + 0.16 * t * t);
  vec3 n = normalize(n0 - rip * mix(0.052, 0.030, uBlood) * calm);

  // Water gets thin towards its edge: there it is only a clear film.
  float skin = tSolid - t;
  float body = smoothstep(0.0, 0.05, skin);

  float cosI = max(0.02, -dot(rd, n));
  float fres = 0.02 + 0.98 * pow(1.0 - cosI, 5.0);
  vec3 rl = reflect(rd, n);

  if (uBlood > 0.5) {
    // Thick and opaque. Red carries the light, green and blue the gloss.
    vec3 L1 = normalize(vec3(-0.45, 0.80, -0.30)), L2 = normalize(vec3(0.70, 0.55, -0.10));
    float dif = 0.5 + 0.5 * dot(n, L1);
    float side = 0.5 + 0.5 * dot(n, L2);
    float lit = 0.07 + 0.60 * pow(dif, 4.5) + 0.20 * pow(side, 4.0);
    lit *= mix(0.62, 1.05, smoothstep(DEPTH, 0.6, p.z));
    lit += 0.45 * fres + 0.16 * exp(-(DEPTH - p.z) * 2.2);
    // A bright window slides over the waves, it shows their shape.
    float s1 = pow(max(0.0, dot(rl, normalize(vec3(-0.40, 0.72, 0.56)))), 260.0);
    float s2 = pow(max(0.0, dot(rl, normalize(vec3(0.62, 0.62, 0.45)))), 320.0);
    float s3 = pow(max(0.0, dot(rl, normalize(vec3(-0.75, 0.10, 0.60)))), 300.0);
    float gloss = max(0.0, 1.25 * s1 + 0.9 * s2 + 0.7 * s3 - 0.12);
    // Rounded, lighter edge where it clings to the metal.
    float lip = (1.0 - smoothstep(0.02, 0.22, skin));
    lit += lip * 0.38;
    return vec3(lit + 1.7 * gloss, gloss * 0.95, gloss * 0.95);
  }

  // Reflection.
  vec3 ps = p + n * 0.004;
  bool pl2;
  float tr = hitSolid(ps, rl, false, pl2);
  // Moving water blurs what it mirrors. Sharp holes would only flicker.
  vec3 cr = shadeSolid(ps, rl, tr, pl2, false, t + 22.0);

  // Refraction with absorption on the way to the metal. Lifters are part of
  // it, so they do not jump when they go through the surface.
  vec3 rr = refract(rd, n, 0.752);
  rr = normalize(mix(rd, rr, body));
  bool pl3;
  float tb = max(0.0, hitSolid(p, rr, true, pl3));
  vec3 cb = shadeSolid(p, rr, tb, pl3, true, t);
  vec3 bp = p + rr * tb;
  float ca = atan(bp.y, bp.x);
  float lod = log2(max(1.0, fw * 512.0));
  float ct = textureLod(uNoise, vec2(ca * 1.0 / PI, bp.z * 0.45) + vec2(0.03, 0.02) * uTime, lod).a
           * textureLod(uNoise, vec2(bp.z * 0.5, ca * 2.0 / PI) - vec2(0.02, 0.035) * uTime, lod).a;
  cb *= 1.0 + (mix(2.6, 1.1, uLight) * smoothstep(0.52, 0.95, ct) - 0.12) * smoothstep(0.03, 0.25, tb) * (1.0 - 0.8 * uSpin);
  vec3 absorb = mix(vec3(2.5, 0.85, 0.55), vec3(2.0, 0.42, 0.20), uLight);
  vec3 tr3 = exp(-absorb * tb * 0.95);
  vec3 scat = mix(vec3(0.003, 0.026, 0.042), vec3(0.20, 0.60, 0.78), uLight);
  scat += coral() * mix(0.05, 0.02, uLight) * exp(-(DEPTH - p.z) * 1.6);
  vec3 c = mix(scat, cb, tr3);
  c = mix(c, cr * mix(1.15, 1.0, uLight), fres * mix(0.25, 1.0, body));
  // Light from above in the ripples. Wider where a pixel covers many of them,
  // otherwise it sparkles from frame to frame.
  float rough = clamp(fw / cosV * 26.0 + abs(uFlow) * 0.05, 0.0, 1.0);
  float pw = mix(110.0, 22.0, rough), pk = mix(1.0, 0.24, rough);
  float spec = pow(max(0.0, dot(rl, normalize(vec3(-0.35, 0.80, 0.42)))), pw)
             + 0.6 * pow(max(0.0, dot(rl, normalize(vec3(0.55, 0.70, 0.40)))), pw * 1.4);
  c += vec3(0.85, 0.95, 1.0) * spec * pk * mix(0.60, 0.8, uLight) * mix(0.3, 1.0, body);
  // The bent edge of the water: darker where it turns away from the light, with
  // a fine bright line on the side that the light falls on.
  float men = smoothstep(0.0, 0.006, skin) * (1.0 - smoothstep(0.008, 0.034, skin));
  float lit = studio(atan(-n0.y, -n0.x) + PI);
  c *= 1.0 - 0.28 * men;
  c += mix(vec3(0.060, 0.075, 0.085), vec3(0.16), uLight) * men * lit * lit;

  // Foam: where the simulation made it, and a broken line along the wall.
  float shore = (1.0 - smoothstep(0.03, 0.26, skin)) * smoothstep(0.0, 0.035, skin);
  float amount = clamp(sf.a * mix(1.15, 0.85, uSpin) + shore * 0.34 * (1.0 - 0.6 * uSpin), 0.0, 1.0);
  float cut = mix(0.74, 0.37, amount);
  float foam = smoothstep(cut, cut + 0.11 + 0.05 * min(abs(uFlow), 3.0), nz);
  if (foam > 0.003) {
    vec4 cell = TEX2(uNoise, 0.72, vec2(0.0));
    float h0 = mix(cell.g, cell.b, 0.35);
    vec2 cx = TEXX(uSlope, 0.72, vec2(0.0)).ba, cy = TEXY(uSlope, 0.72, vec2(0.0)).ba;
    vec2 mx = TEXX(uSlope, 0.36, d1 * 0.25).rg, my = TEXY(uSlope, 0.36, d1 * 0.25).rg;
    vec3 gs = vec3(wt.x * cx.x, wt.y * cy.x, wt.x * cx.y + wt.y * cy.y) * 0.016
            + vec3(wt.x * mx.x, wt.y * my.x, wt.x * mx.y + wt.y * my.y) * 0.13;
    gs.xy = gs.xy * toW;
    gs -= n0 * dot(gs, n0);
    vec3 fn = normalize(n0 - gs);
    float dif = max(0.0, dot(fn, normalize(vec3(-0.50, 0.68, -0.35))) * 0.9 + 0.1);
    float bd = smoothstep(0.15, 0.85, h0);
    vec3 fc = mix(vec3(0.110, 0.145, 0.175), vec3(0.84, 0.91, 0.96), uLight)
            * (mix(0.18, 0.42, uLight) + mix(1.05, 0.80, uLight) * dif * dif) * mix(mix(0.36, 0.68, uLight), 1.12, bd);
    fc += coral() * mix(0.05, 0.03, uLight) * exp(-(DEPTH - p.z) * 1.7);
    fc += pow(max(0.0, dot(reflect(rd, fn), normalize(vec3(-0.35, 0.80, 0.30)))), 24.0) * 0.22 * (1.0 - 0.7 * rough);
    float a = foam * smoothstep(0.0, 0.4, h0 + foam * 1.2 - 0.62);
    c *= 1.0 - 0.30 * smoothstep(0.0, 0.35, foam) * (1.0 - a);
    c = mix(c, fc, a * mix(0.86, 0.92, uLight) * smoothstep(0.0, 0.04, skin));
  }
  // At the very edge only the wet metal is left.
  return mix(cb, c, smoothstep(0.0, 0.018, skin));
}

vec3 tone(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uScale;
  gPx = 1.0 / (uScale * FOCAL);
  vec3 ro = vec3(uCam, 0.0);
  vec3 rd = vec3(uv / FOCAL - uCam / DEPTH, 1.0);
  float len = length(rd);
  rd /= len;

  bool plate;
  float ts = hitSolid(ro, rd, true, plate);

  // Walk from the radius where water can begin to the metal, then refine.
  float tw = 1e6;
  float t0 = hitCircle(ro.xy, rd.xy, uLowest - 0.02);
  if (t0 < ts) {
    const int STEPS = 20;
    float dt = (ts - t0) / float(STEPS);
    float ta = t0, fa = -1.0;
    for (int i = 0; i <= STEPS; i++) {
      float t = t0 + dt * float(i);
      vec3 p = ro + rd * t;
      float f = length(p.xy) - surf(p).r;
      if (f > 0.0) {
        float tb = t, fb = f;
        if (i > 0) for (int k = 0; k < 4; k++) {
          float tm = mix(ta, tb, clamp(fa / (fa - fb), 0.1, 0.9));
          vec3 q = ro + rd * tm;
          float fm = length(q.xy) - surf(q).r;
          if (fm > 0.0) { tb = tm; fb = fm; } else { ta = tm; fa = fm; }
        }
        tw = mix(ta, tb, clamp(fa / (fa - fb), 0.0, 1.0));
        break;
      }
      ta = t; fa = f;
    }
  }
  vec3 c;
  // Blood thinner than a dot would come and go: it ends where it is thick.
  if (uBlood > 0.5 && ts - tw < 0.02) tw = 1e6;
  if (tw < ts) c = water(ro, rd, tw, ts);
  else c = shadeSolid(ro, rd, ts, plate, true, 0.0);

  if (uBlood > 0.5) {
    // Plain light values: POST_FS turns them into dots of two inks.
    if (tw >= ts) {
      float red = max(0.0, c.r - max(c.g, c.b) * 1.25);
      float grey = dot(c, vec3(0.2, 0.5, 0.3));
      float l = pow(max(grey, 0.0) * 2.6, 0.80) * 0.95;
      red = pow(red, 0.8) * 2.4;
      c = red > l * 0.8 ? vec3(min(red, 0.7) + l * 0.3, l * 0.3, l * 0.3) : vec3(min(l, 0.62)) + vec3(red * 0.6, 0.0, 0.0);
    }
    outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
    return;
  }
  c = tone(c * mix(1.15, 0.96, uLight));
  outColor = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);
}`;

// Scene to screen: bloom from the mip chain, calm area behind the text, dither.
export const COMPOSITE_FS = `${HEAD}
uniform sampler2D uScene;
uniform vec2 uRes;
uniform float uScale;
uniform float uLight;
uniform vec2 uText;       // half size of the text block, view units
uniform float uFade;
uniform float uBlood;
out vec4 o;
// FXAA (compact form): the scene is one ray per pixel, this smooths its edges.
vec3 smoothEdges(vec2 st) {
  vec2 px = 1.0 / vec2(textureSize(uScene, 0));
  const vec3 L = vec3(0.299, 0.587, 0.114);
  vec3 m = textureLod(uScene, st, 0.0).rgb;
  float nw = dot(textureLod(uScene, st + vec2(-1, 1) * px, 0.0).rgb, L);
  float ne = dot(textureLod(uScene, st + vec2(1, 1) * px, 0.0).rgb, L);
  float sw = dot(textureLod(uScene, st + vec2(-1, -1) * px, 0.0).rgb, L);
  float se = dot(textureLod(uScene, st + vec2(1, -1) * px, 0.0).rgb, L);
  float lm = dot(m, L);
  float lo = min(lm, min(min(nw, ne), min(sw, se)));
  float hi = max(lm, max(max(nw, ne), max(sw, se)));
  if (hi - lo < max(0.02, hi * 0.08)) return m;
  // Along the edge: the luma gradient turned by 90 degrees.
  vec2 d = vec2((sw + se) - (nw + ne), (ne + se) - (nw + sw));
  float k = 1.0 / (min(abs(d.x), abs(d.y)) + max((nw + ne + sw + se) * 0.03, 0.008));
  d = clamp(d * k, -8.0, 8.0) * px;
  vec3 a = 0.5 * (textureLod(uScene, st - d / 6.0, 0.0).rgb + textureLod(uScene, st + d / 6.0, 0.0).rgb);
  vec3 b = 0.5 * a + 0.25 * (textureLod(uScene, st - d * 0.5, 0.0).rgb + textureLod(uScene, st + d * 0.5, 0.0).rgb);
  float lb = dot(b, L);
  return lb < lo || lb > hi ? a : b;
}
void main() {
  vec2 st = gl_FragCoord.xy / uRes;
  vec3 c = smoothEdges(st);
  vec3 b = textureLod(uScene, st, 4.0).rgb * 0.5 + textureLod(uScene, st, 5.5).rgb * 0.5;
  if (uBlood < 0.5) c += max(b - 0.20, 0.0) * 0.45 * (1.0 - uLight);
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uScale;
  float d = length(uv / uText);
  float k = 1.0 - smoothstep(mix(0.60, 0.35, uBlood), mix(1.50, 1.45, uBlood), d);
  if (uBlood > 0.5) { o = vec4(c * (1.0 - 0.34 * k), 1.0); return; }
  // Dark theme: a dim machine, and a dark place for white text in the middle.
  c *= mix(0.80, 1.0, uLight);
  // White foam and steel are what makes the text hard to read. The red of the
  // logo is not, so it stays brighter.
  float red = smoothstep(0.10, 0.45, c.r - max(c.g, c.b));
  vec3 dim = c * mix(0.64 / (1.0 + 0.6 * c), vec3(0.80), red);
  c = mix(c, mix(dim, mix(c, vec3(0.965, 0.975, 0.985), 0.62), uLight), k);
  vec2 v = st - 0.5;
  c *= 1.0 - dot(v, v) * mix(0.75, 0.10, uLight);
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  c += (n - 0.5) / 255.0;
  o = vec4(c, 1.0) * uFade;
}`;

// Soap bubbles (kind 0), water drops (kind 1) and drops on the door glass (kind 2).
export const SPRITE_VS = `${HEAD}
layout(location = 0) in vec4 aPos;     // x, y, z, radius
layout(location = 1) in vec4 aInfo;    // kind, seed, pop 0..1, alpha
layout(location = 2) in vec2 aVel;     // screen stretch
uniform vec2 uRes;
uniform float uScale;
uniform vec2 uCam;
out vec2 vUv;
out vec2 vCenter;
flat out float vRad;
flat out vec4 vInfo;
flat out vec2 vAxis;
flat out float vZ;
const float DEPTH = ${DEPTH.toFixed(3)};
const float FOCAL = ${(DEPTH * PLATE).toFixed(4)};
void main() {
  vec2 k = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1)) * 2.0 - 1.0;
  vec2 c; float r;
  if (aInfo.x > 1.5) { c = aPos.xy; r = aPos.w; }
  else {
    c = ((aPos.xy - uCam) / aPos.z + uCam / DEPTH) * FOCAL;
    r = aPos.w * FOCAL / aPos.z;
  }
  float pop = aInfo.z;
  r *= 1.0 + 0.18 * pop;
  float l = length(aVel);
  vec2 ax = l > 1e-4 ? aVel / l : vec2(1, 0);
  float st = 1.0 + min(l, 3.0);
  float pad = 1.0 + 1.5 / max(1.0, r * uScale);
  vUv = k * pad;
  vec2 off = ax * k.x * st + vec2(-ax.y, ax.x) * k.y;
  vec2 pos = c + off * r * pad;
  vRad = r * uScale;
  vInfo = aInfo;
  vAxis = ax;
  vZ = aPos.z;
  vCenter = c * uScale + 0.5 * uRes;
  gl_Position = vec4(pos * uScale / (0.5 * uRes), 0.0, 1.0);
}`;

export const SPRITE_FS = `${HEAD}
in vec2 vUv;
in vec2 vCenter;
flat in float vRad;
flat in vec4 vInfo;
flat in vec2 vAxis;
flat in float vZ;
uniform sampler2D uScene;
uniform sampler2D uNoise;
uniform vec2 uRes;
uniform float uScale;
uniform float uTime;
uniform float uLight;
uniform vec2 uText;
uniform float uFade;
uniform float uBlood;
out vec4 o;
void main() {
  float r = length(vUv);
  float aa = 1.2 / max(vRad, 1.0);
  float disc = smoothstep(1.0 + aa, 1.0 - aa, r);
  if (disc <= 0.0) discard;
  vec2 v = vAxis * vUv.x + vec2(-vAxis.y, vAxis.x) * vUv.y;
  float z = sqrt(max(0.0, 1.0 - min(r, 1.0) * min(r, 1.0)));
  vec2 frag = gl_FragCoord.xy;
  vec2 tuv = (frag - 0.5 * uRes) / uScale;
  // Same calm area as in the composite, so sprites do not fight the text.
  float calm = 1.0 - smoothstep(mix(0.60, 0.35, uBlood), mix(1.50, 1.45, uBlood), length(tuv / uText));
  float seed = vInfo.y;
  vec3 c; float a;

  if (uBlood > 0.5) {
    // A drop of blood: a glossy ball, lit like the liquid.
    vec3 n = vec3(v, z);
    float dif = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.75, 0.45)));
    float lit = 0.10 + 0.72 * pow(dif, 2.6) + 0.50 * pow(1.0 - z, 1.6);
    vec2 w = (v - vec2(-0.34, 0.42)) * mat2(0.78, 0.62, -0.62, 0.78);
    float win = smoothstep(0.42, 0.12, length(w * vec2(1.0, 1.9)));
    float win2 = smoothstep(0.22, 0.05, length(v - vec2(0.44, -0.46))) * 0.35;
    float gl = win + win2;
    c = vec3(lit + gl, gl * 0.92, gl * 0.92);
    float alpha = disc * vInfo.w * (vInfo.z > 0.0 ? step(vInfo.z, 0.12) : 1.0);
    float k0 = 1.0 - 0.45 * calm;
    o = vec4(clamp(c, 0.0, 1.0) * k0 * alpha, alpha);
    return;
  }
  if (vInfo.x < 0.5) {
    float edge = 1.0 - z;
    float fr = pow(edge, 2.6);
    // Soap film: colours of a layer that is thinner at the top and flows.
    vec2 fl = v * 0.16 + seed + vec2(0.012, 0.02) * uTime;
    float th = 1.5 + 1.1 * (0.5 - v.y * 0.5) + 1.5 * texture(uNoise, fl).r + 0.9 * edge + seed;
    vec3 film = 0.5 + 0.5 * cos(6.28318 * (th * vec3(1.0, 1.22, 1.45)));
    film = mix(vec3(dot(film, vec3(0.333))), film, 1.25);
    // The far scene, mirrored in the film and bent at the rim.
    vec3 env = textureLod(uScene, (vCenter - v * vRad * 3.0) / uRes, 4.5).rgb;
    vec3 bent = textureLod(uScene, (frag - v * vRad * 0.55 * edge) / uRes, 1.0).rgb;
    // Door window reflected twice: upright on the front, upside down on the back.
    vec2 w = (v - vec2(-0.40, 0.46)) * mat2(0.78, 0.62, -0.62, 0.78);
    float win = smoothstep(0.24, 0.10, abs(w.x)) * smoothstep(0.17, 0.06, abs(w.y + w.x * w.x * 0.8));
    vec2 w2 = v - vec2(0.42, -0.50);
    float win2 = smoothstep(0.20, 0.0, length(w2 * vec2(1.0, 1.5)));
    float rimL = smoothstep(0.80, 0.97, r) * (0.35 + 0.65 * smoothstep(-0.9, 1.0, dot(v, vec2(-0.45, 0.8))));
    vec3 tint = film * mix(0.62, 0.50, uLight);
    float edgeA = smoothstep(0.55, 1.0, r) * mix(0.55, 0.50, uLight);
    c = bent * edgeA;
    c += tint * (0.05 + 0.75 * fr) * mix(0.8, 0.55, uLight);
    c += env * (0.08 + 0.35 * fr) * (1.0 - 0.6 * uLight);
    c += vec3(0.95, 0.98, 1.0) * (win * mix(0.50, 0.62, uLight) + win2 * 0.18 + rimL * mix(0.16, 0.18, uLight));
    a = edgeA + uLight * (0.05 + 0.22 * fr) + win * 0.5;
    // On light steel the film has to darken the rim to be seen.
    c -= uLight * fr * vec3(0.16, 0.12, 0.08);
    float pop = vInfo.z;
    if (pop > 0.0) {
      // The film opens from one point and runs away to the rim.
      float n = texture(uNoise, v * 0.35 + seed).r;
      float open = length(v - vec2(cos(seed * 40.0), sin(seed * 40.0)) * 0.7) + (n - 0.5) * 0.9;
      float keep = smoothstep(pop * 2.1 - 0.12, pop * 2.1, open) * (1.0 - pop * pop);
      float lip = smoothstep(0.09, 0.0, abs(open - pop * 2.1));
      c = c * keep + vec3(0.8) * lip * 0.45 * (1.0 - pop) * disc;
      a *= keep;
    }
  } else {
    // Water drop: a strong lens, the scene is upside down in it.
    vec3 lens = textureLod(uScene, (vCenter - v * (vRad * 1.5 + 46.0) * (0.45 + 0.9 * r)) / uRes, 1.5).rgb;
    float sh = smoothstep(0.55, 1.0, r);
    c = lens * mix(1.35, 1.0, uLight) * (1.0 - sh * mix(0.55, 0.38, uLight));
    c += vec3(0.9, 0.97, 1.0) * smoothstep(0.34, 0.10, length(v - vec2(-0.34, 0.42))) * 0.75;
    c += vec3(0.5, 0.6, 0.7) * smoothstep(0.5, 0.95, dot(v, vec2(0.5, -0.8))) * 0.30;
    a = 1.0;
  }
  float f = disc * vInfo.w * uFade * (1.0 - calm * mix(0.62, 0.55, uLight));
  o = vec4(max(c, 0.0) * f, clamp(a, 0.0, 1.0) * f);
}`;

// ?theme=blood, last pass: light values become dots. Two inks on black, red
// and grey, and a smooth run from red to white in the highlights.
export const POST_FS = `${HEAD}
uniform sampler2D uImage;
uniform sampler2D uDots;  // blue noise, no pattern to see
uniform float uTime;
uniform float uFade;
out vec4 o;
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(uImage, px, 0).rgb * uFade;
  float n = texelFetch(uDots, px & 63, 0).r;
  float n2 = texelFetch(uDots, (px + ivec2(29, 41)) & 63, 0).r;
  float grey = min(c.g, c.b);
  float red = c.r - grey;
  const vec3 BG = vec3(0.043, 0.043, 0.045);
  const vec3 DARK = vec3(0.36, 0.03, 0.075);
  const vec3 INK = vec3(0.863, 0.125, 0.220);
  const vec3 ASH = vec3(0.46, 0.44, 0.45);
  const vec3 PINK = vec3(1.0, 0.56, 0.60);
  const vec3 WHITE = vec3(1.0, 0.95, 0.93);
  vec3 col = BG;
  // Grey metal: sparse dots that never get as bright as the red.
  bool liquid = c.r > 0.72 || red > 0.045;
  if (!liquid && n2 < grey * 1.15 - 0.02) col = mix(ASH * 0.42, ASH, smoothstep(0.15, 0.7, grey));
  if (red > 0.02) {
    float body = red + grey;
    if (n < body * 1.25) col = mix(DARK, INK, smoothstep(0.04, 0.42, body));
  }
  // Gloss on red, in a few steps.
  float gl = liquid ? min(c.r, grey * 1.05) : 0.0;
  float q = floor(gl * 6.0 + n * 0.9) / 6.0;
  if (q > 0.0) col = q < 0.5 ? mix(INK, PINK, q * 2.0) : mix(PINK, WHITE, q * 2.0 - 1.0);
  // Dust in the air.
  vec2 cell = floor(gl_FragCoord.xy / 23.0);
  float h = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
  vec2 at = floor(vec2(fract(h * 91.7), fract(h * 517.3)) * 23.0);
  vec2 drift = floor(vec2(sin(uTime * 0.21 + h * 40.0), cos(uTime * 0.17 + h * 70.0)) * 3.0);
  if (h > 0.62 && red < 0.05 && ivec2(mod(gl_FragCoord.xy, 23.0)) == ivec2(clamp(at + drift, 0.0, 22.0)))
    col += vec3(0.55, 0.52, 0.52) * (0.35 + 0.65 * fract(h * 13.0)) * uFade;
  o = vec4(col, 1.0);
}`;
