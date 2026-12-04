// Deterministic gradient noise (2D/3D) built on the integer hash.
import { hash32 } from './core_rng.js';

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

function grad3(ix, iy, iz, seed, x, y, z) {
  const h = hash32(ix, iy, iz, seed) & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
  return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
}

export function noise3(x, y, z, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const u = fade(fx), v = fade(fy), w = fade(fz);
  const l = (a, b, t) => a + (b - a) * t;
  const n000 = grad3(ix, iy, iz, seed, fx, fy, fz);
  const n100 = grad3(ix + 1, iy, iz, seed, fx - 1, fy, fz);
  const n010 = grad3(ix, iy + 1, iz, seed, fx, fy - 1, fz);
  const n110 = grad3(ix + 1, iy + 1, iz, seed, fx - 1, fy - 1, fz);
  const n001 = grad3(ix, iy, iz + 1, seed, fx, fy, fz - 1);
  const n101 = grad3(ix + 1, iy, iz + 1, seed, fx - 1, fy, fz - 1);
  const n011 = grad3(ix, iy + 1, iz + 1, seed, fx, fy - 1, fz - 1);
  const n111 = grad3(ix + 1, iy + 1, iz + 1, seed, fx - 1, fy - 1, fz - 1);
  return l(
    l(l(n000, n100, u), l(n010, n110, u), v),
    l(l(n001, n101, u), l(n011, n111, u), v),
    w,
  ); // roughly [-1, 1]
}

// Divergence-free-ish 2D flow from a scalar potential (curl of noise).
export function curl2(x, y, z, seed = 0) {
  const e = 0.01;
  const dndy = (noise3(x, y + e, z, seed) - noise3(x, y - e, z, seed)) / (2 * e);
  const dndx = (noise3(x + e, y, z, seed) - noise3(x - e, y, z, seed)) / (2 * e);
  return [dndy, -dndx];
}
