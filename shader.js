// Fragment shader for the slide. Everything is drawn on one full-screen triangle:
// each pixel casts a ray down a bending tube of radius 1 and shades what it hits.
window.SLIDE_VERT = `#version 300 es
in vec2 p;
void main(){ gl_Position = vec4(p, 0.0, 1.0); }`;

window.SLIDE_FRAG = `#version 300 es
precision highp float;
uniform vec2  uRes;
uniform float uTime;
uniform float uBase;     // whole rings travelled, wrapped at PERIOD
uniform float uFrac;     // distance into the current ring (world units)
uniform float uSpeed;    // world units per second
uniform float uRoll;
uniform float uYaw;
uniform float uSkyPitch;
uniform vec2  uK;        // how hard the slide bends (x: right, y: up)
uniform vec2  uCam;
uniform vec2  uLook;
uniform vec3  uPal[12];  // colour theme
uniform vec3  uAccA;     // warm accent panels, from A to B
uniform vec3  uAccB;
uniform float uHue;      // palette spin (catching lights)
uniform int   uBlurN;    // motion-blur samples, 1 to 6 (picture quality)
uniform int   uSkyN;     // sky samples, 1 to 4
uniform int   uWA;       // world outside the slide, and the one it is fading into
uniform int   uWB;
uniform float uWMix;
uniform vec3  uLight;    // light tint of the current world
uniform vec4  uRing[3];  // lights to catch: distance ahead, centre x, centre y, strength
uniform float uFlash;    // glow over the picture when a light is caught
uniform vec3  uBurst;    // caught light bursting: progress 0 to 1 (0 = none), seed, 1 = fifth in a row
out vec4 outColor;

const float PI = 3.14159265;
const float L = 0.8;          // length of one ring of panels
const float NU = 16.0;        // triangles columns around the tube
const float PERIOD = 8192.0;  // ring pattern repeats seamlessly after this many rings
const float CH = 0.92;        // half-angle of the pearly chute at the bottom
const float SC = 168.0 / 8192.0;
const float SCI = 204.0 / 8192.0;

vec3 pal(float x){
  x = mod(x + uHue, 12.0);
  float i = floor(x), f = x - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(uPal[int(i)], uPal[int(mod(i + 1.0, 12.0))], f);
}
float h11(float p){ p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float h21(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }

// Smooth noise along the ride, periodic over PERIOD rings.
float ringNoise(float v, float sp){
  float x = v / sp, i = floor(x), f = x - i;
  f = f * f * (3.0 - 2.0 * f);
  float n = PERIOD / sp;
  return mix(h11(mod(i, n) + sp * 7.3), h11(mod(i + 1.0, n) + sp * 7.3), f);
}
// How far (radians from straight up) the roof is open at ring v. 0 = covered tunnel.
float openAt(float v){
  float n = ringNoise(v, 128.0) * 0.72 + ringNoise(v, 32.0) * 0.28;
  return smoothstep(0.36, 0.66, n) * 2.15;
}
vec3 sceneCol(float vAbs){
  return pal(uTime * 0.07 + vAbs * SC + 1.5 * sin(uTime * 0.013));
}

// a: angle around the tube (0 = bottom, +-PI = top). v: rings ahead of the camera.
// Returns colour and alpha (alpha 0 = hole, the sky shows through).
vec4 surf(float a, float v, float z, float ndv){
  float vAbs = mod(v + uBase, PERIOD);
  vec3 sc = sceneCol(vAbs);
  float aa = abs(a);
  vec3 frameCol = vec3(0.025, 0.012, 0.05) + sc * 0.03;
  float soft = 1.0 + z * 0.12;

  if (aa < CH) {
    // Pearly chute with an iridescent sheen.
    float e = aa / CH;
    vec3 base = vec3(0.40, 0.39, 0.45) * (0.35 + 0.65 * (1.0 - e * e * 0.6));
    vec3 irid = pal(a * 2.4 + vAbs * SCI + uTime * 0.15 + ndv * 3.0);
    float sx = a * 9.0, si = floor(sx), sf = sx - si;
    sf = sf * sf * (3.0 - 2.0 * sf);
    float streak = pow(mix(h11(si + 40.0), h11(si + 41.0), sf), 5.0);
    vec3 col = base * (sc * sc * 1.15 + sc * 0.2 + 0.10) + irid * (0.10 + 0.22 * (1.0 - ndv)) + (irid + 0.3) * streak * 0.30;
    float seam = fract(vAbs / 3.0);
    col *= 0.5 + 0.5 * smoothstep(0.0, 0.03 * soft, min(seam, 1.0 - seam) * 3.0 * L);
    col += sc * 1.6 * smoothstep(CH - 0.06, CH - 0.01, aa);   // glowing lip
    return vec4(col, 1.0);
  }

  float frostTop = 1.22 + 0.5 * ringNoise(vAbs, 32.0);
  float seamGlow = exp(-abs(aa - frostTop) * 34.0);

  if (aa < frostTop) {
    // Lower shell: big frosted panels lit from behind, LED strips in the seams.
    float bh = 0.29;
    float b = floor((aa - CH) / bh);
    float fa = fract((aa - CH) / bh);
    float w = (v + uBase) * 0.5 + 0.5 * mod(b, 2.0);
    float cell = floor(w), f = w - cell;
    vec2 id = vec2(mod(cell, PERIOD * 0.5), b * 2.0 + step(0.0, a) + 11.0);
    float h = h21(id);
    float topD = PI - (CH + (b + 0.5) * bh);
    float cv = mod((cell + 0.5 - 0.5 * mod(b, 2.0)) * 2.0, PERIOD);
    if (topD < openAt(cv) + (h - 0.5) * 0.5) return vec4(0.0);
    float dv = min(f, 1.0 - f) * 2.0 * L;
    float da = min(fa, 1.0 - fa) * bh;
    float d = min(dv, da);
    float glass = smoothstep(0.018 * soft, 0.034 * soft, d);
    vec3 col = (sc * sc * 0.80 + sc * 0.12 + 0.02) * (0.62 + 0.38 * h) * (0.75 + 0.25 * smoothstep(0.0, 0.12, d));
    col = mix(frameCol, col, glass);
    col += sc * 1.5 * exp(-da * 46.0);
    col += sc * 2.4 * seamGlow;
    return vec4(col, 1.0);
  }

  // Upper body: triangular dichroic glass in dark frames.
  float u = (a + PI) / (2.0 * PI) * NU;
  float sh = mod(0.5 * uBase, NU);
  float qx = u - 0.5 * v - sh;
  float ci = floor(qx), cj = floor(v);
  vec2 f = vec2(qx - ci, v - cj);
  float up = step(1.0, f.x + f.y);
  vec2 cen = mix(vec2(1.0 / 3.0), vec2(2.0 / 3.0), up);
  float d = up > 0.5
    ? min(min(1.0 - f.x, 1.0 - f.y), (f.x + f.y - 1.0) * 0.707)
    : min(min(f.x, f.y), (1.0 - f.x - f.y) * 0.707);
  float vc = cj + cen.y;
  float ucm = mod(ci + cen.x + 0.5 * vc + sh, NU);
  float topD = min(ucm, NU - ucm) * (2.0 * PI / NU);
  vec2 id = vec2(mod(ci, NU) + up * 37.0, mod(cj + uBase, PERIOD));
  float h = h21(id), h2 = h21(id + 71.3), h3 = h21(id + 13.7);
  float edge = topD - openAt(mod(vc + uBase, PERIOD)) - (h - 0.5) * 0.7;
  float frame = 1.0 - smoothstep(0.034 * soft, 0.058 * soft, d);
  if (edge < 0.0) {
    // Roof is open here. Near the opening a bare skeleton of frames remains.
    if (edge > -0.32 && h2 > 0.35 && frame > 0.5) return vec4(frameCol + sc * 0.05, 1.0);
    return vec4(0.0);
  }
  vec3 g = pal(h * 12.0 + (1.0 - ndv) * 2.5 + uTime * 0.05 + 0.3 * sin(uTime * 0.2 + h * 40.0));
  if (h2 > 0.80) g = mix(uAccA, uAccB, h3);   // accent panels
  float bright = h2 < 0.10 ? 0.10 : 0.35 + 0.65 * h3;
  vec3 col = (g * g * 0.80 + sc * 0.12) * bright * (0.55 + 0.45 * smoothstep(0.0, 0.3, d));
  col = mix(col, frameCol, frame);
  col += sc * 2.4 * seamGlow;
  return vec4(col, 1.0);
}

vec3 rotSky(vec3 d){
  float cp = cos(uSkyPitch), sp = sin(uSkyPitch);
  d = vec3(d.x, d.y * cp - d.z * sp, d.y * sp + d.z * cp);
  float cy = cos(uYaw), sy = sin(uYaw);
  return vec3(d.x * cy + d.z * sy, d.y, -d.x * sy + d.z * cy);
}
float starLayer(vec2 sp, float seed){
  vec2 cell = floor(sp), f = fract(sp) - 0.5;
  vec2 off = (vec2(h21(cell + seed), h21(cell + seed + 9.1)) - 0.5) * 0.7;
  float b = h21(cell + seed + 3.3);
  float tw = 0.6 + 0.4 * sin(uTime * (1.0 + b * 3.0) + b * 50.0);
  return (1.0 - smoothstep(0.0, 0.085, length(f - off))) * step(0.72, b) * (0.5 + 1.8 * b * b) * tw;
}
// ---------- worlds: what is outside the slide ----------
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p){
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2(17.0, 9.0); a *= 0.5; }
  return s;
}
// 0: deep space (the original sky).
vec3 skySpace(vec3 d){
  vec2 sp = vec2(atan(d.x, d.z), asin(clamp(d.y, -1.0, 1.0)));
  float st = starLayer(sp * 22.0, 0.0) + 0.6 * starLayer(sp * 41.0, 17.0);
  vec3 haze = pal(sp.x * 0.9 + uTime * 0.02) * (0.003 + 0.010 * (1.0 - smoothstep(-0.2, 0.7, d.y)));
  return vec3(0.002, 0.0015, 0.008) + haze + vec3(0.85, 0.88, 1.0) * st;
}
// 1: above the clouds at golden hour.
vec3 skyClouds(vec3 d){
  float h = d.y;
  vec3 c = mix(vec3(1.0, 0.66, 0.48), vec3(0.08, 0.26, 0.78), smoothstep(-0.08, 0.65, h));
  c = mix(c, vec3(0.03, 0.08, 0.38), smoothstep(0.55, 1.0, h));
  vec3 sunD = normalize(vec3(0.45, 0.22, 0.86));
  float s = max(dot(d, sunD), 0.0);
  c += vec3(1.0, 0.82, 0.55) * (pow(s, 220.0) * 4.0 + pow(s, 10.0) * 0.45);
  vec2 q = d.xz / (abs(h) + 0.18);
  float n = fbm(q * 1.25 + vec2(uTime * 0.035, uTime * 0.012));
  float below = 1.0 - smoothstep(-0.22, 0.20, h);
  float deck = smoothstep(0.30, 0.72, n + below * 0.25) * below;
  vec3 cl = mix(vec3(0.86, 0.60, 0.72), vec3(1.0, 0.97, 0.94), smoothstep(0.35, 0.85, n));
  cl += vec3(1.0, 0.75, 0.5) * pow(s, 4.0) * 0.35;            // sunlit edges
  c = mix(c, cl, deck);
  float wisp = smoothstep(0.52, 0.86, fbm(q * 0.55 + vec2(3.0 - uTime * 0.01, 1.7))) * smoothstep(0.02, 0.45, h);
  c = mix(c, vec3(1.0, 0.93, 0.96), wisp * 0.55);
  return c * 0.85;
}
// 2: underwater, looking up at the light.
vec3 skyOcean(vec3 d){
  float h = d.y, ang = atan(d.x, d.z);
  vec3 c = mix(vec3(0.0, 0.02, 0.09), vec3(0.0, 0.22, 0.40), smoothstep(-0.7, 0.25, h));
  c = mix(c, vec3(0.20, 0.80, 0.86), smoothstep(0.30, 1.0, h) * 0.8);
  float rays = pow(0.5 + 0.5 * sin(ang * 7.0 + sin(uTime * 0.3) * 1.5 + h * 2.0), 3.0) * (0.55 + 0.45 * sin(ang * 13.0 - uTime * 0.2));
  c += vec3(0.25, 0.85, 0.78) * rays * smoothstep(-0.25, 0.8, h) * 0.30;
  vec2 q = d.xz / (abs(h) + 0.2) * 3.0;
  float ca = pow(abs(sin(q.x + uTime * 0.6 + sin(q.y * 1.3 + uTime * 0.4)) * sin(q.y * 1.1 - uTime * 0.5 + sin(q.x * 0.9))), 0.6);
  c += vec3(0.5, 1.0, 0.95) * ca * smoothstep(0.35, 0.95, h) * 0.55;
  // Bubbles drifting up. 56 cells around, so the pattern has no seam.
  vec2 bp = vec2(ang * (56.0 / (2.0 * PI)), asin(clamp(h, -1.0, 1.0)) * 9.0 - uTime * 0.35);
  vec2 cell = floor(bp), f = fract(bp) - 0.5;
  cell.x = mod(cell.x, 56.0);
  float b = h21(cell + 5.5);
  vec2 off = (vec2(h21(cell + 1.3), h21(cell + 8.9)) - 0.5) * 0.5;
  float rad = 0.04 + 0.09 * b, r = length(f - off);
  float bub = (1.0 - smoothstep(0.0, 0.03, abs(r - rad))) * 0.6 + (1.0 - smoothstep(0.0, rad, r)) * 0.12;
  c += vec3(0.7, 1.0, 1.0) * bub * step(0.70, b);
  return c;
}
// 3: crystal cave, glowing facets in dark rock.
vec3 skyCave(vec3 d){
  vec2 p = vec2(atan(d.x, d.z) * (44.0 / (2.0 * PI)), asin(clamp(d.y, -1.0, 1.0)) * 8.0);
  vec2 ip = floor(p), fp = fract(p), idc = vec2(0.0);
  float d1 = 9.0, d2 = 9.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 g = vec2(float(i), float(j)), cid = ip + g;
    cid.x = mod(cid.x, 44.0);
    float dd = length(g + vec2(h21(cid), h21(cid + 7.7)) - fp);
    if (dd < d1) { d2 = d1; d1 = dd; idc = cid; } else if (dd < d2) d2 = dd;
  }
  float edge = d2 - d1, hh = h21(idc + 3.1);
  vec3 cr = pal(hh * 12.0 + uTime * 0.05);
  float isCr = step(0.55, hh);
  float facet = 0.55 + 0.45 * step(0.5, fract((fp.x * (hh - 0.3) + fp.y) * 2.5 + hh * 9.0));   // cut faces catch the light differently
  float pulse = 0.6 + 0.4 * sin(uTime * (0.5 + hh * 2.0) + hh * 30.0);
  vec3 c = vec3(0.012, 0.008, 0.03) + vec3(0.02, 0.015, 0.04) * smoothstep(0.0, 0.3, edge);
  c += cr * cr * isCr * (0.10 + 0.90 * smoothstep(0.0, 0.45, edge)) * facet * pulse;
  c += cr * exp(-edge * 18.0) * 0.22 * isCr;
  c += vec3(1.0) * pow(max(0.0, 1.0 - d1 * 3.0), 8.0) * isCr * 0.7 * pulse;
  return c;
}
vec3 skyW(int w, vec3 d){
  if (w == 1) return skyClouds(d);
  if (w == 2) return skyOcean(d);
  if (w == 3) return skyCave(d);
  return skySpace(d);
}
vec3 sky(vec3 d){
  d = rotSky(d);
  vec3 c = skyW(uWA, d);
  if (uWMix > 0.001) c = mix(c, skyW(uWB, d), uWMix);
  return c;
}

void main(){
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  float cr = cos(uRoll), sr = sin(uRoll);
  uv = vec2(uv.x * cr - uv.y * sr, uv.x * sr + uv.y * cr);
  const float F = 0.8;
  vec3 d = normalize(vec3(uv + uLook, F));
  vec2 m = d.xy / max(d.z, 0.05);
  float dither = h21(gl_FragCoord.xy + fract(uTime) * 91.7);

  // Sky, with stars stretched away from the centre as speed rises.
  vec3 skyCol = vec3(0.0);
  float sb = uSpeed * 0.0012;
  for (int j = 0; j < 4; j++) {
    if (j >= uSkyN) break;
    float t = (float(j) + dither) / float(uSkyN);
    skyCol += sky(normalize(vec3(uv * (1.0 - sb * t) + uLook, F)));
  }
  skyCol *= 1.0 / float(uSkyN);

  // Find where this ray meets the tube wall.
  float z0 = 0.0, z1 = -1.0;
  for (int i = 1; i <= 56; i++) {
    float fi = float(i);
    float z = 0.15 * fi + 0.012 * fi * fi;
    if (length(uCam + m * z - uK * z * z) > 1.0) { z1 = z; break; }
    z0 = z;
  }
  vec3 col;
  float zHit = 1.0e9;
  if (z1 < 0.0) {
    col = sceneCol(mod(46.0 / L + uBase, PERIOD)) * 0.22;
  } else {
    for (int i = 0; i < 6; i++) {
      float zm = 0.5 * (z0 + z1);
      if (length(uCam + m * zm - uK * zm * zm) > 1.0) z1 = zm; else z0 = zm;
    }
    float z = 0.5 * (z0 + z1);
    zHit = z;
    vec2 P = uCam + m * z - uK * z * z;
    float a = atan(P.x, -P.y);
    float ndv = clamp(abs(dot(normalize(vec3(m, 1.0)), vec3(normalize(P), 0.0))) * 2.5, 0.0, 1.0);
    float v = (z + uFrac) / L;

    // Motion blur: smear the surface along the direction of travel, longer when faster.
    float blur = uSpeed * 0.017 / L;
    vec3 acc = vec3(0.0);
    for (int j = 0; j < 6; j++) {
      if (j >= uBlurN) break;
      vec4 s = surf(a, v + (float(j) + dither) / float(uBlurN) * blur, z, ndv);
      acc += mix(skyCol, s.rgb, s.a);
    }
    col = acc / float(uBlurN);
    float fog = 1.0 - exp(-z * 0.05);
    col = mix(col, sceneCol(mod(v + uBase, PERIOD)) * 0.10 + skyCol * 0.5, fog * 0.85);
  }

  col *= uLight;

  // Lights to catch: glowing hoops hanging in the slide ahead.
  for (int r = 0; r < 3; r++) {
    vec4 R = uRing[r];
    if (R.w <= 0.0 || R.x <= 0.05 || R.x > zHit) continue;
    vec2 Pr = uCam + m * R.x - uK * R.x * R.x;
    float rl = length(Pr - R.yz), dd = abs(rl - 0.34);
    float w = 0.014 + R.x * 0.006;                        // thicker with distance, so it never thins to nothing
    float g = exp(-dd * dd / (w * w)) * 1.7 + exp(-dd * 9.0) * 0.25 + exp(-rl * rl * 9.0) * 0.30;
    float fade = R.w * (1.0 - smoothstep(34.0, 46.0, R.x));
    col += (vec3(1.0, 0.84, 0.42) + 0.5 * pal(uTime * 0.4 + float(r) * 4.0)) * g * fade;
  }
  col += vec3(1.0, 0.9, 0.7) * uFlash * (0.2 + 0.6 * exp(-dot(uv, uv) * 2.5));

  // A caught light bursts: its hoop opens past the rider and throws out shards of the slide's glass.
  if (uBurst.x > 0.0) {
    float t = uBurst.x, o = 1.0 - pow(1.0 - t, 3.0), left = 1.0 - t;
    vec2 q = uv - (1.6 * uK - uLook);
    float r = length(q), an = atan(q.y, q.x) / (2.0 * PI) + 0.5;
    float rw = 0.012 + 0.05 * o, rd = r - (0.14 + 1.05 * o);
    col += (vec3(1.0, 0.9, 0.6) + pal(an * 12.0 + uBurst.y)) * exp(-rd * rd / (rw * rw)) * left * 1.5;
    for (int k = 0; k < 3; k++) {
      float N = 11.0 + float(k) * 4.0 + uBurst.z * 4.0, s = uBurst.y + float(k) * 19.7;
      float sec = an * N + h11(s) * N, id = mod(floor(sec), N);
      float h = h21(vec2(id, s)), h2 = h21(vec2(id + 31.0, s));
      float dist = 0.12 + o * (0.35 + 0.95 * h);
      float th = (fract(sec) - 0.5) / N * 2.0 * PI + (h2 - 0.5) * 0.12;
      vec2 e = vec2(r * cos(th) - dist, r * sin(th));      // shard's own space, pointing outward
      float ro = (h - 0.5) * 9.0 * t + h2 * 6.0;
      e = vec2(e.x * cos(ro) - e.y * sin(ro), e.x * sin(ro) + e.y * cos(ro));
      float size = (0.030 + 0.042 * h2) * (0.5 + o) * smoothstep(0.0, 0.35, left);
      float tri = max(abs(e.x) * 0.866 + e.y * 0.5, -e.y) - size * 0.5;
      vec3 g = pal(h * 12.0 + uBurst.y); g = g * g * 0.95 + 0.05;
      float glint = 0.75 + 0.6 * sin(ro * 3.0);
      col = mix(col, g * glint, (1.0 - smoothstep(-0.002, 0.003, tri)) * 0.95);
      col += g * exp(-max(tri, 0.0) * 60.0) * 0.35 * left;
    }
  }

  float vig = 1.0 - 0.32 * dot(uv, uv);
  col *= vig;
  col = 1.0 - exp(-col * 1.35);
  col = pow(col, vec3(0.4545));
  col += (dither - 0.5) / 255.0;
  outColor = vec4(col, 1.0);
}`;
