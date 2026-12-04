// Falling leaf: one leaf per spawn. It falls along `angle`, swings side to side like a
// pendulum (rising a little at each end of the swing), rocks with the swing and flips over
// (width shrinks through edge-on, back side dimmer). Draw with look: 'solid', blend: 'alpha'.
//
// Uses common layer keys on purpose so the maker knobs and modifiers reach it:
//   size  = leaf length range        (transform scales, rough widens)
//   width = half width of an average leaf (transform scales)
//   speed = fall speed range         (transform scales, tempo divides)
//   spin  = flip speed range (deg/s) (tempo divides)
//   noiseSpeed = swings per second   (tempo divides)
//   noiseAmp   = gusty jitter        (rough multiplies)
//   emitRadius = half width of the strip the leaves start from
const DEG = Math.PI / 180;
const TAU = Math.PI * 2;

export default {
  name: 'leaf',
  label: '떨어지는 나뭇잎',
  primitive: 'line',
  defaults: {
    look: 'solid', blend: 'alpha', mode: 'stream', rate: 6, life: [4, 4.4], x: 0, y: 1.12, emitRadius: 1.0,
    angle: -90, spread: 16, speed: [0.5, 0.75], size: [0.1, 0.15], width: 0.042, glowWidth: 1.25,
    spin: [120, 300], noiseSpeed: 0.45, noiseAmp: 0.03, sway: 2.2, rock: 35, intensity: 1,
    alphaCurve: [[0, 0], [0.06, 1], [0.92, 1], [1, 0]],
  },
  controls: [
    ['sway', '좌우 흔들림(잎 길이 배수)', 0, 6, 0.1], ['rock', '흔들릴 때 기울기(도)', 0, 90, 1],
  ],
  fn(L, ctx) {
    const key = ctx.idx * 7919;
    const rnd = (ch) => ctx.rnd(key, 3000 + ch);
    const lerp = (r, a) => a[0] + (a[1] - a[0]) * r;
    const a = ctx.age;
    const len = lerp(rnd(0), L.size);
    const mean = (L.size[0] + L.size[1]) / 2 || 0.1;
    const fall = lerp(rnd(1), L.speed);
    const dir = (L.angle + (rnd(2) - 0.5) * L.spread) * DEG;
    const phase = rnd(3) * TAU;
    const w = (L.noiseSpeed ?? 0.45) * TAU * (0.8 + 0.4 * rnd(4));
    const amp = (L.sway ?? 2.2) * mean * (0.6 + 0.8 * rnd(5));
    const swing = w * a + phase;
    // centre: start strip -> fall along dir -> pendulum swing -> small gusts
    let x = L.x + (rnd(6) - 0.5) * 2 * L.emitRadius + Math.cos(dir) * fall * a + amp * Math.sin(swing);
    let y = L.y + Math.sin(dir) * fall * a + amp * 0.3 * (1 - Math.cos(2 * swing)) * 0.5;
    const ja = L.noiseAmp || 0;
    if (ja) { x += ja * Math.sin(a * 2.7 + rnd(7) * TAU); y += ja * 0.5 * Math.sin(a * 3.9 + rnd(8) * TAU); }
    // orientation: random base angle, rocks with the swing velocity
    const rot = rnd(9) * TAU + (L.rock ?? 35) * DEG * Math.cos(swing);
    // flip: the leaf turns over around its long axis
    const spin = lerp(rnd(10), L.spin) * DEG * (rnd(11) < 0.5 ? -1 : 1);
    const f = Math.cos(spin * a + rnd(12) * TAU);
    const wide = (len / mean) * Math.max(0.14, Math.abs(f));
    const bright = f >= 0 ? 1 : 0.8;
    const dx = Math.cos(rot) * len * 0.5, dy = Math.sin(rot) * len * 0.5;
    // outline: base -> tip in short segments, width follows a leaf profile
    // (round base, widest a little below the middle, pointed tip)
    const prof = (s) => Math.max(0.06, Math.sin(Math.PI * Math.pow(s, 0.75)));
    const N = 14;
    for (let i = 0; i < N; i++) {
      const s0 = i / N, s1 = (i + 1) / N, w0 = prof(s0 + 0.02), w1 = prof(Math.min(0.995, s1));
      ctx.line(x - dx + 2 * dx * s0, y - dy + 2 * dy * s0, x - dx + 2 * dx * s1, y - dy + 2 * dy * s1,
        wide * w0, bright, Math.max(0.02, w1 / w0));
    }
    ctx.line(x - dx, y - dy, x - dx * 1.3, y - dy * 1.3, 0.14 * wide / Math.max(0.14, Math.abs(f)), bright * 0.9, 1); // stem
  },
};
