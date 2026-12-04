// Shape generators: the way to add a shape FXSmith did not have.
//
// A generator is a pure function that, for one spawned instance (one strike, one crystal,
// one magic circle...), places primitives through ctx:
//   ctx.line(x0, y0, x1, y1, width = 1, bright = 1, taper = 1)   // segment, width scale, tip/base width
//   ctx.dot(x, y, size, bright = 1, rot = 0)                       // soft sprite
// Randomness only through ctx.rnd(key, channel) (integer hash of seed + layer + key + channel),
// so the same seed always gives the same pixels. ctx also has age, u (0..1 of life), life, idx.
//
// Definition: { name, label, primitive: 'line' | 'dot', defaults: {...}, controls: [...], fn(L, ctx) }
// Built-ins live in ./gens/; user generators in parts/gen/*.js are registered at runtime.
import bolt from './core_gens_bolt.js';
import crystal from './core_gens_crystal.js';
import rune from './core_gens_rune.js';
import leaf from './core_gens_leaf.js';

const REG = new Map();

export function registerGenerator(def) {
  if (!def || !def.name || typeof def.fn !== 'function') throw new Error('generator needs name and fn');
  if (!['line', 'dot'].includes(def.primitive)) throw new Error(`${def.name}: primitive must be line or dot`);
  REG.set(def.name, def);
  return def;
}
export const getGenerator = (name) => REG.get(name);
// keep_*: copies that belong to saved effects; they work but are not offered for new ones
export const listGenerators = () => [...REG.values()].filter((g) => !g.name.startsWith('keep_'));

for (const g of [bolt, crystal, rune, leaf]) registerGenerator(g);
