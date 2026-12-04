// FXSmith effect format. Engine-neutral: plain JSON, seconds, unit-space
// (the front camera shows world x,y in [-1, 1]; +y is up, +z points toward the front camera).

// 2: gen layers (shape generators), path, flame bands/carve, tonemap
// 3: depth — layer z, pitch, spreadZ, emitPlane, sphere emitter, facing; effect camera (camYaw, camPitch, camFov)
// 4: mesh layers (tube, sphere, dome, ring/arc) painted with scrolling noise, erosion and fresnel
// 5: orbit (circle around the emitter's vertical axis), ribbon layers (trails), mesh shape 'custom' (glTF file)
// 6: sheet layers: each particle shows a baked flipbook (parts/sheets/<name>/atlas.png, e.g. a Blender smoke sim)
// 7: pixel art output (pixel, pixelColors, pixelPalette, pixelOutline)
// 8: live (the game simulates it instead of playing pictures), and for that per layer: wind (how much it bends, 1 = as it is), contact (bounce | stop | die | pass)
// 9: turb, turbSize, turbSpeed, flow (the air particles drift in, src/core/flow.js), haze (hot air bends what is behind it, live only)
export const FORMAT_VERSION = 'fxsmith/9';
import { getGenerator } from './core_generators.js';
import { FLOW_TYPES } from './core_flow.js';
export const LAYER_TYPES = ['flash', 'ring', 'sparks', 'puff', 'flame', 'gen', 'mesh', 'ribbon', 'sheet'];

const common = {
  name: '',
  enabled: true,
  blend: 'add', // 'add' | 'alpha'
  delay: 0,
  mode: 'burst', // 'burst' | 'stream'
  count: 1,
  rate: 20, // particles per second (stream)
  burstWindow: 0, // burst particles spawn spread over this many seconds
  emitTime: 0.3, // stream: seconds of emission in a one-shot effect (loops emit forever)
  x: 0, // emitter offset
  y: 0,
  z: 0, // depth (+ toward the front camera)
  pathX: 0, // projectile path target (used when pathTime > 0)
  pathY: 0,
  pathTime: 0,
  attach: false, // true: particles move with the emitter instead of leaving a trail
  life: [0.3, 0.4],
  emitShape: 'point', // 'point' | 'disc' | 'circle' | 'line' | 'sphere'
  emitPlane: 'xy', // 'xy' facing the front camera | 'xz' flat on the ground (disc, circle, line)
  emitRadius: 0,
  angle: 90, // degrees, 0 = +x, 90 = up
  spread: 360,
  pitch: 0, // degrees out of the x-y plane toward +z
  spreadZ: 0, // degrees of random scatter around pitch (180 + spread 360 = all directions)
  outward: false, // true: fly straight away from the emitter centre (needs disc/circle/line/sphere)
  orbit: 0, // degrees per second around the emitter's vertical (y) axis; with an x-z circle emitter this swings or swirls
  facing: 'camera', // 'camera' billboard | 'ground' quad lying in the x-z plane (rings, glows on the floor)
  speed: [0, 0],
  drag: 0,
  gravity: 0, // +y units/s^2 (negative pulls down)
  noiseAmp: 0,
  noiseFreq: 2,
  noiseSpeed: 1,
  turb: 0, // turbulence: units per second. Neighbours swirl together (noiseAmp shakes each one on its own)
  turbSize: 0.6, // size of the swirls
  turbSpeed: 1, // how fast they change
  flow: [], // drawn air: vortex, pull, path (see flow.js)
  size: [0.5, 0.5],
  sizeCurve: [[0, 1], [1, 1]],
  alphaCurve: [[0, 1], [1, 0]],
  rotation: [0, 360],
  spin: [0, 0],
  color: [[0, '#ffffff', 1], [1, '#ffffff', 1]],
  intensity: 1,
};

const perType = {
  flash: { hardness: 2.5, count: 1, life: [0.12, 0.12], size: [0.9, 0.9],
    sizeCurve: [[0, 0.6], [0.2, 1], [1, 1.1]], alphaCurve: [[0, 1], [1, 0]] },
  ring: { thickness: 0.12, breakup: 0.3, count: 1, life: [0.25, 0.25], size: [1.4, 1.4],
    sizeCurve: [[0, 0.1], [1, 1]], alphaCurve: [[0, 1], [1, 0]] },
  sparks: { stretch: 0.06, width: 0.035, count: 24, life: [0.15, 0.35], speed: [3, 7], drag: 6,
    size: [1, 1], alphaCurve: [[0, 1], [0.6, 0.8], [1, 0]] },
  puff: { erosion: [0.0, 0.85], softness: 0.12, noiseScale: 3, shade: 0.5, blend: 'alpha',
    count: 8, life: [0.6, 0.9], speed: [0.3, 1], drag: 2, size: [0.4, 0.6],
    sizeCurve: [[0, 0.5], [1, 1.4]], alphaCurve: [[0, 1], [1, 1]],
    color: [[0, '#5a5560', 0.9], [1, '#2a272e', 0.7]] },
  // shape generator layer: geometry comes from a generator (src/core/gens, parts/gen); look from these
  gen: { gen: 'bolt', primitive: 'line', look: 'glow', count: 1, life: [0.35, 0.35], y: 0, width: 0.022, glowWidth: 4,
    hardness: 2.5, intensity: 2.5, spread: 360, sizeCurve: [[0, 1], [1, 1]],
    color: [[0, '#ffffff', 1], [1, '#9cc4ff', 1]], alphaCurve: [[0, 1], [0.6, 1], [1, 0]] },
  // 3D shape: one instance per spawn. size = radius, height = height (tube, dome) or y scale (sphere).
  // shape: tube (cylinder; topRadius < 1 cone, > 1 funnel), sphere, dome, ring (flat annulus in x-z; arc with arcSweep < 360).
  // ring head sweep: sweepTime > 0 draws the arc from its start to its end over that part of the life, trail = visible length.
  mesh: { shape: 'tube', model: '', topRadius: 1, height: [1, 1], heightCurve: [[0, 1], [1, 1]], inner: 0.6, arcSweep: 360, sweepTime: 0, trail: 0.5,
    tilt: 0, roll: 0, tileU: 2, tileV: 1, twist: 0, swirl: 0, scroll: 0.5, noiseScale: 1, erosion: [0.2, 0.2], softness: 0.25, fresnel: 0.5, edgeFade: 0.2,
    count: 1, life: [1, 1], speed: [0, 0], spread: 0, rotation: [0, 0], size: [0.5, 0.5], sizeCurve: [[0, 1], [1, 1]],
    alphaCurve: [[0, 1], [1, 1]], color: [[0, '#bfe0ff', 1], [1, '#6aa8ff', 1]], intensity: 1.2 },
  // trail: each particle is drawn as line segments through its own earlier positions (stateless: the
  // same motion formula evaluated at earlier ages). prewarm extends the trail before birth (for loops).
  ribbon: { segments: 12, trailTime: 0.2, tailWidth: 0.15, trailFade: 1, prewarm: false, look: 'glow', width: 0.02, glowWidth: 3,
    count: 6, life: [0.5, 0.7], speed: [1.5, 2.5], drag: 2, size: [1, 1], alphaCurve: [[0, 1], [0.7, 1], [1, 0]],
    color: [[0, '#ffffff', 1], [1, '#9cc4ff', 1]], intensity: 1.8 },
  // baked flipbook on each particle: frames play over the particle's life (sheetStart..sheetEnd of the sheet).
  // The atlas is premultiplied (glow kept); colour multiplies it, intensity brightens it.
  sheet: { sheet: 'smoke_burst', sheetStart: 0, sheetEnd: 1, frameBlend: true, edgeFade: 0.1, blend: 'alpha', count: 1, life: [1.5, 1.5],
    speed: [0, 0], spread: 0, rotation: [0, 0], size: [1, 1], sizeCurve: [[0, 1], [1, 1]], alphaCurve: [[0, 1], [1, 1]],
    color: [[0, '#ffffff', 1], [1, '#ffffff', 1]], intensity: 1 },
  flame: { erosion: [0.15, 0.75], softness: 0.25, noiseScale: 2.5, scroll: 2.2, distort: 0.06,
    heatField: true, heatGain: 1.0, bands: 0, carve: 1, mode: 'stream', rate: 60, life: [0.5, 0.8], emitShape: 'line', emitRadius: 0.25,
    angle: 90, spread: 20, speed: [0.6, 1.0], gravity: 0.6, size: [0.35, 0.5],
    sizeCurve: [[0, 0.6], [0.3, 1], [1, 0.4]], alphaCurve: [[0, 0], [0.15, 1], [1, 0]],
    ramp: [[0, '#000000', 0], [0.18, '#3a0a02', 0.6], [0.4, '#c22a05', 1], [0.65, '#ff8a1a', 1],
      [0.85, '#ffd36a', 1], [1, '#fff6dc', 1]] },
};

export const EFFECT_DEFAULTS = {
  format: FORMAT_VERSION,
  name: 'untitled',
  seed: 1,
  duration: 0.6,
  loop: false,
  frames: 16,
  cell: 256,
  glow: 0.4,
  exposure: 1,
  tonemap: true, // false: flat/toon colours are written as-is
  profile: 'auto', // checker rules: auto, impact, projectile, buildup, loop, weather
  haze: 1, // live only: how much the hot air of fire and the push of a ring bend what is behind them (0 = none)
  live: false, // true: played by simulating it in the game (src/live), so it takes wind and walls
  camYaw: 0, // flipbook camera: degrees around +y (0 = front)
  camPitch: 0, // degrees above the horizon
  camFov: 0, // 0 = orthographic; otherwise perspective field of view in degrees
  pixel: 0, // pixel art: dots per cell (32, 64, 128); 0 = off. The exported cell is this many pixels
  pixelColors: 6, // number of colours picked from the effect
  pixelPalette: [], // ['#rrggbb', ...]: use a game's own colours instead
  pixelOutline: true,
  layers: [],
};

export function layerDefaults(type, genName) {
  if (!perType[type]) throw new Error(`unknown layer type: ${type}`);
  const base = { ...common, ...perType[type], type, name: type };
  if (type === 'gen') {
    const g = getGenerator(genName || base.gen);
    if (g) Object.assign(base, { gen: g.name, primitive: g.primitive, name: g.name }, g.defaults);
  }
  return structuredClone(base);
}

export function normalizeEffect(input) {
  const e = { ...structuredClone(EFFECT_DEFAULTS), ...structuredClone(input || {}) };
  e.format = FORMAT_VERSION;
  e.layers = (e.layers || []).map((l) => ({ ...layerDefaults(l.type, l.gen), ...l }));
  return e;
}

// Lightweight validation; returns a list of human readable errors.
export function validateEffect(e) {
  const errs = [];
  const num = (v, k, lo, hi) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) errs.push(`${k}: 숫자가 아닙니다`);
    else if (v < lo || v > hi) errs.push(`${k}: ${lo}~${hi} 범위를 벗어났습니다 (${v})`);
  };
  num(e.seed, 'seed', 0, 2 ** 31);
  num(e.duration, 'duration', 0.05, 10);
  num(e.frames, 'frames', 1, 256);
  num(e.cell, 'cell', 16, 1024);
  if (![0, 32, 64, 128].includes(e.pixel)) errs.push(`pixel: 0, 32, 64, 128 중 하나여야 합니다 (${e.pixel})`);
  num(e.pixelColors, 'pixelColors', 2, 16);
  if (!Array.isArray(e.pixelPalette) || e.pixelPalette.some((c) => !/^#[0-9a-f]{6}$/i.test(c))) errs.push('pixelPalette: ["#rrggbb", ...] 형식이어야 합니다');
  if (!Array.isArray(e.layers) || e.layers.length === 0) errs.push('layers: 레이어가 하나 이상 있어야 합니다');
  (e.layers || []).forEach((l, i) => {
    if (!LAYER_TYPES.includes(l.type)) errs.push(`layers[${i}].type: 모르는 종류입니다 (${l.type})`);
    if (l.mode === 'burst') num(l.count, `layers[${i}].count`, 0, 2000);
    else num(l.rate, `layers[${i}].rate`, 0, 2000);
    for (const k of ['life', 'speed', 'size']) {
      if (!Array.isArray(l[k]) || l[k].length !== 2) errs.push(`layers[${i}].${k}: [최소, 최대] 형식이어야 합니다`);
    }
    if (l.flow != null && (!Array.isArray(l.flow) || l.flow.some((f) => !FLOW_TYPES.includes(f?.type) || (f.type === 'path' && !(f.points?.length > 1))))) errs.push(`layers[${i}].flow: [{ type: ${FLOW_TYPES.join(' | ')}, ... }] 형식이어야 합니다(path는 points 두 개 이상)`);
    if (l.life && l.life[0] <= 0) errs.push(`layers[${i}].life: 0보다 커야 합니다`);
  });
  return errs;
}

// UI descriptors: which controls to show per layer type.
const R = (key, label, min, max, step) => ({ key, label, kind: 'number', min, max, step });
const RR = (key, label, min, max, step) => ({ key, label, kind: 'range2', min, max, step });
export const CONTROLS = {
  common: [
    { key: 'blend', label: '블렌드', kind: 'select', options: ['add', 'alpha'] },
    { key: 'mode', label: '방출', kind: 'select', options: ['burst', 'stream'] },
    R('count', '개수(burst)', 0, 400, 1),
    R('rate', '초당(stream)', 0, 400, 1),
    R('delay', '지연(초)', 0, 2, 0.01),
    R('emitTime', '방출 시간(stream)', 0, 4, 0.01),
    R('x', '위치 x', -1, 1, 0.01),
    R('y', '위치 y', -1, 1, 0.01),
    R('z', '위치 z(앞뒤)', -1, 1, 0.01),
    R('pathX', '이동 목표 x', -1, 1, 0.01),
    R('pathY', '이동 목표 y', -1, 1, 0.01),
    R('pathTime', '이동 시간(0=안 움직임)', 0, 3, 0.01),
    { key: 'attach', label: '이미터 따라 움직이기', kind: 'bool' },
    RR('life', '수명(초)', 0.02, 3, 0.01),
    { key: 'emitShape', label: '방출 모양', kind: 'select', options: ['point', 'disc', 'circle', 'line', 'sphere'] },
    { key: 'emitPlane', label: '방출 면(xz=바닥)', kind: 'select', options: ['xy', 'xz'] },
    R('emitRadius', '방출 반경', 0, 1.5, 0.01),
    R('angle', '방향(도)', -180, 180, 1),
    R('spread', '퍼짐(도)', 0, 360, 1),
    R('pitch', '앞뒤 기울기(도)', -90, 90, 1),
    R('spreadZ', '앞뒤 퍼짐(도)', 0, 180, 1),
    { key: 'outward', label: '중심에서 바깥으로', kind: 'bool' },
    R('orbit', '세로축 둘레 회전(도/초)', -1440, 1440, 1),
    { key: 'facing', label: '면 방향', kind: 'select', options: ['camera', 'ground'] },
    RR('speed', '속도', 0, 15, 0.05),
    R('drag', '감속', 0, 20, 0.1),
    R('gravity', '중력(+위)', -10, 10, 0.05),
    R('noiseAmp', '흔들림', 0, 2, 0.01),
    R('noiseFreq', '흔들림 주파수', 0.1, 8, 0.1),
    R('turb', '난류(휘날림)', 0, 3, 0.01),
    R('turbSize', '난류 소용돌이 크기', 0.1, 3, 0.05),
    R('turbSpeed', '난류 변하는 빠르기', 0, 4, 0.05),
    RR('size', '크기', 0.01, 3, 0.01),
    R('intensity', '밝기', 0, 8, 0.05),
    { key: 'sizeCurve', label: '크기 커브', kind: 'curve' },
    { key: 'alphaCurve', label: '투명도 커브', kind: 'curve' },
    { key: 'color', label: '색(수명)', kind: 'gradient' },
  ],
  flash: [R('hardness', '중심 단단함', 0.5, 8, 0.1)],
  ring: [R('thickness', '두께', 0.01, 0.5, 0.005), R('breakup', '끊김', 0, 1, 0.01)],
  sparks: [R('stretch', '꼬리 길이', 0, 0.3, 0.002), R('width', '굵기', 0.005, 0.2, 0.001)],
  puff: [RR('erosion', '침식 시작~끝', 0, 1, 0.01), R('softness', '경계 부드러움', 0.01, 0.6, 0.01),
    R('noiseScale', '노이즈 크기', 0.5, 8, 0.1), R('shade', '음영', 0, 1, 0.01)],
  gen: [{ key: 'look', label: '겉모습', kind: 'select', options: ['glow', 'solid'] },
    R('width', '굵기', 0.003, 0.08, 0.001), R('glowWidth', '빛 번짐 폭', 1, 10, 0.1), R('hardness', '점 단단함', 0.5, 8, 0.1)],
  ribbon: [{ key: 'look', label: '겉모습', kind: 'select', options: ['glow', 'solid'] },
    R('width', '굵기', 0.003, 0.15, 0.001), R('glowWidth', '빛 번짐 폭', 1, 10, 0.1),
    R('segments', '마디 수', 1, 40, 1), R('trailTime', '꼬리 시간(초)', 0.01, 2, 0.01), R('tailWidth', '꼬리 끝 굵기', 0, 1, 0.01),
    R('trailFade', '꼬리 흐려짐', 0, 4, 0.05), { key: 'prewarm', label: '태어나기 전 꼬리(루프)', kind: 'bool' }],
  mesh: [{ key: 'shape', label: '모양', kind: 'select', options: ['tube', 'sphere', 'dome', 'ring', 'custom'] },
    { key: 'model', label: '모델 파일(parts/mesh/*.glb, custom)', kind: 'text' },
    RR('height', '높이', 0.02, 3, 0.01), R('topRadius', '윗지름 비율(관)', 0, 3, 0.01), R('inner', '안쪽 지름(고리)', 0, 0.98, 0.01),
    R('arcSweep', '호 각도(고리)', 10, 360, 1), R('sweepTime', '그어지는 시간(수명 비율)', 0, 1, 0.01), R('trail', '꼬리 길이', 0.05, 1, 0.01),
    R('tilt', '기울기 x(도)', -90, 90, 1), R('roll', '기울기 z(도)', -90, 90, 1),
    R('tileU', '무늬 둘레 반복', 1, 8, 1), R('tileV', '무늬 세로 반복', 0.25, 6, 0.05), R('twist', '무늬 감김', -6, 6, 0.05), R('scroll', '무늬 위로 흐름', -4, 4, 0.05), R('swirl', '무늬 옆으로 흐름', -4, 4, 0.05),
    RR('erosion', '침식 시작~끝', 0, 1, 0.01), R('softness', '경계 부드러움', 0.01, 0.6, 0.01),
    R('fresnel', '가장자리 빛(프레넬)', 0, 1, 0.01), R('edgeFade', '위아래 흐림', 0, 0.5, 0.01),
    RR('spin', '회전(도/초)', -720, 720, 1), { key: 'heightCurve', label: '높이 커브', kind: 'curve' }],
  sheet: [{ key: 'sheet', label: '구운 그림(parts/sheets/이름)', kind: 'text' },
    R('sheetStart', '시작 프레임(비율)', 0, 1, 0.01), R('sheetEnd', '끝 프레임(비율)', 0, 1, 0.01),
    { key: 'frameBlend', label: '프레임 사이 섞기', kind: 'bool' }, R('edgeFade', '테두리 흐림', 0, 0.5, 0.01), RR('spin', '회전(도/초)', -720, 720, 1)],
  flame: [RR('erosion', '침식 시작~끝', 0, 1, 0.01), R('softness', '경계 부드러움', 0.01, 0.6, 0.01),
    R('noiseScale', '노이즈 크기', 0.5, 8, 0.1), R('scroll', '상승 흐름', 0, 6, 0.05),
    R('distort', '일렁임', 0, 0.25, 0.005), R('heatGain', '열 세기', 0.1, 4, 0.05),
    { key: 'heatField', label: '열 누적 후 색 입히기', kind: 'bool' },
    R('bands', '색 단계(0=부드럽게)', 0, 6, 1),
    R('carve', '위쪽 갈라짐', 0, 2, 0.05),
    { key: 'ramp', label: '온도 램프', kind: 'gradient' }],
};

export const EFFECT_CONTROLS = [
  R('seed', '시드', 0, 999999, 1),
  R('duration', '길이(초)', 0.1, 4, 0.01),
  { key: 'loop', label: '루프', kind: 'bool' },
  R('frames', '프레임 수', 4, 64, 1),
  { key: 'cell', label: '셀 크기', kind: 'select', options: [128, 256, 512] },
  R('glow', '글로우', 0, 1.5, 0.01),
  R('exposure', '노출', 0.2, 3, 0.01),
  { key: 'tonemap', label: '톤매핑', kind: 'bool' },
  { key: 'profile', label: '검사 기준', kind: 'select', options: ['auto', 'impact', 'projectile', 'buildup', 'loop', 'weather', 'smoke'] },
  { key: 'pixel', label: '도트(0=끔, 한 변의 점 수)', kind: 'select', options: [0, 32, 64, 128] },
  R('pixelColors', '도트 색 수', 2, 16, 1),
  { key: 'pixelOutline', label: '도트 외곽선', kind: 'bool' },
  R('camYaw', '카메라 좌우(도)', -180, 180, 1),
  R('camPitch', '카메라 위아래(도)', -89, 89, 1),
  R('camFov', '원근(0=평행, 도)', 0, 90, 1),
];

// true when anything leaves the flat x-y plane (the checker then also looks from the side and top)
export function is3D(e) {
  return !!(e.camYaw || e.camPitch || e.camFov) || (e.layers || []).some((l) => l.type === 'mesh' || l.orbit || l.z || l.pitch || l.spreadZ
    || l.emitPlane === 'xz' || (l.outward && l.emitShape === 'sphere') || l.emitShape === 'sphere' || l.facing === 'ground' || (l.pathZ != null && l.pathZ !== (l.z ?? 0))
    || (l.type === 'gen' && getGenerator(l.gen)?.threeD));
}
