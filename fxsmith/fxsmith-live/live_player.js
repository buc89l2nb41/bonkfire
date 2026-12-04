// Plays reacting effects in a three.js scene. See src/live/react.js for how the particles move.
// Drawn like the editor does it. The glow and the hot air around it are in air.js.
import * as THREE from 'three';
import { STRIDE } from './core_sim.js';
import { registerGenerator } from './core_generators.js';
import { PARTICLE_VERT, PARTICLE_FRAG, MESH_VERT, MESH_FRAG, FLAME_COMPOSITE_FRAG } from './render_shaders.js';
import { noiseTexture, rampTexture, meshGrid, quadCorners, setBlend, particleUniforms, meshUniforms, setParticle, setMesh, instances } from './render_layers.js';
import { readModel, readSheet, setSheet, modelGeom } from './render_assets.js';
import { Dots, drawAside } from './live_dots.js';
import { Haze, glows, haloMaterial, hazes } from './live_air.js';
import { LIVE_FORMAT, LiveEffect, emptyWorld, prepare, sweep } from './live_react.js';

// ---------- shaders: the editor's, plus tonemap, the game's colour space and a place in the world ----------
const FINISH = /* glsl */ `
uniform float uExposure, uTonemap;
out vec4 liveOut;
void main() {
  fxMain();
  vec3 c = uTonemap > 0.5 ? 1.0 - exp(-fxOut.rgb * uExposure * 1.4) : clamp(fxOut.rgb * uExposure, 0.0, 1.0);
  float a = clamp(max(fxOut.a, max(c.r, max(c.g, c.b))), 0.0, 1.0);
  if (a < 0.002) discard;
  // the effect's colours are screen colours: take the cover out, go to the game's space, put it back
  c = min(c / a, vec3(1.0));
  c = mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  liveOut = vec4(linearToOutputTexel(vec4(c, 1.0)).rgb * a, a);
}`;
const finish = (frag) => frag.replace('out vec4 fxOut;', 'vec4 fxOut;').replace('void main()', 'void fxMain()') + FINISH;
// particles are already in world space. A sprite is drawn a little nearer than it is, so walls and floors do not cut it in half
const PULL = /* glsl */ `
  { float near = min(vc.z + iSize * (uType < 2 ? 0.75 : 0.45), vc.z * 0.4); vec4 q = projectionMatrix * vec4(p, near, 1.0); gl_Position.z = q.z / q.w * gl_Position.w; }
}`;
// A shape cannot be blown away, so it bends: the top more than the foot, the far side drawn out, with waves running along
const BLOW = /* glsl */ `
uniform vec3 uBlow, uBlowAt; uniform float uBlowS, uBlowT;
vec3 blown(vec3 w) {
  float v = length(uBlow);
  if (v < 0.02) return w;
  vec3 d = uBlow / v, q = (w - uBlowAt) / uBlowS, flat3 = vec3(d.x, max(d.y, 0.0), d.z);
  float a = 1.0 - exp(-v / 4.0), h = clamp(q.y * 0.5 + 0.5, 0.0, 1.4), lee = max(dot(q, flat3), 0.0), r = length(q);
  float run = uBlowT * (2.0 + v) ;
  float wave = sin(dot(q, d) * 4.0 + q.y * 2.0 - run), across = sin(dot(q, d) * 5.0 + q.y * 3.0 - run * 1.3 + 1.0);
  vec3 side = cross(d, abs(d.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0));
  return w + uBlowS * a * (d * (0.18 + h * h * 1.1) + flat3 * (lee * lee * 0.9 + lee * 0.3 + wave * 0.14 * r) + (side + vec3(0.0, 0.6, 0.0)) * across * 0.13 * r);
}
vec4 blownView(vec4 p) { return length(uBlow) < 0.02 ? p : viewMatrix * vec4(blown((inverse(viewMatrix) * vec4(p.xyz, 1.0)).xyz), 1.0); }
`;
const blowUniforms = () => ({ uBlow: { value: new THREE.Vector3() }, uBlowAt: { value: new THREE.Vector3() }, uBlowS: { value: 1 }, uBlowT: { value: 0 } });
const world = (vert) => {
  const bent = vert.replaceAll('modelViewMatrix', 'viewMatrix')
    .replace('viewMatrix * vec4(w, 1.0)', 'viewMatrix * vec4(blown(w), 1.0)') // lying on the ground
    .replace('projectionMatrix * vec4(p, vc.z, vc.w)', 'projectionMatrix * blownView(vec4(p, vc.z, vc.w))')
    .replace('vec4(vec3(iPos3, iZ) + p, 1.0)', 'vec4(blown(vec3(iPos3, iZ) + p), 1.0)'); // solid shapes
  return BLOW + bent;
};
const SPRITE_VERT = world(PARTICLE_VERT).replace(/\}\s*$/, PULL);
const SOLID_VERT = world(MESH_VERT);
const SPRITE_FRAG = finish(PARTICLE_FRAG), SOLID_FRAG = finish(MESH_FRAG);

// fire: the heat of one fire is drawn aside first, then coloured in one go, so its tongues melt together
const FIRE_VERT = /* glsl */ `
in vec2 corner;
uniform vec3 uAt, uMid; uniform float uCell, uReach;
out vec2 vUv; out vec4 vClip; out vec2 vScale;
void main() {
  vec4 o = viewMatrix * vec4(uAt, 1.0), m = viewMatrix * vec4(uMid, 1.0);
  vec4 p = vec4(m.xy + corner * 2.0 * uReach, m.z, 1.0);
  vUv = (p.xy - o.xy) / (uCell * 2.0) + 0.5;
  gl_Position = projectionMatrix * p; vClip = gl_Position;
  vScale = vec2(projectionMatrix[0][0], projectionMatrix[1][1]) * uCell / gl_Position.w;
  float near = min(m.z + uReach * 0.5, m.z * 0.4); vec4 q = projectionMatrix * vec4(p.xy, near, 1.0); gl_Position.z = q.z / q.w * gl_Position.w;
}`;
const FIRE_FRAG = finish(FLAME_COMPOSITE_FRAG)
  .replaceAll('texture(uHeat, ', 'heatAt(')
  .replace('void fxMain()', 'in vec4 vClip; in vec2 vScale;\nvec4 heatAt(vec2 uv) { return texture(uHeat, vClip.xy / vClip.w * 0.5 + 0.5 + (uv - vUv) * vScale); }\nvoid fxMain()');

const material = (vertexShader, fragmentShader, uniforms, more) => new THREE.ShaderMaterial({
  glslVersion: THREE.GLSL3, vertexShader, fragmentShader, uniforms: { ...uniforms, uExposure: { value: 1 }, uTonemap: { value: 1 } },
  transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, ...more,
});
// light adds up the way the editor's picture does: after the tonemap, adding becomes "screen"
function blend(mat, L, effect) {
  setBlend(mat, L.blend);
  if (L.type === 'flame' && L.bands > 0) mat.blendDst = THREE.OneMinusSrcAlphaFactor; // flat cartoon colours cover what is behind, or they turn pale
  else if (L.blend !== 'alpha') mat.blendDst = effect.tonemap === false ? THREE.OneFactor : THREE.OneMinusSrcColorFactor;
}
const same = { value: null }; // every fire borrows the same picture for its heat
const HEAT = new WeakMap(), SIZE = new THREE.Vector2(); // one for each picture that is being drawn (the screen, a pixel art effect)
function drawHeat(renderer, scene, camera) {
  const old = renderer.getRenderTarget(), key = old ?? renderer;
  old ? SIZE.set(old.width, old.height) : renderer.getDrawingBufferSize(SIZE);
  const w = Math.max(2, SIZE.x >> 1), h = Math.max(2, SIZE.y >> 1);
  if (!HEAT.has(key)) HEAT.set(key, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false }));
  const heat = HEAT.get(key);
  if (heat.width !== w || heat.height !== h) heat.setSize(w, h);
  same.value = heat.texture;
  drawAside(renderer, heat, scene, camera);
}

let TICK = 0; // frames so far
// ---------- one layer of one playing effect ----------
class Layer extends THREE.Mesh {
  constructor(effect, li) {
    const L = effect.layers[li], fire = L.type === 'flame' && L.heatField !== false, solid = L.type === 'mesh';
    const file = effect.things?.get(L.type === 'sheet' ? L.sheet : L.model), make = L.shape === 'custom' && solid ? () => modelGeom(file) : solid ? meshGrid : () => quadCorners(L.type === 'sheet' ? 10 : L.type === 'flash' || L.type === 'ring' ? 4 : 1);
    const mat = solid ? material(SOLID_VERT, SOLID_FRAG, { ...meshUniforms(), ...blowUniforms() })
      : fire ? new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: world(PARTICLE_VERT), fragmentShader: PARTICLE_FRAG, uniforms: { ...particleUniforms(), ...blowUniforms() }, depthTest: false, depthWrite: false, transparent: true })
        : material(SPRITE_VERT, SPRITE_FRAG, { ...particleUniforms(), ...blowUniforms() });
    super(make(), mat);
    Object.assign(this, { L, effect, li, solid, file, make, dots: null, frustumCulled: false, matrixAutoUpdate: false });
    if (fire) {
      setBlend(mat, 'add');
      const dots = new THREE.Mesh(this.geometry, mat);
      dots.frustumCulled = false;
      this.dots = dots; this.dotScene = new THREE.Scene(); this.dotScene.add(dots); this.dotScene.matrixWorldAutoUpdate = false;
      this.geometry = quadCorners();
      this.geometry.instanceCount = 1;
      this.material = material(FIRE_VERT, FIRE_FRAG, {
        uHeat: same, uRamp: { value: rampTexture(L.ramp) }, uNoise: { value: noiseTexture() }, uDistort: { value: L.distort ?? 0 }, uTime: { value: 0 }, uScroll: { value: L.scroll ?? 0 },
        uLoopD: { value: 0 }, uIntensity: { value: L.intensity }, uSeedOff: { value: 0 }, uBands: { value: L.bands ?? 0 }, uCarve: { value: L.carve ?? 1 },
        uAt: { value: new THREE.Vector3() }, uMid: { value: new THREE.Vector3() }, uCell: { value: 1 }, uReach: { value: 1 },
      });
      this.onBeforeRender = (renderer, _, camera) => drawHeat(renderer, this.dotScene, camera);
    }
    this.extra = []; // drawn from the same particles: glow, hot air
    const more = (m) => { this.extra.push(m); this.add(m); m.frustumCulled = false; m.matrixAutoUpdate = m.matrixWorldAutoUpdate = false; };
    if (glows(L, effect)) more(this.halo = new THREE.Mesh(quadCorners(), haloMaterial(L, effect, { material, finish, blow: BLOW, uniforms: blowUniforms() })));
    if (hazes(L, effect)) more(new Haze(L, effect, BLOW, blowUniforms(), () => TICK));
    blend(this.material, L, effect);
    this.material.uniforms.uExposure.value = effect.exposure ?? 1; this.material.uniforms.uTonemap.value = effect.tonemap === false ? 0 : 1;
  }

  sync(fx, camera) {
    const buf = fx.bufs[this.li], n = fx.counts[this.li], { L, effect } = this;
    this.visible = n > 0;
    if (!n) return;
    if (L.blend === 'alpha' && n > 1 && !this.dots && camera) sortFar(buf, n, camera.matrixWorldInverse.elements);
    const draw = this.dots ?? this;
    if (this.src !== buf) { // three.js keeps the first buffer size of a geometry, so a bigger one needs a new geometry
      draw.geometry.dispose();
      draw.geometry = this.make();
      this.ib = instances(draw.geometry, buf); this.src = buf;
      for (const m of this.extra) { m.geometry.dispose(); m.geometry = quadCorners(); for (const [k, a] of Object.entries(draw.geometry.attributes)) if (a.isInterleavedBufferAttribute) m.geometry.setAttribute(k, a); }
    }
    this.ib.needsUpdate = true; this.ib.clearUpdateRanges(); this.ib.addUpdateRange(0, n * STRIDE);
    draw.geometry.instanceCount = n;
    const u = draw.material.uniforms, t = fx.t % 600;
    if (this.solid) setMesh(u, L, effect, this.li, t); else setParticle(u, L, effect, this.li, t, false);
    if (L.type === 'sheet') setSheet(u, L, effect, this.file);
    const bend = L.live?.follow ? L.wind ?? 1 : 0;
    u.uBlow.value.set(...fx.lean).multiplyScalar(bend); u.uBlowAt.value.set(...fx.at); u.uBlowS.value = fx.size; u.uBlowT.value = t;
    for (const m of this.extra) {
      const x = m.material.uniforms;
      for (const k of ['uBlowAt', 'uBlow']) x[k].value.copy(u[k].value);
      x.uBlowS.value = fx.size; x.uBlowT.value = t; m.geometry.instanceCount = n; m.matrixWorld.setPosition(fx.at[0], fx.at[1], fx.at[2]);
      if (m === this.halo) { x.uSize.value = fx.size; x.uGlow.value = (effect.glow ?? 0) * fx.glow; m.visible = fx.glow > 0; } else { x.uTime.value = t; m.visible = fx.haze; }
    }
    u.uLoopD.value = 0; // time runs on here, it never jumps back
    if (!this.solid) u.uNoiseScale.value = (L.noiseScale ?? 3) / (L.type === 'flame' ? fx.size : 1);
    if (L.type === 'flame' && !this.dots) { u.uType.value = 0; u.uHardness.value = 1.3; }
    if (this.dots) this.frame(fx, buf, n, t, u.uSeedOff.value);
    this.matrixWorld.setPosition(fx.at[0], fx.at[1], fx.at[2]); // only for drawing far things first
  }

  // the part of the screen this fire covers
  frame(fx, b, n, t, seed) {
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], f = this.material.uniforms;
    for (let i = 0; i < n; i++) [0, 1, 12].forEach((k, a) => { const o = i * STRIDE, r = b[o + 4] * 0.75; lo[a] = Math.min(lo[a], b[o + k] - r); hi[a] = Math.max(hi[a], b[o + k] + r); });
    f.uMid.value.set((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2);
    f.uReach.value = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2 + fx.size * (0.15 + (this.L.live?.follow ? 1 - Math.exp(-Math.hypot(...fx.lean) / 4) : 0) * 2.5);
    f.uAt.value.set(...fx.at); f.uCell.value = fx.size; f.uTime.value = t; f.uSeedOff.value = seed;
  }

  free() { this.removeFromParent(); this.geometry.dispose(); this.material.uniforms.uRamp?.value.dispose(); this.material.dispose(); this.dots?.geometry.dispose(); this.dots?.material.dispose(); for (const m of this.extra) { m.geometry.dispose(); m.material.dispose(); } }
}

let TMP = new Float32Array(0);
function sortFar(b, n, m) {
  const far = new Float32Array(n), order = Array.from({ length: n }, (_, k) => k);
  for (let k = 0; k < n; k++) { const o = k * STRIDE; far[k] = m[2] * b[o] + m[6] * b[o + 1] + m[10] * b[o + 12]; }
  order.sort((x, y) => far[x] - far[y] || x - y);
  if (TMP.length < n * STRIDE) TMP = new Float32Array(n * STRIDE * 2);
  order.forEach((k, i) => TMP.set(b.subarray(k * STRIDE, k * STRIDE + STRIDE), i * STRIDE));
  b.set(TMP.subarray(0, n * STRIDE));
}

// baked smoke, pictures and models: inside the exported file, or (in FXSmith itself) from its own folders
const READ = new Map();
async function gather(data) {
  const things = new Map(), once = (url, f) => { if (url.startsWith('data:')) return f(); if (!READ.has(url)) READ.set(url, f().catch((e) => { READ.delete(url); throw e; })); return READ.get(url); };
  for (const L of Object.values(data.slots).flatMap((e) => e?.layers ?? [])) {
    const key = L.enabled === false ? null : L.type === 'sheet' ? L.sheet : L.type === 'mesh' && L.shape === 'custom' ? L.model : null;
    if (!key || things.has(key)) continue;
    const own = data.assets?.[key], base = `/parts/sheets/${key}/`;
    things.set(key, await (L.type === 'mesh' ? once(own ?? `/${key}`, () => readModel(own ?? `/${key}`))
      : once(own?.image ?? base, async () => readSheet(own?.meta ?? await (await fetch(`${base}sheet.json`)).json(), own?.image ?? `${base}atlas.png`))));
  }
  return things;
}

// ---------- what a game uses ----------
const arr = (v) => (Array.isArray(v) ? [...v] : v ? [v.x, v.y, v.z] : [0, 0, 0]);
const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// axes for an effect with depth: flying, its x points where it goes; on a surface, its y points out of it
const ahead = (d) => { const z = norm(Math.abs(d[1]) > 0.99 ? cross(d, [1, 0, 0]) : cross(d, [0, 1, 0])); return [...d, ...cross(z, d), ...z]; };
const S = (s) => s.radius / 0.12;
const outOf = (n) => { if (n[1] > 0.99) return null; const x = norm(n[1] < -0.99 ? [1, 0, 0] : cross([0, 1, 0], n)); return [...x, ...n, ...cross(x, n)]; };

export class FXLive {
  constructor(scene, camera) {
    Object.assign(this, { scene, camera, effects: new Map(), playing: new Set(), shots: new Set(), solids: new Set(), world: emptyWorld(), count: 0, pools: new Map() });
    this.wind = new THREE.Vector3();
    this.glow = 1; // light around bright things. 0 if the game has bloom of its own
    this.haze = true; // hot air bends what is behind it (on the screen itself, not inside an EffectComposer)
  }
  get floor() { return this.world.floor; }
  set floor(v) { this.world.floor = v; }

  // a file written by FXSmith (<name>.live.json), or its contents
  async load(name, from) {
    let data = from;
    if (typeof from === 'string' || from instanceof URL) { const r = await fetch(from); data = r.ok ? await r.json().catch(() => null) : null; }
    if (data?.format !== LIVE_FORMAT) throw new Error(`FXSmith 반응 이펙트 파일(.live.json)을 찾지 못했습니다: ${typeof from === 'string' ? from : name}`);
    const things = await gather(data);
    this.forget(name);
    const slots = {};
    for (const [k, e] of Object.entries(data.slots)) if (e) slots[k] = Object.assign(prepare(e, { moving: k === 'fly', hue: data.hue }), { things });
    this.effects.set(name, { ...data, things, slots, raw: Object.keys(slots).join() === 'stay' ? data.slots.stay : null });
  }
  // one effect can be anything: what flies, what bursts, what stays. In flight it needs a version of its own
  slot(name, slot) {
    const d = this.get(name), e = d.slots[slot];
    if (e || !d.raw) return e;
    return slot === 'fly' ? (d.slots.fly = Object.assign(prepare(d.raw, { moving: true, hue: d.hue }), { things: d.things })) : d.slots.stay;
  }
  forget(name) { for (const e of Object.values(this.effects.get(name)?.slots ?? {})) { this.pools.get(e)?.forEach((ls) => ls.forEach((l) => l.free())); this.pools.delete(e); } this.effects.delete(name); }
  get(name) { const e = this.effects.get(name); if (!e) throw new Error(`불러오지 않은 이펙트입니다: ${name} (있는 것: ${[...this.effects.keys()].join(', ') || '없음'})`); return e; }

  // things in the game that effects run into. Moving and turning them is fine
  solid(object) {
    object.updateWorldMatrix(true, false);
    const inv = object.matrixWorld.clone().invert(), box = new THREE.Box3(), b = new THREE.Box3();
    object.traverse((o) => { if (!o.geometry) return; o.updateWorldMatrix(true, false); o.geometry.computeBoundingBox(); box.union(b.copy(o.geometry.boundingBox).applyMatrix4(inv.clone().multiply(o.matrixWorld))); });
    const s = { ref: object, mid: box.getCenter(new THREE.Vector3()), size: box.getSize(new THREE.Vector3()).multiplyScalar(0.5) };
    this.solids.add(s);
    return () => this.solids.delete(s);
  }
  // pushes everything in the air away for a moment (an explosion, something rushing past). Negative strength pulls
  push(position, { strength = 60, radius = 3, time = 0.1, skip = null } = {}) { this.world.pushes.push({ at: arr(position), strength, radius, left: time, skip }); }

  run(effect, o) {
    const fx = new LiveEffect(effect, { seed: this.count++ * 17, ...o });
    fx.source = effect;
    const layers = () => effect.layers.map((L, i) => (L.enabled === false ? null : new Layer(effect, i))).filter(Boolean);
    fx.layers = this.pools.get(effect)?.pop() ?? (effect.pixel ? [new Dots(effect, layers())] : layers());
    for (const l of fx.layers) { l.visible = false; this.scene.add(l); }
    this.playing.add(fx);
    return fx;
  }

  // an effect that stays somewhere: a torch, an aura, a burst. position (where it stands), parent (an object to follow), size
  play(name, { position, parent = null, size, slot } = {}) {
    const d = this.get(name), e = d.slots[slot ?? 'stay'] ?? d.slots.hit ?? Object.values(d.slots)[0], S = size ?? d.size ?? 1;
    position = arr(position); position[1] += (slot ? 0 : d.lift ?? 0) * S;
    const fx = this.run(e, { at: position, size: S, contact: d.contact, wind: d.wind ?? 1 });
    if (parent) { const off = new THREE.Vector3(...position), p = new THREE.Vector3(); fx.carry = () => { parent.updateWorldMatrix(true, false); fx.at = p.copy(off).applyMatrix4(parent.matrixWorld).toArray(); }; fx.carry(); }
    return fx;
  }

  // an effect that flies until it runs into something. from, and to or direction.
  // what: { start, fly, hit, end }, the names of the effects for each moment, or one name
  shoot(what, { from, to, direction, speed, range, size, onHit, ...more } = {}) {
    const set = typeof what === 'string' ? null : what, d = { ...this.get(set ? set.hit ?? set.fly ?? Object.values(set)[0] : what), ...more }, one = d.raw && !set;
    const at = arr(from), dir = norm(to ? arr(to).map((v, k) => v - at[k]) : direction ? arr(direction) : [0, 0, -1]), S = size ?? d.size ?? 1;
    const o = { contact: d.contact, wind: d.wind ?? 1, size: S }, put = (slot, where, dirn) => { const name = set ? set[slot] : one && slot !== 'fly' ? null : what, e = name && this.slot(name, slot); return e && this.run(e, { ...o, at: where, basis: e.flat ? null : dirn, loop: slot === 'fly' }); };
    put('start', at, ahead(dir));
    const s = { at, v: dir.map((k) => k * (speed ?? d.speed ?? 12)), left: range ?? d.range ?? 30, bounces: d.bounces ?? 0, gravity: d.gravity ?? 0, blast: d.blast ?? 0, radius: (d.radius ?? 0.12) * S, put, onHit, alive: true, fly: put('fly', at, ahead(dir)) };
    s.stop = () => { s.alive = false; s.fly?.stop(); };
    this.shots.add(s);
    return s;
  }

  fly(s, dt) {
    s.v[1] -= s.gravity * dt;
    for (let step = dt, i = 0; step > 1e-5 && i < 4 && s.alive; i++) {
      const go = s.v.map((v) => v * step), far = Math.hypot(...go), to = s.at.map((v, k) => v + go[k]), hit = sweep(this.world, s.at, to, s.radius);
      s.at = hit ? s.at.map((v, k) => v + go[k] * hit.t) : to;
      s.left -= far * (hit ? hit.t : 1);
      if (hit) {
        const into = s.v[0] * hit.n[0] + s.v[1] * hit.n[1] + s.v[2] * hit.n[2], more = s.bounces-- > 0;
        const burst = s.put('hit', s.at.map((v, k) => v + hit.n[k] * 0.1 * S(s)), outOf(hit.n));
        if (s.blast) this.push(s.at, { strength: s.blast * 10, radius: 2.5 * S(s), skip: burst });
        s.onHit?.({ object: hit.ref, point: new THREE.Vector3(...s.at), normal: new THREE.Vector3(...hit.n), last: !more });
        if (!more) s.stop();
        s.v = s.v.map((v, k) => v - 2 * into * hit.n[k]); s.at = s.at.map((v, k) => v + hit.n[k] * 0.002);
        step *= 1 - hit.t;
      } else step = 0;
      if (s.alive && s.left <= 0) { s.put('end', s.at, null); s.stop(); }
    }
    if (s.fly) { s.fly.at = [...s.at]; if (s.fly.basis) s.fly.basis = ahead(norm(s.v)); }
    if (!s.alive) this.shots.delete(s);
  }

  // every frame, with the seconds since the last one
  update(dt) {
    dt = Math.min(dt, 0.1); TICK++;
    const w = this.world, cam = this.camera;
    w.wind = arr(this.wind);
    w.boxes = [...this.solids].map(({ ref, mid, size }) => {
      ref.updateWorldMatrix(true, false);
      const x = [0, 1, 2].map((k) => new THREE.Vector3().setFromMatrixColumn(ref.matrixWorld, k)), l = x.map((v) => v.length() || 1);
      return { ref, c: mid.clone().applyMatrix4(ref.matrixWorld).toArray(), axes: x.map((v, k) => v.divideScalar(l[k]).toArray()), half: size.toArray().map((v, k) => v * l[k]) };
    });
    for (const s of [...this.shots]) this.fly(s, dt);
    cam?.updateMatrixWorld();
    for (const fx of [...this.playing]) {
      fx.carry?.(); fx.glow = this.glow; fx.haze = this.haze;
      fx.step(dt, w, cam ? Math.atan2(cam.matrixWorld.elements[12] - fx.at[0], cam.matrixWorld.elements[14] - fx.at[2]) : 0);
      if (!fx.alive) { this.drop(fx); continue; }
      for (const l of fx.layers) l.sync(fx, cam);
    }
    w.pushes = w.pushes.filter((p) => (p.left -= dt) > 0);
  }
  drop(fx) {
    this.playing.delete(fx);
    for (const l of fx.layers) l.removeFromParent();
    const e = fx.source;
    if (![...this.effects.values()].some((d) => Object.values(d.slots).includes(e))) return fx.layers.forEach((l) => l.free()); // no longer loaded
    if (!this.pools.has(e)) this.pools.set(e, []);
    this.pools.get(e).push(fx.layers);
  }
  clear() { for (const s of this.shots) s.alive = false; this.shots.clear(); for (const fx of [...this.playing]) this.drop(fx); this.world.pushes = []; }
}

export { registerGenerator, LIVE_FORMAT };
