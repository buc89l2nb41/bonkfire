// What drawing a particle layer needs, shared by the editor's pipeline and the player that runs inside games.
import * as THREE from 'three';
import { STRIDE } from './core_sim.js';
import { evalGradient } from './core_curves.js';
import { buildNoiseTexture } from './core_noisetex.js';

const TYPE_ID = { flash: 0, ring: 1, sparks: 2, puff: 3, flame: 4, line: 5, ribbon: 5, sheet: 6 };
const SHAPE_ID = { tube: 0, sphere: 1, dome: 2, ring: 3, custom: 4 };

let NOISE_TEX = null;
export function noiseTexture() {
  if (!NOISE_TEX) {
    const { data, size } = buildNoiseTexture(256);
    NOISE_TEX = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    NOISE_TEX.wrapS = NOISE_TEX.wrapT = THREE.RepeatWrapping;
    NOISE_TEX.minFilter = NOISE_TEX.magFilter = THREE.LinearFilter;
    NOISE_TEX.needsUpdate = true;
  }
  return NOISE_TEX;
}
let GRID = null; // shared uv grid for mesh layers (64 around x 24 along)
export function meshGrid() {
  if (!GRID) GRID = new THREE.PlaneGeometry(1, 1, 64, 24);
  const g = new THREE.InstancedBufferGeometry();
  g.setIndex(GRID.index); g.setAttribute('position', GRID.attributes.position); g.setAttribute('uv', GRID.attributes.uv);
  return g;
}

// n: squares across. More than one lets a big picture bend
export function quadCorners(n = 1) {
  const g = new THREE.InstancedBufferGeometry(), at = [], index = [];
  if (n === 1) { at.push(-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5); index.push(0, 1, 2, 0, 2, 3); }
  else {
    for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) at.push(x / n - 0.5, y / n - 0.5);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = y * (n + 1) + x; index.push(a, a + 1, a + n + 2, a, a + n + 2, a + n + 1); }
  }
  g.setAttribute('corner', new THREE.BufferAttribute(new Float32Array(at), 2));
  g.setIndex(index);
  return g;
}

export function setBlend(mat, mode) {
  mat.blending = THREE.CustomBlending;
  mat.blendEquation = THREE.AddEquation;
  mat.blendSrc = THREE.OneFactor;
  mat.blendDst = mode === 'alpha' ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor;
  mat.blendSrcAlpha = THREE.OneFactor;
  mat.blendDstAlpha = mode === 'alpha' ? THREE.OneMinusSrcAlphaFactor : THREE.OneFactor;
}

export function rampTexture(stops) {
  const W = 256, data = new Uint8Array(W * 4);
  for (let i = 0; i < W; i++) {
    const c = evalGradient(stops, i / (W - 1));
    for (let j = 0; j < 4; j++) data[i * 4 + j] = Math.round(Math.min(1, Math.max(0, c[j])) * 255);
  }
  const t = new THREE.DataTexture(data, W, 1, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

export const particleUniforms = () => ({
  uType: { value: 0 }, uFacing: { value: 0 }, uFront: { value: 1 }, uStretch: { value: 0 }, uWidth: { value: 0 }, uHardness: { value: 2 },
  uThickness: { value: 0.1 }, uBreakup: { value: 0 }, uSoft: { value: 0.1 }, uNoiseScale: { value: 3 },
  uShade: { value: 0.5 }, uScroll: { value: 0 }, uTime: { value: 0 }, uLoopD: { value: 0 },
  uHeatGain: { value: 1 }, uGlow: { value: 4 }, uSolid: { value: 0 }, uErosion: { value: new THREE.Vector2() }, uSeedOff: { value: 0 }, uNoise: { value: noiseTexture() },
  uSheet: { value: null }, uSheetGrid: { value: new THREE.Vector3(1, 1, 1) }, uSheetRange: { value: new THREE.Vector2(0, 1) }, uFrameBlend: { value: 1 }, uUntone: { value: 1 }, uSheetEdge: { value: 0.1 },
});
export const meshUniforms = () => ({
  uShape: { value: 0 }, uTopR: { value: 1 }, uInner: { value: 0.6 }, uSweep: { value: Math.PI * 2 }, uTilt: { value: 0 }, uRoll: { value: 0 },
  uTileU: { value: 2 }, uTileV: { value: 1 }, uTwist: { value: 0 }, uScroll: { value: 0 }, uSwirl: { value: 0 }, uNoiseScale: { value: 1 }, uSoft: { value: 0.2 },
  uFresnel: { value: 0.5 }, uEdge: { value: 0.2 }, uSweepTime: { value: 0 }, uTrail: { value: 0.5 }, uTime: { value: 0 }, uLoopD: { value: 0 },
  uSeedOff: { value: 0 }, uErosion: { value: new THREE.Vector2() }, uNoise: { value: noiseTexture() },
});

export function setParticle(u, L, effect, i, tt, front) {
  // generator layers draw one primitive: line (segments) or dot (soft sprites)
  u.uType.value = L.type === 'gen' ? (L.primitive === 'line' ? 5 : 0) : TYPE_ID[L.type];
  u.uFacing.value = L.facing === 'ground' ? 1 : 0;
  u.uFront.value = front ? 1 : 0;
  u.uGlow.value = L.glowWidth ?? 4; u.uSolid.value = L.look === 'solid' ? 1 : 0;
  u.uStretch.value = L.stretch ?? 0; u.uWidth.value = L.width ?? 0.03;
  u.uHardness.value = L.hardness ?? 2; u.uThickness.value = L.thickness ?? 0.1; u.uBreakup.value = L.breakup ?? 0;
  u.uSoft.value = L.softness ?? 0.1; u.uNoiseScale.value = L.noiseScale ?? 3; u.uShade.value = L.shade ?? 0;
  u.uScroll.value = L.scroll ?? 0; u.uTime.value = tt; u.uLoopD.value = effect.loop ? effect.duration : 0;
  u.uHeatGain.value = L.heatGain ?? 1;
  u.uSeedOff.value = ((effect.seed * 0.6180339887 + i * 0.3117) % 1 + 1) % 1;
  u.uErosion.value.set(...(L.erosion ?? [0, 1]));
}
export function setMesh(u, L, effect, i, tt) {
  const D2R = Math.PI / 180;
  u.uShape.value = SHAPE_ID[L.shape] ?? 0; u.uTopR.value = L.topRadius ?? 1; u.uInner.value = L.inner ?? 0.6;
  u.uSweep.value = (L.arcSweep ?? 360) * D2R; u.uTilt.value = (L.tilt ?? 0) * D2R; u.uRoll.value = (L.roll ?? 0) * D2R;
  u.uTileU.value = Math.max(1, Math.round(L.tileU ?? 2)); u.uTileV.value = L.tileV ?? 1; u.uTwist.value = L.twist ?? 0;
  u.uScroll.value = L.scroll ?? 0; u.uSwirl.value = L.swirl ?? 0; u.uNoiseScale.value = L.noiseScale ?? 1; u.uSoft.value = L.softness ?? 0.2;
  u.uFresnel.value = L.fresnel ?? 0.5; u.uEdge.value = L.edgeFade ?? 0.2; u.uSweepTime.value = L.sweepTime ?? 0; u.uTrail.value = Math.max(0.05, L.trail ?? 0.5);
  u.uTime.value = tt; u.uLoopD.value = effect.loop ? effect.duration : 0;
  u.uSeedOff.value = ((effect.seed * 0.6180339887 + i * 0.3117) % 1 + 1) % 1;
  u.uErosion.value.set(...(L.erosion ?? [0.2, 0.2]));
}

// particle data (STRIDE numbers each) as instance attributes
export function instances(geom, buf) {
  const ib = new THREE.InstancedInterleavedBuffer(buf, STRIDE);
  ib.setUsage(THREE.DynamicDrawUsage);
  const at = (n, size, off) => geom.setAttribute(n, new THREE.InterleavedBufferAttribute(ib, size, off));
  at('iPos3', 2, 0); at('iVel3', 2, 2); at('iSize', 1, 4); at('iRot', 1, 5);
  at('iColor', 4, 6); at('iAge', 1, 10); at('iSeed', 1, 11); at('iZ', 1, 12); at('iVz', 1, 13);
  return ib;
}
