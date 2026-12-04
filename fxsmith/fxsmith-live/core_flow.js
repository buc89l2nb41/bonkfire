// The unseen air particles drift in. Pure and stateless: the same place and time always give the same wind,
// so neighbours swirl together instead of each one shaking on its own.
//   turbulence : turb (units per second), turbSize (how big the swirls are), turbSpeed (how fast they change)
//   flow       : drawn air, a list of
//     { type: 'vortex', x, y, z, strength, radius, lift }  round a vertical axis
//     { type: 'pull', x, y, z, strength, radius }          towards a point (a negative strength drives away)
//     { type: 'path', points: [[x, y, z], ...], strength, radius }  along a line, and back to it
import { rand } from './core_rng.js';

export const FLOW_TYPES = ['vortex', 'pull', 'path'];
export const drifts = (L) => L.turb > 0 || L.flow?.length > 0;

// Sines whose push is always across the way they travel: nothing bunches up and nothing thins out (divergence free)
const TAU = Math.PI * 2;
const WAVES = Array.from({ length: 12 }, (_, i) => {
  const r = (c) => rand(7717, 3, i, c), cz = 2 * r(0) - 1, s = Math.sqrt(1 - cz * cz), a = r(1) * TAU, k = [Math.cos(a) * s, cz, Math.sin(a) * s];
  const b = r(2) * TAU, up = Math.abs(k[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const u = cross(k, up), l = Math.hypot(...u), n = u.map((v) => v / l), m = cross(k, n), oct = Math.floor(i / 4);
  return { k, push: n.map((v, j) => (v * Math.cos(b) + m[j] * Math.sin(b)) * [0.56, 0.37, 0.22][oct]), f: [1, 1.9, 3.7][oct] * (0.85 + 0.3 * r(3)), beat: 0.5 + r(4) };
});

// a few points make a smooth line (Catmull-Rom), worked out once
const LINES = new WeakMap();
function line(points) {
  let out = LINES.get(points);
  if (out) return out;
  const P = points.map(([x, y, z]) => [x, y, z ?? 0]), at = (i) => P[Math.max(0, Math.min(P.length - 1, i))];
  out = [];
  for (let i = 0; i + 1 < P.length; i++) for (let s = 0; s < 6; s++) {
    const t = s / 6, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    out.push(b.map((v, k) => v + 0.5 * t * (c[k] - a[k] + t * (2 * a[k] - 5 * v + 4 * c[k] - d[k] + t * (3 * (v - c[k]) + d[k] - a[k])))));
  }
  out.push(at(P.length - 1));
  LINES.set(points, out);
  return out;
}

// v += wind at p. D: length of a loop (the air has to be back where it started), 0 = no loop
export function wind(v, L, p, t, seed, D) {
  if (L.turb > 0) {
    const q = TAU / Math.max(0.05, L.turbSize) * 0.6;
    for (let i = 0; i < WAVES.length; i++) {
      const w = WAVES[i], turn = ((seed * 0.7548776662 * (i + 1)) % 1) * TAU;
      let om = w.beat * w.f * (L.turbSpeed ?? 1) * 1.5;
      if (D > 0) om = Math.round(om * D / TAU) * TAU / D;
      const s = L.turb * Math.sin((p[0] * w.k[0] + p[1] * w.k[1] + p[2] * w.k[2]) * q * w.f + om * t + turn);
      v[0] += w.push[0] * s; v[1] += w.push[1] * s; v[2] += w.push[2] * s;
    }
  }
  for (const F of L.flow ?? []) {
    const R = Math.max(0.02, F.radius ?? 0.5), S = F.strength ?? 1;
    if (F.type === 'path') {
      const P = line(F.points ?? []);
      let far = Infinity, at = 0, u = 0;
      for (let i = 0; i + 1 < P.length; i++) { // nearest piece of the line
        const a = P[i], b = P[i + 1], x = b[0] - a[0], y = b[1] - a[1], z = b[2] - a[2], px = p[0] - a[0], py = p[1] - a[1], pz = p[2] - a[2];
        const k = Math.min(1, Math.max(0, (px * x + py * y + pz * z) / (x * x + y * y + z * z || 1))), ox = px - x * k, oy = py - y * k, oz = pz - z * k, d = ox * ox + oy * oy + oz * oz;
        if (d < far) { far = d; at = i; u = k; }
      }
      if (far === Infinity) continue;
      const a = P[at], b = P[at + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) || 1, best = { far: Math.sqrt(far), d: a.map((c, k) => (b[k] - c) / len), o: a.map((c, k) => c + (b[k] - c) * u - p[k]) };
      const g = S * Math.exp(-((best.far / R) ** 2) / 4), back = Math.min(1.5, Math.max(0, best.far / R - 0.25) * 2) / (best.far || 1); // free near the line, called back further out
      for (let k = 0; k < 3; k++) v[k] += g * (best.d[k] + best.o[k] * back);
      continue;
    }
    const x = p[0] - (F.x ?? 0), y = p[1] - (F.y ?? 0), z = p[2] - (F.z ?? 0);
    if (F.type === 'pull') {
      const r = Math.hypot(x, y, z), g = -S * Math.min(1, r / R * 2) / (r || 1) * Math.exp(-((r / R / 3) ** 2)); // calm in the very middle
      v[0] += x * g; v[1] += y * g; v[2] += z * g;
    } else if (F.type === 'vortex') {
      const r = Math.hypot(x, z), e = r / R, g = S * Math.min(e, 1 / Math.max(e, 1e-6)) / (r || 1), hold = -S * 0.35 * Math.max(0, e - 0.6) / (1 + e) / (r || 1);
      v[0] += -z * g + x * hold; v[2] += x * g + z * hold; v[1] += (F.lift ?? 0) * Math.exp(-e * e / 2);
    }
  }
  return v;
}

// How far the air has carried a particle at age a. base(age) is its designed place. The way is walked in the same
// steps whatever moment is asked for, so scrubbing, baking and playing agree. way: the steps walked so far (may be kept)
const STEPS = 24;
export function drift(L, a, life, born, base, way, seed, D, deep = true) {
  if (a <= 0) return [0, 0, 0, 0, 0, 0];
  const h = life / STEPS, at = a / h, last = Math.ceil(at) + 1; // one further, for a smooth curve between the steps
  if (!way.length) way.push(0, 0, 0);
  for (let j = way.length / 3 - 1; j < last; j++) {
    const o = j * 3, t = j * h, b = base(t), p = [b[0] + way[o], b[1] + way[o + 1], b[2] + way[o + 2]], ease = Math.min(1, (j + 0.5) / 5); // the foot of a fire stays put
    const v = wind([0, 0, 0], L, p, born + t, seed, D), m = wind([0, 0, 0], L, p.map((c, k) => c + (v[k] + b[k + 3]) * h / 2), born + t + h / 2, seed, D);
    way.push(way[o] + m[0] * h * ease, way[o + 1] + m[1] * h * ease, deep ? way[o + 2] + m[2] * h * ease : 0);
  }
  const i = Math.min(Math.floor(at), last - 2), f = at - i, o = i * 3, out = [0, 0, 0, 0, 0, 0];
  for (let k = 0; k < 3; k++) {
    const b = way[o + k], c = way[o + 3 + k], a = i ? way[o - 3 + k] : b, d = way[o + 6 + k], p = c - a, q = 2 * a - 5 * b + 4 * c - d, r = 3 * (b - c) + d - a;
    out[k] = b + 0.5 * f * (p + f * (q + f * r)); out[k + 3] = 0.5 * (p + f * (2 * q + 3 * f * r)) / h;
  }
  return out;
}
