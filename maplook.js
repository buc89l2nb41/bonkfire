// 맵의 화면 효과(질감·용암·빛·안개·하늘·빛 번짐·불티). 그리는 코드와 값은 맵 묶음에 들어 있다(look.js, look.json).
// MapSmith에서 효과를 바꿔 다시 넣으면 게임도 바뀐다. 여기에는 게임에만 필요한 것만 둔다.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { Sky } from "three/addons/objects/Sky.js";
import { HazeOutputPass, tickHaze } from "./heathaze.js";

let look = null;
let sky = null;
let cameraRef = null;
const clock = new THREE.Clock();

export async function setupLook(base, files, renderer, scene, camera, lights) {
  cameraRef = camera;
  // 맵과 함께 온 코드라 vite가 묶지 않고 주소로 바로 읽는다.
  const [{ createLook }, style] = await Promise.all([
    import(/* @vite-ignore */ new URL(base + files.code, location.href).href),
    fetch(base + files.values).then((r) => r.json()),
  ]);
  // 화산에서는 게임의 구름 하늘을 쓴다. MapSmith에서 하늘이나 안개 색을 바꿨으면 바꾼 쪽이 이긴다.
  const volcanic = style.style === "volcanic";
  const clouds = volcanic && !style.changed.some((k) => k.startsWith("sky"));
  if (clouds && !style.changed.includes("fogColor")) style.fog.color = "#8a5560";
  look = createLook(THREE, { EffectComposer, RenderPass, GTAOPass, UnrealBloomPass, OutputPass: HazeOutputPass, Sky }, {
    renderer, scene, camera, style, lights,
    lite: window.matchMedia("(pointer: coarse)").matches,
    shadowSize: 2048,
    aoScale: 0.5,
    // 밟으면 안 되는 곳이 잘 보이게 용암 껍질을 붉게 한다.
    lava: volcanic ? { crust: [[0.2, 0.012, 0.006], [0.62, 0.06, 0.015]] } : {},
  });
  scene.background = null;
  if (clouds) {
    look.sky.visible = false;
    sky = makeCloudSky();
    scene.add(sky);
  }
  return look;
}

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

// 반지름 1의 용암 판. 가장자리가 아래로 말려서 땅 위로 흘러넘친 것처럼 보인다.
export const SHEET_FLAT = 0.96;
export function makeLavaSheet() {
  const edge = [[1, -0.7], [0.99, -0.25], [0.975, -0.06], [SHEET_FLAT, 0], [0, 0]];
  const geo = new THREE.LatheGeometry(edge.map(([x, y]) => new THREE.Vector2(x, y)), 96);
  return new THREE.Mesh(geo, look ? look.mats.lava.plain : new THREE.MeshBasicMaterial({ color: "#ff8a25" }));
}

let scale = 1;
export function resizeLook() {
  scale = 1;
  if (look) look.resize();
}

// 1초쯤 계속 55fps에 못 미치면 그리는 해상도를 한 단계 낮춘다. 창 크기가 바뀌면 처음부터 다시 본다.
let frames = 0;
let spent = 0;
export function tuneResolution(ms) {
  // 창을 내렸다 올리거나 잠깐 멈춘 프레임은 세지 않는다.
  if (!look || ms > 100) return;
  frames++;
  spent += ms;
  if (spent < 1000) return;
  if (spent / frames > 18.2 && scale > 0.6) {
    scale *= 0.85;
    look.resize(scale);
  }
  frames = spent = 0;
}

export function renderLook(lookAt) {
  if (sky) {
    sky.position.copy(cameraRef.position);
    sky.material.uniforms.uTime.value = clock.getElapsedTime();
  }
  tickHaze(cameraRef, clock.getElapsedTime());
  look.render(lookAt);
}

export function lookOn() {
  return !!look;
}
