import * as THREE from "three";

function getVec2(attr, index) {
  return new THREE.Vector2(attr.getX(index), attr.getY(index));
}

function getVec3(attr, index) {
  return new THREE.Vector3(attr.getX(index), attr.getY(index), attr.getZ(index));
}

function barycentric2D(p, a, b, c) {
  const v0 = b.clone().sub(a);
  const v1 = c.clone().sub(a);
  const v2 = p.clone().sub(a);

  const d00 = v0.dot(v0);
  const d01 = v0.dot(v1);
  const d11 = v1.dot(v1);
  const d20 = v2.dot(v0);
  const d21 = v2.dot(v1);

  const denom = d00 * d11 - d01 * d01;
  if (Math.abs(denom) < 1e-12) return null;

  const v = (d11 * d20 - d01 * d21) / denom;
  const w = (d00 * d21 - d01 * d20) / denom;
  const u = 1.0 - v - w;

  return { u, v, w };
}

function insideBary(b, eps = -1e-4) {
  return b && b.u >= eps && b.v >= eps && b.w >= eps;
}

function mixVec3(a, b, c, bary) {
  return a.clone().multiplyScalar(bary.u)
    .add(b.clone().multiplyScalar(bary.v))
    .add(c.clone().multiplyScalar(bary.w));
}

function sampleImageData(imageData, uv) {
  const w = imageData.width;
  const h = imageData.height;

  const x = Math.max(0, Math.min(w - 1, Math.floor(uv.x * (w - 1))));
  const y = Math.max(0, Math.min(h - 1, Math.floor((1.0 - uv.y) * (h - 1))));

  const idx = (y * w + x) * 4;
  const d = imageData.data;

  return [d[idx], d[idx + 1], d[idx + 2], d[idx + 3]];
}

async function textureToImageData(texture) {
  const image = texture.image;
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;

  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);

  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function getFaceNormal(a, b, c) {
  return b.clone().sub(a).cross(c.clone().sub(a)).normalize();
}

// Six cardinal directions to cast: ±X, ±Y, ±Z.
// Trying all 6 ensures we hit the source even when the target face normal
// points away from the nearest source surface.
const CAST_DIRS = [
  new THREE.Vector3( 1,  0,  0),
  new THREE.Vector3(-1,  0,  0),
  new THREE.Vector3( 0,  1,  0),
  new THREE.Vector3( 0, -1,  0),
  new THREE.Vector3( 0,  0,  1),
  new THREE.Vector3( 0,  0, -1),
];

const _sharedRaycaster = new THREE.Raycaster();

function castToSource(sourceMesh, origin, normal, far) {
  const eps = 1e-4;

  // Primary: along ±face normal
  const primaryDirs = [normal, normal.clone().negate()];
  for (const dir of primaryDirs) {
    _sharedRaycaster.set(origin.clone().addScaledVector(dir, eps), dir);
    _sharedRaycaster.far = far;
    const hits = _sharedRaycaster.intersectObject(sourceMesh, false);
    if (hits.length > 0 && hits[0].uv) return hits[0];
  }

  // Fallback: try all 6 cardinal directions
  for (const dir of CAST_DIRS) {
    _sharedRaycaster.set(origin.clone().addScaledVector(dir, eps), dir);
    _sharedRaycaster.far = far;
    const hits = _sharedRaycaster.intersectObject(sourceMesh, false);
    if (hits.length > 0 && hits[0].uv) return hits[0];
  }

  return null;
}

export async function bakeTexture({
  sourceMesh,
  sourceTexture,
  targetGeometry,
  textureSize = 1024,
  onProgress = null
}) {
  if (!targetGeometry.index) {
    throw new Error("Target geometry must be indexed.");
  }
  if (!targetGeometry.attributes.uv) {
    throw new Error("Target geometry must have UVs before baking.");
  }

  // Ensure matrixWorld is current even if mesh was never added to a scene.
  sourceMesh.updateWorldMatrix(true, true);
  sourceMesh.geometry.computeBoundingSphere();

  const sourceImageData = await textureToImageData(sourceTexture);

  const canvas = document.createElement("canvas");
  canvas.width = textureSize;
  canvas.height = textureSize;

  const ctx = canvas.getContext("2d");
  const out = ctx.createImageData(textureSize, textureSize);

  // Pre-compute far distance once (diameter of source bounding sphere).
  const castFar = Math.max(sourceMesh.geometry.boundingSphere.radius, 1.0) * 2.0;

  const pos = targetGeometry.attributes.position;
  const uv = targetGeometry.attributes.uv;
  const index = targetGeometry.index.array;
  const triCount = Math.floor(index.length / 3);
  const updateEvery = Math.max(16, Math.floor(triCount / 100));
  let lastYield = performance.now();

  for (let tri = 0; tri < index.length; tri += 3) {
    const i0 = index[tri + 0];
    const i1 = index[tri + 1];
    const i2 = index[tri + 2];

    const uv0 = getVec2(uv, i0);
    const uv1 = getVec2(uv, i1);
    const uv2 = getVec2(uv, i2);

    const p0 = getVec3(pos, i0);
    const p1 = getVec3(pos, i1);
    const p2 = getVec3(pos, i2);

    const normal = getFaceNormal(p0, p1, p2);

    const minX = Math.max(0, Math.floor(Math.min(uv0.x, uv1.x, uv2.x) * textureSize));
    const maxX = Math.min(textureSize - 1, Math.ceil(Math.max(uv0.x, uv1.x, uv2.x) * textureSize));
    const minY = Math.max(0, Math.floor(Math.min(uv0.y, uv1.y, uv2.y) * textureSize));
    const maxY = Math.min(textureSize - 1, Math.ceil(Math.max(uv0.y, uv1.y, uv2.y) * textureSize));

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const uvPoint = new THREE.Vector2(
          (x + 0.5) / textureSize,
          (y + 0.5) / textureSize
        );

        const bary = barycentric2D(uvPoint, uv0, uv1, uv2);
        if (!insideBary(bary)) continue;

        const worldPoint = mixVec3(p0, p1, p2, bary);
        const hit = castToSource(sourceMesh, worldPoint, normal, castFar);

        if (!hit || !hit.uv) continue;

        const [r, g, b, a] = sampleImageData(sourceImageData, hit.uv);

        // outY flips canvas rows so that UV.y=0 lands at the canvas bottom row,
        // which is correct for a flipY=true CanvasTexture (Three.js default).
        const outY = textureSize - 1 - y;
        const idx = (outY * textureSize + x) * 4;
        out.data[idx + 0] = r;
        out.data[idx + 1] = g;
        out.data[idx + 2] = b;
        out.data[idx + 3] = a;
      }
    }

    const triIndex = Math.floor(tri / 3);
    if (triIndex % updateEvery === 0) {
      if (onProgress) {
        onProgress(Math.min(1, triIndex / Math.max(1, triCount - 1)));
      }
      const now = performance.now();
      if (now - lastYield > 14) {
        // Yield to browser so status text and UI keep updating.
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
  }

  if (onProgress) onProgress(1);

  ctx.putImageData(out, 0, 0);

  const bakedTexture = new THREE.CanvasTexture(canvas);
  // flipY=true is the Three.js default: UV.y=0 maps to the canvas bottom row,
  // which matches how outY was written above.
  bakedTexture.flipY = true;
  bakedTexture.colorSpace = THREE.SRGBColorSpace;
  bakedTexture.needsUpdate = true;

  return {
    canvas,
    bakedTexture
  };
}