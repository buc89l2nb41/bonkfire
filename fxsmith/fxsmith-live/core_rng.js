// Stateless, integer-only hashing so the same (seed, ids) gives the same number
// in every JS engine. No Math.random() anywhere in core.

export function hash32(a, b = 0, c = 0, d = 0) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ b, 0xc2b2ae35);
  h ^= h >>> 16;
  h = Math.imul(h ^ c, 0x27d4eb2f);
  h ^= h >>> 15;
  h = Math.imul(h ^ d, 0x165667b1);
  h ^= h >>> 13;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 16;
  return h >>> 0;
}

// float in [0, 1)
export function rand(seed, layer, index, channel) {
  return hash32(seed | 0, layer | 0, index | 0, channel | 0) / 4294967296;
}

export function range(r, [lo, hi]) {
  return lo + (hi - lo) * r;
}

// FNV-1a over bytes, two lanes -> 16 hex chars. Used for pixel/sim fingerprints.
export function fingerprint(bytes) {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < bytes.length; i++) {
    const v = bytes[i];
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul(h2 ^ v, 0x5bd1e995) ^ (h2 >>> 15);
  }
  const hex = (x) => (x >>> 0).toString(16).padStart(8, '0');
  return hex(h1) + hex(h2);
}
