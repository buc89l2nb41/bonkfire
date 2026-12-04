// Node graph -> effect. Pure; the browser editor, the MCP server and Node tools share it.
//
// graph = { format: 'fxsmith-graph/1', nodes: [{ id, type, x, y, ...params }], edges: [[fromId, toId], ...] }
//   type 'part'   : { part: '<part id>', set: { '<layer name>.<key>': value, ... } }
//   type 'output' : effect settings { name, seed, duration, loop, frames, cell, glow, exposure, tonemap }
//   other types   : modifiers (MODIFIERS below); each takes any number of inputs and changes their layers.
// Layers reach the output in edge order (first edge draws first).
import { normalizeEffect } from './core_schema.js';
import { hexToRgb } from './core_curves.js';

export const GRAPH_FORMAT = 'fxsmith-graph/1';

const toHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
export function hueSat(hex, deg, sat, light) {
  const [r, g, b] = hexToRgb(hex);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  h = (((h + deg / 360) % 1) + 1) % 1; s = Math.min(1, s * sat);
  const L2 = Math.min(1, Math.max(0, l * light));
  const q = L2 < 0.5 ? L2 * (1 + s) : L2 + s - L2 * s, p = 2 * L2 - q;
  const f = (t) => { t = ((t % 1) + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return s === 0 ? toHex(L2, L2, L2) : toHex(f(h + 1 / 3), f(h), f(h - 1 / 3));
}
const mapStops = (stops, fn) => stops?.map(([t, c, a]) => [t, fn(c), a]);

const SCALE_KEYS = ['size', 'speed', 'emitRadius', 'radial', 'spikeLen', 'radius', 'width', 'endSpread', 'height', 'turb', 'turbSize'];
const POS_KEYS = [['x', 'y'], ['endX', 'endY'], ['pathX', 'pathY']];

// particles that go their own way: the ones air can carry
export const loose = (L) => ['sparks', 'puff', 'flame', 'flash', 'ribbon'].includes(L.type) && !L.attach && !L.orbit && (L.speed[1] > 0 || L.gravity !== 0);

export const MODIFIERS = {
  recolor: {
    label: '색 바꾸기', desc: '색상 회전, 채도, 밝기. ramp/color를 주면 그 색으로 바꿈.',
    params: { hue: [0, -180, 180, 1], saturation: [1, 0, 2, 0.01], lightness: [1, 0.3, 2, 0.01] },
    apply(L, n) {
      if (n.ramp && L.type === 'flame') L.ramp = structuredClone(n.ramp);
      else if (n.color && L.type !== 'flame') L.color = structuredClone(n.color);
      else {
        const f = (c) => hueSat(c, n.hue ?? 0, n.saturation ?? 1, n.lightness ?? 1);
        L.color = mapStops(L.color, f);
        if (L.ramp) L.ramp = mapStops(L.ramp, f);
      }
    },
  },
  timing: {
    label: '시간', desc: '지연(초), 수명·방출 시간 배율.',
    params: { delay: [0, 0, 3, 0.01], lifeScale: [1, 0.1, 4, 0.01] },
    apply(L, n) {
      L.delay = (L.delay || 0) + (n.delay ?? 0);
      const k = n.lifeScale ?? 1;
      L.life = L.life.map((v) => v * k); L.emitTime = (L.emitTime ?? 0.3) * k;
      if (L.pathTime) L.pathTime *= k;
    },
  },
  transform: {
    label: '위치·크기', desc: '원점 기준으로 크기를 바꾸고 옮김(x, y는 셀 좌표 -1~1).',
    params: { x: [0, -1, 1, 0.01], y: [0, -1, 1, 0.01], z: [0, -1, 1, 0.01], scale: [1, 0.1, 3, 0.01] },
    apply(L, n) {
      const s = n.scale ?? 1, dx = n.x ?? 0, dy = n.y ?? 0, dz = n.z ?? 0;
      if (typeof L.z === 'number' && (s !== 1 || dz)) L.z = L.z * s + dz;
      if (typeof L.pathZ === 'number') L.pathZ = L.pathZ * s + dz;
      for (const k of SCALE_KEYS) {
        if (Array.isArray(L[k])) L[k] = L[k].map((v) => v * s); else if (typeof L[k] === 'number') L[k] *= s;
      }
      if (typeof L.gravity === 'number') L.gravity *= s;
      L.flow = (L.flow ?? []).map((f) => ({ ...f, x: (f.x ?? 0) * s + dx, y: (f.y ?? 0) * s + dy, z: (f.z ?? 0) * s + dz, strength: (f.strength ?? 1) * s, radius: (f.radius ?? 0.5) * s, lift: (f.lift ?? 0) * s,
        ...(f.points ? { points: f.points.map(([x, y, z]) => [x * s + dx, y * s + dy, (z ?? 0) * s + dz]) } : {}) }));
      for (const [kx, ky] of POS_KEYS) if (typeof L[kx] === 'number') { L[kx] = L[kx] * s + dx; L[ky] = L[ky] * s + dy; }
    },
  },
  path: {
    label: '이동 경로', desc: '이미터를 (dx, dy)만큼 time초 동안 옮김. attach: core는 빛·고리·생성 모양만 따라 움직이고 나머지는 꼬리를 남김.',
    params: { dx: [1.2, -2, 2, 0.01], dy: [0, -2, 2, 0.01], dz: [0, -2, 2, 0.01], time: [0.6, 0.05, 3, 0.01], attach: ['core', ['core', 'all', 'none']] },
    apply(L, n) {
      L.pathX = L.x + (n.dx ?? 0); L.pathY = L.y + (n.dy ?? 0); L.pathTime = n.time ?? 0.6;
      if (n.dz) L.pathZ = (L.z ?? 0) + n.dz;
      const mode = n.attach ?? 'core';
      L.attach = mode === 'all' || (mode === 'core' && ['flash', 'ring', 'gen'].includes(L.type));
      if (L.mode === 'stream') L.emitTime = Math.max(L.emitTime ?? 0, L.pathTime);
    },
  },
  tempo: {
    label: '빠르기', desc: '시간을 늘이거나 줄임. stretch 2 = 두 배 느리게(모양은 그대로). 출력 길이(duration)도 같은 배율로 맞추세요.',
    params: { stretch: [1, 0.25, 4, 0.01] },
    apply(L, n) {
      const k = n.stretch ?? 1;
      if (k === 1) return;
      L.life = L.life.map((v) => v * k); L.delay = (L.delay || 0) * k;
      L.emitTime = (L.emitTime ?? 0.3) * k; L.burstWindow = (L.burstWindow || 0) * k;
      if (L.pathTime) L.pathTime *= k;
      if (L.mode === 'stream') L.rate /= k; // same number of particles alive
      L.speed = L.speed.map((v) => v / k); L.drag = (L.drag || 0) / k; L.gravity = (L.gravity || 0) / (k * k);
      L.turb = (L.turb || 0) / k; L.turbSpeed = (L.turbSpeed ?? 1) / k;
      L.flow = (L.flow ?? []).map((f) => ({ ...f, strength: (f.strength ?? 1) / k, lift: (f.lift ?? 0) / k }));
      L.noiseSpeed = (L.noiseSpeed ?? 1) / k; L.orbit = (L.orbit || 0) / k;
      if (Array.isArray(L.spin)) L.spin = L.spin.map((v) => v / k);
      for (const key of ['scroll', 'swirl']) if (typeof L[key] === 'number') L[key] /= k;
      if (typeof L.trailTime === 'number') L.trailTime *= k;
    },
  },
  rough: {
    label: '거칠기', desc: '흔들림, 끊김, 침식, 크기·속도 들쭉날쭉함 배율. 0 = 매끈하고 고르게, 2 = 거칠고 제각각.',
    params: { amount: [1, 0, 2.5, 0.01] },
    apply(L, n) {
      const k = n.amount ?? 1;
      if (k === 1) return;
      const cl = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
      L.noiseAmp = (L.noiseAmp || 0) * k; L.turb = (L.turb || 0) * k;
      if (typeof L.breakup === 'number') L.breakup = cl(L.breakup * k, 0, 1);
      if (typeof L.distort === 'number') L.distort = cl(L.distort * k, 0, 0.25);
      if (Array.isArray(L.erosion)) L.erosion = L.erosion.map((v) => cl(v * (0.5 + 0.5 * k), 0, 0.95));
      const widen = (a, lo = 0) => { const m = (a[0] + a[1]) / 2, h = ((a[1] - a[0]) / 2) * k; return [Math.max(lo, m - h), m + h]; };
      if (L.size[0] !== L.size[1]) L.size = widen(L.size, 0.01);
      if (L.speed[0] !== L.speed[1]) L.speed = widen(L.speed);
    },
  },
  air: {
    label: '바람길', desc: '흩어지는 입자가 탈 공기. turbulence: 난류 세기. shape: whirl 감아 오르기, gather 가운데로 모이기, stream 구불구불 흐르기. 단단한 모양과 제자리 빛에는 걸리지 않음.',
    params: { turbulence: [0, 0, 2, 0.01], shape: ['none', ['none', 'whirl', 'gather', 'stream']], strength: [1, 0, 3, 0.05] },
    apply(L, n) {
      if (!loose(L)) return;
      L.turb = (L.turb || 0) + (n.turbulence ?? 0) * 0.7;
      const S = n.strength ?? 1, f = { whirl: { type: 'vortex', strength: 1.7 * S, radius: 0.28, lift: 0.2 * S }, gather: { type: 'pull', strength: 1.1 * S, radius: 0.6 },
        stream: { type: 'path', strength: 0.75 * S, radius: 0.4, points: [[0, -0.65, 0], [0.24, -0.4, 0.12], [-0.24, -0.1, -0.12], [0.22, 0.2, 0.12], [0, 0.5, 0]] } }[n.shape];
      if (f) { L.flow = [...(L.flow ?? []), f]; L.speed = L.speed.map((v) => v * 0.6); L.gravity *= 0.4; } // the air does part of the moving
    },
  },
  intensity: {
    label: '세기', desc: '밝기와 개수(방출량) 배율.',
    params: { brightness: [1, 0, 4, 0.01], amount: [1, 0, 4, 0.01] },
    apply(L, n) {
      L.intensity = (L.intensity ?? 1) * (n.brightness ?? 1);
      if (L.heatGain) L.heatGain *= Math.sqrt(n.brightness ?? 1);
      if (L.mode === 'stream') L.rate *= n.amount ?? 1; else L.count = Math.max(1, Math.round(L.count * (n.amount ?? 1)));
    },
  },
};

// ---------- one element (layer) changed by hand ----------
// Names repeat inside some parts, so the second one of a name is "name#2"
export const layerKeys = (layers) => { const seen = {}; return layers.map(({ name }) => { const n = seen[name] = (seen[name] ?? 0) + 1; return n > 1 ? `${name}#${n}` : name; }); };
const lightOf = (hex) => { const c = hexToRgb(hex); return (Math.max(...c) + Math.min(...c)) / 2; };
const satOf = (hex) => { const c = hexToRgb(hex), a = Math.max(...c), b = Math.min(...c), l = a + b; return a === b ? 0 : (a - b) / (l > 1 ? 2 - l : l); };
// the colour people would name: the strongest one that is neither white nor black
export function mainColor(L) {
  const stops = ((L.type === 'flame' ? L.ramp : null) ?? L.color).map(([, c]) => c), score = (c) => satOf(c) * (1 - Math.abs(2 * lightOf(c) - 1)) + 0.1 * (1 - Math.abs(2 * lightOf(c) - 1));
  return stops.reduce((a, b) => (score(b) > score(a) ? b : a));
}
// that colour becomes the new one and the others keep their place around it, so a white-hot middle stays white
function tint(L, to) {
  const from = mainColor(L), a = lightOf(from), b = lightOf(to), s0 = satOf(from), s1 = satOf(to), [r, g, bl] = hexToRgb(to), max = Math.max(r, g, bl), d = max - Math.min(r, g, bl);
  const hue = !d ? 0 : 60 * (max === r ? ((g - bl) / d + 6) % 6 : max === g ? (bl - r) / d + 2 : (r - g) / d + 4);
  const f = (c) => {
    const l = lightOf(c), l2 = l <= a ? l * b / (a || 1) : 1 - (1 - l) * (1 - b) / (1 - a || 1), s = s0 > 0.05 ? Math.min(1, satOf(c) / s0) * s1 : s1;
    return hueSat(hueSat('#ff0000', hue, s, 1), 0, 1, l2 * 2);
  };
  if (L.type === 'flame' && L.ramp) L.ramp = mapStops(L.ramp, f); else L.color = mapStops(L.color, f);
}
// hide, color, size, amount, spread, rise, strength, delay, life, x, y, z, wind, contact. All relative to what the layer was
export function editLayer(L, e) {
  if (e.hide) L.enabled = false;
  if (e.color) tint(L, e.color);
  const s = e.size ?? 1;
  if (s !== 1 || e.x || e.y || e.z) MODIFIERS.transform.apply(L, { scale: s, x: L.x * (1 - s) + (e.x ?? 0), y: L.y * (1 - s) + (e.y ?? 0), z: (L.z ?? 0) * (1 - s) + (e.z ?? 0) });
  if (e.spread != null) { L.speed = L.speed.map((v) => v * e.spread); L.emitRadius *= e.spread; }
  if (e.rise) L.gravity += e.rise;
  if (e.amount != null) MODIFIERS.intensity.apply(L, { amount: e.amount });
  if (e.strength != null) {
    if (L.blend === 'alpha') L.alphaCurve = L.alphaCurve.map(([t, v]) => [t, Math.min(1, v * e.strength)]);
    else MODIFIERS.intensity.apply(L, { brightness: e.strength });
  }
  if (e.delay || e.life != null) MODIFIERS.timing.apply(L, { delay: e.delay ?? 0, lifeScale: e.life ?? 1 });
  L.delay = Math.max(0, L.delay);
  if (e.wind != null) L.wind = e.wind;
  if (e.contact) L.contact = e.contact;
}
// written by the maker page. Not offered as a node of its own
MODIFIERS.elements = { label: '요소별 설정', desc: '만들기 화면에서 요소마다 바꾼 값.', params: {}, hidden: true,
  all(layers, n) { layerKeys(layers).forEach((k, i) => { if (n.set?.[k]) editLayer(layers[i], n.set[k]); }); } };

export const OUTPUT_DEFAULTS = { name: 'composed', seed: 1, duration: 1, loop: false, frames: 16, cell: 256, glow: 0.5, exposure: 1, tonemap: true, profile: 'auto', haze: 1, live: false, camYaw: 0, camPitch: 0, camFov: 0, pixel: 0, pixelColors: 6, pixelPalette: [], pixelOutline: true };

function setPath(obj, path, value) {
  const keys = path.split('.');
  let o = obj;
  for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]] ??= {};
  o[keys[keys.length - 1]] = value;
}

// Returns { effect, errors }. parts: catalog map id -> part.
export function compileGraph(graph, parts) {
  const errors = [];
  const nodes = new Map((graph.nodes || []).map((n) => [n.id, n]));
  const inputs = new Map();
  for (const [a, b] of graph.edges || []) {
    if (!nodes.has(a) || !nodes.has(b)) { errors.push(`연결 대상이 없습니다: ${a} → ${b}`); continue; }
    if (!inputs.has(b)) inputs.set(b, []);
    inputs.get(b).push(a);
  }
  const out = [...nodes.values()].find((n) => n.type === 'output');
  if (!out) return { effect: null, errors: [...errors, '출력(output) 노드가 없습니다'] };
  const visiting = new Set();
  const layersOf = (id) => {
    if (visiting.has(id)) { errors.push(`순환 연결: ${id}`); return []; }
    const n = nodes.get(id);
    visiting.add(id);
    let res = [];
    if (n.type === 'part') {
      const part = n.layers ? n : parts[n.part]; // saved effects carry their layers inside the node
      if (!part) errors.push(`없는 부품: ${n.part}`);
      else {
        res = structuredClone(part.layers).map((L) => ({ ...L, name: `${n.id}.${L.name}` }));
        for (const [k, v] of Object.entries(n.set || {})) {
          const [lname, ...rest] = k.split('.');
          const L = res.find((l) => l.name === `${n.id}.${lname}`) ?? (rest.length ? null : undefined);
          if (L) setPath(L, rest.join('.'), v);
          else if (L === undefined) res.forEach((l) => { l[lname] = v; }); // key without layer: all layers
          else errors.push(`${n.id}: 레이어 ${lname}가 없습니다`);
        }
      }
    } else if (MODIFIERS[n.type]) {
      for (const src of inputs.get(id) || []) res.push(...layersOf(src));
      // modifiers work on full layers (defaults filled) so scale/shift reach every key
      res = normalizeEffect({ layers: res }).layers;
      const m = MODIFIERS[n.type];
      if (m.all) m.all(res, n); else for (const L of res) m.apply(L, n);
    } else if (n.type !== 'output') {
      errors.push(`모르는 노드 종류: ${n.type}`);
    }
    visiting.delete(id);
    return res;
  };
  const layers = [];
  const extra = {};
  for (const src of inputs.get(out.id) || []) {
    layers.push(...layersOf(src));
    const n = nodes.get(src);
    const pe = n.type === 'part' && (n.layers ? n : parts[n.part])?.effect;
    if (pe) Object.assign(extra, pe);
  }
  const settings = { ...OUTPUT_DEFAULTS, ...extra };
  for (const k of Object.keys(OUTPUT_DEFAULTS)) if (out[k] !== undefined) settings[k] = out[k];
  const effect = normalizeEffect({ ...settings, layers });
  effect.graph = structuredClone(graph);
  if (!layers.length) errors.push('출력에 연결된 부품이 없습니다');
  return { effect, errors };
}
