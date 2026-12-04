// Curves are arrays of [t, value] keys (t in 0..1), linear between keys.
// Gradients are arrays of [t, "#rrggbb", alpha].

export function evalCurve(keys, t) {
  if (typeof keys === 'number') return keys;
  if (!keys || keys.length === 0) return 1;
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (t <= t1) {
      const [t0, v0] = keys[i - 1];
      const k = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
      return v0 + (v1 - v0) * k;
    }
  }
  return keys[keys.length - 1][1];
}

export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// returns [r, g, b, a] (linear-ish, 0..1)
export function evalGradient(stops, t) {
  if (!stops || stops.length === 0) return [1, 1, 1, 1];
  const at = (s) => [...hexToRgb(s[1]), s[2] ?? 1];
  if (t <= stops[0][0]) return at(stops[0]);
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const a = at(stops[i - 1]), b = at(stops[i]);
      const t0 = stops[i - 1][0], t1 = stops[i][0];
      const k = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
      return a.map((v, j) => v + (b[j] - v) * k);
    }
  }
  return at(stops[stops.length - 1]);
}
