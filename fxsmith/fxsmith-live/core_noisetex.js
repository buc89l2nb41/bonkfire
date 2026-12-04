// Tileable fbm noise, 4 independent channels, built once from integer hashes.
// Same bytes every run (it is part of the deterministic pipeline).
import { hash32 } from './core_rng.js';

function gradAt(ix, iy, period, seed) {
  const h = hash32(((ix % period) + period) % period, ((iy % period) + period) % period, seed, 77);
  const a = (h / 4294967296) * Math.PI * 2;
  return [Math.cos(a), Math.sin(a)];
}

function pnoise(x, y, period, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const f = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const dot = (gx, gy, dx, dy) => { const g = gradAt(gx, gy, period, seed); return g[0] * dx + g[1] * dy; };
  const u = f(fx), v = f(fy);
  const a = dot(ix, iy, fx, fy), b = dot(ix + 1, iy, fx - 1, fy);
  const c = dot(ix, iy + 1, fx, fy - 1), d = dot(ix + 1, iy + 1, fx - 1, fy - 1);
  return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
}

export function buildNoiseTexture(size = 256, basePeriod = 8) {
  const data = new Uint8Array(size * size * 4);
  for (let ch = 0; ch < 4; ch++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let amp = 0.5, sum = 0, norm = 0, period = basePeriod;
        for (let o = 0; o < 4; o++) {
          sum += amp * pnoise((x / size) * period, (y / size) * period, period, ch * 31 + o);
          norm += amp; amp *= 0.5; period *= 2;
        }
        const v = Math.max(0, Math.min(1, (sum / norm) * 1.35 + 0.5));
        data[(y * size + x) * 4 + ch] = Math.round(v * 255);
      }
    }
  }
  return { data, size };
}
