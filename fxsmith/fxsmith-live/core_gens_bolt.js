// Lightning: midpoint displacement from a start to an end point, with branches.
// flicker: brightness steps per second (reshape: each step is a new bolt); grow: the leader
// travels from the start point during the first part of the life.
const DEG = Math.PI / 180;

function jag(a, b, depth, amount, rnd) {
  let pts = [a, b];
  let amp = amount;
  for (let d = 0; d < depth; d++) {
    const next = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1e-6;
      const off = (rnd() - 0.5) * 2 * amp * len;
      next.push([(x0 + x1) / 2 - (dy / len) * off, (y0 + y1) / 2 + (dx / len) * off], pts[i]);
    }
    pts = next;
    amp *= 0.62; // finer detail gets smaller
  }
  return pts;
}

export default {
  name: 'bolt',
  label: '번개 줄기',
  primitive: 'line',
  defaults: {
    endX: 0, endY: -0.8, endSpread: 0.15, radial: 0, jagged: 0.22, depth: 6, branches: 0.35, branchLen: 0.45,
    flicker: 18, reshape: true, grow: 0.12,
  },
  controls: [
    ['endX', '끝 x', -1, 1, 0.01], ['endY', '끝 y', -1, 1, 0.01], ['endSpread', '끝 흔들림', 0, 0.8, 0.01],
    ['radial', '방사 길이(0=끝점 사용)', 0, 1.2, 0.01], ['jagged', '꺾임', 0, 0.6, 0.01], ['depth', '잘게 나누기', 1, 8, 1],
    ['branches', '가지', 0, 1, 0.01], ['branchLen', '가지 길이', 0, 1, 0.01], ['flicker', '깜빡임(회/초)', 0, 40, 0.5],
    ['reshape', '깜빡일 때 모양 바꾸기', 'bool'], ['grow', '뻗어 나가는 시간(수명 비율)', 0, 0.6, 0.01],
  ],
  fn(L, ctx) {
    const step = L.flicker > 0 ? Math.floor(ctx.age * L.flicker) : 0;
    const flick = step === 0 ? 1 : 0.35 + 0.65 * ctx.rnd(ctx.idx * 7919 + step, 77);
    const key = L.reshape ? ctx.idx * 7919 + step : ctx.idx * 7919;
    let ch = 0;
    const rnd = () => ctx.rnd(key, 1000 + ch++);
    const a = [L.x, L.y];
    let b;
    if (L.radial > 0) {
      const ang = (L.angle + (rnd() - 0.5) * L.spread) * DEG;
      const r = L.radial * (0.75 + 0.25 * rnd());
      b = [L.x + Math.cos(ang) * r, L.y + Math.sin(ang) * r];
    } else {
      b = [L.endX + (rnd() - 0.5) * 2 * L.endSpread, L.endY];
    }
    const lead = L.grow > 0 ? Math.min(1, ctx.u / L.grow) : 1;
    const main = jag(a, b, L.depth, L.jagged, rnd);
    const n = main.length - 1;
    for (let i = 0; i < n; i++) {
      if ((i + 1) / n > lead + 1e-6) break;
      ctx.line(...main[i], ...main[i + 1], 1, flick);
    }
    for (let i = 1; i < n - 1; i++) {
      if (rnd() > L.branches * (1 - i / n) * 0.35) continue;
      const [px, py] = main[i];
      const [qx, qy] = main[Math.min(n, i + 2)];
      const dir = Math.atan2(qy - py, qx - px) + (rnd() < 0.5 ? -1 : 1) * (20 + 30 * rnd()) * DEG;
      const len = Math.hypot(b[0] - px, b[1] - py) * L.branchLen * (0.4 + 0.6 * rnd());
      const br = jag([px, py], [px + Math.cos(dir) * len, py + Math.sin(dir) * len], Math.max(2, L.depth - 2), L.jagged * 1.2, rnd);
      if (i / n > lead) continue;
      for (let k = 0; k < br.length - 1; k++) {
        const fade = 1 - k / (br.length - 1);
        ctx.line(...br[k], ...br[k + 1], 0.55 * (0.4 + 0.6 * fade), 0.75 * fade * flick);
      }
    }
  },
};
