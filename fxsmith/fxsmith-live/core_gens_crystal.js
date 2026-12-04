// Growing crystal: blades grow out of a base point in a fan, side blades sprout later,
// then (optionally) everything shatters into flying shards. Draw with look: 'solid'.
const DEG = Math.PI / 180;
const ease = (k) => 1 - (1 - k) ** 3;

export default {
  name: 'crystal',
  label: '자라나는 결정',
  primitive: 'line',
  defaults: { spikes: 7, spikeLen: [0.35, 0.75], side: 2, growTime: 0.35, shatterAt: 0.7, shatterSpeed: 1.6, fall: -3 },
  controls: [
    ['spikes', '큰 결정 수', 1, 16, 1], ['spikeLen', '길이(최소~최대)', 0.05, 1.2, 0.01, 'range2'],
    ['side', '곁가지 수', 0, 4, 1], ['growTime', '자라는 시간(수명 비율)', 0.05, 1, 0.01],
    ['shatterAt', '깨지는 시점(1=안 깨짐)', 0.1, 1, 0.01], ['shatterSpeed', '파편 속도', 0, 4, 0.05],
    ['fall', '파편 중력', -10, 2, 0.1],
  ],
  fn(L, ctx) {
    const key = ctx.idx * 104729;
    let ch = 0;
    const rnd = () => ctx.rnd(key, 2000 + ch++);
    const grow = (start) => ease(Math.min(1, Math.max(0, (ctx.u - start) / L.growTime)));
    const broken = L.shatterAt < 1 && ctx.u >= L.shatterAt;
    const tb = broken ? (ctx.u - L.shatterAt) * ctx.life : 0; // seconds since shatter
    const blade = (x0, y0, ang, len, width) => {
      const x1 = x0 + Math.cos(ang) * len, y1 = y0 + Math.sin(ang) * len;
      if (!broken) { ctx.line(x0, y0, x1, y1, width, 1, 0.08); return; }
      // shatter: each blade breaks into 3 pieces that fly away from the base and fall
      for (let k = 0; k < 3; k++) {
        const a0 = k / 3, a1 = (k + 1) / 3;
        const mx = x0 + (x1 - x0) * (a0 + a1) / 2, my = y0 + (y1 - y0) * (a0 + a1) / 2;
        const out = Math.atan2(my - L.y, mx - L.x) + (rnd() - 0.5) * 0.8;
        const sp = L.shatterSpeed * (0.5 + rnd());
        const ox = Math.cos(out) * sp * tb, oy = Math.sin(out) * sp * tb + 0.5 * L.fall * tb * tb;
        const spin = (rnd() - 0.5) * 12 * tb;
        const hl = len * (a1 - a0) / 2, ca = Math.cos(ang + spin), sa = Math.sin(ang + spin);
        ctx.line(mx + ox - ca * hl, my + oy - sa * hl, mx + ox + ca * hl, my + oy + sa * hl, width * (1 - a0 * 0.6), 1, 0.4);
      }
    };
    for (let i = 0; i < L.spikes; i++) {
      const t = L.spikes > 1 ? i / (L.spikes - 1) - 0.5 : 0;
      const ang = (L.angle + t * L.spread + (rnd() - 0.5) * 10) * DEG;
      const full = L.spikeLen[0] + (L.spikeLen[1] - L.spikeLen[0]) * rnd() * (1 - Math.abs(t));
      const start = rnd() * 0.25 * L.growTime;
      const len = full * grow(start);
      if (len < 0.01) continue;
      const w = 1 + rnd() * 0.6;
      blade(L.x, L.y, ang, len, w);
      for (let s = 0; s < L.side; s++) {
        const at = 0.3 + 0.5 * rnd();
        const sl = full * (0.25 + 0.25 * rnd()) * grow(start + L.growTime * at);
        if (sl < 0.01 || len < full * at) continue;
        const sx = L.x + Math.cos(ang) * full * at, sy = L.y + Math.sin(ang) * full * at;
        blade(sx, sy, ang + (rnd() < 0.5 ? -1 : 1) * (30 + 25 * rnd()) * DEG, sl, w * 0.55);
      }
    }
  },
};
