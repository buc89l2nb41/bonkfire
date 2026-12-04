// Reading baked smoke, pictures and 3D models. Shared by the editor's pipeline and the player that runs inside games.
import * as THREE from 'three';

// a model file -> one shape, scaled to fit a radius-1 ball around the bounding-box centre
export async function readModel(url) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js'); // only games that use a model need it
  const gltf = await new GLTFLoader().loadAsync(url);
  let geo = null;
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => { if (!geo && o.isMesh) geo = o.geometry.clone().applyMatrix4(o.matrixWorld); });
  if (!geo) throw new Error('메시가 없는 파일입니다');
  if (!geo.attributes.normal) geo.computeVertexNormals();
  if (!geo.attributes.uv) { // spherical uv so the noise pattern still has coordinates
    const pos = geo.attributes.position, uv = new Float32Array(pos.count * 2);
    for (let k = 0; k < pos.count; k++) { const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k);
      uv[k * 2] = Math.atan2(z, x) / (Math.PI * 2) + 0.5; uv[k * 2 + 1] = Math.acos(Math.max(-1, Math.min(1, y / (Math.hypot(x, y, z) || 1)))) / Math.PI; }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  }
  geo.computeBoundingBox();
  const c = geo.boundingBox.getCenter(new THREE.Vector3());
  geo.translate(-c.x, -c.y, -c.z);
  geo.computeBoundingSphere();
  geo.scale(1 / geo.boundingSphere.radius, 1 / geo.boundingSphere.radius, 1 / geo.boundingSphere.radius);
  return geo;
}
export function modelGeom(src) {
  const g = new THREE.InstancedBufferGeometry();
  if (src.index) g.setIndex(src.index);
  for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, src.attributes[k]);
  return g;
}

// The atlas is premultiplied and may hold glow with alpha 0, so it is decoded as an ImageBitmap with
// premultiplyAlpha 'none' (an <img> would drop it).
export async function readSheet(meta, url) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const tex = new THREE.Texture(bmp);
  tex.flipY = false; tex.premultiplyAlpha = false; tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false;
  if (meta.frames === 1) { tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; } // a single picture drawn small stays smooth
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.needsUpdate = true;
  return { tex, meta };
}
export function setSheet(u, L, effect, sheet) {
  u.uSheet.value = sheet.tex; u.uSheetGrid.value.set(sheet.meta.cols, sheet.meta.rows, sheet.meta.frames);
  u.uSheetRange.value.set(L.sheetStart ?? 0, L.sheetEnd ?? 1); u.uFrameBlend.value = L.frameBlend === false ? 0 : 1;
  u.uUntone.value = effect.tonemap === false ? 0 : 1; u.uSheetEdge.value = L.edgeFade ?? 0.1;
}
