// 손맛: 튀는 조각과 먼지, 소리. 소리는 파일 없이 브라우저가 만든다.
import * as THREE from "three";

const MAX = 320;
const parts = [];
const dummy = new THREE.Object3D();
const tint = new THREE.Color();
let mesh = null;
let next = 0;

export function setupParticles(scene) {
  mesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshBasicMaterial(), MAX);
  mesh.frustumCulled = false;
  dummy.scale.setScalar(0);
  dummy.updateMatrix();
  for (let i = 0; i < MAX; i++) {
    parts.push({ life: 0 });
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, tint);
  }
  scene.add(mesh);
}

const KINDS = {
  dust: { colors: ["#a58a74", "#7d6757"], speed: 2.6, up: 1.4, g: -0.5, life: 0.55, size: 0.24, drag: 4 },
  chip: { colors: ["#e0a566", "#8a5a34"], speed: 6, up: 5, g: 16, life: 0.75, size: 0.13, drag: 0.5, long: true },
  spark: { colors: ["#ffb040", "#ff6a1a"], glow: 2.4, speed: 4, up: 6, g: 11, life: 0.7, size: 0.08, drag: 0.6 },
  goo: { colors: ["#ff7a1c", "#d8380a"], glow: 1.8, speed: 1.5, up: 3.4, g: 12, life: 0.6, size: 0.15, drag: 1.5 },
  coal: { colors: ["#1c1412", "#3a2620"], speed: 2.2, up: 3, g: 12, life: 0.9, size: 0.17, drag: 0.6, long: true },
};

export function burst(kind, x, y, z, count, dirX = 0, dirZ = 0) {
  if (!mesh) return;
  const k = KINDS[kind];
  for (let n = 0; n < count; n++) {
    const i = next;
    next = (next + 1) % MAX;
    const a = Math.random() * Math.PI * 2;
    const s = k.speed * (0.35 + Math.random() * 0.8);
    parts[i] = {
      kind: k, x, y, z,
      vx: Math.cos(a) * s + dirX, vy: k.up * (0.4 + Math.random() * 0.8), vz: Math.sin(a) * s + dirZ,
      life: k.life, max: k.life, size: k.size * (0.6 + Math.random() * 0.8), spin: Math.random() * 9,
    };
    mesh.setColorAt(i, tint.set(k.colors[n % k.colors.length]).multiplyScalar(k.glow || 0.8));
  }
  mesh.instanceColor.needsUpdate = true;
}

export function tickParticles(dt) {
  if (!mesh) return;
  let moved = false;
  for (let i = 0; i < MAX; i++) {
    const p = parts[i];
    if (p.life <= 0) continue;
    moved = true;
    p.life -= dt;
    const drag = Math.exp(-p.kind.drag * dt);
    p.vx *= drag;
    p.vz *= drag;
    p.vy -= p.kind.g * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.z += p.vz * dt;
    const s = p.life > 0 ? p.size * Math.min(1, (p.life / p.max) * 1.6) : 0;
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.life * p.spin, p.spin, p.life * p.spin);
    dummy.scale.set(p.kind.long ? s * 2 : s, s, p.kind.long ? s * 0.7 : s);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  if (moved) mesh.instanceMatrix.needsUpdate = true;
}

let ac = null;
let master = null;
let fx = null;
let noiseBuf = null;
let muted = false;

// 브라우저는 누르기 전에는 소리를 막는다. 첫 입력에서 부른다.
export function wakeSound() {
  if (!ac) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    ac = new Ctx();
    master = ac.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ac.destination);
    noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    setupFx();
  }
  if (ac.state === "suspended") ac.resume();
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.5;
}

// 타격음은 살짝 찌그러뜨려 두껍게 하고, 분화구처럼 울리게 한 뒤 크기를 고르게 눌러 낸다.
function setupFx() {
  fx = ac.createGain();
  fx.gain.value = 0.5;
  const drive = ac.createWaveShaper();
  drive.curve = Float32Array.from({ length: 1025 }, (_, i) => Math.tanh((i / 512 - 1) * 2.2));
  const squeeze = ac.createDynamicsCompressor();
  squeeze.threshold.value = -10;
  squeeze.knee.value = 6;
  squeeze.ratio.value = 4;
  // 때리는 첫 순간은 누르지 않고 지나가게 한다.
  squeeze.attack.value = 0.015;
  squeeze.release.value = 0.14;
  const len = Math.round(ac.sampleRate * 1.1);
  const room = ac.createBuffer(2, len, ac.sampleRate);
  for (const ch of [0, 1]) {
    const d = room.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 4;
  }
  const echo = ac.createConvolver();
  echo.buffer = room;
  const wet = ac.createGain();
  wet.gain.value = 0.3;
  fx.connect(drive).connect(squeeze).connect(master);
  drive.connect(echo).connect(wet).connect(squeeze);
}

function envelope(vol, dur, at, out = master, attack = 0) {
  const g = ac.createGain();
  g.gain.setValueAtTime(attack ? 0.0001 : Math.max(0.0001, vol), at);
  if (attack) g.gain.exponentialRampToValueAtTime(vol, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(out);
  return g;
}

function tone(type, from, to, dur, vol, delay = 0, out = master, attack = 0) {
  if (!ac || vol < 0.01) return;
  const at = ac.currentTime + delay;
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + dur);
  o.connect(envelope(vol, dur, at, out, attack));
  o.start(at);
  o.stop(at + dur);
}

// 바람, 불, 파편처럼 음높이가 없는 소리
function air(type, from, to, dur, vol, delay = 0, attack = 0.002, q = 1) {
  if (!ac || vol < 0.01) return;
  const at = ac.currentTime + delay;
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  src.loop = true;
  const f = ac.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(from, at);
  f.frequency.exponentialRampToValueAtTime(to, at + dur);
  f.connect(envelope(vol, dur, at, fx, attack));
  src.connect(f);
  src.start(at, Math.random());
  src.stop(at + dur);
}

// 같은 소리가 되풀이되지 않게 음높이를 조금씩 바꾼다.
const vary = () => 0.93 + Math.random() * 0.14;

// 배에 울리는 저음
function thump(from, to, dur, vol, delay = 0) {
  const k = vary();
  tone("sine", from * k, to * k, dur, vol, delay, fx, 0.003);
}

// 속 빈 나무를 치는 울림
function wood(freq, vol, delay = 0) {
  const f = freq * vary();
  tone("sine", f, f * 0.9, 0.24, vol, delay, fx, 0.001);
  tone("sine", f * 2.7, f * 2.6, 0.1, vol * 0.5, delay, fx, 0.001);
  tone("sine", f * 5.2, f * 5, 0.05, vol * 0.3, delay, fx, 0.001);
}

// 튀어서 떨어지는 조각들
function debris(count, from, spread, low, high, vol) {
  for (let i = 0; i < count; i++) {
    const f = low + Math.random() * (high - low);
    air("bandpass", f, f * 0.7, 0.05, vol * (1 - (i / count) * 0.6), from + ((i + Math.random()) / count) * spread, 0.001, 5);
  }
}

// 걸쭉한 용암 거품들이 "꿀렁" 터진다.
function bubbles(count, from, spread, low, high, vol) {
  for (let i = 0; i < count; i++) {
    const f = low + Math.random() * (high - low);
    tone("sine", f, f * 2.3, 0.09 + 40 / f * 0.15, vol * (0.6 + Math.random() * 0.4), from + ((i + Math.random()) / count) * spread, fx, 0.02);
  }
}

// 불길처럼 크기가 제멋대로 일렁이는 소리
function roar(from, to, dur, vol, delay = 0, attack = 0.05, type = "lowpass") {
  if (!ac || vol < 0.01) return;
  const at = ac.currentTime + delay;
  const flicker = ac.createGain();
  flicker.gain.value = 0.6;
  const depth = ac.createGain();
  depth.gain.value = 0.6;
  const f = ac.createBiquadFilter();
  f.type = type;
  f.frequency.setValueAtTime(from, at);
  f.frequency.exponentialRampToValueAtTime(to, at + dur);
  // 같은 잡음을 아주 느리게 틀어서 크기를 흔든다.
  for (const [rate, out] of [[1, f], [0.0006, depth]]) {
    const src = ac.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    src.playbackRate.value = rate;
    src.connect(out);
    src.start(at, Math.random());
    src.stop(at + dur);
  }
  depth.connect(flicker.gain);
  f.connect(flicker).connect(envelope(vol, dur, at, fx, attack));
}

// "웨엥" 하고 올라가는 경고음. 끝까지 같은 크기로 난다.
function siren(from, to, dur, vol, delay) {
  if (!ac) return;
  const at = ac.currentTime + delay;
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol, at + 0.03);
  g.gain.setValueAtTime(vol, at + dur - 0.06);
  g.gain.linearRampToValueAtTime(0, at + dur);
  const soft = ac.createBiquadFilter();
  soft.type = "lowpass";
  soft.frequency.value = 2600;
  soft.connect(g).connect(fx);
  for (const k of [1, 1.008]) {
    const o = ac.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(from * k, at);
    o.frequency.exponentialRampToValueAtTime(to * k, at + dur * 0.8);
    o.connect(soft);
    o.start(at);
    o.stop(at + dur);
  }
}

export const sound = {
  tick: () => tone("square", 440, 420, 0.1, 0.18),
  // 북을 "둥!" 치면서 화음이 솟는다.
  go: () => {
    thump(170, 45, 0.6, 1);
    air("highpass", 3000, 6000, 0.3, 0.25);
    for (const f of [220, 330, 440, 660]) tone("sawtooth", f * 0.94, f, 0.5, 0.11, 0, fx, 0.01);
  },
  // 휙 하고 부풀었다 사라진다.
  dash: (v) => {
    air("bandpass", 350, 2600, 0.26, 1.1 * v, 0, 0.09, 1.4);
    tone("triangle", 110, 280, 0.2, 0.35 * v, 0, fx, 0.05);
  },
  // 세게 맞힐수록 낮고 길게 울리고 조각이 튄다.
  bonk: (power) => {
    air("highpass", 2500, 1200, 0.04, 1.2);
    wood(430 - power * 170, 1.3);
    thump(210 - power * 50, 46, 0.2 + power * 0.3, 1 + power * 0.6);
    if (power < 0.35) return;
    air("lowpass", 2600, 120, 0.35, 0.8 * power);
    debris(6, 0.07, 0.3, 900, 2600, 0.6 * power);
  },
  // 벽에 "텅!" 부딪히고 짧게 튕기는 울림이 남는다.
  wall: (v) => {
    air("lowpass", 4000, 400, 0.07, 1.1 * v);
    thump(230, 65, 0.18, 1.1 * v);
    const f = 400 * vary();
    tone("sine", f, f * 1.12, 0.2, 0.6 * v, 0, fx, 0.002);
    tone("sine", f * 2.76, f * 2.76, 0.09, 0.25 * v, 0, fx, 0.001);
  },
  // 장작끼리 부딪힌다.
  bump: (v) => {
    wood(480, 0.6 * v);
    wood(360, 0.5 * v, 0.035);
    thump(150, 70, 0.1, 0.5 * v);
  },
  // 용암이 꿀렁 부풀다 터지고, 불길이 솟은 뒤 방울이 떨어진다.
  launch: (v) => {
    bubbles(3, 0, 0.14, 70, 120, 0.7 * v);
    thump(95, 34, 0.4, 0.7 * v, 0.14);
    roar(1500, 160, 1, 1.5 * v, 0.12, 0.06);
    bubbles(6, 0.3, 0.6, 140, 380, 0.3 * v);
  },
  // 폭탄처럼 "쾅!" 터진다: 날카로운 파열음, 배를 치는 저음, 길게 깔리는 우르릉, 흩어지는 파편.
  boom: (v) => {
    air("highpass", 5000, 1500, 0.05, 1.4 * v);
    air("lowpass", 6000, 300, 0.12, 1.6 * v);
    thump(160, 28, 0.9, 1.6 * v);
    thump(70, 22, 1.4, 1.1 * v, 0.02);
    air("lowpass", 2400, 60, 1.2, 1.5 * v, 0.01, 0.004);
    roar(700, 90, 1.8, 1.2 * v, 0.06, 0.02);
    debris(10, 0.1, 1.1, 800, 3200, 0.5 * v);
  },
  // 닿자마자 "치이익!" 지져지고, 나무가 "타닥" 탄다.
  sizzle: (v) => {
    air("highpass", 3000, 2000, 0.12, 1 * v);
    roar(3200, 1800, 0.9, 1.5 * v, 0, 0.008, "highpass");
    debris(8, 0.12, 0.7, 1800, 4800, 1 * v);
    wood(700, 0.25 * v, 0.2 + Math.random() * 0.1);
  },
  // 끈적한 용암에서 발을 "쩍" 뗀다.
  squelch: (v) => {
    bubbles(2, 0, 0.08, 130, 260, 0.6 * v);
    air("bandpass", 500, 1700, 0.11, 0.7 * v, 0.03, 0.04, 3);
  },
  // 탄 장작이 넘어져 부서진다.
  crumble: (v) => {
    thump(120, 40, 0.35, 0.9 * v);
    for (let i = 0; i < 5; i++) wood(170 + Math.random() * 260, 0.5 * v, i * 0.05 + Math.random() * 0.03);
    debris(10, 0.03, 0.5, 600, 2400, 0.7 * v);
  },
  // 떨어지면 멀어지는 휘파람, 타면 확 붙는 불
  out: (reason) => {
    if (reason === "burn") {
      thump(140, 36, 0.5, 0.9);
      air("lowpass", 300, 4200, 0.5, 0.9, 0, 0.12);
      air("bandpass", 2600, 500, 0.7, 0.5, 0.25, 0.08);
    } else {
      tone("sine", 1250, 170, 0.95, 0.4, 0, fx, 0.02);
      tone("triangle", 1250, 170, 0.95, 0.14, 0.03, fx, 0.02);
      thump(110, 34, 0.45, 0.8, 0.95);
      air("lowpass", 900, 120, 0.3, 0.6, 0.95);
    }
  },
  // 경고 사이렌이 세 번 울린다.
  flood: () => [0, 0.62, 1.24].forEach((at) => siren(420, 900, 0.5, 0.3, at)),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone("square", f, f, 0.22, 0.18, i * 0.12)),
};
