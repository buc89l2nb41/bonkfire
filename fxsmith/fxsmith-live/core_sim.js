// Stateless particle evaluation: particles(effect, t) depends only on the
// effect JSON, its seed and t. Scrubbing, export and replays all agree.
import { rand, range, fingerprint } from './core_rng.js';
import { curl2 } from './core_noise.js';
import { evalCurve, evalGradient } from './core_curves.js';
import { getGenerator } from './core_generators.js';
import { drifts, drift } from './core_flow.js';
import { is3D } from './core_schema.js';

export const STRIDE = 14; // x, y, vx, vy, size, rot, r, g, b, a, age01, pseed, z, vz  (+z is toward the front camera)
const DEG = Math.PI / 180;

// Spawn times + per-particle random index for a layer, limited to [t - lifeMax, t].
function spawns(layer, effect, t) {
  const out = [];
  const D = effect.duration;
  const lifeMax = Math.max(layer.life[0], layer.life[1]);
  const lo = t - lifeMax, hi = t;
  if (layer.mode === 'stream') {
    if (layer.rate <= 0) return out;
    if (effect.loop) {
      const N = Math.max(1, Math.round(layer.rate * D));
      const dt = D / N;
      const k0 = Math.ceil((lo - layer.delay) / dt), k1 = Math.floor((hi - layer.delay) / dt);
      for (let k = k0; k <= k1; k++) out.push([layer.delay + k * dt, ((k % N) + N) % N]);
    } else {
      const dt = 1 / layer.rate;
      const n = Math.floor(layer.emitTime * layer.rate);
      const k0 = Math.max(0, Math.ceil((lo - layer.delay) / dt));
      const k1 = Math.min(n - 1, Math.floor((hi - layer.delay) / dt));
      for (let k = k0; k <= k1; k++) out.push([layer.delay + k * dt, k]);
    }
  } else {
    const n = Math.round(layer.count);
    const periods = effect.loop
      ? [Math.floor((lo - layer.delay) / D), Math.floor((hi - layer.delay) / D)]
      : [0, 0];
    for (let m = periods[0]; m <= periods[1]; m++) {
      for (let i = 0; i < n; i++) {
        const s = m * D + layer.delay + (n > 1 ? (i / (n - 1)) * layer.burstWindow : 0);
        if (s >= lo && s <= hi) out.push([s, i]);
      }
    }
  }
  return out;
}

// Path (projectiles): the emitter moves from (x, y) to (pathX, pathY) over pathTime seconds.
// Particles start where the emitter was when they spawned (a trail); with attach they ride along.
function pathOffset(L, time) {
  if (!(L.pathTime > 0)) return [0, 0, 0];
  const k = Math.min(1, Math.max(0, (time - L.delay) / L.pathTime));
  return [(L.pathX - L.x) * k, (L.pathY - L.y) * k, ((L.pathZ ?? L.z ?? 0) - (L.z ?? 0)) * k];
}

// opts.depth (0..1): flat effects seen from another angle, or written as a 3D file. Every particle turns around
// its emitter's axis by its own angle, so a flat spray becomes a round one with the same outline from any side.
// 0 or absent: exactly the flat simulation that is baked. opts.yaw: where the camera looks from (radians).
// opts.ways: Map that keeps how far the air has carried each particle, for callers that play on and on (same result, less work).
// opts.ids: filled with [spawn time, spawn index] per primitive, to follow a particle through time.
const turnOf = (seed, li, idx) => (rand(seed, li + 1, idx, 13) - 0.5) * Math.PI;

// Generator layers: each live spawn calls the generator, which places line/dot primitives.
function evalGen(effect, li, t, list, buf, opts) {
  const L = effect.layers[li];
  const gen = getGenerator(L.gen);
  const out = [];
  if (gen) {
    const seed = effect.seed;
    for (const [spawnT, idx] of list) {
      const life = range(rand(seed, li + 1, idx, 0), L.life);
      const age = t - spawnT;
      if (age < 0 || age >= life) continue;
      const u = age / life;
      const col = evalGradient(L.color, u);
      const alpha = col[3] * evalCurve(L.alphaCurve, u);
      const size = evalCurve(L.sizeCurve, u);
      const [ox, oy, oz] = pathOffset(L, L.attach ? t : spawnT);
      const ps = rand(seed, li + 1, idx, 8);
      const z0 = (L.z ?? 0) + oz;
      // one or two big drawings (a lightning strike, a magic circle) keep facing the camera; many small ones spread around
      const few = (L.mode === 'stream' ? L.rate * (L.life[0] + L.life[1]) / 2 : L.count) < 4;
      const th = !opts?.depth ? 0 : few ? -opts.yaw || 0 : turnOf(seed, li, idx) * opts.depth, c = Math.cos(th), s = Math.sin(th);
      const push = (x, y, vx, vy, w, rot, bright, z = 0, vz = 0) => {
        if (th) { z += (x - L.x) * s; x = L.x + (x - L.x) * c; vz += vx * s; vx *= c; }
        out.push(x + ox, y + oy, vx, vy, w, rot,
          col[0] * L.intensity, col[1] * L.intensity, col[2] * L.intensity, alpha * bright, u, ps, z + z0, vz);
        opts?.ids?.push([spawnT, idx]);
      };
      const ctx = {
        seed, idx, age, u, life, t,
        rnd: (key, ch) => rand(seed, li + 1, key, ch),
        line: (x0, y0, x1, y1, width = 1, bright = 1, taper = 1) =>
          push((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, width * size, taper, bright),
        dot: (x, y, sz, bright = 1, rot = 0) => push(x, y, 0, 0, sz * size, rot, bright),
        // 3D: same primitives with depth (z toward the front camera)
        line3: (x0, y0, z0_, x1, y1, z1, width = 1, bright = 1, taper = 1) =>
          push((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0, width * size, taper, bright, (z0_ + z1) / 2, z1 - z0_),
        dot3: (x, y, z, sz, bright = 1, rot = 0) => push(x, y, 0, 0, sz * size, rot, bright, z, 0),
      };
      gen.fn(L, ctx);
    }
  }
  if (!buf || buf.length < out.length) buf = new Float32Array(Math.max(out.length, 64) * 2);
  buf.set(out);
  return { buf, count: out.length / STRIDE };
}

export function evalLayer(effect, li, t, buf, opts) {
  const L = effect.layers[li];
  const seed = effect.seed;
  const list = spawns(L, effect, t);
  if (L.type === 'gen') return evalGen(effect, li, t, list, buf, opts);
  const ribbon = L.type === 'ribbon', air = drifts(L), deep = air && !!(opts?.depth || L.flow?.length || is3D(effect)); // turbulence leaves a flat effect flat
  const segs = ribbon ? Math.max(1, Math.round(L.segments ?? 12)) : 1;
  const need = list.length * STRIDE * segs;
  if (!buf || buf.length < need) buf = new Float32Array(Math.max(need, 64) * 2);
  let n = 0;
  for (const [spawnT, idx] of list) {
    const r = (ch) => rand(seed, li + 1, idx, ch);
    const life = range(r(0), L.life);
    const age = t - spawnT;
    if (age < 0 || age >= life) continue;
    const u = age / life;
    const ang = (L.angle + (r(1) - 0.5) * L.spread) * DEG;
    const sp = range(r(2), L.speed);
    const ea = r(4) * Math.PI * 2;
    // the axis a spray turns around: its own direction, or straight up when it goes every way
    const th = opts?.depth ? turnOf(seed, li, idx) * opts.depth : 0, ax = L.spread < 180 && L.speed[1] > 0 ? L.angle * DEG : Math.PI / 2;
    // particle state at age a (time tt = spawnT + a, passed separately so the main sample uses t as-is)
    const designed = (a, tt) => {
      const [pox, poy, poz] = pathOffset(L, L.attach ? tt : spawnT);
      let ex = L.x + pox, ey = L.y + poy, ez = (L.z ?? 0) + poz;
      // emitPlane 'xz' lays disc/circle/line flat on the ground (3D); 'sphere' fills a ball
      const ground = L.emitPlane === 'xz';
      if (L.emitShape === 'disc') { const rr = L.emitRadius * Math.sqrt(r(3)); ex += Math.cos(ea) * rr; if (ground) ez += Math.sin(ea) * rr; else ey += Math.sin(ea) * rr; }
      else if (L.emitShape === 'circle') { ex += Math.cos(ea) * L.emitRadius; if (ground) ez += Math.sin(ea) * L.emitRadius; else ey += Math.sin(ea) * L.emitRadius; }
      else if (L.emitShape === 'line') { if (ground) ez += (r(3) - 0.5) * 2 * L.emitRadius; else ex += (r(3) - 0.5) * 2 * L.emitRadius; }
      else if (L.emitShape === 'sphere') {
        const cz = 2 * r(3) - 1, s = Math.sqrt(1 - cz * cz), rr = L.emitRadius * Math.cbrt(r(10));
        ex += Math.cos(ea) * s * rr; ey += Math.sin(ea) * s * rr; ez += cz * rr;
      }
      const disp = L.drag > 0 ? (1 - Math.exp(-L.drag * a)) / L.drag : a;
      // out-of-plane direction: pitch tilts toward the camera (+z), spreadZ scatters around it
      const el = ((L.pitch ?? 0) + (r(9) - 0.5) * (L.spreadZ ?? 0)) * DEG;
      const ce = el === 0 ? 1 : Math.cos(el);
      let dz = el === 0 ? 0 : Math.sin(el);
      let dx = Math.cos(ang) * ce, dy = Math.sin(ang) * ce;
      if (L.outward) { // fly away from the emitter centre (rings of dust, bursts from a sphere)
        const ox = ex - L.x - pox, oy = ey - L.y - poy, oz = ez - (L.z ?? 0) - poz, ol = Math.hypot(ox, oy, oz);
        if (ol > 1e-6) { dx = ox / ol; dy = oy / ol; dz = oz / ol; }
      }
      let x = ex + dx * sp * disp;
      let y = ey + dy * sp * disp + 0.5 * L.gravity * a * a;
      let z = ez + dz * sp * disp;
      const vdec = L.drag > 0 ? Math.exp(-L.drag * a) : 1;
      let vx = dx * sp * vdec, vy = dy * sp * vdec + L.gravity * a;
      let vz = dz * sp * vdec;
      if (L.noiseAmp > 0) {
        const c = curl2(ex * L.noiseFreq + idx * 0.37, ey * L.noiseFreq, a * L.noiseSpeed, seed + li);
        x += c[0] * L.noiseAmp * a;
        y += c[1] * L.noiseAmp * a;
        vx += c[0] * L.noiseAmp;
        vy += c[1] * L.noiseAmp;
      }
      if (L.orbit) { // circle around the emitter's vertical axis (degrees per second)
        const cx = L.x + pox, cz = (L.z ?? 0) + poz, th = L.orbit * a * DEG, w = L.orbit * DEG;
        const c = Math.cos(th), s = Math.sin(th), rx = x - cx, rz = z - cz;
        x = cx + rx * c - rz * s; z = cz + rx * s + rz * c;
        const vx2 = vx * c - vz * s, vz2 = vx * s + vz * c;
        vx = vx2 - w * (z - cz); vz = vz2 + w * (x - cx);
      }
      if (th) {
        const ux = Math.cos(ax), uy = Math.sin(ax), fall = 0.5 * L.gravity * a * a, k = Math.cos(th) - 1, s = Math.sin(th);
        const side = (y - fall - L.y - poy) * ux - (x - L.x - pox) * uy, vside = (vy - L.gravity * a) * ux - vx * uy;
        x -= uy * side * k; y += ux * side * k; z += side * s;
        vx -= uy * vside * k; vy += ux * vside * k; vz += vside * s;
      }
      return [x, y, z, vx, vy, vz];
    };
    let way = null;
    if (air) {
      const key = opts?.ways && `${spawnT.toFixed(4)}|${idx}`;
      way = key ? opts.ways.get(key) : [];
      if (!way) opts.ways.set(key, way = []);
    }
    const motion = !way ? designed : (a, tt) => {
      const m = designed(a, tt), d = drift(L, a, life, spawnT, (b) => designed(b, spawnT + b), way, seed + li, effect.loop ? effect.duration : 0, deep);
      for (let k = 0; k < 6; k++) m[k] += d[k];
      return m;
    };
    const [x, y, z, vx, vy, vz] = motion(age, t);
    const size = range(r(5), L.size) * evalCurve(L.sizeCurve, u);
    const rot = (range(r(6), L.rotation) + range(r(7), L.spin) * age) * DEG;
    const col = L.type === 'flame' && L.heatField === false
      ? evalGradient(L.ramp, 0.95 - 0.75 * u) // naive look: colour each sprite by age
      : evalGradient(L.color, u);
    const a = col[3] * evalCurve(L.alphaCurve, u);
    if (ribbon) {
      // trail: the same particle sampled at earlier ages, drawn as tapered line segments (head -> tail).
      // prewarm lets the trail reach before birth (loops stay seamless); otherwise it starts at the spawn point.
      const dt = (L.trailTime ?? 0.2) / segs, tail = L.tailWidth ?? 0.15, fade = L.trailFade ?? 1;
      let prev = [x, y, z], wPrev = 1;
      for (let j = 1; j <= segs; j++) {
        let aj = age - j * dt;
        if (aj < 0 && !L.prewarm) { if (age - (j - 1) * dt <= 0) break; aj = 0; }
        const q = motion(aj, spawnT + aj);
        const f = j / segs, wj = 1 + (tail - 1) * f;
        const o = n * STRIDE;
        buf[o] = (prev[0] + q[0]) / 2; buf[o + 1] = (prev[1] + q[1]) / 2; buf[o + 12] = (prev[2] + q[2]) / 2;
        buf[o + 2] = q[0] - prev[0]; buf[o + 3] = q[1] - prev[1]; buf[o + 13] = q[2] - prev[2];
        buf[o + 4] = size * wPrev; buf[o + 5] = wj / wPrev;
        buf[o + 6] = col[0] * L.intensity; buf[o + 7] = col[1] * L.intensity; buf[o + 8] = col[2] * L.intensity;
        buf[o + 9] = a * Math.pow(1 - (j - 0.5) / segs, fade); buf[o + 10] = u; buf[o + 11] = r(8);
        n++; opts?.ids?.push([spawnT, idx]);
        prev = q; wPrev = wj;
        if (aj === 0 && !L.prewarm) break;
      }
      continue;
    }
    const o = n * STRIDE;
    buf[o] = x; buf[o + 1] = y; buf[o + 2] = vx; buf[o + 3] = vy;
    buf[o + 4] = size; buf[o + 5] = rot;
    buf[o + 6] = col[0] * L.intensity; buf[o + 7] = col[1] * L.intensity; buf[o + 8] = col[2] * L.intensity;
    buf[o + 9] = a; buf[o + 10] = u; buf[o + 11] = r(8); buf[o + 12] = z; buf[o + 13] = vz;
    if (L.type === 'mesh') { // mesh instance: slot 2 = height, 3 and 13 unused
      buf[o + 2] = range(r(11), L.height) * evalCurve(L.heightCurve, u); buf[o + 3] = 0; buf[o + 13] = 0;
    }
    n++; opts?.ids?.push([spawnT, idx]);
  }
  return { buf, count: n };
}

export function evalEffect(effect, t, bufs = [], opts) {
  const tt = effect.loop ? ((t % effect.duration) + effect.duration) % effect.duration : t;
  const layers = effect.layers.map((L, li) => {
    if (!L.enabled) return { buf: bufs[li]?.buf, count: 0 };
    return evalLayer(effect, li, tt, bufs[li]?.buf, opts);
  });
  return layers;
}

export function frameTimes(effect) {
  const n = effect.frames;
  // loop: n evenly spaced samples of one period; one-shot: first..last inclusive
  return Array.from({ length: n }, (_, i) =>
    effect.loop ? (i / n) * effect.duration : (n === 1 ? 0 : (i / (n - 1)) * effect.duration));
}

// Fingerprint of the simulated particle data for all flipbook frames.
export function simFingerprint(effect) {
  // the 12 flat channels are hashed as before; depth (z, vz) is appended only when some particle
  // leaves the plane, so flat effects keep the hashes they had before depth existed
  const FLAT = 12, parts = [], depth = [];
  let total = 0, deep = false;
  for (const t of frameTimes(effect)) {
    for (const { buf, count } of evalEffect(effect, t)) {
      total += count;
      const q = new Int32Array(count * FLAT), d = new Int32Array(count * 2);
      for (let p = 0; p < count; p++) {
        for (let c = 0; c < FLAT; c++) q[p * FLAT + c] = Math.round(buf[p * STRIDE + c] * 10000);
        d[p * 2] = Math.round(buf[p * STRIDE + 12] * 10000); d[p * 2 + 1] = Math.round(buf[p * STRIDE + 13] * 10000);
        if (d[p * 2] || d[p * 2 + 1]) deep = true;
      }
      parts.push(new Uint8Array(q.buffer)); depth.push(new Uint8Array(d.buffer));
    }
  }
  if (deep) parts.push(...depth);
  const len = parts.reduce((s, p) => s + p.length, 0);
  const all = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  return { hash: fingerprint(all), particles: total };
}

export function peakParticles(effect, samples = 60) {
  let peak = 0;
  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * effect.duration;
    const c = evalEffect(effect, t).reduce((s, l) => s + l.count, 0);
    peak = Math.max(peak, c);
  }
  return peak;
}
