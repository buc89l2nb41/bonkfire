import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { setupVolcanic, volcanicMaterial, addLavaLook, resizeVolcanic, renderVolcanic, volcanicOn } from "./volcanic.js";

const bootStatus = document.getElementById("boot-status");
if (bootStatus) bootStatus.textContent = "엔진은 켜졌습니다. 맵을 확인합니다.";

// 원본 수치는 cm. 여기서는 MapSmith와 같이 미터(÷100).
// 카메라: 파티 각도(피치 -32, 요 -45, 시야 75).
// 메뉴에서는 원형 림(반지름 22.5m)까지만 담고, 인게임에서는 내 장작 쪽으로 당긴다.
// 맵 메시는 만들지 않는다. ./map/bundle.json (MapSmith 굽기 결과)만 읽는다.

const RADIUS = 0.42;
const HALF = 0.96;
const STEP = 0.45;
const WALKABLE = (44.8 * Math.PI) / 180;
const WALK = 6;
const BRAKE = 20;
const BRAKE_AIR = 15;
const GRAVITY = 9.8;
const HOLD_MIN = 0.15;
const HOLD_MAX = 0.5;
const FALL_DEPTH = 8;
const ROUND_SECONDS = 90;
const CAM_PITCH = -32;
const CAM_YAW = -45;
const CAM_FOV = 75;
const CAM_LAG = 8;
const CAM_ZOOM = 2.2;
// 림 바깥 반지름 22.5m. 메뉴는 이 원까지만. 인게임은 장작 주변 8m.
const RING_RADIUS = 22.5;
const PLAY_RADIUS = 8;

const LOOKS = ["#e2b15a", "#7ec0de", "#e4876c", "#9ccc78"];

const canvas = document.getElementById("view");
const overlay = document.getElementById("overlay");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.NoToneMapping;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color("#b7c3c8");
scene.fog = new THREE.Fog("#b7c3c8", 120, 360);

const camera = new THREE.PerspectiveCamera(CAM_FOV, 1, 0.2, 800);
const lookAt = new THREE.Vector3();
const camPos = new THREE.Vector3();
const desiredCam = new THREE.Vector3();
const camOffset = new THREE.Vector3();
let camArm = 0;

const hemi = new THREE.HemisphereLight("#fff4e4", "#4a342c", 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight("#fff8ee", 1.55);
sun.position.set(-18, 28, 12);
scene.add(sun);
const lavaLight = new THREE.PointLight("#ff7a2a", 80, 36, 2);
scene.add(lavaLight);

const grad = new THREE.DataTexture(new Uint8Array([70, 150, 255]), 3, 1, THREE.RedFormat);
grad.magFilter = THREE.NearestFilter;
grad.minFilter = THREE.NearestFilter;
grad.needsUpdate = true;

const raycaster = new THREE.Raycaster();
const down = new THREE.Vector3(0, -1, 0);
const tmp = new THREE.Vector3();
const normal = new THREE.Vector3();

const keys = new Set();
const mouse = { x: 0, y: 0, down: false };

const state = {
  phase: "boot",
  countdown: 3,
  elapsed: 0,
  time: 0,
  players: [],
  cards: [],
  winnerId: -1,
  endReason: "",
  bundle: null,
  markers: [],
  lava: null,
  collision: null,
  focus: new THREE.Vector3(0, 2, 0),
  shake: 0,
  shakeDir: new THREE.Vector3(),
};

const loader = new GLTFLoader();
const texLoader = new THREE.TextureLoader();

function frameArm(radius) {
  const pitch = Math.abs(CAM_PITCH) * Math.PI / 180;
  const tanV = Math.tan(THREE.MathUtils.degToRad(CAM_FOV) / 2);
  const tanH = tanV * Math.max(camera.aspect, 0.5);
  const byNear = Math.sin(pitch) / tanV + Math.cos(pitch);
  const bySide = 1 / tanH;
  return radius * 1.08 * Math.max(byNear, bySide);
}

function cameraTarget() {
  const inGame = state.phase === "countdown" || state.phase === "playing" || state.phase === "roundover";
  if (!inGame) {
    return { x: state.focus.x, y: state.focus.y, z: state.focus.z, radius: RING_RADIUS };
  }
  const p = state.players.find((q) => q.scheme === "mouse")
    || state.players.find((q) => !q.eliminated)
    || state.players[0];
  if (!p) return { x: state.focus.x, y: state.focus.y, z: state.focus.z, radius: RING_RADIUS };
  return { x: p.x, y: p.y + 1.1, z: p.z, radius: PLAY_RADIUS };
}

function springOffset(pitchDeg, yawDeg, arm) {
  const p = THREE.MathUtils.degToRad(pitchDeg);
  const y = THREE.MathUtils.degToRad(yawDeg);
  const cp = Math.cos(p);
  const vx = cp * Math.cos(y);
  const vy = Math.sin(p);
  const vz = cp * Math.sin(y);
  // 언리얼 스프링암은 전방의 반대편에 카메라를 둔다.
  // glTF: x=언리얼X, y=언리얼Z, z=언리얼Y.
  return new THREE.Vector3(-vx * arm, -vy * arm, -vz * arm);
}

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
  resizeVolcanic();
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function bonkPower(hold) {
  return clamp((hold - HOLD_MIN) / (HOLD_MAX - HOLD_MIN), 0, 1);
}

function show(html, interactive) {
  overlay.innerHTML = html;
  overlay.style.pointerEvents = interactive ? "auto" : "none";
}

function hudShell() {
  return `<div id="count"></div><div id="timer"></div><div id="bars"></div>`;
}

async function loadMap() {
  show(`<div class="panel"><h1>BONKFIRE</h1><p class="status">맵 묶음을 읽는 중…</p></div>`, false);
  let bundle;
  try {
    const res = await fetch("/map/bundle.json");
    const text = await res.text();
    if (!res.ok || !text.trim().startsWith("{")) {
      throw new Error("public/map/bundle.json 이 없습니다");
    }
    bundle = JSON.parse(text);
  } catch (err) {
    show(
      `<div class="panel"><h1>BONKFIRE</h1>
      <p class="sub">맵은 MapSmith가 구운 묶음입니다. 이 게임은 그 파일을 읽어 플레이합니다.</p>
      <p class="help">public/map 의 묶음을 읽지 못했습니다 (${err.message}). MapSmith에서 구운 파일을 public/map 에 넣은 뒤 새로고침하세요.</p></div>`,
      false
    );
    return false;
  }
  try {
  state.bundle = bundle;
  const base = "/map/";
  const volcanic = bundle.style === "volcanic";
  if (volcanic) setupVolcanic(renderer, scene, camera, { hemi, sun });
  const lod = volcanic ? bundle.files.lods[0] : bundle.files.lods[2];
  const [visual, props, collision, palette, markerRes] = await Promise.all([
    loader.loadAsync(base + lod.file),
    loader.loadAsync(base + bundle.files.props),
    loader.loadAsync(base + bundle.files.collision),
    texLoader.loadAsync(base + bundle.files.palette),
    fetch(base + bundle.files.markers).then((r) => r.json()),
  ]);
  palette.magFilter = THREE.NearestFilter;
  palette.minFilter = THREE.NearestFilter;
  palette.colorSpace = THREE.SRGBColorSpace;
  palette.flipY = false;
  state.palette = palette;
  state.markers = markerRes.markers || [];
  state.lava = state.markers.find((m) => m.name === "lava_surface") || null;
  if (state.lava) {
    if (volcanic) addLavaLook(scene, lavaLight, state.lava);
    else lavaLight.position.set(state.lava.pos_m[0], state.lava.pos_m[1] + 1.5, state.lava.pos_m[2]);
    state.focus.set(state.lava.pos_m[0], 3, state.lava.pos_m[2]);
  }

  styleTree(visual.scene);
  scene.add(visual.scene);
  placeProps(props.scene, await (await fetch(base + bundle.files.instances)).json());

  state.ground = visual.scene;
  prepareCollision(collision.scene);
  scene.add(collision.scene);
  collision.scene.visible = false;
  state.collision = collision.scene;
  return true;
  } catch (err) {
    show(
      `<div class="panel"><h1>BONKFIRE</h1><p class="help">맵 파일을 열다 실패했습니다 (${err.message}). bundle.json이 가리키는 glb·png·json이 같은 폴더에 있는지 확인해 주세요.</p></div>`,
      false
    );
    return false;
  }
}

function roleName(obj) {
  let node = obj;
  while (node) {
    const role = node.userData && node.userData.role;
    if (role === "walk" || role === "solid") return "collision:" + role;
    const name = node.name || "";
    if (name.startsWith("collision:") || name.startsWith("walk:") || name.startsWith("solid:")) return name;
    node = node.parent;
  }
  return "";
}

function prepareCollision(root) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    if (!obj.material) obj.material = new THREE.MeshBasicMaterial();
    const mats = [].concat(obj.material);
    for (const mat of mats) mat.side = THREE.DoubleSide;
  });
  root.updateMatrixWorld(true);
}

function materialFor(mesh) {
  const geo = mesh.geometry;
  // three.js가 이름에서 : 를 지우므로, 굽기 파일이 넣어 둔 재질 이름을 먼저 쓴다.
  const raw = (mesh.userData && (mesh.userData.mat || mesh.userData.name)) || mesh.name || "";
  const matName = String(raw).includes(":") ? (String(raw).split(":")[1] || "").replace(/#\d+/, "") : String(raw);
  const spec = (state.bundle.materials && state.bundle.materials[matName]) || {};
  const hasUv = !!geo.getAttribute("uv");
  if (state.bundle.style === "volcanic") return volcanicMaterial(renderer, mesh, matName);
  const mat = new THREE.MeshToonMaterial({
    color: hasUv ? 0xffffff : new THREE.Color(spec.color || "#c8b8a4"),
    map: hasUv ? state.palette : null,
    vertexColors: !!geo.getAttribute("color"),
    gradientMap: grad,
  });
  if (mesh.name.startsWith("walk:") || mesh.name.startsWith("solid:")) mat.side = THREE.DoubleSide;
  if (spec.glow) {
    mat.emissive = new THREE.Color(spec.color || "#ff8a25");
    mat.emissiveIntensity = 0.85;
    if (hasUv) mat.emissiveMap = state.palette;
  }
  return mat;
}

function styleTree(root) {
  const volcanic = state.bundle.style === "volcanic";
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.material = materialFor(obj);
    if (!volcanic) {
      obj.castShadow = false;
      obj.receiveShadow = false;
    }
  });
}

function placeProps(propRoot, data) {
  const byName = new Map();
  propRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    byName.set(obj.name, obj);
    if (obj.userData && obj.userData.name) byName.set(obj.userData.name, obj);
  });
  const dummy = new THREE.Object3D();
  for (const group of data.instances || []) {
    const lodKey = state.bundle.style === "volcanic" ? "lod0" : "lod2";
    const names = (group.meshes && group.meshes[lodKey]) || [];
    for (const meshName of names) {
      const src = byName.get(meshName);
      if (!src || !group.transforms) continue;
      const mat = materialFor(src);
      const im = new THREE.InstancedMesh(src.geometry, mat, group.transforms.length);
      group.transforms.forEach((t, i) => {
        dummy.position.set(t.pos_m[0], t.pos_m[1], t.pos_m[2]);
        dummy.rotation.set(0, THREE.MathUtils.degToRad(t.yaw_deg), 0);
        dummy.scale.setScalar(t.scale || 1);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = src.castShadow;
      im.receiveShadow = src.receiveShadow;
      scene.add(im);
    }
  }
}

function walkableHit(hit) {
  if (!hit.face) return false;
  normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
  if (normal.y < 0) normal.negate();
  normal.normalize();
  return Math.acos(clamp(normal.y, -1, 1)) <= WALKABLE;
}

function pickFloor(root, x, z, feetY) {
  if (!root) return null;
  raycaster.set(new THREE.Vector3(x, feetY + STEP + 1.2, z), down);
  raycaster.far = STEP + 1.2 + FALL_DEPTH + 8;
  let best = null;
  for (const hit of raycaster.intersectObject(root, true)) {
    if (!roleName(hit.object).startsWith("collision:walk") && !roleName(hit.object).startsWith("walk:")) continue;
    if (!walkableHit(hit)) continue;
    if (hit.point.y > feetY + STEP + 0.08) continue;
    if (!best || hit.point.y > best.y) best = { y: hit.point.y, name: hit.object.name || "" };
  }
  return best;
}

function findFloor(x, z, feetY) {
  return pickFloor(state.collision, x, z, feetY) || pickFloor(state.ground, x, z, feetY);
}

function supported(feetY, floor, airborne, vy) {
  if (!floor) return false;
  if (airborne) return vy <= 0 && feetY <= floor.y + 0.06;
  return floor.y >= feetY - STEP && floor.y <= feetY + STEP + 0.08;
}

function pushSolid(p, dx, dz) {
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-5) return { x: dx, z: dz, nx: 0, nz: 0, hit: false };
  if (!state.collision) return { x: dx, z: dz, nx: 0, nz: 0, hit: false };
  raycaster.set(new THREE.Vector3(p.x, p.y + 0.9, p.z), tmp.set(dx / dist, 0, dz / dist));
  raycaster.far = dist + RADIUS + 0.05;
  const hits = raycaster.intersectObject(state.collision, true).filter((h) => roleName(h.object).startsWith("collision:solid"));
  if (!hits.length || !hits[0].face) return { x: dx, z: dz, nx: 0, nz: 0, hit: false };
  const hit = hits[0];
  normal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld);
  normal.y = 0;
  if (normal.lengthSq() < 1e-6) return { x: 0, z: 0, nx: 0, nz: 0, hit: true };
  normal.normalize();
  if (normal.x * (dx / dist) + normal.z * (dz / dist) > 0) normal.negate();
  const allow = Math.max(0, hit.distance - RADIUS - 0.04);
  const travel = Math.min(dist, allow);
  return {
    x: (dx / dist) * travel,
    z: (dz / dist) * travel,
    nx: normal.x,
    nz: normal.z,
    hit: travel < dist - 1e-4,
  };
}

let logTemplate = null;
let logRunClip = null;
let logIdleClip = null;

function lockRoot(clip) {
  const next = clip.clone();
  next.tracks = next.tracks.filter((track) => {
    const name = track.name.toLowerCase();
    return !(name.includes("hips") && name.endsWith(".position"));
  });
  return next;
}

function paintLog(root, color) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const prev = obj.material;
    const mat = new THREE.MeshToonMaterial({
      color,
      map: prev && prev.map ? prev.map : null,
      gradientMap: grad,
    });
    if (mat.map) mat.map.colorSpace = THREE.SRGBColorSpace;
    obj.material = mat;
    obj.castShadow = false;
  });
}

function makeLog(color) {
  const group = new THREE.Group();
  if (logTemplate) {
    const skin = cloneSkinned(logTemplate);
    skin.traverse((obj) => {
      if (obj.isSkinnedMesh && obj.skeleton) obj.skeleton.pose();
    });
    paintLog(skin, color);
    skin.rotation.y = -Math.PI / 2;
    skin.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(skin);
    const size = new THREE.Vector3();
    box.getSize(size);
    const height = Math.max(size.y, 0.001);
    const fit = (HALF * 2) / height;
    skin.scale.multiplyScalar(fit);
    skin.position.y = -box.min.y * fit;
    group.add(skin);
    const mixer = new THREE.AnimationMixer(skin);
    const run = logRunClip ? mixer.clipAction(logRunClip) : null;
    const idle = logIdleClip ? mixer.clipAction(logIdleClip) : null;
    const start = idle || run;
    if (start) start.play();
    group.userData.mixer = mixer;
    group.userData.idle = idle;
    group.userData.run = run;
    group.userData.moving = false;
    group.userData.wood = null;
  } else {
    const wood = new THREE.MeshToonMaterial({ color, gradientMap: grad });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(RADIUS, RADIUS * 0.92, HALF * 2, 12), wood);
    body.position.y = HALF;
    group.add(body);
    group.userData.wood = wood;
  }
  scene.add(group);
  return group;
}

async function loadLogMesh() {
  try {
    const loader = new FBXLoader();
    const fbx = await loader.loadAsync("/log/Running.fbx");
    logTemplate = fbx;
    logRunClip = fbx.animations[0] ? lockRoot(fbx.animations[0]) : null;
    try {
      const idle = await loader.loadAsync("/log/Idle.fbx");
      logIdleClip = idle.animations[0] ? lockRoot(idle.animations[0]) : null;
    } catch {
      logIdleClip = null;
    }
  } catch {
    logTemplate = null;
  }
}

function makePlayer(index, scheme, name, spawn) {
  const yaw = Math.atan2(-spawn[2], -spawn[0] || 0.0001);
  const mesh = makeLog(LOOKS[index % LOOKS.length]);
  return {
    id: index,
    name,
    scheme,
    color: LOOKS[index % LOOKS.length],
    x: spawn[0],
    y: spawn[1],
    z: spawn[2],
    vx: 0,
    vy: 0,
    vz: 0,
    yaw,
    burn: 0,
    eliminated: false,
    reason: "",
    airborne: false,
    fallFrom: spawn[1],
    bonkState: "normal",
    holding: false,
    holdTime: 0,
    aimX: Math.cos(yaw),
    aimZ: Math.sin(yaw),
    moveScale: 1,
    power: 0,
    fwdX: Math.cos(yaw),
    fwdZ: Math.sin(yaw),
    phaseT: 0,
    phaseDur: 0.1,
    dashSpeed: 7.5,
    dashLock: false,
    wasHit: false,
    recoilApplied: false,
    hitIds: {},
    incX: 0,
    incZ: 0,
    armedUntil: -999,
    lastWall: -999,
    lastPawn: -999,
    thinkT: 0.2 * index,
    wantX: 1,
    wantZ: 0,
    wantHold: false,
    releaseNow: false,
    forceWalk: false,
    wasFlee: false,
    spaceWas: false,
    mesh,
  };
}

function spawns() {
  const list = state.markers.filter((m) => m.name === "spawn");
  list.sort((a, b) => (a.team || 0) - (b.team || 0));
  if (list.length) return list.map((m) => m.pos_m);
  return [
    [0, 4, -8],
    [0, 4, 8],
    [8, 4, 0],
    [-8, 4, 0],
  ];
}

function placeAll() {
  const spots = spawns();
  state.players.forEach((p, i) => {
    const s = spots[i % spots.length];
    p.x = s[0];
    p.y = s[1];
    p.z = s[2];
    p.vx = p.vy = p.vz = 0;
    p.yaw = Math.atan2(-p.z, -p.x || 0.0001);
    p.aimX = Math.cos(p.yaw);
    p.aimZ = Math.sin(p.yaw);
    p.burn = 0;
    p.eliminated = false;
    p.reason = "";
    p.airborne = false;
    p.fallFrom = p.y;
    p.bonkState = "normal";
    p.holding = false;
    p.holdTime = 0;
    p.dashLock = false;
    p.wasHit = false;
    p.recoilApplied = false;
    p.hitIds = {};
    p.power = 0;
    p.armedUntil = -999;
    p.mesh.visible = true;
  });
}

function alive() {
  return state.players.filter((p) => !p.eliminated);
}

function endRound(winner, reason) {
  if (state.phase === "roundover") return;
  state.phase = "roundover";
  state.winnerId = winner ? winner.id : -1;
  state.endReason = reason;
  for (const p of state.players) p.holding = false;
}

function eliminate(p, reason) {
  if (p.eliminated || state.phase !== "playing") return;
  p.eliminated = true;
  p.reason = reason;
  p.holding = false;
  p.dashLock = false;
  p.vx = p.vz = 0;
  p.mesh.visible = false;
}

function checkWin() {
  if (state.phase !== "playing") return;
  const left = alive();
  if (left.length <= 1) endRound(left[0] || null, left.length === 1 ? "last" : "none");
}

function onLava(p, floor) {
  if (!state.lava || !floor) return false;
  const lx = state.lava.pos_m[0];
  const ly = state.lava.pos_m[1];
  const lz = state.lava.pos_m[2];
  const r = state.lava.radius_m || 12.6;
  const dx = p.x - lx;
  const dz = p.z - lz;
  if (dx * dx + dz * dz > r * r) return false;
  if (floor.y > ly + 1.15) return false;
  return true;
}

function burnRate(p, floor) {
  if (!onLava(p, floor)) return -10;
  const r = (state.lava && state.lava.radius_m) || 12.6;
  const d = Math.hypot(p.x - state.lava.pos_m[0], p.z - state.lava.pos_m[2]);
  return lerp(25, 8, clamp(d / r, 0, 1));
}

function canBonk(p) {
  return (state.phase === "playing") && p.bonkState === "normal" && !p.eliminated && !p.airborne;
}

function startHold(p) {
  if (!canBonk(p) || p.holding) return;
  p.holding = true;
  p.holdTime = 0;
}

function cancelHold(p) {
  p.holding = false;
  p.holdTime = 0;
}

function releaseBonk(p) {
  const hold = p.holdTime;
  p.holding = false;
  p.holdTime = 0;
  if (!canBonk(p)) return;
  let fx = p.aimX;
  let fz = p.aimZ;
  if (Math.hypot(fx, fz) < 0.2) {
    fx = Math.cos(p.yaw);
    fz = Math.sin(p.yaw);
  }
  const m = Math.hypot(fx, fz) || 1;
  fx /= m;
  fz /= m;
  p.yaw = Math.atan2(fz, fx);
  p.fwdX = fx;
  p.fwdZ = fz;
  p.power = bonkPower(hold);
  p.bonkState = "charging";
  p.phaseDur = lerp(0.05, 0.25, p.power);
  p.phaseT = p.phaseDur;
  p.dashLock = false;
  p.wasHit = false;
  p.recoilApplied = false;
  p.hitIds = {};
  p.vx = 0;
  p.vz = 0;
}

function enterDash(p) {
  p.bonkState = "bonking";
  p.dashSpeed = lerp(7.5, 22, p.power);
  p.phaseDur = lerp(0.07, 0.18, p.power);
  p.phaseT = p.phaseDur;
  p.dashLock = true;
  p.wasHit = false;
  p.hitIds = {};
  p.vx = p.fwdX * p.dashSpeed;
  p.vz = p.fwdZ * p.dashSpeed;
  armBounce(p, p.vx, p.vz);
}

function enterRecovery(p) {
  p.bonkState = "recovery";
  p.dashLock = false;
  p.phaseT = 0.3;
  p.hitIds = {};
}

function tickBonk(p, dt) {
  if (p.bonkState === "charging") {
    p.phaseT -= dt;
    if (!p.wasHit) {
      p.vx = 0;
      p.vz = 0;
    }
    if (p.phaseT <= 0) enterDash(p);
  } else if (p.bonkState === "recovery") {
    p.phaseT -= dt;
    if (p.phaseT <= 0) {
      p.bonkState = "normal";
      p.power = 0;
      p.recoilApplied = false;
      p.wasHit = false;
    }
  }
}

function finishDash(p, dt) {
  if (p.bonkState !== "bonking") return;
  p.phaseT -= dt;
  if (p.phaseT <= 0) enterRecovery(p);
}

function armBounce(p, vx, vz) {
  const next = vx * vx + vz * vz;
  const prev = p.incX * p.incX + p.incZ * p.incZ;
  if (next > prev || state.time > p.armedUntil) {
    p.incX = vx;
    p.incZ = vz;
  }
  p.armedUntil = state.time + 1.35;
}

function punch(power, x, z) {
  state.shake = 0.14;
  const dist = lerp(0.12, 1.1, clamp(power, 0, 1));
  state.shakeDir.set(x, 0, z);
  if (state.shakeDir.lengthSq() < 1e-6) state.shakeDir.set(1, 0, 0);
  state.shakeDir.normalize().multiplyScalar(dist);
}

let bonkTex = null;

function loadBonkTex() {
  return texLoader.loadAsync("/fx/bonk-hit-bonk.png").then((tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    bonkTex = tex;
  }).catch(() => {
    bonkTex = null;
  });
}

function cardScale(age, rest) {
  const t = age / 0.26;
  if (t >= 1) return 0;
  let n;
  if (t < 0.28) {
    const u = t / 0.28;
    n = 1.22 * (1 - (1 - u) ** 2);
  } else if (t < 0.46) {
    const u = (t - 0.28) / 0.18;
    n = 1.22 + (1 - 1.22) * u;
  } else if (t < 0.58) {
    n = 1;
  } else {
    const u = (t - 0.58) / 0.42;
    n = 1 - u;
  }
  return rest * Math.max(n, 0.01);
}

function spawnCard(p, power) {
  const rest = lerp(2.55, 3.4, power);
  const material = new THREE.SpriteMaterial({
    map: bonkTex,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  if (!bonkTex) {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 128;
    const g = c.getContext("2d");
    g.fillStyle = "#fff4d2";
    g.fillRect(0, 0, 256, 128);
    g.fillStyle = "#1c140c";
    g.font = "900 42px Impact, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText("BONK!", 128, 66);
    material.map = new THREE.CanvasTexture(c);
  }
  const sprite = new THREE.Sprite(material);
  sprite.position.set(p.x, p.y + 1.7, p.z);
  sprite.scale.set(0.01, 0.01, 1);
  sprite.renderOrder = 20;
  scene.add(sprite);
  state.cards.push({ sprite, age: 0, rest });
}

function applyHit(att, vic) {
  if (att.hitIds[vic.id] || vic.eliminated) return;
  att.hitIds[vic.id] = true;
  const kb = lerp(8, 18, att.power);
  vic.vx = att.fwdX * kb;
  vic.vz = att.fwdZ * kb;
  vic.vy = 1.8;
  vic.airborne = true;
  vic.wasHit = true;
  vic.dashLock = false;
  armBounce(vic, vic.vx, vic.vz);
  spawnCard(vic, att.power);
  punch(att.power, att.fwdX, att.fwdZ);
  if (!att.recoilApplied) {
    att.recoilApplied = true;
    att.dashLock = false;
    att.vx = -att.fwdX * kb * 0.2;
    att.vz = -att.fwdZ * kb * 0.2;
    armBounce(att, att.vx, att.vz);
  }
}

function overlapHit(att, vic) {
  const fx = att.fwdX;
  const fz = att.fwdZ;
  const rx = -fz;
  const rz = fx;
  const cx = att.x + fx * 0.7;
  const cz = att.z + fz * 0.7;
  const dx = vic.x - cx;
  const dz = vic.z - cz;
  const lx = dx * fx + dz * fz;
  const lz = dx * rx + dz * rz;
  return Math.abs(lx) <= 0.55 + RADIUS && Math.abs(lz) <= 0.48 + RADIUS && Math.abs(att.y - vic.y) < 1.6;
}

function brake(p, rate, dt) {
  const s = Math.hypot(p.vx, p.vz);
  if (s < 0.05) {
    p.vx = 0;
    p.vz = 0;
    return;
  }
  const ns = Math.max(0, s - rate * dt);
  p.vx *= ns / s;
  p.vz *= ns / s;
}

function accelTowards(p, tx, tz, dt) {
  let dx = tx - p.vx;
  let dz = tz - p.vz;
  const m = Math.hypot(dx, dz);
  const step = Math.min(m, BRAKE * dt);
  if (m < 1e-4) {
    p.vx = tx;
    p.vz = tz;
    return;
  }
  p.vx += (dx / m) * step;
  p.vz += (dz / m) * step;
}

function moveBody(p, dt) {
  if (p.eliminated) return null;
  if (p.dashLock && !p.airborne) {
    p.vx = p.fwdX * p.dashSpeed;
    p.vz = p.fwdZ * p.dashSpeed;
  } else if (!p.airborne && p.holding && p.bonkState === "normal") {
    const wish = WALK * clamp(p.moveScale, 0, 1);
    accelTowards(p, p.aimX * wish, p.aimZ * wish, dt);
  } else if (!p.dashLock) {
    brake(p, p.airborne ? BRAKE_AIR : BRAKE, dt);
  }

  let dx = p.vx * dt;
  let dz = p.vz * dt;
  const slide = pushSolid(p, dx, dz);
  if (slide.hit && state.time <= p.armedUntil && state.time - p.lastWall >= 0.12) {
    const ix = Math.abs(p.incX) + Math.abs(p.incZ) > Math.abs(p.vx) + Math.abs(p.vz) ? p.incX : p.vx;
    const iz = Math.abs(p.incX) + Math.abs(p.incZ) > Math.abs(p.vx) + Math.abs(p.vz) ? p.incZ : p.vz;
    const speed = Math.hypot(ix, iz);
    const facing = speed > 0.01 ? (ix * slide.nx + iz * slide.nz) / speed : 0;
    if (speed >= 2.8 && facing < -0.05) {
      const ux = ix / speed;
      const uz = iz / speed;
      const d = ux * slide.nx + uz * slide.nz;
      const out = speed * 0.75;
      p.vx = (ux - 2 * d * slide.nx) * out;
      p.vz = (uz - 2 * d * slide.nz) * out;
      p.incX = p.vx;
      p.incZ = p.vz;
      p.armedUntil = state.time + 1.35;
      p.lastWall = state.time;
      p.dashLock = false;
      p.x += slide.nx * 0.28;
      p.z += slide.nz * 0.28;
    }
  }
  p.x += slide.x;
  p.z += slide.z;

  if (p.airborne) p.vy -= GRAVITY * dt;
  if (p.airborne) p.y += p.vy * dt;

  const floor = findFloor(p.x, p.z, p.y);
  if (supported(p.y, floor, p.airborne, p.vy)) {
    p.y = floor.y;
    p.vy = 0;
    p.airborne = false;
    p.fallFrom = p.y;
  } else if (!p.airborne) {
    p.airborne = true;
    p.vy = Math.min(p.vy, 0);
    p.fallFrom = p.y;
  }
  if (p.airborne && p.fallFrom - p.y > FALL_DEPTH) eliminate(p, "fell");
  return floor;
}

function separate() {
  const minD = RADIUS * 2;
  for (let i = 0; i < state.players.length; i++) {
    for (let j = i + 1; j < state.players.length; j++) {
      const a = state.players[i];
      const b = state.players[j];
      if (a.eliminated || b.eliminated) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz) || 0.0001;
      if (dist >= minD) continue;
      const nx = dx / dist;
      const nz = dz / dist;
      const push = (minD - dist) * 0.5;
      a.x -= nx * push;
      a.z -= nz * push;
      b.x += nx * push;
      b.z += nz * push;
      if (a.bonkState === "bonking" || b.bonkState === "bonking") continue;
      if (state.time > a.armedUntil && state.time > b.armedUntil) continue;
      if (state.time - a.lastPawn < 0.2 || state.time - b.lastPawn < 0.2) continue;
      const rel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
      if (rel < 2.8) continue;
      const damp = 0.55;
      a.vx -= nx * rel * damp;
      a.vz -= nz * rel * damp;
      b.vx += nx * rel * damp;
      b.vz += nz * rel * damp;
      a.lastPawn = b.lastPawn = state.time;
      a.dashLock = b.dashLock = false;
      armBounce(a, a.vx, a.vz);
      armBounce(b, b.vx, b.vz);
    }
  }
}

function screenAim(p) {
  const rect = canvas.getBoundingClientRect();
  const ndcX = ((mouse.x - rect.left) / rect.width) * 2 - 1;
  const ndcY = -((mouse.y - rect.top) / rect.height) * 2 + 1;
  tmp.set(p.x, p.y + HALF, p.z).project(camera);
  const dx = ndcX - tmp.x;
  const dy = ndcY - tmp.y;
  const px = Math.hypot(dx * rect.width * 0.5, dy * rect.height * 0.5);
  if (px <= 1) return null;
  const scale = px <= 24 ? 0 : clamp((px - 24) / (90 - 24), 0, 1);
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  forward.y = 0;
  if (forward.lengthSq() < 1e-6) forward.set(0, 0, -1);
  forward.normalize();
  const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  const world = new THREE.Vector3().addScaledVector(right, dx).addScaledVector(forward, dy);
  world.y = 0;
  if (world.lengthSq() < 1e-6) return null;
  world.normalize();
  return { x: world.x, z: world.z, scale };
}

function keyDir() {
  let x = 0;
  let z = 0;
  const forward = new THREE.Vector3();
  camera.getWorldDirection(forward);
  forward.y = 0;
  forward.normalize();
  const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();
  if (keys.has("KeyW") || keys.has("ArrowUp")) {
    x += forward.x;
    z += forward.z;
  }
  if (keys.has("KeyS") || keys.has("ArrowDown")) {
    x -= forward.x;
    z -= forward.z;
  }
  if (keys.has("KeyD") || keys.has("ArrowRight")) {
    x += right.x;
    z += right.z;
  }
  if (keys.has("KeyA") || keys.has("ArrowLeft")) {
    x -= right.x;
    z -= right.z;
  }
  const m = Math.hypot(x, z);
  if (m < 0.1) return null;
  return { x: x / m, z: z / m };
}

function updateAim(p) {
  if (!p.holding || p.bonkState !== "normal") return;
  if (p.scheme === "mouse") {
    const aim = screenAim(p);
    if (!aim) {
      p.moveScale = 0;
      return;
    }
    p.aimX = aim.x;
    p.aimZ = aim.z;
    p.moveScale = aim.scale;
    p.yaw = Math.atan2(aim.z, aim.x);
  } else if (p.scheme === "keys") {
    const dir = keyDir();
    if (!dir) {
      p.moveScale = 0;
      return;
    }
    p.aimX = dir.x;
    p.aimZ = dir.z;
    p.moveScale = 1;
    p.yaw = Math.atan2(dir.z, dir.x);
  } else {
    const m = Math.hypot(p.aimX, p.aimZ) || 1;
    p.aimX /= m;
    p.aimZ /= m;
    p.moveScale = 1;
    p.yaw = Math.atan2(p.aimZ, p.aimX);
  }
}

function decideBot(p) {
  const enemies = state.players.filter((o) => o !== p && !o.eliminated);
  const floor = findFloor(p.x, p.z, p.y);
  const lava = onLava(p, floor);
  const center = state.lava ? state.lava.pos_m : [0, 0, 0];
  if (!lava && p.wasFlee) cancelHold(p);
  p.wasFlee = lava || p.burn > 50;
  if (p.wasFlee) {
    const dx = p.x - center[0];
    const dz = p.z - center[2];
    const m = Math.hypot(dx, dz) || 1;
    p.wantX = dx / m;
    p.wantZ = dz / m;
    p.wantHold = true;
    p.releaseNow = false;
    p.forceWalk = true;
    return;
  }
  p.forceWalk = false;
  let target = null;
  let best = 1e9;
  for (const e of enemies) {
    const d = Math.hypot(e.x - p.x, e.z - p.z);
    if (d < best) {
      best = d;
      target = e;
    }
  }
  if (!target) {
    p.wantHold = false;
    p.releaseNow = false;
    return;
  }
  const ax = target.x - center[0];
  const az = target.z - center[2];
  const am = Math.hypot(ax, az) || 1;
  const standX = target.x + (ax / am) * 2.2;
  const standZ = target.z + (az / am) * 2.2;
  const sd = Math.hypot(standX - p.x, standZ - p.z);
  if (sd > 1.2) {
    let ox = (standX - p.x) / sd;
    let oz = (standZ - p.z) / sd;
    if (!findFloor(p.x + ox * 1.2, p.z + oz * 1.2, p.y)) {
      const tx = -oz;
      oz = ox;
      ox = tx;
    }
    p.wantX = ox;
    p.wantZ = oz;
    p.wantHold = true;
    p.releaseNow = false;
    return;
  }
  const adx = target.x - p.x;
  const adz = target.z - p.z;
  const adm = Math.hypot(adx, adz) || 1;
  p.wantX = adx / adm;
  p.wantZ = adz / adm;
  p.wantHold = true;
  p.releaseNow = p.holding && p.holdTime >= (best < 1.7 ? 0.16 : 0.34);
}

function updateBot(p) {
  if (p.scheme !== "bot" || p.eliminated) return;
  if (p.forceWalk) {
    p.aimX = p.wantX;
    p.aimZ = p.wantZ;
    if (!p.holding && canBonk(p)) startHold(p);
    return;
  }
  if (p.releaseNow && p.holding) {
    p.aimX = p.wantX;
    p.aimZ = p.wantZ;
    p.yaw = Math.atan2(p.aimZ, p.aimX);
    releaseBonk(p);
    return;
  }
  if (p.wantHold && !p.holding && canBonk(p)) startHold(p);
  if (p.holding) {
    p.aimX = p.wantX;
    p.aimZ = p.wantZ;
  }
}

function updateKeys() {
  const p = state.players.find((q) => q.scheme === "keys");
  if (!p) return;
  const downKey = keys.has("Space");
  if (downKey && !p.spaceWas) startHold(p);
  if (!downKey && p.spaceWas && p.holding) releaseBonk(p);
  p.spaceWas = downKey;
}

function step(dt) {
  for (const p of state.players) {
    if (p.eliminated) continue;
    if (p.holding) p.holdTime += dt;
    if (p.scheme === "bot") {
      p.thinkT -= dt;
      if (p.thinkT <= 0) {
        p.thinkT = 0.12;
        decideBot(p);
      }
      updateBot(p);
    }
    updateAim(p);
    tickBonk(p, dt);
  }
  updateKeys();
  const floors = new Map();
  for (const p of state.players) floors.set(p, moveBody(p, dt));
  separate();
  for (const p of state.players) {
    if (p.bonkState !== "bonking" || p.eliminated) continue;
    for (const o of state.players) {
      if (o !== p && !o.eliminated && overlapHit(p, o)) applyHit(p, o);
    }
  }
  for (const p of state.players) finishDash(p, dt);
  for (const p of state.players) {
    if (p.eliminated) continue;
    const floor = floors.get(p);
    p.burn = clamp(p.burn + burnRate(p, floor) * dt, 0, 100);
    if (p.burn >= 100) eliminate(p, "burn");
  }
  checkWin();
  if (state.phase === "playing") {
    state.elapsed += dt;
    if (state.elapsed >= ROUND_SECONDS && state.phase === "playing") {
      let best = null;
      let bestD = Infinity;
      const c = state.lava ? state.lava.pos_m : [0, 0, 0];
      for (const p of alive()) {
        const d = (p.x - c[0]) ** 2 + (p.z - c[2]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
      endRound(best, "time");
    }
  }
}

function syncMesh(p, dt) {
  if (p.eliminated) return;
  p.mesh.visible = true;
  p.mesh.position.set(p.x, p.y, p.z);
  // 모델 정면은 요 -90 때문에 그룹의 -X다. Three.js Y회전은 -X를 (-cos, sin)으로 보내므로 π를 뺀다.
  p.mesh.rotation.y = Math.PI - p.yaw;
  const ud = p.mesh.userData;
  if (ud.mixer) {
    const moving = p.vx * p.vx + p.vz * p.vz > 0.04;
    if (ud.moving !== moving) {
      ud.moving = moving;
      const next = moving ? ud.run || ud.idle : ud.idle || ud.run;
      const prev = moving ? ud.idle : ud.run;
      if (next) {
        next.reset().fadeIn(0.1).play();
        if (prev && prev !== next) prev.fadeOut(0.1);
      }
    }
    ud.mixer.update(dt || 0);
  }
  const burnT = p.burn / 100;
  if (p.mesh.userData.wood) {
    p.mesh.userData.wood.color.set(p.color).lerp(new THREE.Color("#2a1a14"), burnT * 0.75);
  }
  const squash = p.bonkState === "charging" ? 0.85 : p.bonkState === "bonking" ? 1.08 : 1;
  p.mesh.scale.set(1, squash, 1);
}

function updateCamera(dt) {
  const target = cameraTarget();
  const want = frameArm(target.radius);
  if (camArm <= 0) camArm = want;
  const kLook = 1 - Math.exp(-CAM_LAG * dt);
  const kArm = 1 - Math.exp(-CAM_ZOOM * dt);
  camArm += (want - camArm) * kArm;
  camOffset.copy(springOffset(CAM_PITCH, CAM_YAW, camArm));
  lookAt.x += (target.x - lookAt.x) * kLook;
  lookAt.y += (target.y - lookAt.y) * kLook;
  lookAt.z += (target.z - lookAt.z) * kLook;
  desiredCam.copy(lookAt).add(camOffset);
  if (state.shake > 0) {
    state.shake -= dt;
    const s = Math.max(0, state.shake / 0.14);
    desiredCam.addScaledVector(state.shakeDir, s);
  }
  camPos.lerp(desiredCam, kLook);
  camera.position.copy(camPos);
  camera.lookAt(lookAt);
}

function drawHud() {
  const count = document.getElementById("count");
  const timer = document.getElementById("timer");
  const bars = document.getElementById("bars");
  if (!count) return;
  count.textContent = state.phase === "countdown" ? String(Math.max(1, Math.ceil(state.countdown))) : "";
  timer.textContent = state.phase === "playing" ? String(Math.max(0, Math.ceil(ROUND_SECONDS - state.elapsed))) : "";
  bars.innerHTML = state.players
    .filter((p) => !p.eliminated)
    .map((p) => `<div class="bar">${p.name}<i style="width:${p.burn}%;background:${p.color}"></i></div>`)
    .join("");
  if (state.phase === "roundover" && !overlay.querySelector(".panel")) {
    const winner = state.players.find((p) => p.id === state.winnerId);
    const title = winner ? `${winner.name} 승` : "무승부";
    const sub = state.endReason === "time" ? "시간에 용암에 더 가까웠습니다." : winner ? "마지막 장작입니다." : "둘 다 쓰러졌습니다.";
    const lines = state.players
      .map((p) => `${p.name} · ${p.eliminated ? (p.reason === "fell" ? "떨어짐" : "불에 탐") : "남음"}`)
      .join("<br>");
    show(
      `${hudShell()}<div class="panel"><h1 style="font-size:40px">${title}</h1><p class="sub">${sub}</p><p class="help">${lines}</p><button id="back" type="button">메뉴</button></div>`,
      true
    );
    document.getElementById("back").onclick = () => openMenu();
    drawHud();
  }
}

function openMenu() {
  state.phase = "menu";
  const name = (state.bundle && state.bundle.name) || "map";
  show(
    `${hudShell()}<div class="panel">
      <h1>BONKFIRE</h1>
      <p class="sub">맵 「${name}」. 장작을 용암에 넣거나 밖으로 떨어뜨리세요.</p>
      <button type="button" data-kind="bots1">봇 1명</button>
      <button type="button" data-kind="bots3">봇 3명</button>
      <button type="button" data-kind="local2">같은 화면 2인</button>
      <p class="help">마우스 왼쪽을 누른 채 화면의 커서 쪽으로 걷습니다. 떼면 BONK.<br>
      0.15초 이하는 약하고, 0.5초 이상은 셉니다. 맞은 쪽은 밀리고, 때린 쪽은 20% 반대로 밀립니다.<br>
      2인: 방향키는 카메라 기준, 스페이스를 눌렀다 뗍니다. 카메라는 1번 장작을 따라갑니다.<br>
      용암 위는 타고, 다리·가장자리는 안전합니다. 발 밑이 없으면 떨어집니다. F 전체 화면.</p>
    </div>`,
    true
  );
  overlay.querySelectorAll("button[data-kind]").forEach((btn) => {
    btn.onclick = () => startMatch(btn.dataset.kind);
  });
}

function startMatch(kind) {
  const local = kind === "local2";
  const count = kind === "bots3" ? 4 : 2;
  const names = local ? ["나", "친구"] : ["나", "봇", "봇 2", "봇 3"];
  for (const p of state.players) p.mesh.removeFromParent();
  state.players = [];
  const spots = spawns();
  for (let i = 0; i < count; i++) {
    let scheme = "bot";
    if (i === 0) scheme = "mouse";
    else if (local && i === 1) scheme = "keys";
    state.players.push(makePlayer(i, scheme, names[i], spots[i % spots.length]));
  }
  state.cards.forEach((c) => c.sprite.removeFromParent());
  state.cards = [];
  state.winnerId = -1;
  state.endReason = "";
  state.countdown = 3;
  state.elapsed = 0;
  state.phase = "countdown";
  placeAll();
  show(hudShell(), false);
}

function loop(now) {
  if (!loop.last) loop.last = now;
  let dt = (now - loop.last) / 1000;
  loop.last = now;
  dt = Math.min(0.05, dt);
  state.time += dt;
  if (state.phase === "countdown") {
    state.countdown -= dt;
    if (state.countdown <= 0) {
      placeAll();
      state.elapsed = 0;
      state.phase = "playing";
      if (mouse.down) {
        const me = state.players.find((p) => p.scheme === "mouse");
        if (me) startHold(me);
      }
    }
  } else if (state.phase === "playing") {
    step(dt);
  }
  for (const p of state.players) syncMesh(p, dt);
  for (const card of state.cards) {
    card.age += dt;
    const t = card.age / 0.26;
    const fade = t < 0.58 ? 1 : 1 - (t - 0.58) / 0.42;
    const s = cardScale(card.age, card.rest);
    card.sprite.scale.set(s, s, 1);
    card.sprite.material.opacity = Math.max(0, fade);
  }
  state.cards = state.cards.filter((c) => {
    if (c.age < 0.26) return true;
    c.sprite.removeFromParent();
    return false;
  });
  updateCamera(Math.max(dt, 0.001));
  if (state.phase === "countdown" || state.phase === "playing" || state.phase === "roundover") drawHud();
  if (volcanicOn()) renderVolcanic(lookAt);
  else renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

window.render_game_to_text = () =>
  JSON.stringify({
    coordinate: "glTF meters, +x east, +y up, -z north",
    mode: state.phase,
    map: state.bundle && state.bundle.name,
    timeLeft: state.phase === "playing" ? Math.max(0, ROUND_SECONDS - state.elapsed) : null,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      x: Math.round(p.x * 100) / 100,
      y: Math.round(p.y * 100) / 100,
      z: Math.round(p.z * 100) / 100,
      burn: Math.round(p.burn),
      eliminated: p.eliminated,
      reason: p.reason,
      bonk: p.bonkState,
    })),
  });

window.advanceTime = (ms) => {
  const steps = Math.max(1, Math.round(ms / (1000 / 60)));
  for (let i = 0; i < steps; i++) {
    state.time += 1 / 60;
    if (state.phase === "playing") step(1 / 60);
  }
  for (const p of state.players) syncMesh(p, 1 / 60);
  if (volcanicOn()) renderVolcanic(lookAt);
  else renderer.render(scene, camera);
};

canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  mouse.down = true;
  if (state.phase !== "playing" && state.phase !== "countdown") return;
  const p = state.players.find((q) => q.scheme === "mouse");
  if (p) startHold(p);
});
canvas.addEventListener("pointermove", (e) => {
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});
canvas.addEventListener("pointerup", (e) => {
  if (e.button !== 0) return;
  mouse.down = false;
  const p = state.players.find((q) => q.scheme === "mouse");
  if (p && p.holding) releaseBonk(p);
});
window.addEventListener("keydown", (e) => {
  keys.add(e.code);
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  if (e.code === "KeyF") {
    if (!document.fullscreenElement) canvas.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  }
  if (e.code === "Escape" && !document.fullscreenElement && state.phase !== "menu" && state.phase !== "boot") openMenu();
  if (state.phase === "menu") {
    if (e.code === "Digit1") startMatch("bots1");
    if (e.code === "Digit2") startMatch("bots3");
    if (e.code === "Digit3") startMatch("local2");
  }
});
window.addEventListener("keyup", (e) => keys.delete(e.code));
window.addEventListener("resize", resize);
resize();
requestAnimationFrame(loop);
loadMap().then(async (ok) => {
  if (!ok) return;
  if (bootStatus) bootStatus.textContent = "통나무와 BONK 그림을 확인합니다.";
  await loadLogMesh();
  await loadBonkTex();
  openMenu();
});
