// What bright and hot things do to the air around them, in a game scene. No extra passes over the picture:
// Halo is the glow blur of the baked picture, worked out for each particle (blurring a sum = summing the blurred).
// Haze bends what is behind fire and shock rings, using one copy of the picture so far.
import * as THREE from 'three';
import { evalGradient } from './core_curves.js';
import { noiseTexture, quadCorners, setBlend } from './render_layers.js';

const ATTRS = /* glsl */ `
in vec2 corner; in vec2 iPos3; in vec2 iVel3; in float iSize; in float iRot; in vec4 iColor; in float iZ; in float iVz; in float iAge; in float iSeed;`;

// ---------- glow ----------
const GLOWS = { flash: 0, flame: 1, sparks: 2, gen: 3, ribbon: 3 };
export const glows = (L, effect) => L.type in GLOWS && L.blend !== 'alpha' && effect.glow >= 0.1 && effect.tonemap !== false && !effect.pixel && L.facing !== 'ground';
const HALO_VERT = (blow) => /* glsl */ `${blow}${ATTRS}
uniform int uKind; uniform float uSize, uStretch, uWidth, uHard, uGlow; uniform vec3 uTint;
out vec2 vAt; out vec3 vLight; out float vLen;
void main() {
  vec4 vc = viewMatrix * vec4(blown(vec3(iPos3, iZ)), 1.0);
  vec3 vel = (viewMatrix * vec4(iVel3, iVz, 0.0)).xyz;
  float sp = length(vel.xy), blur = 0.075 * uSize, len = 0.0, own;
  vec2 d = sp > 1e-5 ? vel.xy / sp : vec2(1.0, 0.0);
  if (uKind == 3) { len = sp; own = uWidth * iSize; }
  else if (uKind == 2) { len = uStretch * sp * iSize; own = uWidth * iSize * 0.3; vc.xy -= d * len * 0.5; }
  else own = iSize * 0.5 / (uHard + 1.5);
  float s = sqrt(own * own + blur * blur);                  // how wide it is once blurred
  float left = len > 0.0 ? own / s : own * own / (s * s);   // the same light over a wider place
  vec2 at = corner * 2.0 * vec2(len * 0.5 + 3.0 * s, 3.0 * s);
  vAt = at / s; vLen = len / s;
  vLight = (uKind == 1 ? uTint : iColor.rgb) * iColor.a * left * uGlow;
  gl_Position = projectionMatrix * vec4(vc.xy + d * at.x + vec2(-d.y, d.x) * at.y, vc.zw);
  float near = min(vc.z + 2.0 * s, vc.z * 0.4); vec4 q = projectionMatrix * vec4(vc.xy, near, 1.0); gl_Position.z = q.z / q.w * gl_Position.w;
}`;
const HALO_FRAG = /* glsl */ `
in vec2 vAt; in vec3 vLight; in float vLen; out vec4 fxOut;
float upTo(float x) { return 1.0 / (1.0 + exp(-1.7 * x)); }
void main() {
  float along = vLen > 0.0 ? upTo(vAt.x + vLen * 0.5) - upTo(vAt.x - vLen * 0.5) : exp(-0.5 * vAt.x * vAt.x);
  fxOut = vec4(vLight * max(along * exp(-0.5 * vAt.y * vAt.y) - 0.011, 0.0), 0.0);
}`;
export function haloMaterial(L, effect, { material, finish, blow, uniforms }) {
  const c = L.type === 'flame' ? evalGradient(L.ramp, 0.62) : [1, 1, 1], many = L.mode === 'stream' ? L.rate * (L.life[0] + L.life[1]) / 2 : L.count;
  const k = L.type === 'flame' ? L.intensity * Math.min(0.5, 3 / Math.max(1, many)) : 1; // the tongues of a fire share its light
  const m = material(HALO_VERT(blow), finish(HALO_FRAG), { ...uniforms, uKind: { value: L.type === 'gen' && L.primitive !== 'line' ? 0 : GLOWS[L.type] }, uSize: { value: 1 }, uStretch: { value: L.stretch ?? 0 },
    uWidth: { value: L.width ?? 0.03 }, uHard: { value: L.type === 'flame' ? 0.5 : L.hardness ?? 2 }, uGlow: { value: effect.glow }, uTint: { value: new THREE.Vector3(c[0] * k, c[1] * k, c[2] * k) } });
  setBlend(m, 'add'); m.blendDst = THREE.OneMinusSrcColorFactor;
  m.uniforms.uExposure.value = effect.exposure ?? 1;
  return m;
}

// ---------- hot air ----------
export const hazes = (L, effect) => (effect.haze ?? 1) > 0 && effect.tonemap !== false && !effect.pixel && L.enabled !== false && ((L.type === 'flame' && L.heatField !== false && !L.bands) || (L.type === 'ring' && L.facing !== 'ground'));
const BEHIND = new WeakMap(), PX = new THREE.Vector2();
// what has been drawn so far, copied once a frame. Only for the screen itself: the game's own off-screen pictures can be of any kind
function behind(renderer, tick) {
  if (renderer.getRenderTarget()) return null;
  renderer.getDrawingBufferSize(PX);
  let b = BEHIND.get(renderer);
  if (!b || b.w !== PX.x || b.h !== PX.y) { b?.map.dispose(); b = { w: PX.x, h: PX.y, map: new THREE.FramebufferTexture(PX.x, PX.y), tick: -1 }; b.map.minFilter = b.map.magFilter = THREE.LinearFilter; BEHIND.set(renderer, b); }
  if (b.tick !== tick) { b.tick = tick; renderer.copyFramebufferToTexture(b.map); }
  return b;
}
const HAZE_VERT = (blow) => /* glsl */ `${blow}${ATTRS}
uniform int uRing;
out vec2 vUv; out float vA, vSeed, vSize; out vec2 vScale;
void main() {
  vec4 vc = viewMatrix * vec4(blown(vec3(iPos3, iZ) + (uRing == 1 ? vec3(0.0) : vec3(0.0, iSize * 0.55, 0.0))), 1.0); // heat stands above its fire
  vUv = corner; vA = iColor.a; vSeed = iSeed; vSize = iSize;
  vec2 q = corner * iSize * (uRing == 1 ? 1.25 : 1.5);
  gl_Position = projectionMatrix * vec4(vc.xy + q, vc.zw);
  vScale = vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * 0.5 / gl_Position.w;
  float near = min(vc.z + iSize * 0.4, vc.z * 0.4); vec4 n = projectionMatrix * vec4(vc.xy, near, 1.0); gl_Position.z = n.z / n.w * gl_Position.w;
}`;
const HAZE_FRAG = /* glsl */ `
uniform sampler2D uBehind, uNoise; uniform vec2 uPx; uniform float uTime, uOn, uHaze; uniform int uRing;
in vec2 vUv; in float vA, vSeed, vSize; in vec2 vScale; out vec4 o;
void main() {
  if (uOn < 0.5) discard;
  float d = length(vUv) * 2.0, m; vec2 off;
  if (uRing == 1) { // a push outward: things behind its edge are squeezed
    float x = (d - 0.72) / 0.16; m = exp(-x * x * 2.0) * smoothstep(1.0, 0.9, d) * vA;
    off = -normalize(vUv + 1e-5) * vSize * 0.06 * m;
  } else {
    m = smoothstep(1.0, 0.2, d) * min(1.0, vA);
    vec2 p = vUv * vSize * 0.6 + vec2(vSeed * 3.0, vSeed - uTime * 0.35);
    off = (vec2(texture(uNoise, p).r, texture(uNoise, p + vec2(0.37, 0.61)).r) - 0.5) * vSize * 0.11 * m;
  }
  if (m < 0.01) discard;
  vec2 uv = gl_FragCoord.xy / uPx + off * vScale * uHaze;
  o = vec4(texture(uBehind, clamp(uv, 0.001, 0.999)).rgb, smoothstep(0.0, 0.15, m)); o.rgb *= o.a;
}`;
export class Haze extends THREE.Mesh {
  constructor(L, effect, blow, uniforms, tick) {
    super(quadCorners(), new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: HAZE_VERT(blow), fragmentShader: HAZE_FRAG, transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { ...uniforms, uBehind: { value: null }, uNoise: { value: noiseTexture() }, uPx: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 }, uOn: { value: 0 }, uHaze: { value: effect.haze ?? 1 }, uRing: { value: L.type === 'ring' ? 1 : 0 } } }));
    setBlend(this.material, 'alpha');
    Object.assign(this, { frustumCulled: false, matrixAutoUpdate: false, renderOrder: -1 }); // behind the fire itself
    this.onBeforeRender = (renderer) => {
      const b = behind(renderer, tick()), u = this.material.uniforms;
      u.uOn.value = b ? 1 : 0;
      if (b) { u.uBehind.value = b.map; u.uPx.value.set(b.w, b.h); }
      this.material.uniformsNeedUpdate = true;
    };
  }
}
