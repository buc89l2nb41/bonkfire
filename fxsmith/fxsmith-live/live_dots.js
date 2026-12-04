// Pixel art for effects that move live: the whole effect is drawn aside, turned into big dots with few flat colours
// (the same rules as src/export/pixel.js), and put back into the scene. The dots are fixed to the effect, not to the screen.
import * as THREE from 'three';
import { STRIDE } from './core_sim.js';
import { srgbToLab } from './core_color.js';
import { quadCorners } from './render_layers.js';

// draw a scene into a picture without disturbing the game's renderer
const OLD = new THREE.Color(), CLEAR = new THREE.Color(0);
export function drawAside(renderer, target, scene, camera) {
  const old = renderer.getRenderTarget(), auto = renderer.autoClear, alpha = renderer.getClearAlpha(), shadow = renderer.shadowMap.autoUpdate, xr = renderer.xr.enabled, was = renderer.getClearColor(OLD).getHex(THREE.LinearSRGBColorSpace);
  renderer.setClearColor(CLEAR, 0); renderer.autoClear = true; renderer.shadowMap.autoUpdate = false; renderer.xr.enabled = false;
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  renderer.setRenderTarget(old);
  renderer.setClearColor(OLD.setHex(was, THREE.LinearSRGBColorSpace), alpha); renderer.autoClear = auto; renderer.shadowMap.autoUpdate = shadow; renderer.xr.enabled = xr;
}

const MAX = 32, MOST = 512; // colours, dots across
const pass = (fragmentShader, uniforms, more) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, fragmentShader, uniforms, toneMapped: false, depthWrite: false, ...more });

// many pixels -> one dot: is something there, and which of the few colours is it
const SHRINK = pass(/* glsl */ `
uniform sampler2D uBig; uniform int uMany, uCount; uniform vec3 uRgb[${MAX}], uLab[${MAX}];
out vec4 o;
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
vec3 lab(vec3 c) {
  vec3 v = mat3(0.4124, 0.2126, 0.0193, 0.3576, 0.7152, 0.1192, 0.1805, 0.0722, 0.9505) * lin(c) / vec3(0.95047, 1.0, 1.08883);
  vec3 f = mix(7.787 * v + 16.0 / 116.0, pow(v, vec3(1.0 / 3.0)), step(0.008856, v));
  return vec3(116.0 * f.y - 16.0, 500.0 * (f.x - f.y), 200.0 * (f.y - f.z));
}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy) * uMany;
  float sum = 0.0, top = 0.0, w = 0.0, w3 = 0.0; vec3 c = vec3(0.0);
  for (int j = 0; j < uMany; j++) for (int i = 0; i < uMany; i++) {
    vec4 p = texelFetch(uBig, at + ivec2(i, j), 0);
    float a = clamp(max(p.a, max(p.r, max(p.g, p.b))), 0.0, 1.0);
    if (a < 0.002) continue;
    sum += a; top = max(top, a); w += a * a; w3 += a * a * a;
    c += srgb(clamp(p.rgb / a, 0.0, 1.0)) * a * a * a;
  }
  o = vec4(0.0);
  if ((sum / float(uMany * uMany) + top) * 0.5 <= 0.34) return;
  c = clamp(c / (w * sqrt(w3 / w)), 0.0, 1.0);
  if (uCount == 0) { float v = max(c.r, max(c.g, c.b)); o = vec4(c / max(v, 0.01) * ceil(v * 4.0) / 4.0, 1.0); return; }
  vec3 l = lab(c); float best = 1e9;
  for (int k = 0; k < uCount; k++) { float d = distance(l, uLab[k]); if (d < best) { best = d; o = vec4(uRgb[k], 1.0); } }
}`, { uBig: { value: null }, uMany: { value: 4 }, uCount: { value: 0 }, uRgb: { value: null }, uLab: { value: null } }, {
  vertexShader: 'in vec2 corner; void main() { gl_Position = vec4(corner * 2.0, 0.0, 1.0); }', depthTest: false, blending: THREE.NoBlending });
SHRINK.uniforms.uRgb.value = Array.from({ length: MAX }, () => new THREE.Vector3()); SHRINK.uniforms.uLab.value = Array.from({ length: MAX }, () => new THREE.Vector3());
const shrinkScene = new THREE.Scene(), flat = new THREE.Camera();
{ const q = new THREE.Mesh(quadCorners(), SHRINK); q.geometry.instanceCount = 1; q.frustumCulled = false; shrinkScene.add(q); }

const VERT = /* glsl */ `
in vec2 corner; uniform vec3 uMid; uniform float uHalf; out vec2 vUv;
void main() {
  vec4 p = vec4(uMid.xy + corner * 2.0 * uHalf, uMid.z, 1.0);
  vUv = corner + 0.5;
  gl_Position = projectionMatrix * p;
  float near = min(uMid.z + uHalf * 0.5, uMid.z * 0.4); vec4 q = projectionMatrix * vec4(p.xy, near, 1.0); gl_Position.z = q.z / q.w * gl_Position.w;
}`;
// lone dots are dropped (they read as noise, except rain and snow) and shapes get a dark line around them
const FRAG = /* glsl */ `
uniform sampler2D uDots; uniform int uN; uniform vec3 uInk; uniform float uLine, uLone;
in vec2 vUv; out vec4 o;
float on(ivec2 p) { return p.x < 0 || p.y < 0 || p.x >= uN || p.y >= uN ? 0.0 : texelFetch(uDots, p, 0).a; }
bool shape(ivec2 p) {
  if (on(p) < 0.5) return false;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) if ((x != 0 || y != 0) && on(p + ivec2(x, y)) > 0.5) return true;
  return false;
}
void main() {
  ivec2 p = ivec2(clamp(floor(vUv * float(uN)), 0.0, float(uN - 1)));
  vec3 c = texelFetch(uDots, p, 0).rgb;
  if (on(p) < 0.5 || (uLone < 0.5 && !shape(p))) {
    if (uLine < 0.5 || on(p) > 0.5 || !(shape(p + ivec2(1, 0)) || shape(p - ivec2(1, 0)) || shape(p + ivec2(0, 1)) || shape(p - ivec2(0, 1)))) discard;
    c = uInk;
  }
  c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  o = linearToOutputTexel(vec4(c, 1.0));
}`;

const PICS = new Map(); // dots across -> pictures. Every effect borrows them while it is drawn
function pics(n) {
  if (!PICS.has(n)) {
    const many = n > 256 ? 2 : 4, o = { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
    PICS.set(n, { many, big: new THREE.WebGLRenderTarget(n * many, n * many, { ...o, type: THREE.HalfFloatType }), small: new THREE.WebGLRenderTarget(n, n, o) });
  }
  return PICS.get(n);
}

export class Dots extends THREE.Mesh {
  constructor(effect, layers) {
    const hexes = (effect.pixelPalette ?? []).slice(0, MAX), rgb = hexes.map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
    const lab = rgb.map((c) => srgbToLab(...c)), dark = rgb[lab.reduce((b, l, i) => (l[0] < (lab[b]?.[0] ?? 1e9) ? i : b), 0)] ?? [0, 0, 0];
    super(quadCorners(), pass(FRAG, { uDots: { value: null }, uN: { value: 64 }, uMid: { value: new THREE.Vector3() }, uHalf: { value: 1 }, uLine: { value: effect.pixelOutline === false ? 0 : 1 },
      uLone: { value: effect.profile === 'weather' ? 1 : 0 }, uInk: { value: new THREE.Vector3(...dark.map((v) => Math.round(v * 0.3 + 10) / 255)) } }, { vertexShader: VERT, transparent: true }));
    this.geometry.instanceCount = 1;
    Object.assign(this, { effect, made: layers, rgb, lab, frustumCulled: false, matrixAutoUpdate: false, mid: new THREE.Vector3(), at: new THREE.Vector3(), reach: 1, dot: 0.03 });
    this.inner = new THREE.Scene(); this.inner.matrixWorldAutoUpdate = false; this.inner.add(...layers);
    this.eye = new THREE.OrthographicCamera();
    this.onBeforeRender = (renderer, _, camera) => this.draw(renderer, camera);
  }

  sync(fx, camera) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    for (const l of this.made) {
      l.sync(fx, camera);
      const b = fx.bufs[l.li], n = fx.counts[l.li], L = l.L, long = L.type === 'ribbon' || L.type === 'line' || L.primitive === 'line';
      for (let i = 0; i < n; i++) {
        const o = i * STRIDE, v = Math.hypot(b[o + 2], b[o + 3], b[o + 13]), size = b[o + 4];
        const r = L.type === 'mesh' ? size * Math.max(1, v) * 1.1 : size * 0.75 + (long ? v * 0.5 : L.stretch ? v * L.stretch * size : 0);
        [0, 1, 12].forEach((k, a) => { lo[a] = Math.min(lo[a], b[o + k] - r); hi[a] = Math.max(hi[a], b[o + k] + r); });
      }
    }
    this.visible = this.made.some((l) => l.visible);
    if (!this.visible) return;
    this.mid.set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2); this.at.set(...fx.at);
    this.dot = 2 * fx.size / this.effect.pixel;
    this.reach = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 + this.dot * 2 + (this.made.some((l) => l.L.live?.follow) ? fx.size * 2.5 * (1 - Math.exp(-Math.hypot(...fx.lean) / 4)) : 0); // room to bend
    this.matrixWorld.setPosition(this.at);
  }

  draw(renderer, camera) {
    let { dot } = this, n = 64;
    while (2 * this.reach / dot > MOST) dot *= 2; // a very wide effect gets bigger dots
    while (n < 2 * this.reach / dot) n *= 2;
    const u = this.material.uniforms, { big, small, many } = pics(n), half = n * dot / 2, s = SHRINK.uniforms, e = this.eye;
    const m = this.mid.clone().applyMatrix4(camera.matrixWorldInverse), a = this.at.clone().applyMatrix4(camera.matrixWorldInverse);
    m.x = a.x + Math.round((m.x - a.x) / dot) * dot; m.y = a.y + Math.round((m.y - a.y) / dot) * dot; // dots stay where they are while the effect changes shape
    const back = this.reach * 2 + 1;
    Object.assign(e, { left: -half, right: half, top: half, bottom: -half, near: 0.01, far: back * 2 }); e.updateProjectionMatrix();
    e.quaternion.setFromRotationMatrix(new THREE.Matrix4().extractRotation(camera.matrixWorld));
    e.position.copy(m).setZ(m.z + back).applyMatrix4(camera.matrixWorld); e.updateMatrixWorld();
    drawAside(renderer, big, this.inner, e);
    s.uBig.value = big.texture; s.uMany.value = many; s.uCount.value = this.rgb.length;
    this.rgb.forEach((c, i) => { s.uRgb.value[i].set(c[0] / 255, c[1] / 255, c[2] / 255); s.uLab.value[i].set(...this.lab[i]); });
    drawAside(renderer, small, shrinkScene, flat);
    u.uDots.value = small.texture; u.uN.value = n; u.uMid.value.copy(m); u.uHalf.value = half;
  }

  free() { this.removeFromParent(); this.geometry.dispose(); this.material.dispose(); for (const l of this.made) l.free(); }
}
