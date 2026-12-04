// 땅불. FXSmith의 물리 반응 모닥불(fxsmith/campfire)을 땅에 넓게 깔아서 쓴다.
// 장작이 지나가면 불길이 그쪽으로 쓸리고, 빠를수록 크게 흩어진다.
import * as THREE from "three";
import { FXLive } from "./fxsmith/fxsmith-live/index.js";
import campfire from "./fxsmith/campfire/effect.live.json";

// 불 크기. 이펙트의 1이 게임의 몇 m인지
const SIZE = 2.8;
// 게임은 밝은 빛을 눌러서 그린다. 그만큼 밝게 해야 불이 뜨거워 보이고 빛이 번진다.
const BRIGHT = 1.8;
let fx = null;

function brighten(shader) {
  shader.fragmentShader = shader.fragmentShader.replace(".rgb * a, a)", `.rgb * a * ${BRIGHT.toFixed(2)}, a)`);
}

// 모닥불은 한 줄에서 타오른다. 둥근 땅 전체에서 타오르게 넓힌다.
function widen(file, radius) {
  const data = structuredClone(file);
  for (const L of data.slots.stay.layers) {
    if (L.type === "flash") {
      L.enabled = false;
      continue;
    }
    L.emitShape = "disc";
    L.emitPlane = "xz";
    L.emitRadius = (radius / SIZE) * (L.name.endsWith("core") ? 0.8 : 1);
    L.rate *= 2;
    if (L.type === "flame") L.heatGain *= 1.5;
    L.flow = [];
  }
  return data;
}

export async function setupGroundFire(scene, camera, radius) {
  const group = new THREE.Group();
  // 그늘 계산은 스프라이트를 빼고 한다. 불도 같이 빠지게 한다.
  group.isSprite = true;
  scene.add(group);
  fx = new FXLive(group, camera);
  fx.haze = false;
  await fx.load("fire", widen(campfire, radius));
}

// 불길 하나하나가 onto인 자리에서만 나오고, 밀려도 땅 밖으로 나가지 않게 한다.
function keepOnGround(fire, at, ground, onto) {
  const react = fire.react;
  fire.react = function (p, base, dt, kind, world) {
    const flame = !kind.hard;
    if (!p.was) {
      p.ground = onto(base[0], base[2]) ? ground(base[0], base[2]) : null;
      if (p.ground === null) {
        p.dead = true;
        return;
      }
      p.o[1] += p.ground - at.y;
      base[1] += p.ground - at.y;
    }
    const x = p.d[0];
    const z = p.d[2];
    react.call(this, p, base, dt, kind, world);
    if (!flame) return;
    const y = ground(base[0] + p.d[0], base[2] + p.d[2]);
    if (y === null) {
      p.d[0] = x;
      p.d[2] = z;
      p.u[0] = p.u[2] = 0;
    } else {
      // 비탈에서는 땅 높이를 따라 오르내린다.
      const step = (y - p.ground) * Math.min(1, dt * 10);
      p.ground += step;
      p.o[1] += step;
    }
  };
}

// 같은 자리의 땅 높이를 불길마다 다시 찾지 않게 적어 둔다.
const CELL = 0.3;
function remember(height) {
  const seen = new Map();
  return (x, z) => {
    const i = Math.round(x / CELL);
    const k = Math.round(z / CELL);
    const key = i * 10000 + k;
    if (!seen.has(key)) seen.set(key, height(i * CELL, k * CELL));
    return seen.get(key);
  };
}

// 뿌리를 땅보다 조금 낮춰야, 내려다볼 때 불길이 용암 앞쪽까지 덮는다.
const LIFT = -0.15;

// height: (x, z)의 땅 높이. 불이 탈 수 없는 곳은 null. onto: (x, z)에서 불길이 올라오는지
export function lightFire(at, height, onto) {
  const fire = fx.play("fire", { position: [at.x, at.y + LIFT, at.z], size: SIZE });
  keepOnGround(fire, at, remember(height), onto);
  for (const layer of fire.layers) {
    layer.renderOrder = 2;
    for (const mesh of [layer, ...layer.extra]) {
      mesh.material.onBeforeCompile = brighten;
      // 1보다 밝은 빛을 그냥 더하면 뒤가 검어지므로, 불이 덮은 만큼만 가린다.
      mesh.material.blendDst = THREE.OneMinusSrcAlphaFactor;
    }
  }
  // 떨어지자마자 확 붙어 있게 한다.
  fire.step(0.4, fx.world);
  return fire;
}

// 타고 있는 불의 자리와 세기(0~1). 아지랑이를 그릴 때 쓴다.
export function hotSpots() {
  if (!fx) return [];
  return [...fx.playing].map((f) => ({ at: f.at, power: Math.max(0, 1 - Math.max(0, f.t - f.ended)) }));
}

export function clearFires() {
  if (fx) fx.clear();
}

export function tickFires(dt, players) {
  if (!fx) return;
  for (const p of players) {
    const was = p.wake;
    p.wake = [p.x, p.z];
    if (!was || p.eliminated || dt <= 0 || !fx.playing.size) continue;
    const vx = (p.x - was[0]) / dt;
    const vz = (p.z - was[1]) / dt;
    const speed = Math.hypot(vx, vz);
    // 40을 넘는 것은 달린 것이 아니라 자리를 옮긴 것이다.
    if (speed < 0.5 || speed > 40) continue;
    // 뒤에서 넓게 밀어서, 불길이 장작을 따라 끌려가게 한다.
    const behind = 1.5;
    fx.push([p.x - (vx / speed) * behind, p.y + 0.3, p.z - (vz / speed) * behind], { strength: speed * 22, radius: 3.4, time: 0 });
    // 지나간 자리에는 바람이 잠시 남아 불길이 갈라져 있다.
    p.wakeT = (p.wakeT || 0) - dt;
    if (p.wakeT > 0) continue;
    p.wakeT = 0.08;
    fx.push([p.x, p.y + 0.3, p.z], { strength: speed * 9, radius: 1.8, time: 0.4 });
  }
  if (fx.playing.size) fx.update(dt);
}
