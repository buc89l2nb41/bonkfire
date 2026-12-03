// 인게임 화산 고품질. MapSmith volcanic 스타일과 같은 값이다.
// 굽기 파일에는 색만 있으므로, 질감·흐르는 용암·빛 번짐·불티는 여기서 그린다.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const N = 512;

const MATS = {
  rimAsh: { tex: "ash", tile: 2.5, rough: 1, vcol: true, vbright: 2.2, color: "#ffffff", plain: "#8a7a6e" },
  crater: { tex: "scoria", tile: 2, rough: 0.95, vcol: true, vbright: 1.6, color: "#c8a898", plain: "#4a3430" },
  cliff: { tex: "basalt", tile: 5, rough: 0.9, vcol: true, vbright: 2.2, color: "#ffffff", plain: "#5a4a46" },
  ledge: { tex: "basalt", tile: 2.5, rough: 0.9, color: "#c8b8ac" },
  rock: { tex: "basalt", tile: 1.6, rough: 0.85, color: "#9a8a84" },
  stone: { tex: "basalt", tile: 1.6, rough: 0.9, color: "#a89890" },
  plank: { tex: "bark", tile: 2, rough: 0.85, color: "#a07850" },
  beam: { tex: "bark", tile: 2, rough: 0.9, color: "#6a4a30" },
  rope: { rough: 0.9, color: "#7a5a3a" },
  char: { tex: "bark", tile: 1, rough: 0.95, color: "#4a3a34" },
  trunk: { tex: "bark", tile: 1.2, rough: 0.95, color: "#6a5040" },
  bark: { tex: "bark", tile: 1.2, rough: 0.95, color: "#6a5040" },
  woodEnd: { tex: "bark", tile: 0.5, rough: 0.9, color: "#b08050" },
  ash: { rough: 1, color: "#4a3c40" },
  lava: { lava: true },
  lavaGlow: { glow: 4, color: "#ffb050" },
  ember: { glow: 5, color: "#ff7a30" },
  crystal: { glow: 3, color: "#ffa060" },
};

function hash(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function vnoise(x, y, cell, seed) {
  const p = N / cell;
  const gx = x / cell;
  const gy = y / cell;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const fx = gx - x0;
  const fy = gy - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const h = (i, j) => hash(((i % p) + p) % p, ((j % p) + p) % p, seed);
  return (h(x0, y0) * (1 - u) + h(x0 + 1, y0) * u) * (1 - v) + (h(x0, y0 + 1) * (1 - u) + h(x0 + 1, y0 + 1) * u) * v;
}
function fbm(x, y, cell, seed, oct = 4) {
  let s = 0;
  let a = 0.5;
  let c = cell;
  let t = 0;
  for (let o = 0; o < oct; o++) {
    s += a * vnoise(x, y, c, seed + o);
    t += a;
    a *= 0.5;
    c = Math.max(2, c / 2);
  }
  return s / t;
}
function worley(x, y, cell, seed) {
  const p = N / cell;
  const gx = x / cell;
  const gy = y / cell;
  const cx = Math.floor(gx);
  const cy = Math.floor(gy);
  let d1 = 9;
  let d2 = 9;
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const ix = cx + i;
      const iy = cy + j;
      const wx = ((ix % p) + p) % p;
      const wy = ((iy % p) + p) % p;
      const fx = ix + hash(wx, wy, seed);
      const fy = iy + hash(wx, wy, seed + 101);
      const d = Math.hypot(fx - gx, fy - gy);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) d2 = d;
    }
  }
  return [d1, d2];
}
const clampByte = (v) => Math.max(0, Math.min(255, v));

const KINDS = {
  basalt(x, y) {
    const wx = x + 46 * (fbm(x, y, 128, 34, 3) - 0.5);
    const wy = y + 46 * (fbm(x, y, 128, 35, 3) - 0.5);
    const [a, b] = worley(wx, wy, 64, 31);
    const [a2, b2] = worley(wx, wy, 32, 36);
    const g = fbm(x, y, 16, 32, 4);
    const fine = vnoise(x, y, 2, 33);
    const crack = Math.min(1, (b - a) * (4 + 6 * fbm(x, y, 64, 37, 2)), 0.35 + (b2 - a2) * 3);
    const h = 0.25 + 0.55 * crack * (0.7 + 0.3 * g) + 0.2 * fine;
    const tone = 150 + 70 * g + 25 * fine;
    const c = crack < 0.25 ? 0.35 + crack * 2 : 1;
    return [h, [tone * c, tone * 0.94 * c, tone * 0.9 * c]];
  },
  ash(x, y) {
    const drift = fbm(x, y, 96, 41, 3);
    const grit = vnoise(x, y, 2, 42);
    const [p1] = worley(x, y, 18, 43);
    const peb = Math.max(0, 1 - p1 * 2.6);
    const h = 0.35 * drift + 0.25 * grit + 0.5 * peb;
    const tone = 175 + 50 * drift + 30 * grit - 55 * peb * (0.5 + 0.5 * hash(Math.floor(x / 18), Math.floor(y / 18), 44));
    return [h, [tone, tone * 0.95, tone * 0.9]];
  },
  scoria(x, y) {
    const [a] = worley(x, y, 22, 51);
    const [b] = worley(x, y, 9, 52);
    const g = fbm(x, y, 32, 53, 3);
    const hole = Math.max(0, 0.35 - a) * 2.8 + Math.max(0, 0.3 - b) * 1.6;
    const h = 0.7 - hole * 0.6 + 0.3 * g;
    const tone = 165 + 60 * g - 110 * Math.min(1, hole);
    return [h, [tone, tone * 0.9, tone * 0.85]];
  },
  bark(x, y) {
    const s = fbm(x * 4, y * 0.5, 32, 5);
    const c = fbm(x, y, 16, 6, 3);
    const h = Math.abs(Math.sin((x / N) * Math.PI * 24 + s * 6));
    return [h * 0.7 + 0.3 * c, [70 + 50 * h + 20 * c, 50 + 35 * h + 15 * c, 35 + 20 * h]];
  },
};

const texCache = new Map();
function makeTexture(renderer, kind) {
  if (texCache.has(kind)) return texCache.get(kind);
  const f = KINDS[kind];
  if (!f) return null;
  const hgt = new Float32Array(N * N);
  const col = new Uint8ClampedArray(N * N * 4);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const [h, c] = f(x, y);
      const i = y * N + x;
      hgt[i] = h;
      col[i * 4] = clampByte(c[0]);
      col[i * 4 + 1] = clampByte(c[1]);
      col[i * 4 + 2] = clampByte(c[2]);
      col[i * 4 + 3] = 255;
    }
  }
  const nrm = new Uint8ClampedArray(N * N * 4);
  const H = (x, y) => hgt[((y + N) % N) * N + ((x + N) % N)];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * 2;
      const dy = (H(x, y + 1) - H(x, y - 1)) * 2;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * N + x) * 4;
      nrm[i] = 128 - (dx / l) * 127;
      nrm[i + 1] = 128 - (dy / l) * 127;
      nrm[i + 2] = 128 + (1 / l) * 127;
      nrm[i + 3] = 255;
    }
  }
  const tex = (data, srgb) => {
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const out = { map: tex(col, true), normalMap: tex(nrm, false) };
  texCache.set(kind, out);
  return out;
}

function lavaMaterial() {
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.fog,
    {
      uTime: { value: 0 },
      uHeat: { value: 1 },
      uSpeed: { value: 1 },
      uCrack: { value: 1 },
      uMelt: { value: 0.5 },
    },
  ]);
  return new THREE.ShaderMaterial({
    uniforms,
    fog: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vW;
      #include <fog_pars_vertex>
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime, uHeat, uSpeed, uCrack, uMelt;
      float T;
      varying vec3 vW;
      #include <fog_pars_fragment>
      float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y); }
      float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int k = 0; k < 5; k++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
      vec2 cell(vec2 p) { vec2 i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0;
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y); vec2 o = vec2(h21(i + g), h21(i + g + 31.7));
          o = 0.5 + 0.45 * sin(T * 0.25 + 6.2831 * o); float d = length(g + o - f); if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d; }
        return vec2(d1, d2); }
      void main() {
        T = uTime * uSpeed;
        vec2 p = vW.xz;
        vec2 q = vec2(fbm(p * 0.08 + T * 0.02), fbm(p * 0.08 - T * 0.017 + 5.2));
        vec2 w = p * 0.32 + 3.0 * q;
        vec2 c = cell(w);
        float gap = c.y - c.x;
        float crack = 1.0 - smoothstep(0.0, 0.07 * uCrack, gap);
        float rim = (1.0 - smoothstep(0.0, 0.22 * uCrack, gap)) * 0.45;
        float lo = 0.9 - 0.64 * uMelt;
        float melt = smoothstep(lo, lo + 0.24, 1.0 - fbm(w * 0.9 + 9.0));
        float pulse = 0.8 + 0.2 * sin(T * 1.3 + fbm(p * 0.2) * 9.0);
        float t = clamp(max(max(crack, rim), melt) * pulse, 0.0, 1.0);
        float grain = fbm(w * 5.0);
        vec3 crust = mix(vec3(0.2, 0.012, 0.006), vec3(0.62, 0.06, 0.015), grain);
        vec3 hot = mix(vec3(0.55, 0.06, 0.01), vec3(1.9, 0.55, 0.06), smoothstep(0.3, 0.8, t));
        hot = mix(hot, vec3(2.8, 1.5, 0.45), smoothstep(0.92, 1.0, t));
        vec3 col = mix(crust, hot * uHeat, smoothstep(0.08, 0.45, t));
        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }`,
  });
}

function boxUv(geo, tile) {
  const attr = geo.attributes.position;
  const count = attr.count - (attr.count % 3);
  const uv = new Float32Array(attr.count * 2);
  for (let i = 0; i < count; i += 3) {
    const x0 = attr.getX(i);
    const y0 = attr.getY(i);
    const z0 = attr.getZ(i);
    const x1 = attr.getX(i + 1);
    const y1 = attr.getY(i + 1);
    const z1 = attr.getZ(i + 1);
    const x2 = attr.getX(i + 2);
    const y2 = attr.getY(i + 2);
    const z2 = attr.getZ(i + 2);
    const ax = x1 - x0;
    const ay = y1 - y0;
    const az = z1 - z0;
    const bx = x2 - x0;
    const by = y2 - y0;
    const bz = z2 - z0;
    const nx = Math.abs(ay * bz - az * by);
    const ny = Math.abs(az * bx - ax * bz);
    const nz = Math.abs(ax * by - ay * bx);
    const pts = [[x0, y0, z0], [x1, y1, z1], [x2, y2, z2]];
    for (let k = 0; k < 3; k++) {
      const [x, y, z] = pts[k];
      const o = (i + k) * 2;
      if (ny >= nx && ny >= nz) {
        uv[o] = x / tile;
        uv[o + 1] = z / tile;
      } else if (nx >= nz) {
        uv[o] = z / tile;
        uv[o + 1] = y / tile;
      } else {
        uv[o] = x / tile;
        uv[o + 1] = y / tile;
      }
    }
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

let rendererRef = null;
let sceneRef = null;
let cameraRef = null;
let composer = null;
let lavaMat = null;
let embers = null;
let sky = null;
const clock = new THREE.Clock();
const focus = new THREE.Vector3();

// 눈에 보이는 하늘. 카메라가 내려다보므로 지평선 아래로 구름바다를 층층이 깐다.
function makeCloudSky() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec3 vD;
      void main() {
        vD = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vD;
      float h11(float n) { return fract(sin(n * 127.1) * 43758.5453); }
      // 둥근 뭉치가 이어진 구름 윗선
      float puffs(float x, float seed) {
        float i = floor(x), top = 0.0;
        for (float k = -1.0; k <= 1.0; k++) {
          float n = i + k + seed * 57.0;
          float r = 0.55 + 0.4 * h11(n);
          float d = (x - i - k - 0.25 - 0.5 * h11(n + 9.3)) / r;
          top = max(top, sqrt(max(0.0, 1.0 - d * d)) * r);
        }
        return top;
      }
      float bank(float x, float seed) {
        float swell = 0.5 + 0.5 * sin(x * 0.55 + seed * 4.0) * sin(x * 0.23 + seed);
        return puffs(x, seed) * (0.5 + 1.3 * swell) + puffs(x * 2.7, seed + 3.0) * 0.35;
      }
      void main() {
        vec3 d = normalize(vD);
        float el = degrees(asin(d.y));
        float az = degrees(atan(d.z, d.x)) + 45.0;
        vec3 col = mix(vec3(1.0, 0.52, 0.3), vec3(0.62, 0.22, 0.34), smoothstep(-2.0, 7.0, el));
        col = mix(col, vec3(0.12, 0.08, 0.26), smoothstep(5.0, 40.0, el));
        float sun = length(vec2(az - 18.0, el - 1.5));
        col += vec3(0.9, 0.45, 0.15) * exp(-sun * 0.16) * 0.6;
        col = mix(col, vec3(1.5, 1.15, 0.65), 1.0 - smoothstep(3.6, 3.8, sun));
        for (float i = 0.0; i < 6.0; i++) {
          float near = i / 5.0;
          float size = mix(3.5, 11.0, near);
          float x = az / size + uTime * mix(0.012, 0.03, near) + i * 13.7;
          float top = mix(-1.5, -24.0, pow(near, 1.15)) + bank(x, i) * size * 0.55;
          float deep = (top - el) / size;
          float aa = 0.12 / size;
          float inner = bank(x + 0.35, i + 20.0) * 0.28;
          vec3 lit = mix(vec3(1.0, 0.6, 0.38), vec3(0.6, 0.34, 0.44), near);
          vec3 mid = mix(vec3(0.74, 0.31, 0.27), vec3(0.28, 0.14, 0.27), near);
          vec3 low = mix(vec3(0.5, 0.18, 0.24), vec3(0.13, 0.07, 0.19), near);
          vec3 c = mix(lit, mid, smoothstep(0.0, 0.05, deep - 0.06 - inner * 0.5));
          c = mix(c, low, smoothstep(0.0, 0.5, deep - 0.25 - inner));
          c += vec3(0.35, 0.16, 0.04) * exp(-abs(az - 18.0) * 0.06) * (1.0 - near) * (1.0 - smoothstep(0.0, 0.3, deep));
          col = mix(col, c, smoothstep(-aa, aa, deep));
        }
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1500, 48, 32), mat);
  mesh.frustumCulled = false;
  // 땅 다음에 그려서 땅에 가린 하늘은 계산하지 않는다. 장작(1, 2)보다는 먼저다.
  mesh.renderOrder = 0.5;
  return mesh;
}

// 아래 하늘은 주변 빛을 만드는 데만 쓴다.
function makeSky() {
  const g = new THREE.SphereGeometry(1500, 32, 16);
  const p = g.attributes.position;
  const c = [];
  const cols = ["#b8482a", "#5a1e2a", "#140c18"].map((h) => new THREE.Color(h));
  for (let i = 0; i < p.count; i++) {
    const t = Math.max(0, Math.min(1, p.getY(i) / 500 + 0.15));
    const col = t < 0.35 ? cols[0].clone().lerp(cols[1], t / 0.35) : cols[1].clone().lerp(cols[2], (t - 0.35) / 0.65);
    c.push(col.r, col.g, col.b);
  }
  g.setAttribute("color", new THREE.Float32BufferAttribute(c, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
}

function makeEmbers(pos, radius) {
  const count = 260;
  const geo = new THREE.BufferGeometry();
  const p = new Float32Array(count * 3);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const r = Math.sqrt(Math.random()) * radius;
    seed.set([Math.cos(a) * r, Math.sin(a) * r, Math.random(), 0.6 + Math.random() * 1.4], i * 4);
  }
  geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
  const dot = document.createElement("canvas");
  dot.width = dot.height = 32;
  const g2 = dot.getContext("2d");
  const gr = g2.createRadialGradient(16, 16, 0, 16, 16, 16);
  gr.addColorStop(0, "rgba(255,240,200,1)");
  gr.addColorStop(0.3, "rgba(255,140,40,0.9)");
  gr.addColorStop(1, "rgba(255,60,0,0)");
  g2.fillStyle = gr;
  g2.fillRect(0, 0, 32, 32);
  const mat = new THREE.PointsMaterial({
    size: 0.22,
    map: new THREE.CanvasTexture(dot),
    color: new THREE.Color(3, 1.6, 0.6),
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.userData.tick = (t) => {
    for (let i = 0; i < count; i++) {
      const x = seed[i * 4];
      const z = seed[i * 4 + 1];
      const ph = seed[i * 4 + 2];
      const sp = seed[i * 4 + 3];
      const f = (t * 0.08 * sp + ph) % 1;
      p[i * 3] = pos[0] + x + Math.sin(t * 0.7 + ph * 20) * 0.6 * f;
      p[i * 3 + 1] = pos[1] + f * 16;
      p[i * 3 + 2] = pos[2] + z + Math.cos(t * 0.5 + ph * 13) * 0.6 * f;
    }
    geo.attributes.position.needsUpdate = true;
  };
  return pts;
}

export function setupVolcanic(renderer, scene, camera, lights) {
  rendererRef = renderer;
  sceneRef = scene;
  cameraRef = camera;
  camera.far = 2200;
  camera.updateProjectionMatrix();
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.8;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  lights.hemi.color.set("#d87a5a");
  lights.hemi.groundColor.set("#1e0e10");
  lights.hemi.intensity = 0.4;
  lights.sun.color.set("#ffc89a");
  lights.sun.intensity = 2.4;
  lights.sun.position.set(-60, 38, 30);
  lights.sun.castShadow = true;
  lights.sun.shadow.mapSize.set(2048, 2048);
  Object.assign(lights.sun.shadow.camera, { left: -70, right: 70, top: 70, bottom: -70, near: 1, far: 400 });
  lights.sun.shadow.bias = -0.0005;
  lights.sun.shadow.normalBias = 0.03;

  scene.background = new THREE.Color("#140c18");
  scene.fog = new THREE.Fog("#8a5560", 70, 380);
  if (sky) scene.remove(sky);
  sky = makeCloudSky();
  scene.add(sky);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const skyScene = new THREE.Scene();
  skyScene.add(makeSky());
  const env = pmrem.fromScene(skyScene);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.35;
  pmrem.dispose();

  const w = window.innerWidth;
  const h = window.innerHeight;
  composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const lite = window.matchMedia("(pointer: coarse)").matches;
  if (!lite) {
    const ao = new GTAOPass(scene, camera, w, h);
    ao.updateGtaoMaterial({ radius: 1.2, distanceFallOff: 1, thickness: 1.5 });
    ao.blendIntensity = 0.9;
    // 음영은 흐릿해서 절반 크기로 계산해도 티가 나지 않는다.
    const fullSize = ao.setSize.bind(ao);
    ao.setSize = (aw, ah) => fullSize(Math.ceil(aw / 2), Math.ceil(ah / 2));
    // 스프라이트는 법선이 없다. 그대로 두면 카드 크기만큼 검은 네모가 곱해진다.
    const hideFlat = ao.overrideVisibility.bind(ao);
    ao.overrideVisibility = function () {
      hideFlat();
      this.scene.traverse((obj) => {
        if (obj.isSprite) obj.visible = false;
      });
    };
    composer.addPass(ao);
  }
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.6, 0.5, 1.0));
  composer.addPass(new OutputPass());
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(window.innerWidth, window.innerHeight);
  return true;
}

export function volcanicMaterial(renderer, mesh, matName) {
  const def = MATS[matName] || { rough: 0.9, color: "#8a7a6e" };
  const geo = mesh.geometry;
  if (def.lava) {
    lavaMat = lavaMat || lavaMaterial();
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    return lavaMat;
  }
  if (def.glow) {
    const col = new THREE.Color(def.color);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    return new THREE.MeshStandardMaterial({
      color: col,
      emissive: col,
      emissiveIntensity: def.glow,
      side: THREE.DoubleSide,
    });
  }
  const hasColor = !!geo.getAttribute("color");
  const useVcol = !!(def.vcol && hasColor);
  if (def.tex && !geo.index) boxUv(geo, def.tile || 2);
  const tex = def.tex ? makeTexture(renderer, def.tex) : null;
  const color = new THREE.Color(useVcol ? def.color : def.plain || def.color);
  if (useVcol) color.multiplyScalar(def.vbright ?? 2.2);
  mesh.castShadow = matName !== "ash";
  mesh.receiveShadow = true;
  return new THREE.MeshStandardMaterial({
    color,
    map: tex ? tex.map : null,
    normalMap: tex ? tex.normalMap : null,
    roughness: def.rough ?? 0.9,
    metalness: 0,
    vertexColors: useVcol,
    side: THREE.DoubleSide,
  });
}

// 반지름 1의 용암 판. 가장자리가 아래로 말려서 땅 위로 흘러넘친 것처럼 보인다.
export const SHEET_FLAT = 0.96;
export function makeLavaSheet() {
  lavaMat = lavaMat || lavaMaterial();
  const edge = [[1, -0.7], [0.99, -0.25], [0.975, -0.06], [SHEET_FLAT, 0], [0, 0]];
  const geo = new THREE.LatheGeometry(edge.map(([x, y]) => new THREE.Vector2(x, y)), 96);
  return new THREE.Mesh(geo, lavaMat);
}

export function addLavaLook(scene, lavaLight, marker) {
  if (!marker) return;
  const r = marker.radius_m || 12.6;
  const pos = marker.pos_m;
  lavaLight.color.set("#ff6a1a");
  lavaLight.intensity = 420 * 2.2 * (r / 12.6) ** 2;
  lavaLight.distance = r * 4.8;
  lavaLight.decay = 1.6;
  lavaLight.position.set(pos[0], pos[1] + 3.2, pos[2]);
  if (embers) scene.remove(embers);
  embers = makeEmbers(pos, r);
  embers.userData.tick(40);
  scene.add(embers);
}

let scale = 1;
export function resizeVolcanic() {
  if (!composer || !rendererRef) return;
  scale = 1;
  composer.setPixelRatio(rendererRef.getPixelRatio());
  composer.setSize(window.innerWidth, window.innerHeight);
}

// 1초쯤 계속 55fps에 못 미치면 그리는 해상도를 한 단계 낮춘다. 창 크기가 바뀌면 처음부터 다시 본다.
let frames = 0;
let spent = 0;
export function tuneResolution(ms) {
  // 창을 내렸다 올리거나 잠깐 멈춘 프레임은 세지 않는다.
  if (!composer || ms > 100) return;
  frames++;
  spent += ms;
  if (spent < 1000) return;
  if (spent / frames > 18.2 && scale > 0.6) {
    scale *= 0.85;
    composer.setPixelRatio(rendererRef.getPixelRatio() * scale);
  }
  frames = spent = 0;
}

export function renderVolcanic(look) {
  if (!composer) {
    rendererRef.render(sceneRef, cameraRef);
    return;
  }
  const t = clock.getElapsedTime();
  if (lavaMat) lavaMat.uniforms.uTime.value = t + 40;
  if (embers) embers.userData.tick(t);
  sky.position.copy(cameraRef.position);
  sky.material.uniforms.uTime.value = t;
  if (look) focus.copy(look);
  const d = cameraRef.position.distanceTo(focus);
  sceneRef.fog.near = Math.max(17.5, d + 8);
  sceneRef.fog.far = sceneRef.fog.near + 248;
  composer.render();
}

export function volcanicOn() {
  return !!composer;
}
