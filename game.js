import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { LOG_HEIGHT, loadLog, makeLogBody, setFace } from "./log.js";
import { buildTerrain, floorUnder, bodyBlocked, pushFromWalls } from "./terrain.js";
import { net, connect, leave, send, isHost, mine, sendState, receiveState, sampleState } from "./online.js";
import { guideCards } from "./guide.js";
import { setupGroundFire, lightFire, clearFires, tickFires } from "./groundfire.js";
import { makeMagma, flyMagma, addSplat, clearSplats, tickSplats, onHotSplat, SPREAD } from "./lavablob.js";
import { setupParticles, burst, tickParticles, wakeSound, toggleMute, sound } from "./juice.js";
import { setupLook, makeLavaSheet, SHEET_FLAT, resizeLook, renderLook, tuneResolution, lookOn } from "./maplook.js";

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
const HOLD_MAX = 1.2;
const FALL_DEPTH = 8;
// 용암: 차오르기 시작, 림까지 참(넘치기 시작), 림을 다 덮음 (초)
const FLOOD_START = 5;
const FLOOD_FULL = 30;
const FLOOD_END = 45;
const FLOOD_EDGE = 22.3;
// 용암 덩어리. 처음에는 BLOB_SLOW초마다, BLOB_RAMP초가 지나면 BLOB_FAST초마다 나온다.
const BLOB_FIRST = 4;
const BLOB_SLOW = 4.5;
const BLOB_FAST = 0.8;
const BLOB_RAMP = 45;
const BLOB_FLIGHT = 1.5;
const BLOB_ARC = 14;
// 솟는 자리: 화구 중심에서 떨어진 거리
const BLOB_FROM = 7.5;
const BLOB_RADIUS = 2.6;
// 날아가는 덩어리가 몸에 닿는 거리
const IN_FLIGHT_REACH = 1.3;
// 떨어진 자리에 남는 불: 남는 시간(초), 밟으면 1초에 차는 게이지
const FIRE_LINGER = 4.5;
const FIRE_BURN = 10;
// 땅에 늘러붙은 뜨거운 용암을 밟고 걸을 때의 빠르기
const STICKY = 0.15;
// 용암에 맞았을 때 튕기는 속도, 솟는 속도, 더해지는 열
const LAVA_PUSH = 11;
const LAVA_LIFT = 5;
const LAVA_BURN = 20;
const COOL_WEAK = 30;
const COOL_STRONG = 60;
const COOL_WALL = 30;
const SPREAD_FROM = 50;
const SPREAD_SLOW = 2;
const SPREAD_FAST = 6;
const CAM_PITCH = -32;
const CAM_YAW = -45;
const CAM_FOV = 75;
const CAM_LAG = 8;
const CAM_ZOOM = 2.2;
// 메뉴는 림(22.5m) 바깥 화산 비탈까지. 인게임은 장작 주변.
const RING_RADIUS = 36;
const PLAY_RADIUS = 5.6;

// 붉은 화산과 겹치지 않는 색만 쓴다.
const LOOKS = ["#2fc8ff", "#b6ff2e", "#c77dff", "#fff275"];

const canvas = document.getElementById("view");
const overlay = document.getElementById("overlay");
const renderer = new THREE.WebGLRenderer({ canvas, powerPreference: "high-performance" });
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

const tmp = new THREE.Vector3();
const normal = new THREE.Vector3();

const mouse = { x: 0, y: 0, ox: 0, oy: 0, down: false, id: null };
// 누른 자리에 보이는 스틱
const stick = document.createElement("div");
stick.id = "stick";
stick.innerHTML = "<i></i>";
document.body.append(stick);
function drawStick() {
  const on = mouse.down && (state.phase === "playing" || state.phase === "countdown") && state.players.some((p) => p.scheme === "mouse" && !p.eliminated);
  stick.style.display = on ? "block" : "none";
  if (!on) return;
  const dx = mouse.x - mouse.ox;
  const dy = mouse.y - mouse.oy;
  const k = Math.min(1, STICK / (Math.hypot(dx, dy) || 1));
  stick.style.transform = `translate(${mouse.ox}px, ${mouse.oy}px)`;
  stick.firstChild.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
}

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
  look: null,
  markers: [],
  lava: null,
  terrain: new Map(),
  rocks: [],
  focus: new THREE.Vector3(0, 2, 0),
  shake: 0,
  shakeDir: new THREE.Vector3(),
  freeze: 0,
  watch: -1,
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

// 방금 쓰러져서 아직 비춰 줄 장작. 경기 중에는 나만, 경기가 끝나면 마지막에 쓰러진 장작이다.
const DEATH_HOLD = 1.3;
function dying() {
  return state.players
    .filter((p) => p.eliminated && p.deathT < DEATH_HOLD && (p.scheme === "mouse" || state.phase === "roundover"))
    .sort((a, b) => a.deathT - b.deathT)[0];
}

// 카메라가 따라가는 장작. 내가 살아 있으면 나, 죽었으면 클릭해서 고른 장작이다.
function viewed() {
  const left = alive();
  return dying() || left.find((q) => q.scheme === "mouse") || left.find((q) => q.id === state.watch) || left[0];
}

function watchNext() {
  const left = alive();
  if (left.length) state.watch = left[(left.indexOf(viewed()) + 1) % left.length].id;
}

function cameraTarget() {
  const inGame = state.phase === "countdown" || state.phase === "playing" || state.phase === "roundover";
  if (!inGame) {
    return { x: state.focus.x, y: state.focus.y, z: state.focus.z, radius: RING_RADIUS };
  }
  const left = alive();
  const p = viewed();
  if (!p) return { x: state.focus.x, y: state.focus.y, z: state.focus.z, radius: RING_RADIUS };
  if (state.phase === "roundover" && !p.eliminated) return { x: p.x, y: p.y + 0.4, z: p.z, radius: 4.5 };
  // 가까운 상대 쪽으로 조금 당기고 물러난다.
  let near = null;
  let best = 16;
  for (const q of left) {
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (q !== p && d < best) {
      best = d;
      near = q;
    }
  }
  const pull = near ? clamp((16 - best) / 6, 0, 1) : 0;
  const nx = near ? (near.x - p.x) * 0.35 * pull : 0;
  const nz = near ? (near.z - p.z) * 0.35 * pull : 0;
  return { x: p.x + nx, y: p.y + 1.1, z: p.z + nz, radius: PLAY_RADIUS + best * 0.25 * pull };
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
  resizeLook();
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
  return `<div id="marks"></div><div id="count"></div><div id="banner">용암이 넘친다!</div><div id="watch"></div><div id="bars"></div>`;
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
  if (bundle.files.look) state.look = await setupLook(base, bundle.files.look, renderer, scene, camera, { hemi, sun });
  const lod = state.look ? bundle.files.lods[0] : bundle.files.lods[2];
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
    if (state.look) state.look.addLava(state.lava, { light: lavaLight });
    else lavaLight.position.set(state.lava.pos_m[0], state.lava.pos_m[1] + 1.5, state.lava.pos_m[2]);
    state.focus.set(state.lava.pos_m[0], 3, state.lava.pos_m[2]);
    // 다리를 받치는 기둥은 속이 비어 있다. 안에 갇히지 않게 속까지 찬 기둥으로 친다.
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        state.rocks.push({ x: state.lava.pos_m[0] + sx * 9 * Math.SQRT1_2, z: state.lava.pos_m[2] + sz * 9 * Math.SQRT1_2, r: 1, top: 3.5 });
      }
    }
    flood.sheet = makeLavaSheet();
    flood.sheet.visible = false;
    scene.add(flood.sheet);
  }

  styleTree(visual.scene);
  scene.add(visual.scene);
  placeProps(props.scene, await (await fetch(base + bundle.files.instances)).json());

  state.terrain = buildTerrain(collision.scene, roleOf);
  return true;
  } catch (err) {
    show(
      `<div class="panel"><h1>BONKFIRE</h1><p class="help">맵 파일을 열다 실패했습니다 (${err.message}). bundle.json이 가리키는 glb·png·json이 같은 폴더에 있는지 확인해 주세요.</p></div>`,
      false
    );
    return false;
  }
}

// three.js가 이름에서 : 를 지우므로 "collisionwalk"처럼 남는다.
function roleOf(obj) {
  for (let node = obj; node; node = node.parent) {
    const role = node.userData && node.userData.role;
    if (role === "walk" || role === "solid") return role;
    const found = /^(?:collision:?)?(walk|solid)/.exec(node.name || "");
    if (found) return found[1];
  }
  return "";
}

function materialFor(mesh) {
  const geo = mesh.geometry;
  // three.js가 이름에서 : 를 지우므로, 굽기 파일이 넣어 둔 재질 이름을 먼저 쓴다.
  const raw = (mesh.userData && (mesh.userData.mat || mesh.userData.name)) || mesh.name || "";
  const matName = String(raw).includes(":") ? (String(raw).split(":")[1] || "").replace(/#\d+/, "") : String(raw);
  const spec = (state.bundle.materials && state.bundle.materials[matName]) || {};
  const hasUv = !!geo.getAttribute("uv");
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
  if (state.look) {
    state.look.dressAll(root);
    return;
  }
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    obj.material = materialFor(obj);
    obj.castShadow = false;
    obj.receiveShadow = false;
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
    const lodKey = state.look ? "lod0" : "lod2";
    const names = (group.meshes && group.meshes[lodKey]) || [];
    for (const meshName of names) {
      const src = byName.get(meshName);
      if (!src || !group.transforms) continue;
      const im = new THREE.InstancedMesh(src.geometry, state.look ? undefined : materialFor(src), group.transforms.length);
      group.transforms.forEach((t, i) => {
        dummy.position.set(t.pos_m[0], t.pos_m[1], t.pos_m[2]);
        dummy.rotation.set(0, THREE.MathUtils.degToRad(t.yaw_deg), 0);
        dummy.scale.setScalar(t.scale || 1);
        dummy.updateMatrix();
        im.setMatrixAt(i, dummy.matrix);
      });
      im.instanceMatrix.needsUpdate = true;
      im.userData = src.userData;
      if (state.look) state.look.dressBaked(im);
      scene.add(im);
      // 굽기 파일의 충돌에는 바위가 없어서, 보이는 크기로 기둥을 세운다.
      if (meshName.startsWith("rim_rock")) {
        src.geometry.computeBoundingBox();
        const { min, max } = src.geometry.boundingBox;
        for (const t of group.transforms) {
          const s = t.scale || 1;
          state.rocks.push({
            x: t.pos_m[0],
            z: t.pos_m[2],
            r: ((max.x - min.x + max.z - min.z) / 4) * s * 0.85,
            top: t.pos_m[1] + max.y * s,
          });
        }
      }
    }
  }
}

// 다리 널 사이의 좁은 틈으로 빠지지 않게, 발밑이 비면 발 너비만큼 옆도 본다.
const FOOT = [[0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]];
function findFloor(x, z, feetY) {
  const top = feetY + STEP + 0.08;
  let floor = floorUnder(state.terrain, x, z, top, feetY - FALL_DEPTH - 8, WALKABLE);
  for (let i = 0; i < FOOT.length && (!floor || floor.y < feetY - STEP); i++) {
    floor = floorUnder(state.terrain, x + FOOT[i][0], z + FOOT[i][1], top, feetY - STEP, WALKABLE) || floor;
  }
  if (flood.on && (!floor || floor.y < flood.y)) {
    const c = state.lava.pos_m;
    if (Math.hypot(x - c[0], z - c[2]) < flood.r) {
      return { y: flood.y, name: "lava", nx: 0, ny: 1, nz: 0, steep: false, lava: true };
    }
  }
  return floor;
}

function supported(feetY, floor, airborne, vy) {
  if (!floor) return false;
  if (airborne) return vy <= 0 && feetY <= floor.y + 0.06;
  return floor.y >= feetY - STEP && floor.y <= feetY + STEP + 0.08;
}

// 발이 올라설 수 있는 높이보다 위, 머리보다 아래에 널이나 땅이 걸리는지
const HEAD = 1.7;
const WALL_AT = [0.6, 1.1, 1.6];
function blockedAt(x, z, y) {
  return bodyBlocked(state.terrain, x, z, y + STEP + 0.1, y + HEAD);
}

// 다리 끝 밑은 바닥과 널 사이가 키보다 낮아 몸이 낀다. 그 틈을 막고 가까운 쪽으로 밀어낸다.
const GAP_R = 14.2;
const GAP_HALF = 1.7;
function pushFromGap(p) {
  if (!state.lava || p.y > rimTop().y - 0.5) return null;
  const dx = p.x - state.lava.pos_m[0];
  const dz = p.z - state.lava.pos_m[2];
  const sx = dx < 0 ? -1 : 1;
  const sz = dz < 0 ? -1 : 1;
  // 다리는 X자라서, 가까운 다리를 따라 잰 거리와 옆으로 벗어난 거리로 바꾼다.
  const r = (Math.abs(dx) + Math.abs(dz)) * Math.SQRT1_2;
  const side = (Math.abs(dz) - Math.abs(dx)) * Math.SQRT1_2;
  const deepIn = r - GAP_R;
  const deepSide = GAP_HALF - Math.abs(side);
  if (deepIn <= 0 || deepSide <= 0 || r > rimTop().r) return null;
  const inward = deepIn < deepSide;
  const s = side < 0 ? -1 : 1;
  const nx = (inward ? -sx : -sx * s) * Math.SQRT1_2;
  const nz = (inward ? -sz : sz * s) * Math.SQRT1_2;
  p.x += nx * (inward ? deepIn : deepSide);
  p.z += nz * (inward ? deepIn : deepSide);
  return { nx, nz };
}

// 옆으로 움직이고, 막히면 막은 쪽에서 미는 방향을 돌려준다.
function slideBody(p, dx, dz) {
  const x = p.x;
  const z = p.z;
  // 다리 밑에서 빠져나가는 동안에는 다리에 걸리지 않는다.
  const slip = state.time < p.slip && bridgeGap(x - state.lava.pos_m[0], z - state.lava.pos_m[2]) < 2.1;
  const stuck = slip || blockedAt(x, z, p.y);
  p.x += dx;
  p.z += dz;
  let wall = slip ? null : pushFromWalls(state.terrain, p, RADIUS, WALL_AT);
  for (const rock of state.rocks) {
    const rx = p.x - rock.x;
    const rz = p.z - rock.z;
    const d = Math.hypot(rx, rz);
    const gap = rock.r + RADIUS - d;
    if (gap <= 0 || d < 1e-6 || p.y > rock.top - 0.2 || p.y < rock.top - 4) continue;
    wall = { nx: rx / d, nz: rz / d };
    p.x += wall.nx * gap;
    p.z += wall.nz * gap;
  }
  const gap = pushFromGap(p);
  if (gap) return gap;
  // 이미 낀 상태면 빠져나갈 수 있게 막지 않는다.
  if (!stuck && blockedAt(p.x, p.z, p.y)) {
    const m = Math.hypot(dx, dz);
    p.x = x;
    p.z = z;
    if (m > 1e-6) wall = { nx: -dx / m, nz: -dz / m };
  }
  return wall;
}

// 빠르게 부딪히면 튕기고, 아니면 벽 쪽으로 가는 속도만 없앤다.
function bounceOff(p, wall) {
  const { nx, nz } = wall;
  const into = p.vx * nx + p.vz * nz;
  if (into >= 0) return;
  const speed = Math.hypot(p.vx, p.vz);
  const armed = state.time <= p.armedUntil && state.time - p.lastWall >= 0.12;
  if (!armed || speed < 2.8) {
    p.vx -= nx * into;
    p.vz -= nz * into;
    return;
  }
  p.vx = (p.vx - 2 * into * nx) * 0.75;
  p.vz = (p.vz - 2 * into * nz) * 0.75;
  p.incX = p.vx;
  p.incZ = p.vz;
  p.armedUntil = state.time + 1.35;
  // 벽에 세게 부딪힐수록 불이 많이 꺼진다. 벽에 대고 연타하는 것은 세지 않는다.
  if (state.time - p.lastWall >= 1) p.burn = Math.max(0, p.burn - COOL_WALL * Math.min(1, speed / 22));
  p.lastWall = state.time;
  p.dashLock = false;
  p.wobble = Math.max(p.wobble, 0.6);
  sound.wall(nearness(p.x, p.z) * clamp(speed / 12, 0.3, 1));
  burst("dust", p.x - nx * RADIUS, p.y + 0.8, p.z - nz * RADIUS, 6, nx * 2, nz * 2);
}

function makeLog(color, index) {
  const group = new THREE.Group();
  const body = makeLogBody(color, grad);
  if (body) {
    group.add(body.skin);
    Object.assign(group.userData, body, { moving: false });
  } else {
    const wood = new THREE.MeshToonMaterial({ color, gradientMap: grad });
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(RADIUS, RADIUS * 0.92, HALF * 2, 12), wood);
    tube.position.y = HALF;
    tube.castShadow = true;
    group.add(tube);
    group.userData.mats = [wood];
  }
  attachFire(group, index || 0);
  scene.add(group);
  return group;
}

// 발밑 고리: 선수 색, 조준 방향, 모은 힘
const CHARGE_STEPS = 40;
function makeRing(color) {
  const group = new THREE.Group();
  const mat = (c, opacity) => new THREE.MeshBasicMaterial({
    color: c, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  });
  const base = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.9, 40).rotateX(-Math.PI / 2), mat(color, 0.9));
  const turn = new THREE.Group();
  const charge = new THREE.Mesh(new THREE.RingGeometry(0.95, 1.18, CHARGE_STEPS, 1).rotateX(-Math.PI / 2), mat("#ffffff", 0.95));
  charge.geometry.setDrawRange(0, 0);
  const tip = new THREE.BufferGeometry();
  tip.setAttribute("position", new THREE.Float32BufferAttribute([1.7, 0, 0, 1.28, 0, -0.3, 1.28, 0, 0.3], 3));
  // 법선이 없으면 그늘 효과가 검게 칠한다.
  tip.setAttribute("normal", new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  const arrow = new THREE.Mesh(tip, mat(color, 1));
  turn.add(charge, arrow);
  group.add(base, turn);
  group.userData = { turn, charge, arrow };
  scene.add(group);
  return group;
}

const UP = new THREE.Vector3(0, 1, 0);
function syncRing(p) {
  const ring = p.ring;
  ring.visible = !p.eliminated && (state.phase === "countdown" || state.phase === "playing");
  if (!ring.visible) return;
  const f = p.floor;
  ring.position.set(p.x, (f ? f.y : p.y) + 0.07, p.z);
  if (f) ring.quaternion.setFromUnitVectors(UP, normal.set(f.nx, Math.max(f.ny, 0.1), f.nz).normalize());
  const { turn, charge, arrow } = ring.userData;
  turn.rotation.y = -p.yaw;
  const power = p.holding ? bonkPower(p.holdTime) : p.bonkState === "charging" ? p.power : 0;
  charge.geometry.setDrawRange(0, Math.round(power * CHARGE_STEPS) * 6);
  charge.material.color.set(power >= 1 ? "#ffe14a" : "#ffffff");
  arrow.visible = p.scheme !== "bot" && p.holding;
}

function makePlayer(index, scheme, name, spawn) {
  const yaw = Math.atan2(-spawn[2], -spawn[0] || 0.0001);
  const mesh = makeLog(LOOKS[index % LOOKS.length], index);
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
    steer: false,
    recoilApplied: false,
    hitIds: {},
    incX: 0,
    incZ: 0,
    armedUntil: -999,
    lastWall: -999,
    lastLava: -999,
    slip: -999,
    lastPawn: -999,
    thinkT: 0.2 * index,
    wantX: 1,
    wantZ: 0,
    wantHold: false,
    releaseNow: false,
    forceWalk: false,
    wasFlee: false,
    floor: null,
    deathT: 0,
    wobble: 0,
    smugT: 0,
    owner: 0,
    snaps: [],
    ring: makeRing(LOOKS[index % LOOKS.length]),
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
    p.steer = false;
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
  if (isHost()) send({ t: "over", w: winner ? winner.id : -1, r: reason });
  // 결과를 보는 사람이 대기실 인원으로 잡히지 않게 나갔다가, 대기실로 갈 때 다시 들어간다.
  leave();
  state.phase = "roundover";
  state.winnerId = winner ? winner.id : -1;
  state.endReason = reason;
  for (const p of state.players) p.holding = false;
  clearBlobs();
  if (!winner) return;
  winner.burn = 0;
  // 이긴 장작이 떨어지는 중이면 가까운 출발 자리로 올려서 세레머니를 보여 준다.
  if (winner.airborne || winner.y < rimTop().y - 1) {
    const spot = spawns().reduce((a, b) =>
      Math.hypot(a[0] - winner.x, a[2] - winner.z) <= Math.hypot(b[0] - winner.x, b[2] - winner.z) ? a : b);
    winner.floor = findFloor(spot[0], spot[2], spot[1] + 0.3);
    winner.x = spot[0];
    winner.y = winner.floor ? winner.floor.y : spot[1];
    winner.z = spot[2];
    winner.airborne = false;
  }
  winner.vx = winner.vz = 0;
  winner.bonkState = "normal";
  // 얼굴이 카메라를 보게 돌린다.
  winner.yaw = THREE.MathUtils.degToRad(CAM_YAW + 180);
}

// 온라인에서는 장작의 주인만 탈락을 정하고, 나머지는 소식(told)을 받아 따른다.
function eliminate(p, reason, told = false) {
  if (p.eliminated || state.phase !== "playing" || !(told || mine(p))) return;
  if (!told) send({ t: "out", id: p.id, r: reason });
  p.eliminated = true;
  p.reason = reason;
  p.holding = false;
  p.dashLock = false;
  p.vx = p.vz = 0;
  p.deathT = 0;
  sound.out(reason);
  if (reason === "burn") burst("spark", p.x, p.y + 1, p.z, 16);
}

function checkWin() {
  if (state.phase !== "playing" || !isHost()) return;
  const left = alive();
  if (left.length <= 1) endRound(left[0] || null, left.length === 1 ? "last" : "none");
}

function onLava(p, floor) {
  if (!state.lava || !floor) return false;
  if (floor.lava) return p.y <= floor.y + 0.5;
  const lx = state.lava.pos_m[0];
  const ly = state.lava.pos_m[1];
  const lz = state.lava.pos_m[2];
  const r = state.lava.radius_m || 12.6;
  const dx = p.x - lx;
  const dz = p.z - lz;
  if (dx * dx + dz * dz > r * r) return false;
  return floor.y <= ly + 1.15 && p.y <= floor.y + 0.5;
}

function burnRate(p, floor) {
  // 림이 다 잠기면 어디에 있어도 열기로 탄다. 그래서 판이 반드시 끝난다.
  if (!onLava(p, floor)) {
    // 불이 어느 정도 붙으면 저절로 번지고, 클수록 빨리 번진다. BONK를 맞혀서 줄여야 멈춘다.
    const spread = p.burn < SPREAD_FROM ? 0 : lerp(SPREAD_SLOW, SPREAD_FAST, (p.burn - SPREAD_FROM) / (100 - SPREAD_FROM));
    return Math.max(spread, inFire(p) ? FIRE_BURN : flood.over >= 1 ? 8 : 0);
  }
  const r = (state.lava && state.lava.radius_m) || 12.6;
  const d = Math.hypot(p.x - state.lava.pos_m[0], p.z - state.lava.pos_m[2]);
  return lerp(25, 8, clamp(d / r, 0, 1));
}

// 용암에 튕긴 동안에는 공중에서도 움직인다. BONK는 땅에서만 한다.
function canMove(p) {
  return (state.phase === "playing") && p.bonkState === "normal" && !p.eliminated && (!p.airborne || p.steer);
}

function canBonk(p) {
  return canMove(p) && !p.airborne;
}

function startHold(p) {
  if (!canMove(p) || p.holding) return;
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
  sound.dash(nearness(p.x, p.z) * (0.4 + p.power * 0.6));
  burst("dust", p.x, p.y + 0.2, p.z, 4 + Math.round(p.power * 6), -p.fwdX * 2, -p.fwdZ * 2);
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

// 카메라가 보는 곳에서 멀수록 작게 들린다.
function nearness(x, z) {
  return clamp(1.15 - Math.hypot(x - lookAt.x, z - lookAt.z) / 30, 0.1, 1);
}

let bonkTex = null;
let fireFlip = null;
let smokeFlip = null;
let fireMats = [];
let smokeMaps = [];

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

function loadFlip(url) {
  return fetch(url).then((res) => {
    if (!res.ok) throw new Error(url);
    return res.json();
  }).then((meta) => texLoader.loadAsync("/fx/" + meta.image).then((tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    return { meta, tex };
  }));
}

function loadFire() {
  return Promise.all([
    loadFlip("/fx/toon_campfire_flipbook.json"),
    loadFlip("/fx/bonkfire_smoke_flipbook.json"),
  ]).then(([fire, smoke]) => {
    fireFlip = fire;
    smokeFlip = smoke;
    // 몸에 붙은 불과 땅불이 같이 쓴다. 박자만 다른 네 벌이다.
    fireMats = [0, 1, 2, 3].map(() => {
      const map = fire.tex.clone();
      map.repeat.set(1 / fire.meta.cols, 1 / fire.meta.rows);
      return new THREE.SpriteMaterial({ map, color: new THREE.Color(1.5, 1.15, 0.8), transparent: true, depthWrite: false });
    });
    // 장작 넷에 연기 셋씩. 경기마다 새로 복사하면 큰 그림을 GPU에 다시 올리느라 화면이 멈칫한다.
    smokeMaps = Array.from({ length: 12 }, () => {
      const map = smoke.tex.clone();
      map.repeat.set(1 / smoke.meta.cols, 1 / smoke.meta.rows);
      return map;
    });
    // 처음 보일 때 올리면 경기 중에 멈칫하므로 여기서 미리 올린다.
    for (const map of [...fireMats.map((m) => m.map), ...smokeMaps]) renderer.initTexture(map);
    if (bonkTex) renderer.initTexture(bonkTex);
  }).catch(() => {
    fireFlip = null;
    smokeFlip = null;
    fireMats = [];
  });
}

function makeFlame(n) {
  const flame = new THREE.Sprite(fireMats[n % fireMats.length]);
  flame.center.set(0.5, 0.22);
  flame.renderOrder = 2;
  return flame;
}

function tickFireMats() {
  fireMats.forEach((mat, i) => setFrame(mat.map, fireFlip.meta, i * 0.27));
}

function setFrame(map, meta, offset) {
  const frame = Math.floor((state.time + offset) * (meta.fps || 16)) % meta.frames;
  map.offset.set((frame % meta.cols) / meta.cols, 1 - (Math.floor(frame / meta.cols) + 1) / meta.rows);
}

// 게이지가 이만큼 차면 [옆, 높이, 크기]에 불이 붙는다. 어느 쪽에서도 보이는 머리부터 붙고, 옆, 가지 끝 순서다.
const FLAMES = [
  { from: 4, z: 0, y: LOG_HEIGHT - 0.15, size: 2.1 },
  { from: 30, z: 0.55, y: 0.55, size: 1.5 },
  { from: 52, z: -0.55, y: 0.55, size: 1.5 },
  { from: 75, z: 0.86, y: 1.75, size: 0.9 },
  { from: 75, z: -0.86, y: 1.75, size: 0.9 },
];

function makeFxSprite(map, blending, order, depthTest, anchor) {
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map,
    transparent: true,
    depthTest,
    depthWrite: false,
    blending,
    toneMapped: false,
  }));
  if (anchor) sprite.center.set(anchor[0], anchor[1]);
  sprite.visible = false;
  sprite.renderOrder = order;
  return sprite;
}

function attachFire(group, index) {
  if (!fireFlip || !smokeFlip) return;
  group.userData.flames = FLAMES.map((spec, n) => {
    const flame = makeFlame(index + n);
    flame.position.set(-0.05, spec.y, spec.z);
    flame.visible = false;
    group.add(flame);
    return flame;
  });
  const smokes = [0, 1, 2].map((n) => {
    const sprite = makeFxSprite(smokeMaps[index * 3 + n], THREE.NormalBlending, 3, true, [0.5, 0.38]);
    sprite.material.color.set("#3a3632");
    sprite.userData.frameT = index * 0.2 + n * 0.33;
    group.add(sprite);
    return sprite;
  });
  group.userData.smokes = smokes;
}

function syncFire(p) {
  const flames = p.mesh.userData.flames;
  if (!flames) return;
  const squash = p.mesh.scale.y || 1;
  const burn = p.burn;
  const heat = Math.min(1, Math.max(0, (burn - 6) / 94));
  flames.forEach((flame, i) => {
    const spec = FLAMES[i];
    flame.visible = burn > spec.from;
    const size = spec.size * lerp(0.75, 1.35, heat) * clamp((burn - spec.from) / 8, 0.2, 1);
    flame.scale.set(size * 1.35, size, 1);
  });
  const smokes = p.mesh.userData.smokes || [];
  const smokeOn = burn < 12 ? 0 : burn < 40 ? 1 : burn < 70 ? 2 : 3;
  const rise = 2.1;
  smokes.forEach((smoke, i) => {
    smoke.visible = i < smokeOn;
    if (!smoke.visible) return;
    const cycle = ((state.time / rise) + i / smokeOn) % 1;
    const climb = lerp(1.7, 2.7, heat);
    const y = 2.35 + cycle * climb;
    const size = lerp(1.35, 2.4, cycle) * lerp(1, 1.7, heat);
    const fade = Math.min(cycle / 0.1, (1 - cycle) / 0.16, 1);
    const drift = Math.sin(state.time * 1.1 + i * 2.1) * 0.12 * cycle;
    smoke.scale.set(size * 1.9, size / squash, 1);
    smoke.material.opacity = fade;
    smoke.position.set(drift, y / squash, drift * 0.35);
    setFrame(smoke.material.map, smokeFlip.meta, smoke.userData.frameT);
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

function applyHit(att, vic, told = false) {
  if (att.hitIds[vic.id] || vic.eliminated) return;
  att.hitIds[vic.id] = true;
  // 맞은 쪽도 이쪽으로 돌진하던 중이면 서로 맞은 것으로 친다.
  const clash = mine(vic) && vic.dashLock && !vic.hitIds[att.id]
    && (att.x - vic.x) * vic.fwdX + (att.z - vic.z) * vic.fwdZ > 0;
  if (!told) send({ t: "hit", a: att.id, v: vic.id, p: att.power, x: att.fwdX, z: att.fwdZ });
  const kb = lerp(8, 18, att.power);
  vic.vx = att.fwdX * kb;
  vic.vz = att.fwdZ * kb;
  vic.vy = 1.8;
  vic.airborne = true;
  vic.wasHit = true;
  vic.steer = false;
  vic.dashLock = false;
  armBounce(vic, vic.vx, vic.vz);
  spawnCard(vic, att.power);
  punch(att.power, att.fwdX, att.fwdZ);
  // 맞는 순간 아주 짧게 멈춘다. 멀리 있는 봇끼리의 싸움으로는 멈추지 않는다.
  if (att.scheme === "mouse" || vic.scheme === "mouse") state.freeze = lerp(0.04, 0.11, att.power);
  vic.wobble = 1;
  // 게이지는 상대를 맞혀야만 줄어든다. 세게 맞힐수록 많이 준다.
  if (mine(att)) att.burn = Math.max(0, att.burn - lerp(COOL_WEAK, COOL_STRONG, att.power));
  att.smugT = 1.3;
  sound.bonk(att.power);
  burst("chip", vic.x, vic.y + 1.1, vic.z, 6 + Math.round(att.power * 10), att.fwdX * 4, att.fwdZ * 4);
  burst("dust", vic.x, vic.y + 0.3, vic.z, 8);
  // 이미 맞아서 날아가는 중이면 반동이 그 속도를 덮어쓰지 않는다.
  if (!att.recoilApplied && !att.wasHit) {
    att.recoilApplied = true;
    att.dashLock = false;
    att.vx = -att.fwdX * kb * 0.2;
    att.vz = -att.fwdZ * kb * 0.2;
    armBounce(att, att.vx, att.vz);
  }
  if (clash) applyHit(vic, att);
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

const flood = { on: false, y: 0, r: 0, over: 0, sheet: null, nextBlob: BLOB_FIRST };
const blobs = [];
const ringGeo = new THREE.RingGeometry(BLOB_RADIUS - 0.25, BLOB_RADIUS, 48).rotateX(-Math.PI / 2);
const shadeGeo = new THREE.CircleGeometry(BLOB_RADIUS - 0.25, 48).rotateX(-Math.PI / 2);
const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.5, 0.1), transparent: true, depthWrite: false });
const shadeMat = new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.45, depthWrite: false });

function rimTop() {
  const m = state.markers.find((q) => q.name === "rim_height");
  return m ? { r: m.pos_m[0], y: m.pos_m[1] } : { r: 17.3, y: 3.8 };
}

function tickFlood() {
  if (!state.lava || !flood.sheet) return;
  const c = state.lava.pos_m;
  const rim = rimTop();
  const rise = clamp((state.elapsed - FLOOD_START) / (FLOOD_FULL - FLOOD_START), 0, 1);
  flood.over = clamp((state.elapsed - FLOOD_FULL) / (FLOOD_END - FLOOD_FULL), 0, 1);
  flood.on = rise > 0;
  flood.y = lerp(c[1], rim.y, rise) + (flood.over > 0 ? 0.12 + flood.over * 0.35 : 0);
  // 화구 벽이 기울어 있어서, 차오를수록 넓어져야 틈이 안 생긴다.
  flood.r = lerp(lerp(state.lava.radius_m || 12.6, rim.r, rise) + 0.5, FLOOD_EDGE, flood.over);
  flood.sheet.visible = flood.on;
  flood.sheet.position.set(c[0], flood.y, c[2]);
  flood.sheet.scale.set(flood.r / SHEET_FLAT, 1, flood.r / SHEET_FLAT);
  lavaLight.position.y = flood.y + 3.2;
}

function removeBlob(b) {
  b.magma.removeFromParent();
  b.mark.removeFromParent();
}

function clearBlobs() {
  blobs.forEach(removeBlob);
  blobs.length = 0;
  clearFires();
  clearSplats();
}

function resetHazards() {
  clearBlobs();
  state.elapsed = 0;
  flood.nextBlob = BLOB_FIRST;
  tickFlood();
}

// 경기 중에 처음 나오는 것들을 로딩 때 한 번 그려 둔다. 처음 그리는 순간에 화면이 멈칫하기 때문이다.
function warmUp() {
  if (!state.lava || !flood.sheet || !lookOn()) return;
  const at = new THREE.Vector3(...state.lava.pos_m);
  spawnBlob(at);
  const b = blobs[blobs.length - 1];
  makeGroundFire(b);
  if (smokeMaps.length) b.magma.add(makeFxSprite(smokeMaps[0], THREE.NormalBlending, 3, true));
  for (const mat of fireMats) b.magma.add(new THREE.Sprite(mat));
  spawnCard({ x: at.x, y: at.y, z: at.z }, 0);
  const card = state.cards.pop().sprite;
  flood.sheet.visible = true;
  for (const root of [b.magma, b.mark, card]) {
    root.traverse((o) => { o.visible = true; o.frustumCulled = false; });
  }
  tickFires(1 / 60, []);
  renderLook(lookAt);
  card.removeFromParent();
  clearBlobs();
  tickFlood();
}

function inFire(p) {
  return blobs.some((b) => b.landed && Math.abs(p.y - b.to.y) < 0.8 && Math.hypot(p.x - b.to.x, p.z - b.to.z) < SPREAD);
}

// 절반은 살아 있는 장작을 노리고, 넘친 뒤에는 늘 노린다. 잠기기 전의 다리는 노리지 않는다.
function pickBlobTarget() {
  const c = state.lava.pos_m;
  const rim = rimTop();
  const over = flood.over > 0;
  const left = alive();
  for (let i = 0; i < 12; i++) {
    let x;
    let z;
    if (left.length && (over || Math.random() < 0.5)) {
      const p = left[Math.floor(Math.random() * left.length)];
      x = p.x + (Math.random() - 0.5) * 2;
      z = p.z + (Math.random() - 0.5) * 2;
    } else {
      const a = Math.random() * Math.PI * 2;
      const r = lerp(rim.r + 1, FLOOD_EDGE - 1, Math.random());
      x = c[0] + Math.cos(a) * r;
      z = c[2] + Math.sin(a) * r;
    }
    if (!over && Math.hypot(x - c[0], z - c[2]) < rim.r) continue;
    const floor = findFloor(x, z, rim.y);
    if (floor && !floor.steep && floor.y > rim.y - 0.8) return new THREE.Vector3(x, floor.y, z);
  }
  return null;
}

function spawnBlob(to) {
  const c = state.lava.pos_m;
  // 다리를 뚫고 나오지 않게, 떨어질 곳과 같은 쪽의 다리 사이 용암에서 솟는다.
  const aim = Math.atan2(to.z - c[2], to.x - c[0]);
  const open = Math.round(aim / (Math.PI / 2)) * (Math.PI / 2);
  const a = open + clamp(aim - open, -0.25, 0.25);
  const from = new THREE.Vector3(c[0] + Math.cos(a) * BLOB_FROM, Math.max(flood.y, c[1]) + 0.5, c[2] + Math.sin(a) * BLOB_FROM);
  const apex = from.clone().add(to).multiplyScalar(0.5);
  apex.y = Math.max(from.y, to.y) + BLOB_ARC;
  const magma = makeMagma();
  magma.position.copy(from);
  const mark = new THREE.Group();
  const shade = new THREE.Mesh(shadeGeo, shadeMat);
  shade.scale.setScalar(0.01);
  mark.add(new THREE.Mesh(ringGeo, ringMat), shade);
  mark.position.set(to.x, to.y + 0.12, to.z);
  scene.add(magma, mark);
  blobs.push({ from, apex, to, magma, mark, shade, fire: null, age: 0, landed: false });
  if (state.phase === "playing") sound.launch(nearness(from.x, from.z));
}

// 땅불. 절벽 너머, 바위, 용암에서는 타지 않는다. 다 넘친 뒤에 용암 위로 떨어진 불만 용암에서 탄다.
const FIRE_EDGE = [[0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]];
function makeGroundFire({ from, to }) {
  const onLava = (findFloor(to.x, to.z, to.y + 0.3) || {}).lava;
  const height = (x, z) => {
    const floor = findFloor(x, z, to.y + 0.3);
    if (!floor || Math.abs(floor.y - to.y) > 0.8 || (floor.lava && !onLava)) return null;
    return state.rocks.some((r) => r.top > floor.y + 0.2 && Math.hypot(x - r.x, z - r.z) < r.r) ? null : floor.y;
  };
  // 불은 늘러붙은 용암 위에서만 올라온다.
  const onto = onLava ? () => true : addSplat(scene, to, to.x - from.x, to.z - from.z, height);
  // 불길은 폭이 있어서, 가장자리에서 조금 안쪽까지만 탄다.
  return lightFire(to, (x, z) => (FIRE_EDGE.some(([a, b]) => height(x + a, z + b) === null) ? null : height(x, z)), onto);
}

function lavaLaunch(p, dx, dz, push = LAVA_PUSH, lift = LAVA_LIFT) {
  const m = Math.hypot(dx, dz);
  const nx = m > 0.01 ? dx / m : 1;
  const nz = m > 0.01 ? dz / m : 0;
  p.vx = nx * push;
  p.vz = nz * push;
  p.vy = lift;
  p.airborne = true;
  p.onSlope = false;
  p.wasHit = true;
  p.steer = true;
  p.dashLock = false;
  armBounce(p, p.vx, p.vz);
  if (p.scheme === "mouse") punch(0.7, nx, nz);
  p.wobble = 1;
  sound.sizzle(nearness(p.x, p.z));
  burst("spark", p.x, p.y + 0.3, p.z, 14);
  // 잇달아 닿아도 한 번만 데인다.
  if (state.time - p.lastLava >= 0.5) {
    p.lastLava = state.time;
    p.burn = Math.min(100, p.burn + LAVA_BURN);
  }
  if (p.burn >= 100) eliminate(p, "burn");
}

// 다리는 화구 중심을 지나는 X자다. 가까운 다리 가운데 줄까지의 거리
function bridgeGap(dx, dz) {
  return Math.min(Math.abs(dx - dz), Math.abs(dx + dz)) * Math.SQRT1_2;
}

// 바깥쪽으로 튕기되, 다리 밑에 끼지 않게 비켜난다.
function lavaBounce(p) {
  const dx = p.x - state.lava.pos_m[0];
  const dz = p.z - state.lava.pos_m[2];
  const out = Math.atan2(dz, dx);
  const under = p.y < rimTop().y - 0.6;
  // 다리 밑에서는 위로 튀면 머리를 박고 다시 빠진다. 다리 사이 트인 쪽으로 미끄러져 나간다.
  if (under && bridgeGap(dx, dz) < GAP_HALF) {
    const alongX = Math.abs(dx) > Math.abs(dz);
    p.slip = state.time + 0.4;
    lavaLaunch(p, alongX ? dx : 0, alongX ? 0 : dz, 12, 3);
    return;
  }
  const turn = [0, 0.6, -0.6, 1.2, -1.2].find((t) => !under || bridgeGap(dx + Math.cos(out + t) * 4, dz + Math.sin(out + t) * 4) > 2.1) || 0;
  // 깊은 곳일수록 세게 튀어, 화구 가장자리에서는 한 번에 림까지 온다.
  const deep = clamp((rimTop().y - p.y) / 4, 0, 1);
  lavaLaunch(p, Math.cos(out + turn), Math.sin(out + turn), lerp(LAVA_PUSH, 14, deep), lerp(LAVA_LIFT, 8.5, deep));
}

function landBlob(b) {
  b.landed = true;
  b.magma.visible = false;
  b.mark.visible = false;
  b.fire = makeGroundFire(b);
  sound.boom(nearness(b.to.x, b.to.z));
  burst("spark", b.to.x, b.to.y + 0.4, b.to.z, 16);
  burst("dust", b.to.x, b.to.y + 0.3, b.to.z, 8);
  for (const p of state.players) {
    if (p.eliminated || !mine(p) || (b.hit && b.hit.has(p)) || Math.abs(p.y - b.to.y) > 2.2) continue;
    const dx = p.x - b.to.x;
    const dz = p.z - b.to.z;
    if (Math.hypot(dx, dz) <= BLOB_RADIUS + RADIUS) lavaLaunch(p, dx, dz);
  }
}

// 날아가는 덩어리에 몸이 닿으면 그 자리에서 튕겨 나간다. 한 덩어리는 한 사람을 한 번만 친다.
function hitInFlight(b) {
  const m = b.magma.position;
  const goX = b.to.x - b.from.x;
  const goZ = b.to.z - b.from.z;
  const go = Math.hypot(goX, goZ) || 1;
  for (const p of state.players) {
    if (p.eliminated || !mine(p) || (b.hit && b.hit.has(p))) continue;
    const dx = p.x - m.x;
    const dz = p.z - m.z;
    if (Math.hypot(dx, dz) > IN_FLIGHT_REACH + RADIUS || Math.abs(p.y + HALF - m.y) > IN_FLIGHT_REACH + HALF) continue;
    (b.hit ||= new Set()).add(p);
    const d = Math.hypot(dx, dz) || 1;
    // 덩어리에서 멀어지는 쪽에 날아가던 방향을 섞는다.
    lavaLaunch(p, dx / d + (goX / go) * 0.7, dz / d + (goZ / go) * 0.7);
  }
}

function tickBlobs(dt) {
  if (!state.lava) return;
  if (isHost() && state.elapsed >= flood.nextBlob) {
    const to = pickBlobTarget();
    if (to) {
      spawnBlob(to);
      send({ t: "blob", x: to.x, y: to.y, z: to.z });
      flood.nextBlob = state.elapsed + lerp(BLOB_SLOW, BLOB_FAST, clamp(state.elapsed / BLOB_RAMP, 0, 1));
    }
  }
  for (let i = blobs.length - 1; i >= 0; i--) {
    const b = blobs[i];
    b.age += dt;
    if (!b.landed) {
      const t = Math.min(1, b.age / BLOB_FLIGHT);
      const u = 1 - t;
      b.magma.position.set(0, 0, 0)
        .addScaledVector(b.from, u * u)
        .addScaledVector(b.apex, 2 * u * t)
        .addScaledVector(b.to, t * t);
      const along = (k) => u * (b.apex[k] - b.from[k]) + t * (b.to[k] - b.apex[k]);
      flyMagma(b.magma, along("x"), along("y"), along("z"), b.age, dt);
      // 날아가며 불똥을 흘린다.
      if (Math.floor(b.age * 25) !== Math.floor((b.age - dt) * 25)) burst("spark", b.magma.position.x, b.magma.position.y, b.magma.position.z, 1);
      b.shade.scale.setScalar(Math.max(0.01, t));
      if (t >= 1) landBlob(b);
      else hitInFlight(b);
    }
    if (b.landed) {
      if (b.age >= BLOB_FLIGHT + FIRE_LINGER) {
        removeBlob(b);
        blobs.splice(i, 1);
        continue;
      }
      // 더 나오지 않게 하면, 떠 있던 불길은 1초 안에 저절로 사라진다.
      if (b.age > BLOB_FLIGHT + FIRE_LINGER - 0.8) b.fire.stop();
    }
  }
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

// 늘러붙은 용암에 발이 달라붙는다. BONK 돌진은 느려지지 않아서, 그것으로 빠져나올 수 있다.
function inGoo(p) {
  return !p.airborne && onHotSplat(p.x, p.y, p.z);
}

// 발을 뗄 때마다 쩍쩍 소리가 나고 용암이 튄다.
function tickGoo(p, dt) {
  p.gooT = Math.max(0, (p.gooT || 0) - dt);
  if (p.gooT > 0 || Math.hypot(p.vx, p.vz) < 0.2 || !inGoo(p)) return;
  p.gooT = 0.26;
  burst("goo", p.x, p.y + 0.25, p.z, 7);
  sound.squelch(nearness(p.x, p.z) * 0.6);
}

function moveBody(p, dt) {
  if (p.eliminated) return null;
  if (p.dashLock && !p.airborne) {
    p.vx = p.fwdX * p.dashSpeed;
    p.vz = p.fwdZ * p.dashSpeed;
  } else if ((!p.airborne || (p.steer && !p.onSlope)) && p.holding && p.bonkState === "normal") {
    const wish = WALK * clamp(p.moveScale, 0, 1) * (inGoo(p) ? STICKY : 1);
    accelTowards(p, p.aimX * wish, p.aimZ * wish, dt);
  } else if (!p.dashLock && !p.onSlope) {
    brake(p, p.airborne ? BRAKE_AIR : BRAKE, dt);
  }

  const wall = slideBody(p, p.vx * dt, p.vz * dt);
  if (wall) bounceOff(p, wall);

  if (p.airborne) {
    const y = p.y;
    const free = !blockedAt(p.x, p.z, y);
    p.vy -= GRAVITY * dt;
    p.y += p.vy * dt;
    // 다리 밑면에 머리를 박는다.
    if (p.vy > 0 && free && blockedAt(p.x, p.z, p.y)) {
      p.y = y;
      p.vy = 0;
    }
  }

  const floor = findFloor(p.x, p.z, p.y);
  // 떠오르는 중에 오르막을 만나면 땅속으로 들어가지 않고 땅을 타고 오른다.
  if (floor && p.airborne && p.vy > 0 && p.y < floor.y) p.y = floor.y;
  if (floor && floor.steep && p.vy <= 0.2 && p.y <= floor.y + 0.45 && p.y >= floor.y - 1.2) {
    const h = Math.hypot(floor.nx, floor.nz) || 1;
    const slope = Math.acos(clamp(floor.ny, 0, 1));
    const slide = GRAVITY * Math.sin(slope);
    p.vx += (floor.nx / h) * slide * dt;
    p.vz += (floor.nz / h) * slide * dt;
    p.x += (floor.nx / h) * slide * dt * dt;
    p.z += (floor.nz / h) * slide * dt * dt;
    const landed = findFloor(p.x, p.z, p.y + 0.4) || floor;
    p.y = landed.y;
    p.vy = 0;
    p.onSlope = true;
    if (!p.airborne) {
      p.airborne = true;
      p.fallFrom = p.y;
    }
  } else if (supported(p.y, floor, p.airborne, p.vy)) {
    p.onSlope = false;
    p.y = floor.y;
    p.vy = 0;
    p.airborne = false;
    p.steer = false;
    p.fallFrom = p.y;
  } else if (!p.airborne) {
    p.onSlope = false;
    p.airborne = true;
    p.vy = Math.min(p.vy, 0);
    p.fallFrom = p.y;
  } else {
    p.onSlope = false;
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
      if (a.eliminated || b.eliminated || Math.abs(a.y - b.y) > HEAD) continue;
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
      sound.bump(nearness(a.x, a.z) * clamp(rel / 10, 0.4, 1));
      a.lastPawn = b.lastPawn = state.time;
      a.dashLock = b.dashLock = false;
      armBounce(a, a.vx, a.vz);
      armBounce(b, b.vx, b.vz);
    }
  }
}

// 누른 자리가 가운데인 스틱. 그 자리에서 끈 쪽(화면 기준 위·아래·왼쪽·오른쪽)으로 걷는다.
// 장작을 손가락으로 가리지 않아도 된다.
const STICK = 60;
const STICK_DEAD = 10;
function screenAim() {
  const dx = mouse.x - mouse.ox;
  const dy = mouse.oy - mouse.y;
  const px = Math.hypot(dx, dy);
  if (px <= STICK_DEAD) return null;
  const scale = clamp((px - STICK_DEAD) / (STICK * 0.8 - STICK_DEAD), 0, 1);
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

function updateAim(p) {
  if (!p.holding || p.bonkState !== "normal") return;
  if (p.scheme === "mouse") {
    const aim = screenAim();
    if (!aim) {
      p.moveScale = 0;
      return;
    }
    p.aimX = aim.x;
    p.aimZ = aim.z;
    p.moveScale = aim.scale;
    p.yaw = Math.atan2(aim.z, aim.x);
  } else {
    const m = Math.hypot(p.aimX, p.aimZ) || 1;
    p.aimX /= m;
    p.aimZ /= m;
    p.moveScale = 1;
    p.yaw = Math.atan2(p.aimZ, p.aimX);
  }
}

function pastRim(x, z) {
  const [cx, , cz] = state.lava ? state.lava.pos_m : [0, 0, 0];
  return Math.hypot(x - cx, z - cz) > FLOOD_EDGE;
}

// 봇이 다음에 디딜 곳. 용암을 가로지르지 않고 림을 돌거나 다리를 건넌다. 좌표는 화구 중심 기준.
function botRoute(dx, dz, y, tx, tz) {
  const rim = rimTop();
  const inner = rim.r + 0.3;
  const walkR = (rim.r + FLOOD_EDGE) / 2;
  const at = (a, r) => [Math.cos(a) * r, Math.sin(a) * r];
  const arm = (a) => (Math.floor(a / (Math.PI / 2)) + 0.5) * (Math.PI / 2);
  const here = Math.atan2(dz, dx);
  const there = Math.atan2(tz, tx);
  const m = Math.hypot(dx, dz);
  const inside = Math.hypot(tx, tz) < inner;
  if (m < inner) {
    if (y < rim.y - 0.6 || bridgeGap(dx, dz) > 1.4) return at(here, walkR);
    if (m < 1.2) return inside ? [tx, tz] : at(arm(there), walkR);
    const across = Math.abs(Math.sin(arm(there) - arm(here))) > 0.5;
    if (inside) return across ? [0, 0] : [tx, tz];
    return at(arm(here), walkR);
  }
  const diff = Math.atan2(Math.sin((inside ? arm(there) : there) - here), Math.cos((inside ? arm(there) : there) - here));
  if (inside ? Math.abs(diff) < 0.2 && bridgeGap(dx, dz) < 0.7 : Math.abs(diff) < 0.4) return [tx, tz];
  return at(here + clamp(diff, -0.3, 0.3), walkR);
}

function decideBot(p) {
  const enemies = state.players.filter((o) => o !== p && !o.eliminated);
  const floor = findFloor(p.x, p.z, p.y);
  const lava = onLava(p, floor);
  const center = state.lava ? state.lava.pos_m : [0, 0, 0];
  if (!lava && p.wasFlee) cancelHold(p);
  const dx = p.x - center[0];
  const dz = p.z - center[2];
  const m = Math.hypot(dx, dz) || 1;
  // 땅불이나 곧 떨어질 자리에 있으면 림을 따라 비켜난다.
  const hot = !lava && blobs.find((b) => (b.landed || b.age > 1) && Math.hypot(p.x - b.to.x, p.z - b.to.z) < (b.landed ? SPREAD : BLOB_RADIUS) + 0.5);
  if (hot) {
    const side = (p.x - hot.to.x) * -dz + (p.z - hot.to.z) * dx >= 0 ? 1 : -1;
    p.wasFlee = true;
    p.wantX = (-dz / m) * side;
    p.wantZ = (dx / m) * side;
    p.wantHold = true;
    p.releaseNow = false;
    p.forceWalk = true;
    return;
  }
  p.wasFlee = lava;
  if (p.wasFlee) {
    // 가장자리 근처에서는 바깥으로 뛰어내리지 않고 림을 따라 돈다.
    const edge = m > 20.5;
    p.wantX = edge ? -dz / m : dx / m;
    p.wantZ = edge ? dx / m : dz / m;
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
  // 상대의 바깥쪽에 서서 용암으로 밀되, 림 끝을 넘어가지는 않는다.
  // 용암이나 화구 벽에 있는 상대는 따라 내려가지 않고 림에서 기다린다.
  const rim = rimTop();
  const sunk = am < rim.r && target.y < rim.y - 0.6;
  const standR = clamp(am + 2.2, sunk ? rim.r + 1 : 0, FLOOD_EDGE - 1);
  const standX = center[0] + (ax / am) * standR;
  const standZ = center[2] + (az / am) * standR;
  const sd = Math.hypot(standX - p.x, standZ - p.z);
  if (sd > 1.2) {
    const [wx, wz] = botRoute(dx, dz, p.y, standX - center[0], standZ - center[2]);
    const wm = Math.hypot(wx - dx, wz - dz) || 1;
    p.wantX = (wx - dx) / wm;
    p.wantZ = (wz - dz) / wm;
    p.wantHold = true;
    p.releaseNow = false;
    return;
  }
  if (sunk && best > 4) {
    cancelHold(p);
    p.wantHold = false;
    p.releaseNow = false;
    return;
  }
  const adx = target.x - p.x;
  const adz = target.z - p.z;
  const adm = Math.hypot(adx, adz) || 1;
  p.wantX = adx / adm;
  p.wantZ = adz / adm;
  p.wantHold = true;
  p.releaseNow = p.holding && p.holdTime >= (best < 1.7 ? 0.35 : 0.75);
}

function updateBot(p) {
  if (p.scheme !== "bot" || p.eliminated) return;
  if (p.forceWalk) {
    p.aimX = p.wantX;
    p.aimZ = p.wantZ;
    if (!p.holding && canBonk(p)) startHold(p);
    return;
  }
  // 늘러붙은 용암에 붙잡히면 돌진해서 빠져나온다.
  if (p.holding && (p.releaseNow || (p.holdTime > 0.5 && inGoo(p)))) {
    p.aimX = p.wantX;
    p.aimZ = p.wantZ;
    p.yaw = Math.atan2(p.aimZ, p.aimX);
    // 빗나가면 낭떠러지로 나갈 방향이면 돌진하지 않는다.
    const x = p.x + p.aimX * 2.8;
    const z = p.z + p.aimZ * 2.8;
    const ahead = findFloor(x, z, p.y);
    if (ahead && ahead.y > p.y - 3 && !pastRim(x, z)) releaseBonk(p);
    else cancelHold(p);
    return;
  }
  if (p.wantHold && !p.holding && canBonk(p)) startHold(p);
  if (p.holding) {
    p.aimX = p.wantX;
    p.aimZ = p.wantZ;
  }
}

// 빠를수록 잘게 나눠 움직인다. 한 번에 20cm를 넘지 않아야 벽과 상대를 건너뛰지 않는다.
function movePlayers(dt) {
  for (const p of alive()) {
    if (mine(p)) continue;
    const was = p.bonkState;
    sampleState(p, state.time);
    p.floor = findFloor(p.x, p.z, p.y);
    if (p.bonkState === "bonking" && was !== "bonking") sound.dash(nearness(p.x, p.z) * (0.4 + p.power * 0.6));
  }
  let fast = 0;
  for (const p of alive()) fast = Math.max(fast, Math.hypot(p.vx, p.vz), Math.abs(p.vy), p.dashLock ? p.dashSpeed : 0);
  const n = clamp(Math.ceil((fast * dt) / 0.2), 1, 8);
  for (let k = 0; k < n; k++) {
    for (const p of state.players) {
      if (!p.eliminated && mine(p)) p.floor = moveBody(p, dt / n);
    }
    separate();
    for (const p of state.players) {
      if (p.bonkState !== "bonking" || p.eliminated || !mine(p)) continue;
      for (const o of state.players) {
        if (o !== p && !o.eliminated && overlapHit(p, o)) applyHit(p, o);
      }
    }
  }
}

function step(dt) {
  tickFlood();
  for (const p of state.players) {
    if (p.eliminated || !mine(p)) continue;
    if (p.scheme === "gone") {
      eliminate(p, "left");
      continue;
    }
    // 움직일 수 없을 때 누른 마우스도, 움직일 수 있게 되면 바로 듣는다.
    if (p.scheme === "mouse" && mouse.down) startHold(p);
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
  movePlayers(dt);
  for (const p of state.players) if (mine(p)) finishDash(p, dt);
  tickBlobs(dt);
  for (const p of alive()) tickGoo(p, dt);
  for (const p of state.players) {
    if (p.eliminated || !mine(p)) continue;
    const floor = p.floor;
    // 용암을 밟으면 림 쪽으로 튕긴다.
    if (!p.airborne && onLava(p, floor)) {
      lavaBounce(p);
      if (p.eliminated) continue;
    }
    p.burn = clamp(p.burn + burnRate(p, floor) * dt, 0, 100);
    if (p.burn >= 100) eliminate(p, "burn");
  }
  checkWin();
  if (state.phase === "playing") state.elapsed += dt;
}

// 까맣게 타며 떨다가, 옆으로 넘어가 바닥에 부딪히면 숯 조각으로 부서진다.
const CHAR_SHAKE = 0.5;
const CHAR_END = 1.05;
const fallAxis = new THREE.Vector3();
function syncChar(p, before, dt) {
  const t = p.deathT;
  // 카메라가 보는 방향을 축으로 돌려야 화면에서 넘어지는 것이 보인다.
  camera.getWorldDirection(fallAxis).setY(0).normalize();
  const fall = clamp((t - CHAR_SHAKE) / (CHAR_END - CHAR_SHAKE), 0, 1) ** 2;
  const drop = p.y - 4.9 * t * t;
  const y = p.floor ? Math.max(Math.min(p.floor.y, p.y), drop) : drop;
  p.mesh.visible = t < CHAR_END;
  if (p.mesh.visible) {
    for (const mat of p.mesh.userData.mats || []) {
      mat.color.multiplyScalar(Math.exp(-3 * dt));
      mat.emissiveIntensity *= Math.exp(-3 * dt);
    }
    for (const smoke of p.mesh.userData.smokes || []) smoke.visible = false;
    const shake = fall > 0 ? 0 : Math.sin(t * 70) * 0.05;
    // 누우면 몸통 두께만큼 들어서 땅에 파묻히지 않게 한다.
    p.mesh.position.set(p.x + shake, y + fall * 0.5, p.z - shake);
    p.mesh.rotation.set(0, Math.PI - p.yaw, 0);
    p.mesh.rotateOnWorldAxis(fallAxis, fall * (Math.PI / 2));
    p.mesh.scale.setScalar(1);
  } else if (before < CHAR_END) {
    for (const along of [0.3, 1, 1.7]) {
      const x = p.x - fallAxis.z * along;
      const z = p.z + fallAxis.x * along;
      burst("coal", x, y + 0.4, z, 9);
      burst("spark", x, y + 0.4, z, 4);
      burst("dust", x, y + 0.2, z, 4);
    }
    sound.crumble(nearness(p.x, p.z));
  }
}

// 탄 장작은 숯이 되어 부서지고, 떨어진 장작은 돌면서 작아진다.
function syncDeath(p, dt) {
  const before = p.deathT;
  p.deathT += dt;
  if (p.reason === "burn") {
    syncChar(p, before, dt);
    return;
  }
  const t = p.deathT / 1.1;
  p.mesh.visible = t < 1;
  if (p.mesh.visible) {
    p.mesh.position.y -= (6 + t * 12) * dt;
    p.mesh.rotation.y += 11 * dt;
    p.mesh.scale.setScalar(Math.max(0.02, 1 - t));
  }
}

function faceFor(p, power) {
  if (state.phase === "roundover") return "happy";
  if (p.wasHit && p.airborne) return "ouch";
  if (p.smugT > 0) return "happy";
  if (p.burn > 35) return "panic";
  if (p.bonkState === "bonking" || power > 0.4) return "angry";
  return "normal";
}

function syncMesh(p, dt) {
  syncRing(p);
  if (p.eliminated) {
    syncDeath(p, dt);
    return;
  }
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
  p.wobble = Math.max(0, p.wobble - dt * 1.8);
  p.smugT = Math.max(0, p.smugT - dt);
  const power = p.holding ? bonkPower(p.holdTime) : p.bonkState === "charging" ? p.power : 0;
  // 힘을 모으면 웅크리고, 돌진하면 늘어나고, 맞으면 출렁인다.
  const squash = (p.bonkState === "charging" ? 0.76 : p.bonkState === "bonking" ? 1.14 : 1 - power * 0.12)
    * (1 + Math.sin(p.wobble * 20) * 0.2 * p.wobble);
  const wide = 1 / Math.sqrt(squash);
  p.mesh.scale.set(wide, squash, wide);
  const lean = p.bonkState === "bonking" ? 0.45 : p.bonkState === "charging" ? -0.25 : p.wasHit && p.airborne ? -0.4 : 0;
  p.mesh.rotation.z += (lean - p.mesh.rotation.z) * (1 - Math.exp(-25 * dt));
  if (state.phase === "roundover") p.mesh.position.y += Math.abs(Math.sin(state.time * 6)) * 0.45;
  setFace(ud.face, faceFor(p, power), dt);
  syncFire(p);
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

function mugSvg(color, mood) {
  const eye = (x) => mood === "out"
    ? `<path d="M${x - 4} 24l8 8m0-8l-8 8" stroke="#1a0d08" stroke-width="3"/>`
    : `<circle cx="${x}" cy="28" r="${mood === "panic" ? 7 : 5.5}" fill="#fff" stroke="#1a0d08" stroke-width="1.5"/><circle cx="${x}" cy="28" r="2.6" fill="#1a0d08"/>`;
  const mouth = mood === "panic" ? `<ellipse cx="30" cy="43" rx="5" ry="4" fill="#5a1c10"/>` : `<path d="M24 44q6-5 12 0" fill="none" stroke="#5a1c10" stroke-width="2.5"/>`;
  return `<svg viewBox="0 0 60 60"><rect x="8" y="5" width="44" height="50" rx="8" fill="#6b3d1e" stroke="#1a0d08" stroke-width="3"/>`
    + `<rect x="15" y="10" width="30" height="43" rx="5" fill="#d99a5b"/><rect x="5" y="10" width="50" height="9" rx="3" fill="${color}" stroke="#1a0d08" stroke-width="2.5"/>`
    + `${eye(22)}${eye(38)}${mouth}</svg>`;
}

// 화면 밖에 있는 상대를 가장자리 화살표로 알린다.
function drawMarks() {
  const marks = document.getElementById("marks");
  if (marks.children.length !== state.players.length) {
    marks.innerHTML = state.players.map((p) => `<span style="--c:${p.color}"></span>`).join("");
  }
  state.players.forEach((p, i) => {
    const el = marks.children[i];
    tmp.set(p.x, p.y + 1, p.z).applyMatrix4(camera.matrixWorldInverse);
    const behind = tmp.z > 0;
    tmp.applyMatrix4(camera.projectionMatrix);
    let x = behind ? -tmp.x : tmp.x;
    let y = behind ? -tmp.y : tmp.y;
    const far = Math.max(Math.abs(x), Math.abs(y));
    const show = !p.eliminated && state.phase !== "roundover" && (behind || far > 1);
    el.style.display = show ? "block" : "none";
    if (!show) return;
    x *= 0.93 / far;
    y *= 0.9 / far;
    el.style.left = `${(x + 1) * 50}%`;
    el.style.top = `${(1 - y) * 50}%`;
    el.style.transform = `translate(-50%, -50%) rotate(${Math.atan2(-y * window.innerHeight, x * window.innerWidth)}rad)`;
  });
}

function drawHud() {
  const count = document.getElementById("count");
  const bars = document.getElementById("bars");
  if (!count) return;
  const now = state.phase === "countdown" ? String(Math.max(1, Math.ceil(state.countdown))) : "";
  if (count.textContent !== now) {
    count.textContent = now;
    if (now) sound.tick();
    else if (state.phase === "playing") sound.go();
  }
  const banner = document.getElementById("banner");
  const spill = state.phase === "playing" && flood.over > 0 && state.elapsed < FLOOD_FULL + 2.4;
  if (spill !== banner.classList.contains("on")) {
    banner.classList.toggle("on", spill);
    if (spill) sound.flood();
  }
  const seen = state.phase === "playing" && viewed();
  const hot = !!seen && seen.scheme === "mouse" && !seen.eliminated && seen.burn >= SPREAD_FROM;
  const tip = hot ? "불이 번집니다! BONK를 맞히거나 벽에 부딪혀 끄세요"
    : seen && seen.scheme !== "mouse" ? `${seen.name} 보는 중 · 클릭하면 다음 장작` : "";
  const watch = document.getElementById("watch");
  if (watch.textContent !== tip) watch.textContent = tip;
  watch.classList.toggle("hot", hot);
  if (bars.children.length !== state.players.length) {
    bars.innerHTML = state.players
      .map((p) => `<div class="bar" style="--c:${p.color}"><span class="mug"></span><b>${p.name}</b><u><i></i></u></div>`)
      .join("");
  }
  state.players.forEach((p, i) => {
    const bar = bars.children[i];
    const mood = p.eliminated ? "out" : p.burn > 35 ? "panic" : "normal";
    if (bar.dataset.mood !== mood) {
      bar.dataset.mood = mood;
      bar.querySelector(".mug").innerHTML = mugSvg(p.color, mood);
    }
    bar.querySelector("i").style.width = `${p.eliminated ? 0 : p.burn}%`;
  });
  drawMarks();
  if (state.phase === "roundover" && !dying() && !overlay.querySelector(".panel")) {
    const winner = state.players.find((p) => p.id === state.winnerId);
    if (winner) sound.win();
    const title = winner ? `${winner.name} 승` : "무승부";
    const sub = winner ? "마지막 장작입니다." : "모두 쓰러졌습니다.";
    const lines = state.players
      .map((p) => `${p.name} · ${p.eliminated ? { fell: "떨어짐", burn: "불에 탐", left: "나감" }[p.reason] : "남음"}`)
      .join(" &nbsp; ");
    show(
      `${hudShell()}<div class="panel result"><h1 class="end-title">${title}</h1><p class="sub">${sub}</p><p class="help">${lines}</p><div class="actions"><button class="primary" id="back" type="button">${state.online ? "대기실로" : "메뉴로"}</button></div></div>`,
      true
    );
    document.getElementById("back").onclick = () => (state.online ? goOnline() : openMenu());
    drawHud();
  }
}

function openLobby(problem = "") {
  state.phase = "lobby";
  resetHazards();
  show(
    `${hudShell()}<div class="panel menu">
      <p class="kicker">온라인 대전</p>
      <h1>BONKFIRE</h1>
      <p class="sub" id="lobby">${problem}</p>
      ${problem ? "" : `<dl class="how">
        <dt>내 이름</dt><dd><input id="name" maxlength="8" placeholder="여기에 적으세요" autocomplete="off" spellcheck="false" aria-label="내 이름"></dd>
        <dt>빈자리</dt><dd><label><input id="bots" type="checkbox"> 봇으로 채우기</label></dd>
        <dt>참가자</dt><dd id="who"></dd>
      </dl>`}
      <div class="actions">
        ${problem ? `<button class="primary" id="retry" type="button">다시 연결</button>` : `<button class="primary" id="go" type="button">시작</button>`}
        <button id="back" type="button">메뉴로</button>
      </div>
    </div>`,
    true
  );
  document.getElementById("back").onclick = () => openMenu();
  if (problem) {
    document.getElementById("retry").onclick = () => goOnline();
    return;
  }
  const name = document.getElementById("name");
  name.value = localStorage.getItem("bonkfire-name") || "";
  name.oninput = () => {
    localStorage.setItem("bonkfire-name", name.value);
    sendName();
  };
  document.getElementById("bots").onchange = (e) => send({ t: "bots", on: e.target.checked });
  document.getElementById("go").onclick = () => send({ t: "start" });
  drawLobby();
}

function sendName() {
  send({ t: "me", name: localStorage.getItem("bonkfire-name") || "" });
}

// 이름을 적는 중에 다른 사람이 들어와도 입력칸이 지워지지 않게, 바뀐 글자만 고친다.
function drawLobby() {
  const count = net.ids.length;
  document.getElementById("lobby").textContent = !net.id ? "서버에 연결하는 중입니다."
    : net.playing ? "경기 중입니다. 끝나면 함께 할 수 있습니다."
    : count < 2 ? "한 명 더 들어오면 시작할 수 있습니다."
    : `${count}명이 모였습니다.`;
  document.getElementById("who").textContent = net.ids.map((id, i) => seatName(id, i)).join(", ");
  const bots = document.getElementById("bots");
  bots.checked = net.bots;
  bots.disabled = !net.id || net.playing;
  document.getElementById("go").disabled = count < 2 || net.playing;
}

function seatName(id, i) {
  const name = net.names[net.ids.indexOf(id)];
  if (id === net.id) return name ? `${name} (나)` : "나";
  return name || `상대 ${i + 1}`;
}

function goOnline() {
  connect(onNet, (full) => openLobby(full ? "방이 가득 찼습니다(최대 4명)." : "서버에 연결하지 못했습니다."));
  openLobby();
}

function onNet(msg) {
  const playing = state.phase === "playing";
  if (msg.t === "hello") sendName();
  else if (msg.t === "room" && state.phase === "lobby") drawLobby();
  else if (msg.t === "start") startMatch("online", msg.ids);
  else if (!net.match) return;
  else if (msg.t === "s") {
    receiveState(state.players, msg.p);
    // 시작과 용암 시간은 방장에게 맞춘다.
    if (msg.e > 0 && state.phase === "countdown") state.countdown = 0;
    if (msg.e > 0 && playing && Math.abs(msg.e - state.elapsed) > 0.3) state.elapsed = msg.e;
  } else if (msg.t === "hit" && playing) {
    const att = state.players[msg.a];
    Object.assign(att, { power: msg.p, fwdX: msg.x, fwdZ: msg.z, hitIds: {} });
    applyHit(att, state.players[msg.v], true);
  } else if (msg.t === "blob" && playing) spawnBlob(new THREE.Vector3(msg.x, msg.y, msg.z));
  else if (msg.t === "out") eliminate(state.players[msg.id], msg.r, true);
  else if (msg.t === "over") endRound(state.players[msg.w] || null, msg.r);
  else if (msg.t === "left") {
    if (msg.id === net.id) {
      net.match = false;
      openLobby();
    }
    // 나간 사람의 장작은 봇이 이어받는다. 봇을 뺀 경기에서는 탈락한다.
    for (const p of state.players) if (p.owner === msg.id) Object.assign(p, { owner: 0, scheme: net.bots ? "bot" : "gone" });
  }
}

function openMenu() {
  leave();
  state.phase = "menu";
  resetHazards();
  show(
    `${hudShell()}<div class="panel menu">
      <p class="kicker">화산 위의 장작</p>
      <h1>BONKFIRE</h1>
      <p class="sub">상대를 용암에 넣거나, 림 밖으로 밀어 내세요.</p>
      <div class="actions">
        <button class="primary" type="button" data-kind="bots1">봇 1명과 시작</button>
        <button type="button" data-kind="bots3">봇 3명</button>
        <button type="button" id="online">온라인 대전</button>
        <button type="button" id="guide">게임 방법</button>
      </div>
      <dl class="how">
        <dt>누른 채 끌기</dt><dd>누른 자리에서 끈 쪽으로 걷기</dd>
        <dt>마우스 떼기</dt><dd>BONK! 길게 누르면 강타</dd>
        <dt>F / M</dt><dd>전체 화면 / 소리 끄기</dd>
      </dl>
    </div>`,
    true
  );
  overlay.querySelectorAll("button[data-kind]").forEach((btn) => {
    btn.onclick = () => startMatch(btn.dataset.kind);
  });
  document.getElementById("online").onclick = () => goOnline();
  document.getElementById("guide").onclick = () => openGuide();
}

function openGuide() {
  show(
    `${hudShell()}<div class="panel guide">
      <h1 class="end-title">게임 방법</h1>
      <p class="sub">마지막까지 남은 장작이 이깁니다.</p>
      <div class="cards">${guideCards(FLOOD_FULL)}</div>
      <div class="actions"><button class="primary" id="back" type="button">메뉴로</button></div>
    </div>`,
    true
  );
  document.getElementById("back").onclick = () => openMenu();
}

// ids는 온라인 참가자 번호다. 모두 같은 순서로 앉아야 자리와 색이 맞는다.
function startMatch(kind, ids = [0]) {
  net.match = state.online = kind === "online";
  const count = kind === "bots1" ? 2 : net.match && !net.bots ? ids.length : 4;
  for (const p of state.players) {
    p.mesh.removeFromParent();
    p.ring.removeFromParent();
  }
  state.players = [];
  state.watch = -1;
  state.freeze = 0;
  const spots = spawns();
  for (let i = 0; i < count; i++) {
    const human = i < ids.length;
    const me = human && ids[i] === net.id;
    const name = human ? seatName(ids[i], i) : `봇 ${i + 1 - ids.length}`;
    const p = makePlayer(i, me ? "mouse" : human ? "net" : "bot", name, spots[i % spots.length]);
    if (human) p.owner = ids[i];
    state.players.push(p);
  }
  state.cards.forEach((c) => c.sprite.removeFromParent());
  state.cards = [];
  state.winnerId = -1;
  state.endReason = "";
  state.countdown = 3;
  resetHazards();
  state.phase = "countdown";
  placeAll();
  show(hudShell(), false);
}

function loop(now) {
  if (!loop.last) loop.last = now;
  let dt = (now - loop.last) / 1000;
  loop.last = now;
  tuneResolution(dt * 1000);
  dt = Math.min(0.05, dt);
  state.time += dt;
  if (state.phase === "countdown") {
    state.countdown -= dt;
    if (state.countdown <= 0) {
      placeAll();
      state.elapsed = 0;
      state.phase = "playing";
    }
  } else if (state.phase === "playing") {
    if (state.freeze > 0) state.freeze -= dt;
    else step(dt);
  }
  sendState(state.players, state.phase === "playing" ? state.elapsed : 0, state.time);
  for (const p of state.players) syncMesh(p, dt);
  tickParticles(dt);
  tickFireMats();
  tickFires(dt, state.players);
  tickSplats(dt);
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
  drawStick();
  updateCamera(Math.max(dt, 0.001));
  if (state.phase === "countdown" || state.phase === "playing" || state.phase === "roundover") drawHud();
  if (lookOn()) renderLook(lookAt);
  else renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

window.render_game_to_text = () =>
  JSON.stringify({
    coordinate: "glTF meters, +x east, +y up, -z north",
    mode: state.phase,
    map: state.bundle && state.bundle.name,
    elapsed: Math.round(state.elapsed * 10) / 10,
    lava: { y: Math.round(flood.y * 100) / 100, r: Math.round(flood.r * 100) / 100, over: flood.over },
    blobs: blobs.map((b) => ({ x: b.to.x, y: b.to.y, z: b.to.z, landed: b.landed })),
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
  if (lookOn()) renderLook(lookAt);
  else renderer.render(scene, camera);
};

window.addEventListener("pointerdown", wakeSound);
canvas.addEventListener("pointerdown", (e) => {
  // 두 번째 손가락은 무시한다.
  if (e.button !== 0 || mouse.down) return;
  mouse.x = mouse.ox = e.clientX;
  mouse.y = mouse.oy = e.clientY;
  mouse.down = true;
  mouse.id = e.pointerId;
  canvas.setPointerCapture(e.pointerId);
  if (state.phase !== "playing" && state.phase !== "countdown") return;
  const p = state.players.find((q) => q.scheme === "mouse");
  if (p && p.eliminated) watchNext();
  else if (p) startHold(p);
});
canvas.addEventListener("pointermove", (e) => {
  if (mouse.down && e.pointerId !== mouse.id) return;
  mouse.x = e.clientX;
  mouse.y = e.clientY;
});
canvas.addEventListener("pointerup", (e) => {
  if (e.button !== 0 || !mouse.down || e.pointerId !== mouse.id) return;
  mouse.down = false;
  const p = state.players.find((q) => q.scheme === "mouse");
  if (p && p.holding) releaseBonk(p);
});
// 알림 등으로 손가락이 끊기면 돌진하지 않고 멈춘다.
canvas.addEventListener("pointercancel", (e) => {
  if (!mouse.down || e.pointerId !== mouse.id) return;
  mouse.down = false;
  const p = state.players.find((q) => q.scheme === "mouse");
  if (p) cancelHold(p);
});
window.addEventListener("keydown", (e) => {
  // 이름을 적는 동안에는 F, M이 글자다.
  if (e.repeat || e.target.id === "name") return;
  wakeSound();
  if (e.code === "KeyM") toggleMute();
  if (e.code === "KeyF") {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  }
  if (e.code === "Escape" && !document.fullscreenElement && state.phase !== "menu" && state.phase !== "boot") openMenu();
  if (state.phase === "menu") {
    if (e.code === "Digit1") startMatch("bots1");
    if (e.code === "Digit2") startMatch("bots3");
  }
});
window.addEventListener("resize", resize);
resize();
requestAnimationFrame(loop);
loadMap().then(async (ok) => {
  if (!ok) return;
  if (bootStatus) bootStatus.textContent = "통나무와 BONK 그림을 확인합니다.";
  setupParticles(scene);
  await loadLog();
  await loadBonkTex();
  await loadFire();
  await setupGroundFire(scene, camera, SPREAD);
  warmUp();
  openMenu();
});
