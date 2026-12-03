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
  }
  if (ac.state === "suspended") ac.resume();
}

export function toggleMute() {
  muted = !muted;
  if (master) master.gain.value = muted ? 0 : 0.5;
}

function envelope(vol, dur, at) {
  const g = ac.createGain();
  g.gain.setValueAtTime(Math.max(0.0001, vol), at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(master);
  return g;
}

function tone(type, from, to, dur, vol, delay = 0) {
  if (!ac || vol < 0.01) return;
  const at = ac.currentTime + delay;
  const o = ac.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + dur);
  o.connect(envelope(vol, dur, at));
  o.start(at);
  o.stop(at + dur);
}

function noise(from, to, dur, vol, delay = 0) {
  if (!ac || vol < 0.01) return;
  const at = ac.currentTime + delay;
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  const f = ac.createBiquadFilter();
  f.type = "bandpass";
  f.frequency.setValueAtTime(from, at);
  f.frequency.exponentialRampToValueAtTime(to, at + dur);
  f.connect(envelope(vol, dur, at));
  src.connect(f);
  src.start(at, Math.random() * 0.3, dur);
}

export const sound = {
  tick: () => tone("square", 440, 420, 0.1, 0.18),
  go: () => { tone("square", 660, 880, 0.28, 0.22); },
  dash: (v) => noise(500, 1800, 0.16, 0.35 * v),
  // 속 빈 나무를 치는 소리
  bonk: (power) => {
    tone("sine", 420 - power * 140, 90, 0.2 + power * 0.1, 0.9);
    tone("triangle", 900, 260, 0.07, 0.5);
    noise(1600, 300, 0.09, 0.8);
  },
  boom: (v) => { tone("sine", 130, 34, 0.5, 0.9 * v); noise(700, 90, 0.4, 0.9 * v); },
  sizzle: (v) => noise(3800, 1500, 0.5, 0.45 * v),
  out: () => { tone("sawtooth", 520, 70, 0.6, 0.22); noise(900, 120, 0.4, 0.4); },
  flood: () => { tone("sawtooth", 70, 46, 1.4, 0.5); noise(240, 60, 1.5, 0.9); },
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone("square", f, f, 0.22, 0.18, i * 0.12)),
};
