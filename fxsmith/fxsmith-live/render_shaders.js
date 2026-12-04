// GLSL (WebGL2 / GLSL ES 3.0). Integer hashing keeps noise identical every run.

// Noise comes from a tileable texture built once from integer hashes (src/core/noisetex.js).
// One texture lookup per sample keeps fill cost low; values are identical every run.
export const NOISE = /* glsl */ `
uniform sampler2D uNoise;
float nz(vec2 p) { return texture(uNoise, p).r; }
float nz2(vec2 p) { return texture(uNoise, p).g; }
// seamless loop: blend the pattern at t and at t - D
float flowNoise(vec2 p, float t, float scroll, float D) {
  vec2 a = p + vec2(0.0, -t * scroll);
  if (D <= 0.0) return nz(a);
  vec2 b = p + vec2(0.0, -(t - D) * scroll);
  return mix(nz(a), nz(b), t / D);
}
`;

export const PARTICLE_VERT = /* glsl */ `
in vec2 corner;
in vec2 iPos3; in vec2 iVel3; in float iSize; in float iRot; in vec4 iColor; in float iAge; in float iSeed; in float iZ; in float iVz;
uniform int uType, uFacing, uFront;
uniform float uStretch, uWidth, uGlow;
out vec2 vUv; out vec4 vColor; out float vAge; out float vSeed; out vec2 vWorld; out float vTaper;
void main() {
  // billboards are built in view space around the projected centre; with the front camera
  // the view matrix is the identity, so this is exactly the old flat path
  vec4 vc = modelViewMatrix * vec4(iPos3, iZ, 1.0);
  vec2 iPos = vc.xy;
  vec2 iVel = (modelViewMatrix * vec4(iVel3, iVz, 0.0)).xy;
  vec2 p, anchor;
  vTaper = 1.0;
  if (uType == 5) { // line primitive: iVel = segment vector, iSize = width scale, iRot = taper (tip/base width)
    float len = length(iVel);
    vec2 d = len > 1e-6 ? iVel / len : vec2(1.0, 0.0);
    vec2 n = vec2(-d.y, d.x);
    float w = uWidth * iSize * uGlow; // half width including the glow
    p = iPos + d * corner.x * (len + w) + n * corner.y * 2.0 * w;
    vTaper = iRot;
  } else if (uType == 2) { // sparks: oriented along velocity
    float sp = length(iVel);
    vec2 d = sp > 1e-5 ? iVel / sp : vec2(1.0, 0.0);
    vec2 n = vec2(-d.y, d.x);
    float len = uStretch * sp * iSize + uWidth * iSize;
    p = iPos + d * (corner.x - 0.5) * len + n * corner.y * uWidth * iSize;
  } else {
    float c = cos(iRot), s = sin(iRot);
    vec2 q = corner * iSize;
    if (uType == 4) q.y *= 1.35; // flames are taller than wide
    p = iPos + vec2(c * q.x - s * q.y, s * q.x + c * q.y);
    if (uType == 4) { p = iPos + q; anchor = iPos3 + q; } // keep flames upright
  }
  vUv = corner; vColor = iColor; vAge = iAge; vSeed = iSeed; vWorld = p;
  // turned camera: flame noise follows the particle's world position, not the screen
  if (uFront == 0 && uType == 4) vWorld = anchor;
  if (uFacing == 1 && uType != 2 && uType != 5) { // lying on the ground: the quad spans world x and z
    vec2 off = p - iPos;
    vec3 w = vec3(iPos3.x + off.x, iPos3.y, iZ - off.y);
    vWorld = vec2(w.x, -w.z);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(w, 1.0);
  } else {
    gl_Position = projectionMatrix * vec4(p, vc.z, vc.w);
  }
}
`;

export const PARTICLE_FRAG = /* glsl */ `
${NOISE}
uniform int uType;
uniform float uHardness, uThickness, uBreakup, uSoft, uNoiseScale, uShade, uScroll, uTime, uLoopD, uHeatGain, uGlow, uSolid;
uniform vec2 uErosion;
uniform float uSeedOff;
// sheet layers: premultiplied flipbook atlas (cols, rows, frames), frame range over life, blend, undo final tonemap
uniform sampler2D uSheet;
uniform vec3 uSheetGrid;
uniform vec2 uSheetRange;
uniform float uFrameBlend, uUntone, uSheetEdge;
out vec4 fxOut;
in vec2 vUv; in vec4 vColor; in float vAge; in float vSeed; in vec2 vWorld; in float vTaper;

vec4 sheetCell(float f, vec2 uv) {
  float col = mod(f, uSheetGrid.x), row = floor(f / uSheetGrid.x);
  // image row 0 is the top; uv.y goes up
  return texture(uSheet, vec2((col + uv.x) / uSheetGrid.x, (row + 1.0 - uv.y) / uSheetGrid.y));
}

void main() {
  float m = 0.0;
  vec3 rgb = vColor.rgb;
  float d = length(vUv) * 2.0;
  if (uType == 6) { // sheet: baked frames (already shaded, premultiplied)
    vec2 uv = clamp(vUv + 0.5, 0.0, 1.0);
    float fr = mix(uSheetRange.x, uSheetRange.y, vAge) * (uSheetGrid.z - 1.0);
    float f0 = clamp(floor(fr), 0.0, uSheetGrid.z - 1.0), f1 = min(f0 + 1.0, uSheetGrid.z - 1.0);
    vec4 c = mix(sheetCell(f0, uv), sheetCell(f1, uv), uFrameBlend > 0.5 ? fr - f0 : 0.0);
    // the frames were tonemapped when baked; undo the final tonemap so they come out as baked
    if (uUntone > 0.5) c.rgb = -log(1.0 - min(c.rgb, vec3(0.995))) / 1.4;
    // soft border: the sim box edge would otherwise show as a straight line
    vec2 ed = min(uv, 1.0 - uv);
    float edge = uSheetEdge > 0.0 ? smoothstep(0.0, uSheetEdge, ed.x) * smoothstep(0.0, uSheetEdge, ed.y) : 1.0;
    fxOut = vec4(c.rgb * vColor.rgb, c.a) * vColor.a * edge;
    return;
  }
  if (uType == 0) { // flash
    float f = clamp(1.0 - d, 0.0, 1.0);
    m = pow(f, uHardness) + 0.25 * pow(f, uHardness * 0.35) * f;
  } else if (uType == 1) { // ring
    float R = 1.0 - uThickness;
    float x = (d - R) / max(uThickness, 1e-3);
    m = exp(-x * x * 3.0) * step(d, 1.0);
    float ang = atan(vUv.y, vUv.x);
    float n = nz2(vec2(ang / 6.2831853 + 0.5, vSeed + vAge * 0.15));
    m *= mix(1.0, smoothstep(0.35, 0.65, n), uBreakup);
  } else if (uType == 5) { // line: hot core + glow, or a solid hard-edged blade (uSolid)
    float along = vUv.x + 0.5;
    float tw = max(mix(1.0, vTaper, clamp(along, 0.0, 1.0)), 0.02);
    float a = vUv.y * 2.0 * uGlow / tw; // distance from the axis in core half-widths
    if (uSolid > 0.5) {
      m = smoothstep(1.12, 0.88, abs(a));
      rgb *= 0.7 + 0.6 * smoothstep(1.0, 0.0, abs(a + 0.35)); // lit edge on one side
    } else {
      m = exp(-a * a * 2.5) + 0.45 * exp(-abs(a) * 1.1);
      rgb = mix(rgb, vec3(max(rgb.r, max(rgb.g, rgb.b))), exp(-a * a * 6.0) * 0.55);
    }
  } else if (uType == 2) { // sparks
    float across = 1.0 - abs(vUv.y) * 2.0;
    float along = vUv.x + 0.5; // 0 tail .. 1 head
    m = across * across * smoothstep(0.0, 0.7, along) * smoothstep(1.0, 0.85, along);
    m += 0.6 * exp(-pow((along - 0.88) * 9.0, 2.0)) * across; // hot head
  } else if (uType == 3) { // puff
    float n = nz(vUv * uNoiseScale / 8.0 + vec2(vSeed * 7.3 + uSeedOff, vSeed * 3.1 + vAge * 0.08));
    float radial = 1.0 - smoothstep(0.15, 0.5, length(vUv));
    float dens = radial * (0.35 + 0.9 * n);
    float thr = mix(uErosion.x, uErosion.y, vAge);
    m = smoothstep(thr, thr + uSoft, dens);
    float lit = clamp(vUv.y + 0.5 + (n - 0.5) * 0.8, 0.0, 1.0);
    rgb *= mix(1.0 - uShade, 1.0 + uShade * 0.3, lit);
  } else if (uType == 4) { // flame -> heat (colour comes later from the ramp)
    vec2 q = vUv * vec2(2.0, 1.5);
    // fade to zero before the quad edge, otherwise the heat is cut in a straight line
    float edge = smoothstep(0.5, 0.36, abs(vUv.x)) * smoothstep(0.5, 0.36, abs(vUv.y));
    float blob = (exp(-dot(q, q) * 3.2) - 0.04) * edge;
    vec2 np = vWorld * vec2(1.0, 0.5) * uNoiseScale / 8.0 + vec2(uSeedOff + vSeed * 0.13, 0.0);
    float n = flowNoise(np, uTime, uScroll / 8.0, uLoopD);
    float thr = mix(uErosion.x, uErosion.y, vAge);
    float e = smoothstep(thr - uSoft, thr + uSoft, n * 0.8 + blob * 0.6);
    m = max(blob, 0.0) * e * vColor.a * uHeatGain * 0.55;
    fxOut = vec4(m, 0.0, 0.0, 0.0);
    return;
  }
  float a = clamp(m, 0.0, 4.0) * vColor.a;
  fxOut = vec4(rgb * a, min(a, 1.0));
}
`;

export const FULLSCREEN_VERT = /* glsl */ `
in vec2 corner;
out vec2 vUv;
void main() { vUv = corner + 0.5; gl_Position = vec4(corner * 2.0, 0.0, 1.0); }
`;

export const FLAME_COMPOSITE_FRAG = /* glsl */ `
${NOISE}
uniform sampler2D uHeat; uniform sampler2D uRamp;
uniform float uDistort, uTime, uScroll, uLoopD, uIntensity, uSeedOff, uBands, uCarve;
out vec4 fxOut;
in vec2 vUv;
void main() {
  vec2 p = vUv * vec2(0.9, 0.45) + vec2(uSeedOff, 0.0);
  vec2 off = vec2(flowNoise(p, uTime, uScroll / 5.0, uLoopD) - 0.5,
                  flowNoise(p + vec2(0.37, 0.61), uTime, uScroll / 5.0, uLoopD) - 0.5) * uDistort * 2.0;
  // displacement grows with height so the base stays planted and the tips lick
  float h = texture(uHeat, vUv + off * vec2(1.0, 0.5) * (0.35 + vUv.y)).r;
  float carve = flowNoise(vUv * vec2(1.6, 0.8) + vec2(uSeedOff + 0.5, 0.0), uTime, uScroll / 4.0, uLoopD);
  // (toon mode only) carve grows with height so tongues split near the top and the base stays solid;
  // with carve=1 and bands=0 this is the original formula, so existing presets keep their pixels
  if (uBands > 0.5) {
    // toon: vertically stretched noise eats the heat more the higher it goes, so the top splits
    // into separate tongues while the base stays one solid mass
    float cn = flowNoise(vUv * vec2(1.5, 1.1) + vec2(uSeedOff + 0.5, 0.0), uTime, uScroll / 4.0, uLoopD);
    // scale (not subtract) so the outline follows the heat instead of a fixed height
    float rise = smoothstep(0.1, 1.0, vUv.y);
    // pull heat upward where the noise is high: streaks become tongues
    vec2 wuv = vUv + off * vec2(1.0, 0.5) * (0.35 + vUv.y) - vec2(0.0, uCarve * 0.3 * rise * cn);
    h = max(h, texture(uHeat, wuv).r * (0.6 + 0.6 * cn));
    h *= clamp(1.0 - uCarve * rise * (1.1 - 1.4 * cn), 0.0, 1.3);
  } else {
    h *= (1.0 - 0.45 * uCarve) + 0.9 * uCarve * carve; // carve=1: the original formula
  }
  if (uBands > 0.5) {
    // toon: snap heat to flat colour bands with a one-pixel anti-aliased edge
    float x = clamp(h, 0.0, 0.999) * uBands;
    float aa = max(fwidth(x), 1e-4);
    float q = min(floor(x) + smoothstep(1.0 - aa, 1.0, fract(x)), uBands - 1.0) / uBands; // the top band has no edge above it
    vec4 c = texture(uRamp, vec2(clamp(q, 0.0, 1.0) + 0.5 / 256.0, 0.5));
    fxOut = vec4(c.rgb * uIntensity * c.a, c.a);
    return;
  }
  vec4 c = texture(uRamp, vec2(clamp(h, 0.0, 1.0), 0.5));
  float over = max(h - 1.0, 0.0);
  vec3 rgb = c.rgb * uIntensity * (1.0 + over * 0.8);
  fxOut = vec4(rgb * c.a, c.a);
}
`;

export const BLUR_FRAG = /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uDir;
out vec4 fxOut;
in vec2 vUv;
void main() {
  vec4 s = texture(uSrc, vUv) * 0.227027;
  s += (texture(uSrc, vUv + uDir * 1.384615) + texture(uSrc, vUv - uDir * 1.384615)) * 0.316216;
  s += (texture(uSrc, vUv + uDir * 3.230769) + texture(uSrc, vUv - uDir * 3.230769)) * 0.070270;
  fxOut = s;
}
`;

export const FINAL_FRAG = /* glsl */ `
uniform sampler2D uHdr; uniform sampler2D uBloomA; uniform sampler2D uBloomB;
uniform float uGlow, uExposure, uTonemap;
out vec4 fxOut;
in vec2 vUv;
void main() {
  vec4 c = texture(uHdr, vUv);
  vec4 b = texture(uBloomA, vUv) * 0.6 + texture(uBloomB, vUv) * 0.4;
  c += b * uGlow;
  // toon colours stay exact (no filmic roll-off); everything else is tonemapped
  vec3 rgb = uTonemap > 0.5 ? 1.0 - exp(-c.rgb * uExposure * 1.4) : clamp(c.rgb * uExposure, 0.0, 1.0);
  float a = clamp(max(c.a, max(rgb.r, max(rgb.g, rgb.b))), 0.0, 1.0);
  rgb = min(rgb, vec3(a));
  fxOut = vec4(rgb, a); // premultiplied
}
`;

export const DISPLAY_FRAG = /* glsl */ `
uniform sampler2D uImg; uniform int uBg; uniform vec2 uPx;
out vec4 fxOut;
in vec2 vUv;
void main() {
  vec4 c = texture(uImg, vUv);
  vec3 bg;
  if (uBg == 1) { vec2 g = floor(vUv * uPx / 16.0); bg = mix(vec3(0.16), vec3(0.22), mod(g.x + g.y, 2.0)); }
  else if (uBg == 2) bg = vec3(0.0);
  else { float v = mix(0.05, 0.11, vUv.y); bg = vec3(v, v * 1.02, v * 1.12); }
  fxOut = vec4(bg * (1.0 - c.a) + c.rgb, 1.0);
}
`;

// ---- mesh layers: one instanced grid (uv 0..1); the shape is built here from the uv, so every
// shape shares one geometry. Instance slots: iPos3/iZ centre, iSize radius, iVel3.x height, iRot spin (y axis).
export const MESH_VERT = /* glsl */ `
in vec2 iPos3; in vec2 iVel3; in float iSize; in float iRot; in vec4 iColor; in float iAge; in float iSeed; in float iZ; in float iVz;
uniform int uShape; // 0 tube, 1 sphere, 2 dome, 3 ring, 4 custom model (position, normal, uv from the file)
uniform float uTopR, uInner, uSweep, uTilt, uRoll;
out vec2 vUv; out vec4 vColor; out float vAge; out float vSeed; out vec3 vN; out vec3 vV;
const float TAU = 6.2831853;
void main() {
  float u = uv.x, v = uv.y;
  vec3 p, n;
  if (uShape == 0) {
    float a = u * TAU, r = mix(1.0, uTopR, v);
    p = vec3(cos(a) * r * iSize, v * iVel3.x, sin(a) * r * iSize);
    n = normalize(vec3(cos(a) * iVel3.x, (1.0 - uTopR) * iSize, sin(a) * iVel3.x));
  } else if (uShape == 1 || uShape == 2) {
    float a = u * TAU, ph = uShape == 1 ? (1.0 - v) * 3.14159265 : (1.0 - v) * 1.57079633;
    n = vec3(sin(ph) * cos(a), cos(ph), sin(ph) * sin(a));
    p = vec3(n.x * iSize, n.y * iSize * iVel3.x, n.z * iSize);
  } else if (uShape == 4) {
    p = position * vec3(iSize, iSize * iVel3.x, iSize);
    n = normalize(normal * vec3(iVel3.x, 1.0, iVel3.x) + 1e-6);
  } else {
    float a = (u - 0.5) * uSweep, r = mix(uInner, 1.0, v);
    p = vec3(cos(a) * r * iSize, 0.0, sin(a) * r * iSize);
    n = vec3(0.0, 1.0, 0.0);
  }
  float c = cos(iRot), s = sin(iRot);
  p = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); n = vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z);
  float ct = cos(uTilt), st = sin(uTilt);
  p = vec3(p.x, ct * p.y - st * p.z, st * p.y + ct * p.z); n = vec3(n.x, ct * n.y - st * n.z, st * n.y + ct * n.z);
  float cr = cos(uRoll), sr = sin(uRoll);
  p = vec3(cr * p.x - sr * p.y, sr * p.x + cr * p.y, p.z); n = vec3(cr * n.x - sr * n.y, sr * n.x + cr * n.y, n.z);
  vec4 w = modelViewMatrix * vec4(vec3(iPos3, iZ) + p, 1.0);
  vN = normalize((modelViewMatrix * vec4(n, 0.0)).xyz);
  vV = projectionMatrix[3][3] > 0.5 ? vec3(0.0, 0.0, 1.0) : normalize(-w.xyz); // ortho: parallel view rays
  vUv = vec2(u, v); vColor = iColor; vAge = iAge; vSeed = iSeed;
  gl_Position = projectionMatrix * w;
}
`;

export const MESH_FRAG = /* glsl */ `
${NOISE}
uniform int uShape;
uniform float uTileU, uTileV, uTwist, uScroll, uSwirl, uNoiseScale, uSoft, uFresnel, uEdge, uSweepTime, uTrail, uTime, uLoopD, uSeedOff;
uniform vec2 uErosion;
out vec4 fxOut;
in vec2 vUv; in vec4 vColor; in float vAge; in float vSeed; in vec3 vN; in vec3 vV;
// scrolling noise along (swirl, scroll); loops seamlessly like flowNoise (blend t and t - D)
float meshNoise(vec2 p, float t) {
  vec2 d = vec2(-uSwirl, -uScroll) / 4.0;
  float a = nz(p + d * t);
  if (uLoopD <= 0.0) return a;
  return mix(a, nz(p + d * (t - uLoopD)), t / uLoopD);
}
void main() {
  // integer tiles around keep the seam closed (the noise texture repeats every 1.0)
  // twist shears the pattern so streaks spiral up the shape
  vec2 p = vec2(vUv.x * uTileU + vUv.y * uTwist, vUv.y * uTileV) * uNoiseScale / 4.0 + vec2(uSeedOff + vSeed, vSeed * 0.37);
  float n = meshNoise(p, uTime) * 0.75 + meshNoise(p * 2.0 + 0.31, uTime) * 0.25;
  float thr = mix(uErosion.x, uErosion.y, vAge);
  float m = smoothstep(thr, thr + uSoft, n);
  if (uShape != 1 && uShape != 4) m *= smoothstep(0.0, uEdge + 1e-3, vUv.y) * smoothstep(1.0, 1.0 - uEdge - 1e-3, vUv.y);
  float fr = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  m *= mix(1.0, 0.25 + 1.6 * fr * fr, uFresnel);
  if (uShape == 3 && uSweepTime > 0.0) { // arc drawn from start to end, brightest at the head
    float head = clamp(vAge / uSweepTime, 0.0, 1.0) * (1.0 + uTrail);
    float w = (head - vUv.x) / uTrail;
    m *= step(0.0, w) * smoothstep(1.0, 0.0, w) * smoothstep(0.0, 0.03, w);
  }
  float a = clamp(m, 0.0, 4.0) * vColor.a;
  fxOut = vec4(vColor.rgb * a, min(a, 1.0));
}
`;
