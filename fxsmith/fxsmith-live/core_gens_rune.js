// Magic circle: rings, a star polygon and tick glyphs, drawn on in order and spinning.
// Original pattern built from simple geometry (not a copy of any game's emblem).
const TAU = Math.PI * 2;

export default {
  name: 'rune',
  label: '마법진',
  primitive: 'line',
  defaults: { radius: 0.7, rings: 2, starPoints: 6, starStep: 2, ticks: 24, spin: 40, drawTime: 0.35, tilt: 0.35 },
  controls: [
    ['radius', '반지름', 0.1, 1, 0.01], ['rings', '원 개수', 1, 4, 1], ['starPoints', '별 꼭짓점', 0, 12, 1],
    ['starStep', '별 건너뛰기', 1, 5, 1], ['ticks', '눈금 수', 0, 64, 1], ['spin', '회전(도/초)', -180, 180, 1],
    ['drawTime', '그려지는 시간(수명 비율)', 0, 1, 0.01], ['tilt', '바닥 기울기(납작함)', 0, 0.9, 0.01],
  ],
  fn(L, ctx) {
    const rot = (L.spin * Math.PI / 180) * ctx.age;
    const squash = 1 - L.tilt; // seen from an angle, like a circle on the ground
    const P = (r, a) => [L.x + Math.cos(a + rot) * r, L.y + Math.sin(a + rot) * r * squash];
    const segs = [];
    for (let k = 0; k < L.rings; k++) {
      const r = L.radius * (1 - k * 0.18), n = 64;
      for (let i = 0; i < n; i++) segs.push([...P(r, (i / n) * TAU), ...P(r, ((i + 1) / n) * TAU), k === 0 ? 1 : 0.7]);
    }
    if (L.starPoints >= 3) {
      const r = L.radius * (1 - Math.max(0, L.rings - 1) * 0.18) * 0.98;
      for (let i = 0; i < L.starPoints; i++) {
        const a0 = (i / L.starPoints) * TAU - Math.PI / 2, a1 = (((i + L.starStep) % L.starPoints) / L.starPoints) * TAU - Math.PI / 2;
        segs.push([...P(r, a0), ...P(r, a1), 0.6]);
      }
    }
    for (let i = 0; i < L.ticks; i++) {
      const a = (i / L.ticks) * TAU, long = i % 3 === 0;
      segs.push([...P(L.radius * 1.02, a), ...P(L.radius * (long ? 1.12 : 1.07), a), 0.5]);
    }
    // draw on: segments appear in order during drawTime, then everything glows
    const shown = L.drawTime > 0 ? Math.min(1, ctx.u / L.drawTime) * segs.length : segs.length;
    segs.forEach(([x0, y0, x1, y1, w], i) => { if (i < shown) ctx.line(x0, y0, x1, y1, w, 1); });
  },
};
