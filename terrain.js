// 충돌용 땅과 벽. 삼각형을 1.5m 격자에 나눠 담아, 발밑과 주변만 본다.
import * as THREE from "three";

const CELL = 1.5;
const REACH = 48;

export function buildTerrain(root, roleOf) {
  const cells = new Map();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  const e = new THREE.Vector3();
  const clampCell = (v) => Math.floor(Math.max(-REACH, Math.min(REACH, v)) / CELL);
  root.updateMatrixWorld(true);
  root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const role = roleOf(mesh);
    if (!role) return;
    const { index, attributes: { position: pos } } = mesh.geometry;
    const count = index ? index.count : pos.count;
    for (let i = 0; i + 2 < count; i += 3) {
      [a, b, c].forEach((v, k) => v.fromBufferAttribute(pos, index ? index.getX(i + k) : i + k).applyMatrix4(mesh.matrixWorld));
      n.subVectors(b, a).cross(e.subVectors(c, a));
      if (n.lengthSq() < 1e-12) continue;
      n.normalize();
      if (n.y < 0) n.negate();
      const minX = Math.min(a.x, b.x, c.x);
      const maxX = Math.max(a.x, b.x, c.x);
      const minZ = Math.min(a.z, b.z, c.z);
      const maxZ = Math.max(a.z, b.z, c.z);
      if (minX > REACH || maxX < -REACH || minZ > REACH || maxZ < -REACH) continue;
      const tri = {
        v: [a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z],
        nx: n.x, ny: n.y, nz: n.z, solid: role === "solid",
        minY: Math.min(a.y, b.y, c.y), maxY: Math.max(a.y, b.y, c.y),
      };
      for (let gx = clampCell(minX); gx <= clampCell(maxX); gx++) {
        for (let gz = clampCell(minZ); gz <= clampCell(maxZ); gz++) {
          const key = gx * 1000 + gz;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(tri);
        }
      }
    }
  });
  return cells;
}

const NONE = [];
const at = (cells, x, z) => cells.get(Math.floor(x / CELL) * 1000 + Math.floor(z / CELL)) || NONE;

// (x, z)를 지나는 수직선이 삼각형과 만나는 높이
function heightOn(tri, x, z) {
  const [ax, ay, az, bx, by, bz, cx, cy, cz] = tri.v;
  const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  if (Math.abs(det) < 1e-9) return null;
  const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / det;
  const v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / det;
  if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) return null;
  return u * ay + v * by + (1 - u - v) * cy;
}

// 발이 올라설 수 있는 높이(top) 아래에서 가장 높은 바닥
export function floorUnder(cells, x, z, top, bottom, walkable) {
  let best = null;
  let bestY = bottom;
  for (const tri of at(cells, x, z)) {
    if (tri.ny < 0.25 || tri.minY > top || tri.maxY < bestY) continue;
    const y = heightOn(tri, x, z);
    if (y === null || y > top || y < bestY) continue;
    best = tri;
    bestY = y;
  }
  return best && { y: bestY, nx: best.nx, ny: best.ny, nz: best.nz, steep: Math.acos(Math.min(1, best.ny)) > walkable };
}

// 몸 높이 안에 바닥이나 다리 널이 걸리는지
export function bodyBlocked(cells, x, z, low, high) {
  for (const tri of at(cells, x, z)) {
    if (tri.ny < 0.25 || tri.minY > high || tri.maxY < low) continue;
    const y = heightOn(tri, x, z);
    if (y !== null && y > low && y < high) return true;
  }
  return false;
}

// 세로 벽에서 몸을 밀어낸다. 밀린 방향을 돌려준다.
export function pushFromWalls(cells, p, radius, heights) {
  let hitX = 0;
  let hitZ = 0;
  const seen = new Set();
  for (const ox of [-radius, radius]) {
    for (const oz of [-radius, radius]) {
      for (const tri of at(cells, p.x + ox, p.z + oz)) {
        if (!tri.solid || tri.ny >= 0.5 || seen.has(tri)) continue;
        seen.add(tri);
        for (const up of heights) {
          const h = p.y + up;
          if (h < tri.minY || h > tri.maxY) continue;
          // 이 높이에서 자른 벽의 선분
          const cut = [];
          for (let i = 0; i < 9; i += 3) {
            const j = (i + 3) % 9;
            const y0 = tri.v[i + 1];
            const y1 = tri.v[j + 1];
            if ((y0 <= h) === (y1 <= h)) continue;
            const t = (h - y0) / (y1 - y0);
            cut.push(tri.v[i] + (tri.v[j] - tri.v[i]) * t, tri.v[i + 2] + (tri.v[j + 2] - tri.v[i + 2]) * t);
          }
          if (cut.length < 4) continue;
          const sx = cut[2] - cut[0];
          const sz = cut[3] - cut[1];
          const t = Math.max(0, Math.min(1, ((p.x - cut[0]) * sx + (p.z - cut[1]) * sz) / (sx * sx + sz * sz || 1)));
          const dx = p.x - cut[0] - sx * t;
          const dz = p.z - cut[1] - sz * t;
          const d = Math.hypot(dx, dz);
          if (d >= radius || d < 1e-6) continue;
          p.x += (dx / d) * (radius - d);
          p.z += (dz / d) * (radius - d);
          hitX += dx / d;
          hitZ += dz / d;
        }
      }
    }
  }
  const m = Math.hypot(hitX, hitZ);
  return m > 1e-6 ? { nx: hitX / m, nz: hitZ / m } : null;
}
