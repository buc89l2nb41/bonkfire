// 아지랑이. 화면을 마지막으로 내보낼 때, 불 위쪽의 그림을 일렁이게 휜다.
import * as THREE from "three";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { hotSpots } from "./groundfire.js";

// 휘는 세기(m)
const BEND = 0.13;
const MAX = 10;

const heat = {
  // 화면 위치 x·y, 1m가 화면 높이에서 차지하는 크기, 세기
  uHot: { value: Array.from({ length: MAX }, () => new THREE.Vector4()) },
  uCount: { value: 0 },
  uTime: { value: 0 },
  uAspect: { value: 1 },
};

export class HazeOutputPass extends OutputPass {
  constructor() {
    super();
    Object.assign(this.uniforms, heat);
    this.material.fragmentShader = this.material.fragmentShader
      .replace("void main() {", /* glsl */ `
        uniform vec4 uHot[${MAX}];
        uniform int uCount;
        uniform float uTime, uAspect;
        float h21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float vn(vec2 p) {
          vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), u.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), u.x), u.y) - 0.5;
        }
        vec2 haze() {
          vec2 bend = vec2(0.0);
          for (int i = 0; i < ${MAX}; i++) {
            if (i >= uCount) break;
            vec4 hot = uHot[i];
            // 불 밑동에서 잰 거리(m). 위로 갈수록 옅어진다.
            vec2 p = (vUv - hot.xy) * vec2(uAspect, 1.0) / hot.z;
            float m = (1.0 - smoothstep(0.7, 2.3, abs(p.x))) * smoothstep(-0.6, 0.8, p.y) * (1.0 - smoothstep(1.8, 5.2, p.y)) * hot.w;
            if (m < 0.01) continue;
            // 가로로 납작한 물결이 빠르게 올라간다.
            vec2 q = p * vec2(2.2, 5.0) - vec2(0.0, uTime * 8.0) + float(i) * 7.3;
            vec2 w = vec2(vn(q) + 0.5 * vn(q * 2.1 + 5.0), 0.5 * vn(q + 19.0));
            bend += w * m * hot.z * ${(BEND * 2).toFixed(2)} / vec2(uAspect, 1.0);
          }
          return bend;
        }
        void main() {`)
      .replace("texture2D( tDiffuse, vUv )", "texture2D( tDiffuse, clamp(vUv + haze(), 0.001, 0.999) )");
  }
}

const v = new THREE.Vector3();
export function tickHaze(camera, time) {
  camera.updateMatrixWorld();
  let n = 0;
  for (const { at, power } of hotSpots()) {
    if (n === MAX) break;
    v.fromArray(at).applyMatrix4(camera.matrixWorldInverse);
    const far = -v.z;
    if (far < 0.5 || power <= 0) continue;
    v.applyMatrix4(camera.projectionMatrix);
    heat.uHot.value[n++].set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5, (camera.projectionMatrix.elements[5] * 0.5) / far, power);
  }
  heat.uCount.value = n;
  heat.uTime.value = time;
  heat.uAspect.value = camera.aspect;
}
