// 화산에서 날아오는 용암 덩어리와, 떨어져 땅에 늘러붙은 용암
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

// 식은 껍질 사이로 뜨거운 속이 비친다. uHeat가 1이면 거의 녹아 있고, 0이면 다 식었다.
const lavaMat = new THREE.ShaderMaterial({
  fog: true,
  uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uHeat: { value: 1 }, uSeed: { value: 0 } }]),
  vertexShader: /* glsl */ `
    attribute float rim;
    varying vec3 vP, vN;
    varying float vRim;
    #include <fog_pars_vertex>
    void main() {
      // 작은 방울도 큰 덩어리와 무늬 크기가 같게 한다.
      vP = position * length(modelMatrix[0].xyz);
      vRim = rim;
      vN = normalize(mat3(modelMatrix) * normal);
      vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mvPosition;
      #include <fog_vertex>
    }`,
  fragmentShader: /* glsl */ `
    uniform float uHeat, uSeed;
    varying vec3 vP, vN;
    varying float vRim;
    #include <fog_pars_fragment>
    float h31(vec3 p) { p = fract(p * vec3(0.1031, 0.103, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
    float vn(vec3 p) {
      vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
      vec2 e = vec2(0.0, 1.0);
      return mix(
        mix(mix(h31(i), h31(i + e.yxx), u.x), mix(h31(i + e.xyx), h31(i + e.yyx), u.x), u.y),
        mix(mix(h31(i + e.xxy), h31(i + e.yxy), u.x), mix(h31(i + e.xyy), h31(i + e.yyy), u.x), u.y), u.z);
    }
    void main() {
      vec3 p = vP * 1.5 + uSeed + 40.0;
      vec3 q = p + 1.3 * vec3(vn(p + 3.1), vn(p + 17.7), vn(p + 31.3));
      // 갈라진 틈: 1에 가까울수록 틈 한가운데다.
      float vein = 1.0 - min(abs(vn(q * 1.5) - 0.5) * 2.4, abs(vn(q * 3.4 + 9.0) - 0.5) * 3.2 + 0.12);
      float grain = vn(p * 7.0) * 0.6 + vn(p * 15.0) * 0.4;
      // 얇은 가장자리부터 식는다.
      float heat = clamp(uHeat * 1.1 - vRim * vRim * 0.45, 0.0, 1.0);
      float edge = mix(1.02, 0.3, heat);
      float t = smoothstep(edge, edge + 0.45, vein) * (0.8 + 0.2 * grain) * smoothstep(0.0, 0.15, heat);
      float light = 0.45 + 0.9 * max(dot(normalize(vN), normalize(vec3(-0.6, 0.6, 0.3))), 0.0);
      // 식은 뒤에도 갈라진 금은 남는다.
      vec3 crust = mix(vec3(0.008, 0.004, 0.003), vec3(0.075, 0.036, 0.024), grain * grain * 1.6) * light;
      crust *= 1.0 - 0.75 * smoothstep(0.78, 0.98, vein);
      crust += vec3(0.3, 0.025, 0.004) * heat * heat;
      vec3 hot = mix(vec3(0.55, 0.06, 0.01), vec3(1.9, 0.5, 0.05), smoothstep(0.15, 0.6, t));
      hot = mix(hot, vec3(2.6, 1.3, 0.35), smoothstep(0.7, 1.0, t));
      gl_FragColor = vec4(mix(crust, hot, smoothstep(0.03, 0.35, t)), 1.0);
      #include <fog_fragment>
    }`,
});

// 날아가는 동안에는 겉이 조금 식어 껍질이 보인다.
const flyMat = lavaMat.clone();
flyMat.uniforms.uHeat.value = 0.61;

// 울퉁불퉁한 덩어리 몇 벌. 물결 몇 개를 겹쳐 공을 일그러뜨린다.
const lumps = [1, 2, 3].map((seed) => {
  const ball = new THREE.IcosahedronGeometry(1, 7);
  ball.deleteAttribute("uv");
  ball.deleteAttribute("normal");
  const geo = mergeVertices(ball, 1e-3);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    const big = Math.sin(v.x * 2.3 + seed * 1.7) * Math.sin(v.y * 2.1 + seed * 2.9) + Math.sin(v.z * 2.6 + seed * 4.1 + v.x);
    const small = Math.sin(v.x * 6.1 + seed) * Math.sin(v.y * 5.3 + seed * 3) * Math.sin(v.z * 5.9 + seed * 5);
    v.multiplyScalar(1 + 0.2 * big + 0.2 * small);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.setAttribute("rim", new THREE.BufferAttribute(new Float32Array(pos.count), 1));
  geo.computeVertexNormals();
  return geo;
});

const UP = new THREE.Vector3(0, 1, 0);
const dir = new THREE.Vector3();

// 큰 덩어리 하나와 뒤따르는 방울들. 위쪽(+y)이 날아가는 방향이다.
export function makeMagma() {
  const group = new THREE.Group();
  const add = (size, x, y, z, stretch) => {
    const skin = new THREE.Group();
    skin.position.set(x, y, z);
    skin.scale.set(size, size * stretch, size);
    const body = new THREE.Mesh(lumps[Math.floor(Math.random() * lumps.length)], flyMat);
    body.rotation.set(Math.random() * 6, Math.random() * 6, 0);
    body.castShadow = true;
    skin.add(body);
    group.add(skin);
  };
  add(1.1, 0, 0, 0, 1.2);
  for (let i = 0; i < 6; i++) {
    const a = Math.random() * 6.3;
    const off = 0.2 + Math.random() * 0.6;
    add(0.34 - i * 0.04, Math.cos(a) * off, -1.3 - i * 0.42, Math.sin(a) * off, 1.5);
  }
  return group;
}

// 녹은 덩어리답게 늘어났다 줄었다 하며 천천히 구른다.
export function flyMagma(group, vx, vy, vz, age, dt) {
  group.quaternion.setFromUnitVectors(UP, dir.set(vx, vy, vz).normalize());
  group.children.forEach((skin, i) => {
    if (!skin.children.length) return;
    skin.children[0].rotation.x += (1.6 + i * 0.5) * dt;
    if (i === 0) {
      const s = 1 + 0.09 * Math.sin(age * 11);
      skin.scale.set(1.1 / Math.sqrt(s), 1.1 * 1.2 * s, 1.1 / Math.sqrt(s));
    }
  });
}

// ---------- 땅에 늘러붙은 용암 ----------
const COOL = 8.7;// 다 식는 데 걸리는 시간(초)
const STAY = 14; // 식은 덩어리가 남아 있는 시간
const DARK = 0.35; // 열이 이보다 낮으면 검게 보인다.
const THICK = 0.3;
export const SPREAD = 1.75; // 퍼지는 크기(m)
let splats = [];

const heatAt = (age) => Math.max(0, 1 - (age / COOL) ** 2);

// 아직 빨갛게 달아 있는 용암을 밟고 있는지
export function onHotSplat(x, y, z) {
  return splats.some((s) => {
    const dx = x - s.mesh.position.x;
    const dz = z - s.mesh.position.z;
    return heatAt(s.age) > DARK && Math.abs(y - s.y) < 0.8 && Math.hypot(dx, dz) < SPREAD * s.outline(Math.atan2(dz, dx));
  });
}

// 가운데가 도톰하고 가장자리가 얇은 웅덩이 하나. 땅이 끝나는 곳에서 멈춘다.
function puddle(out, cx, cz, radius, thick, segs, rings, outline, height) {
  const middle = height(cx, cz);
  if (middle === null) return;
  const first = out.pos.length / 3;
  const phase = Math.random() * 6;
  out.pos.push(cx, middle + thick, cz);
  out.rim.push(0);
  for (let s = 0; s < segs; s++) {
    const a = (s / segs) * Math.PI * 2;
    let last = [cx, middle, cz];
    let open = true;
    for (let r = 1; r <= rings; r++) {
      const k = r / rings;
      const far = radius * outline(a) * k;
      const x = cx + Math.cos(a) * far;
      const z = cz + Math.sin(a) * far;
      const y = open ? height(x, z) : null;
      if (y === null) open = false;
      else last = [x, y, z];
      const bump = 1 + 0.35 * Math.sin(last[0] * 4.2 + phase) * Math.sin(last[2] * 3.7 + phase * 2);
      const up = k === 1 || !open ? -0.04 : thick * Math.sqrt(1 - k ** 3) * bump;
      out.pos.push(last[0], last[1] + up, last[2]);
      out.rim.push(k);
      const here = first + 1 + s * rings + r - 1;
      const next = first + 1 + ((s + 1) % segs) * rings + r - 1;
      if (r === 1) out.index.push(first, next, here);
      else out.index.push(here - 1, next - 1, here, next - 1, next, here);
    }
  }
}

// at: 떨어진 곳, goX·goZ: 날아온 방향, height: (x, z)의 땅 높이. 붙을 수 없는 곳은 null
// 어떤 자리가 용암 위인지 알려 주는 함수를 돌려준다.
export function addSplat(scene, at, goX, goZ, height) {
  const out = { pos: [], rim: [], index: [] };
  const from = Math.atan2(goZ, goX);
  const [p1, p2, p3] = [0, 0, 0].map(() => Math.random() * 6.3);
  // 날아온 방향으로 조금 길게, 들쭉날쭉하게 퍼진다.
  const outline = (a) => 1 + 0.2 * Math.cos(a - from) + 0.13 * Math.sin(a * 3 + p1) + 0.11 * Math.sin(a * 5 + p2) + 0.07 * Math.sin(a * 9 + p3);
  const ground = (x, z) => {
    const y = height(at.x + x, at.z + z);
    return y === null ? null : y - at.y;
  };
  puddle(out, 0, 0, SPREAD, THICK, 48, 9, outline, ground);
  for (let i = 0; i < 8; i++) {
    const a = from + (Math.random() - 0.5) * (i < 5 ? 2.4 : 6.3);
    const far = SPREAD + 0.35 + Math.random() * 0.8;
    const size = 0.1 + Math.random() * 0.22;
    // 튄 방향으로 길쭉하고 납작하다.
    const drop = (b) => 1 + 0.5 * Math.abs(Math.cos(b - a)) + 0.2 * Math.sin(b * 3 + i);
    puddle(out, Math.cos(a) * far, Math.sin(a) * far, size, size * 0.22, 12, 3, drop, ground);
  }
  // 불길은 폭이 있어서 가장자리보다 조금 안쪽까지만 친다.
  const onto = (x, z) => Math.hypot(x - at.x, z - at.z) < SPREAD * outline(Math.atan2(z - at.z, x - at.x)) * 0.85;
  if (!out.pos.length) return onto;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(out.pos, 3));
  geo.setAttribute("rim", new THREE.Float32BufferAttribute(out.rim, 1));
  geo.setIndex(out.index);
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, lavaMat.clone());
  mesh.material.uniforms.uSeed.value = Math.random() * 50;
  mesh.position.copy(at);
  scene.add(mesh);
  splats.push({ mesh, outline, y: at.y, age: 0 });
  return onto;
}

function removeSplat(s) {
  s.mesh.removeFromParent();
  s.mesh.geometry.dispose();
  s.mesh.material.dispose();
}

export function clearSplats() {
  splats.forEach(removeSplat);
  splats = [];
}

export function tickSplats(dt) {
  splats = splats.filter((s) => {
    s.age += dt;
    if (s.age > STAY) {
      removeSplat(s);
      return false;
    }
    // 철퍽 퍼지고, 식고, 마지막에는 땅으로 스며든다.
    const spread = 1 - Math.exp(-s.age * 16);
    s.mesh.scale.set(0.4 + 0.6 * spread, 1 + 1.2 * (1 - spread), 0.4 + 0.6 * spread);
    s.mesh.material.uniforms.uHeat.value = heatAt(s.age);
    s.mesh.position.y = s.y - Math.max(0, s.age - STAY + 1.5) * THICK;
    return true;
  });
}
