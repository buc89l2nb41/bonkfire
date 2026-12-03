// 통나무 몸. 크기와 중심을 판정에 맞추고, 얼굴을 움직이고, 선수 색 머리띠를 두른다.
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export const LOG_HEIGHT = 2.1;

let template = null;
let runClip = null;
let idleClip = null;
let fit = null;

const smooth = (a, b, v) => THREE.MathUtils.smoothstep(v, Math.min(a, b), Math.max(a, b));
const fadeOut = (full, zero, v) => 1 - smooth(full, zero, v);

// 아래 숫자는 Running.fbx 원래 좌표(위 y, 앞 z)에서 잰 눈썹·눈·입 자리다.
const EYES = [[-6.4, 51.1], [6, 51.1]];
function browWeight(x, y) {
  const ax = Math.abs(x);
  return smooth(1.2, 2.2, ax) * fadeOut(11.3, 13, ax) * smooth(54.9, 55.5, y) * fadeOut(60.5, 64, y);
}
function eyeMove(x, y, full, zero, move) {
  for (const [cx, cy] of EYES) {
    const r = Math.hypot((x - cx) / 3.6, (y - cy) / 4.2);
    if (r < zero) return move(x - cx, y - cy, fadeOut(full, zero, r) * (1 - browWeight(x, y)));
  }
  return [0, 0];
}
const MORPHS = {
  angry: (x, y) => [0, ((Math.abs(x) - 6.7) / 4) * 3 * browWeight(x, y)],
  raise: (x, y) => [0, 2.6 * browWeight(x, y)],
  smile: (x, y) => {
    const u = Math.min(1.1, Math.abs(x + 0.4) / 5.2);
    const w = fadeOut(1, 1.6, Math.abs(x + 0.4) / 5.2) * fadeOut(1.8, 5, Math.abs(y - 42.3));
    return [0, (-2 + 4.4 * u * u) * w];
  },
  shut: (x, y) => eyeMove(x, y, 1.08, 1.45, (dx, dy, w) => [0, -dy * 0.86 * w]),
  wide: (x, y) => eyeMove(x, y, 1.08, 1.8, (dx, dy, w) => [dx * 0.28 * w, dy * 0.28 * w]),
};
const MORPH_NAMES = Object.keys(MORPHS);

const FACES = {
  normal: {},
  angry: { angry: 1 },
  ouch: { shut: 1, raise: 0.5 },
  panic: { wide: 1, raise: 0.8 },
  happy: { smile: 1, raise: 0.9 },
};

function addFace(mesh) {
  const pos = mesh.geometry.attributes.position;
  mesh.geometry.morphAttributes.position = MORPH_NAMES.map((name) => {
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const front = smooth(12, 15, pos.getZ(i));
      if (!front) continue;
      const [dx, dy] = MORPHS[name](pos.getX(i), pos.getY(i));
      out[i * 3] = dx * front;
      out[i * 3 + 1] = dy * front;
    }
    return new THREE.BufferAttribute(out, 3);
  });
  mesh.geometry.morphTargetsRelative = true;
  mesh.updateMorphTargets();
}

// 머리띠는 가장 가까운 몸 꼭짓점의 뼈 무게를 그대로 빌려서 몸과 같이 움직인다.
function addBand(mesh) {
  const shape = [[20.4, -2.6], [22.4, -2.6], [23, 0], [22.4, 2.6], [20.4, 2.6]];
  const ring = new THREE.LatheGeometry(shape.map(([r, y]) => new THREE.Vector2(r, y)), 48);
  const tails = [-1, 1].map((side) => {
    const tail = new THREE.BoxGeometry(4.4, 15, 0.9);
    tail.translate(0, -7, 0);
    tail.rotateZ(side * 0.4);
    tail.rotateX(0.3);
    tail.translate(side * 1.5, 0, -23);
    return tail;
  });
  const geo = mergeGeometries([ring, ...tails]);
  geo.translate(0, 64.6, 0.7);
  const body = mesh.geometry.attributes;
  const near = [];
  for (let i = 0; i < body.position.count; i += 3) {
    const y = body.position.getY(i);
    const r = Math.hypot(body.position.getX(i), body.position.getZ(i));
    if (y > 50 && y < 72 && r > 16 && r < 23.5) near.push(i);
  }
  const index = new Uint16Array(geo.attributes.position.count * 4);
  const weight = new Float32Array(geo.attributes.position.count * 4);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let v = 0; v < geo.attributes.position.count; v++) {
    a.fromBufferAttribute(geo.attributes.position, v);
    let best = near[0];
    let bestD = Infinity;
    for (const i of near) {
      const d = b.fromBufferAttribute(body.position, i).distanceToSquared(a);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    for (let k = 0; k < 4; k++) {
      index[v * 4 + k] = body.skinIndex.getComponent(best, k);
      weight[v * 4 + k] = body.skinWeight.getComponent(best, k);
    }
  }
  geo.setAttribute("skinIndex", new THREE.BufferAttribute(index, 4));
  geo.setAttribute("skinWeight", new THREE.BufferAttribute(weight, 4));
  const band = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
  band.name = "band";
  band.position.copy(mesh.position);
  band.quaternion.copy(mesh.quaternion);
  band.scale.copy(mesh.scale);
  mesh.parent.add(band);
  band.bind(mesh.skeleton, mesh.bindMatrix);
}

function lockRoot(clip) {
  const next = clip.clone();
  next.tracks = next.tracks.filter((track) => {
    const name = track.name.toLowerCase();
    return !(name.includes("hips") && name.endsWith(".position"));
  });
  return next;
}

function freshSkin() {
  const skin = cloneSkinned(template);
  skin.traverse((obj) => {
    if (obj.isSkinnedMesh) obj.skeleton.pose();
  });
  skin.rotation.y = -Math.PI / 2;
  return skin;
}

// 누운 기본 자세가 아니라 서 있는 동작에서 키와 중심을 잰다.
function measure() {
  const skin = freshSkin();
  const mixer = new THREE.AnimationMixer(skin);
  if (idleClip || runClip) mixer.clipAction(idleClip || runClip).play();
  mixer.update(0.1);
  skin.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  skin.traverse((obj) => {
    if (!obj.isSkinnedMesh || obj.name === "band") return;
    const count = obj.geometry.attributes.position.count;
    for (let i = 0; i < count; i += 7) box.expandByPoint(obj.getVertexPosition(i, v).applyMatrix4(obj.matrixWorld));
  });
  const scale = LOG_HEIGHT / Math.max(0.001, box.max.y - box.min.y);
  return { scale, x: -((box.min.x + box.max.x) / 2) * scale, y: -box.min.y * scale, z: -((box.min.z + box.max.z) / 2) * scale };
}

export async function loadLog() {
  try {
    const loader = new FBXLoader();
    const fbx = await loader.loadAsync("/log/Running.fbx");
    runClip = fbx.animations[0] ? lockRoot(fbx.animations[0]) : null;
    const idle = await loader.loadAsync("/log/Idle.fbx").catch(() => null);
    idleClip = idle && idle.animations[0] ? lockRoot(idle.animations[0]) : null;
    let body = null;
    fbx.traverse((obj) => {
      if (obj.isSkinnedMesh) body = obj;
    });
    if (body) {
      addFace(body);
      addBand(body);
    }
    template = fbx;
    fit = measure();
  } catch (err) {
    console.error("통나무를 읽지 못했습니다", err);
    template = null;
  }
}

// 정면은 -X다.
export function makeLogBody(color, gradientMap) {
  if (!template) return null;
  const skin = freshSkin();
  const mats = [];
  let face = null;
  skin.traverse((obj) => {
    if (!obj.isMesh) return;
    const map = obj.name === "band" ? null : obj.material.map;
    if (map) map.colorSpace = THREE.SRGBColorSpace;
    // 붉은 조명에 묻히지 않도록 제 색으로 조금 빛난다.
    obj.material = new THREE.MeshToonMaterial({
      color: map ? "#a8a8a8" : color,
      map,
      gradientMap,
      emissive: map ? "#ffffff" : color,
      emissiveMap: map,
      emissiveIntensity: map ? 0.6 : 0.3,
    });
    obj.castShadow = true;
    obj.frustumCulled = false;
    obj.renderOrder = 2;
    mats.push(obj.material);
    if (map) face = obj;
  });
  // 다리나 바위에 가리면 선수 색 그림자로 비쳐 보인다. 몸보다 먼저 그려야 제 몸에는 안 비친다.
  if (face) {
    const ghost = new THREE.SkinnedMesh(face.geometry, new THREE.MeshBasicMaterial({
      color, depthFunc: THREE.GreaterDepth, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -9000,
    }));
    ghost.position.copy(face.position);
    ghost.quaternion.copy(face.quaternion);
    ghost.scale.copy(face.scale);
    ghost.frustumCulled = false;
    ghost.renderOrder = 1;
    face.parent.add(ghost);
    ghost.bind(face.skeleton, face.bindMatrix);
  }
  skin.scale.multiplyScalar(fit.scale);
  skin.position.set(fit.x, fit.y, fit.z);
  const mixer = new THREE.AnimationMixer(skin);
  const run = runClip ? mixer.clipAction(runClip) : null;
  const idle = idleClip ? mixer.clipAction(idleClip) : null;
  if (idle || run) (idle || run).play();
  return { skin, mixer, run, idle, mats, face };
}

export function setFace(mesh, name, dt) {
  if (!mesh || !mesh.morphTargetInfluences) return;
  const want = FACES[name] || FACES.normal;
  const k = 1 - Math.exp(-22 * dt);
  MORPH_NAMES.forEach((key, i) => {
    mesh.morphTargetInfluences[i] += ((want[key] || 0) - mesh.morphTargetInfluences[i]) * k;
  });
}
