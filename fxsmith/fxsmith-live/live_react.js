// Effects that react to the game while it runs. Pure JS: no three.js, no DOM, no clock.
// A particle keeps the movement it was designed with (src/core/sim.js) and gets a second movement on top: wind,
// pushes and whatever it runs into. With nothing around, it looks exactly like the effect in the editor.
import { evalLayer, STRIDE } from './core_sim.js';
import { is3D } from './core_schema.js';
import { MODIFIERS, loose } from './core_graph.js';

export const LIVE_FORMAT = 'fxsmith-live/1';
// what a game loads: one effect, and how it takes its surroundings (contact: bounce | stop | die | pass)
export const liveFile = ({ graph, ...effect }) => ({ format: LIVE_FORMAT, contact: 'bounce', wind: 1, lift: 0.6, blast: 4, slots: { stay: effect } });

const add = (a, b, k = 1) => { a[0] += b[0] * k; a[1] += b[1] * k; a[2] += b[2] * k; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const turn = (B, x, y, z) => (B ? [B[0] * x + B[3] * y + B[6] * z, B[1] * x + B[4] * y + B[7] * z, B[2] * x + B[5] * y + B[8] * z] : [x, y, z]);

// ---------- the surroundings ----------
// wind: [x, y, z] metres per second. floor: height, (x, z) => height, or null
// skip: an effect that is not moved by it
// boxes: [{ c: centre, axes: [3 unit vectors], half: [3] , ref }]. pushes: [{ at, strength, radius }] (negative pulls)
export const emptyWorld = () => ({ wind: [0, 0, 0], floor: null, boxes: [], pushes: [] });
const floorAt = (w, x, z) => (typeof w.floor === 'function' ? w.floor(x, z) : w.floor);

// what a ball at p touches: { n: way out, depth } or null
export function touch(w, p, r) {
  let best = null;
  const f = floorAt(w, p[0], p[2]);
  if (f != null && p[1] - r < f) best = { n: [0, 1, 0], depth: f + r - p[1] };
  for (const b of w.boxes) {
    const d = [p[0] - b.c[0], p[1] - b.c[1], p[2] - b.c[2]];
    let least = Infinity, axis = -1, sign = 1;
    for (let i = 0; i < 3; i++) {
      const k = dot(d, b.axes[i]), out = b.half[i] + r - Math.abs(k);
      if (out <= 0) { least = -1; break; }
      if (out < least) { least = out; axis = i; sign = k < 0 ? -1 : 1; }
    }
    if (least > 0 && (!best || least > best.depth)) best = { n: b.axes[axis].map((v) => v * sign), depth: least };
  }
  return best;
}

// the first thing a ball moving from a to b runs into: { t: 0..1, n, ref } or null
export function sweep(w, a, b, r) {
  let best = null;
  const v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  for (const x of w.boxes) {
    const d = [a[0] - x.c[0], a[1] - x.c[1], a[2] - x.c[2]];
    let t0 = 0, t1 = 1, n = null;
    for (let i = 0; i < 3 && t0 <= t1; i++) {
      const p = dot(d, x.axes[i]), s = dot(v, x.axes[i]), h = x.half[i] + r;
      if (Math.abs(s) < 1e-9) { if (Math.abs(p) > h) t0 = 2; continue; }
      const near = (-Math.sign(s) * h - p) / s, far = (Math.sign(s) * h - p) / s;
      if (near > t0) { t0 = near; n = x.axes[i].map((k) => -k * Math.sign(s)); }
      t1 = Math.min(t1, far);
    }
    if (n && t0 <= t1 && (!best || t0 < best.t)) best = { t: t0, n, ref: x.ref };
  }
  for (let i = 1, N = typeof w.floor === 'function' ? 8 : 1; i <= N && w.floor != null; i++) { // uneven ground: a few looks along the way
    const t = i / N, f = floorAt(w, a[0] + v[0] * t, a[2] + v[2] * t), y = a[1] + v[1] * t - r;
    if (f == null || y >= f || v[1] >= 0 && N === 1) continue;
    const at = N === 1 ? Math.max(0, (f + r - a[1]) / v[1]) : t;
    if (!best || at < best.t) best = { t: Math.min(1, at), n: [0, 1, 0], ref: null };
    break;
  }
  return best;
}

// ---------- one playing effect ----------
// how each kind of layer takes wind and walls (L.wind and L.contact, set by a person, go on top).
// follow: part of the thing itself. It is not blown away, it bends (see lean below, and the player's shaders)
const few = (L) => (L.mode === 'stream' ? L.rate * (L.life[0] + L.life[1]) / 2 : L.count) < 4;
const nature = (L, weather) => { const N = kind(L, weather); return { ...N, wind: (N.wind ?? 0) * (L.wind ?? 1), contact: L.contact }; };
function kind(L, weather) {
  if (L.type === 'flash' && !L.attach && (L.speed[1] > 0 || L.gravity)) return { wind: 1, drag: 1.2, size: 0.1 }; // motes of light
  if (L.type === 'ribbon' && !L.prewarm && loose(L)) return { wind: 1, drag: 3, size: 0.03 }; // flying bits with a tail
  if (L.attach || ['flash', 'mesh', 'ribbon', 'sheet', 'ring'].includes(L.type) || (L.type === 'gen' && (few(L) || !(L.speed[1] > 0 || L.gravity)))) return { follow: true };
  if (L.type === 'sparks') return weather || !(L.gravity < -1) ? { wind: 1, drag: 3, size: 0.02, hard: true } : { wind: 0.7, drag: 1.2, size: 0.02, hard: true }; // embers and rain go with the wind, falling bits are heavier
  if (L.type === 'gen') return { wind: 1, drag: 1.4, size: 0.04, hard: true };
  return { wind: L.type === 'flame' ? 0.8 : 1, drag: L.type === 'flame' ? 9 : 1.8, size: 0.12 }; // fire and smoke slide along walls. A flame is gone soon, so it has to bend soon
}

// wind is never even: it comes in waves that travel with it, so fire and smoke sway instead of leaning like a stick
function gusts(p, t, speed) {
  const a = speed * 0.3, s = t * (1.5 + speed * 0.4);
  return [a * Math.sin(p[1] * 2.1 + p[2] * 1.3 - s * 1.7), a * 0.6 * Math.sin(p[0] * 1.9 + p[2] * 2.3 - s * 2.3), a * Math.sin(p[1] * 1.7 + p[0] * 1.1 - s * 1.3 + 2)];
}

// moving: the game carries it, so the path drawn in the editor is taken out and the effect is centred on the emitter
export function prepare(effect, { moving = false, hue = 0 } = {}) {
  const e = structuredClone(effect), path = moving && e.layers.find((L) => L.pathTime > 0);
  for (const L of e.layers) {
    if (path) { L.x -= path.x; L.y -= path.y; L.z = (L.z ?? 0) - (path.z ?? 0); L.pathTime = 0; }
    if (hue) MODIFIERS.recolor.apply(L, { hue });
    L.live = nature(L, e.profile === 'weather');
    if (moving && !L.live.follow && L.mode === 'stream') L.rate *= 2.5; // spread along the way, it needs more to look as full
  }
  if (moving) e.loop = true;
  e.flat = !is3D(e);
  return e;
}

export class LiveEffect {
  constructor(effect, { at = [0, 0, 0], basis = null, size = 1, seed = 0, contact = 'bounce', wind = 1, loop } = {}) {
    Object.assign(this, { at: [...at], basis, size, contact, wind, t: 0, ended: Infinity, alive: true, lean: null });
    this.effect = { ...effect, seed: effect.seed + seed, loop: loop ?? effect.loop };
    this.parts = effect.layers.map(() => new Map()); this.ways = effect.layers.map(() => new Map());
    this.bufs = []; this.counts = [];
  }
  // nothing new appears; what is in the air finishes on its own. Parts that are the thing itself go at once
  stop() { if (this.ended === Infinity) this.ended = this.t; }

  step(dt, world, yaw = 0) {
    const e = this.effect, s = this.size, from = this.was ?? this.at;
    this.t += dt; this.was = [...this.at];
    this.sway(dt, world);
    let left = 0;
    e.layers.forEach((L, li) => {
      this.counts[li] = 0;
      if (L.enabled === false) return;
      const ids = [], r = evalLayer(e, li, this.t, this.bufs[li], { ids, ways: this.ways[li], depth: e.flat ? 1 : 0, yaw: this.basis ? 0 : yaw }), b = this.bufs[li] = r.buf;
      const N = L.live, seen = this.parts[li], line = L.type === 'gen' || L.type === 'ribbon';
      let n = 0;
      for (let i = 0, j; i < r.count; i = j) {
        const [born, idx] = ids[i];
        for (j = i + 1; j < r.count && ids[j][0] === born && ids[j][1] === idx; j++);
        if ((born < -1e-6 && !N.follow) || born > this.ended || (N.follow && this.ended < Infinity)) continue;
        const key = `${born.toFixed(4)}|${idx}`;
        let p = seen.get(key);
        if (!p) { // born somewhere along the way since the last frame, so a fast trail has no gaps
          const k = dt > 0 ? Math.max(0, Math.min(1, 1 - (this.t - born) / dt)) : 1;
          seen.set(key, p = { o: this.at.map((v, a) => from[a] + (v - from[a]) * k), B: this.basis, d: [0, 0, 0], u: [0, 0, 0], was: null });
          if (e.profile === 'weather' && !N.follow) { p.u = world.wind.map((v) => v * N.wind * this.wind); p.d = p.u.map((v, a) => (a === 1 ? 0 : -v * (L.life[0] + L.life[1]) / 4)); } // rain already slants when it comes in, and lands around the same place
        }
        p.seen = this.t;
        if (p.dead) continue;
        const o = N.follow ? this.at : p.o, B = N.follow ? this.basis : p.B, c = [0, 0, 0];
        if (!N.follow) {
          for (let k = i; k < j; k++) add(c, [b[k * STRIDE], b[k * STRIDE + 1], b[k * STRIDE + 12]], 1 / (j - i));
          const base = turn(B, ...c).map((v, k) => v * s + o[k]);
          this.react(p, base, dt, N, world);
          if (p.dead) continue;
        }
        for (let k = i; k < j; k++) {
          const q = k * STRIDE, w = n * STRIDE, x = turn(B, b[q], b[q + 1], b[q + 12]), v = L.type === 'mesh' ? null : turn(B, b[q + 2], b[q + 3], b[q + 13]);
          if (w !== q) b.copyWithin(w, q, q + STRIDE);
          b[w] = x[0] * s + o[0] + p.d[0]; b[w + 1] = x[1] * s + o[1] + p.d[1]; b[w + 12] = x[2] * s + o[2] + p.d[2];
          if (v) {
            const m = line ? s : 1; // line: a piece of shape; sparks: a speed, stretched by the extra movement too
            b[w + 2] = v[0] * m; b[w + 3] = v[1] * m; b[w + 13] = v[2] * m;
            if (L.type === 'sparks') { b[w + 2] += p.u[0] / s; b[w + 3] += p.u[1] / s; b[w + 13] += p.u[2] / s; }
          }
          b[w + 4] *= s;
          if (L.type === 'mesh' && L.shape === 'tube') b[w + 2] *= s;
          n++;
        }
      }
      for (const [k, p] of seen) if (p.seen !== this.t) { seen.delete(k); this.ways[li].delete(k); }
      this.counts[li] = n; left += n;
    });
    if (!left && (this.ended < Infinity || (!e.loop && this.t > e.duration))) this.alive = false;
  }

  // the wind that the shape itself feels: it gives way a moment later, and swings back after a push
  sway(dt, world) {
    const w = world.wind.map((v) => v * this.wind);
    this.lean ??= [...w];
    const ease = 1 - Math.exp(-4 * dt);
    for (let k = 0; k < 3; k++) this.lean[k] += (w[k] - this.lean[k]) * ease;
    for (const q of world.pushes) {
      if (q.skip === this) continue;
      const v = this.at.map((x, k) => x - q.at[k]), far = Math.hypot(...v);
      if (far < q.radius && far > 1e-4) add(this.lean, v, q.strength * 2 * (1 - far / q.radius) * dt / far);
    }
  }

  // base: where the designed movement puts the particle now. d, u: how far and how fast the surroundings have moved it
  react(p, base, dt, N, world) {
    const { d, u } = p;
    if (p.stuck) { for (let k = 0; k < 3; k++) d[k] = p.stuck[k] - base[k]; return; }
    const v = p.was && dt > 0 ? base.map((x, k) => (x - p.was[k]) / dt) : [0, 0, 0], here = base.map((x, k) => x + d[k]);
    p.was = base;
    const ease = 1 - Math.exp(-N.drag * dt), contact = N.contact ?? this.contact, hard = N.hard || !!N.contact;
    const W = world.wind, gust = W[0] || W[1] || W[2] ? gusts(here, this.t, Math.hypot(...W)) : null;
    for (let k = 0; k < 3; k++) u[k] += (((gust ? W[k] + gust[k] : 0)) * N.wind * this.wind - u[k]) * ease;
    for (const q of world.pushes) {
      if (q.skip === this) continue;
      const w = here.map((x, k) => x - q.at[k]), far = Math.hypot(...w);
      if (far < q.radius && far > 1e-4) add(u, w, q.strength * (1 - far / q.radius) * dt / far);
    }
    add(d, u, dt);
    if (contact === 'pass') return;
    const hit = touch(world, base.map((x, k) => x + d[k]), N.size * this.size);
    if (!hit) return;
    if (hard && contact === 'die') { p.dead = true; return; }
    add(d, hit.n, hit.depth);
    if (hard && contact === 'stop') { p.stuck = base.map((x, k) => x + d[k]); return; }
    const V = v.map((x, k) => x + u[k]), into = dot(V, hit.n);
    if (into >= 0) return;
    const spring = N.hard && into < -0.4 ? 0.5 : 0;
    for (let k = 0; k < 3; k++) u[k] -= (1 + spring) * into * hit.n[k] + (N.hard ? 0.2 : 0.02) * (V[k] - into * hit.n[k]);
  }
}
