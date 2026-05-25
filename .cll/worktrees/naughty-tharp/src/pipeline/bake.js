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

function castToSource(sourceMesh, origin, normal) {
  const raycaster = new THREE.Raycaster();
  const shootDist = Math.max(
    sourceMesh.geometry.boundingSphere?.radius || 1.0,
    1.0
  ) * 2.0;

  // Start far outside the mesh and shoot inward. This correctly finds the
  // surface face even when source == target (same-model baking), because
  // the near→far approach would escape convex surfaces on the outward pass
  // and hit the wrong back-face on the inward pass.
  const dirs = [normal, normal.clone().negate()];

  for (const dir of dirs) {
    const farOrigin = origin.clone().addScaledVector(dir, shootDist);
    raycaster.set(farOrigin, dir.clone().negate());
    raycaster.far = shootDist * 2.0;

    const hits = raycaster.intersectObject(sourceMesh, false);
    if (hits.length > 0) return hits[0];
  }

  return null;
}

// Seam dilation — expand filled pixels outward into empty border pixels.
// Without this, pixels right at UV island edges are empty/black when the
// GPU samples slightly outside the triangle during rendering (Blender does
// this automatically after every bake).
function dilate(out, textureSize, passes = 4) {
  const alpha = new Uint8Array(textureSize * textureSize);
  for (let i = 0; i < textureSize * textureSize; i++) {
    alpha[i] = out.data[i * 4 + 3] > 0 ? 1 : 0;
  }

  for (let pass = 0; pass < passes; pass++) {
    const prev = alpha.slice();
    for (let row = 0; row < textureSize; row++) {
      for (let col = 0; col < textureSize; col++) {
        const i = row * textureSize + col;
        if (prev[i]) continue; // already filled

        const neighbors = [
          row > 0              ? i - textureSize : -1,
          row < textureSize-1  ? i + textureSize : -1,
          col > 0              ? i - 1           : -1,
          col < textureSize-1  ? i + 1           : -1,
        ];

        for (const ni of neighbors) {
          if (ni >= 0 && prev[ni]) {
            out.data[i * 4 + 0] = out.data[ni * 4 + 0];
            out.data[i * 4 + 1] = out.data[ni * 4 + 1];
            out.data[i * 4 + 2] = out.data[ni * 4 + 2];
            out.data[i * 4 + 3] = 255;
            alpha[i] = 1;
            break;
          }
        }
      }
    }
  }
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

  // Ensure matrixWorld is current — the source mesh may be a child of the
  // OBJLoader root and never added to the scene, so we force an update here.
  sourceMesh.updateWorldMatrix(true, false);
  sourceMesh.geometry.computeBoundingSphere();

  const sourceImageData = await textureToImageData(sourceTexture);

  const canvas = document.createElement("canvas");
  canvas.width = textureSize;
  canvas.height = textureSize;

  const ctx = canvas.getContext("2d");
  const out = ctx.createImageData(textureSize, textureSize);

  const pos     = targetGeometry.attributes.position;
  const uv      = targetGeometry.attributes.uv;
  // Per-vertex normals for PVN interpolation (Blender/Sokol approach).
  // computeVertexNormals() must have been called on the geometry beforehand.
  const normals = targetGeometry.attributes.normal;

  const index    = targetGeometry.index.array;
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

    // Read per-vertex normals for smooth interpolation (PVN).
    // Fall back to flat face normal if the attribute is missing.
    const faceNormal = getFaceNormal(p0, p1, p2);
    const n0 = normals ? getVec3(normals, i0) : null;
    const n1 = normals ? getVec3(normals, i1) : null;
    const n2 = normals ? getVec3(normals, i2) : null;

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

        // PVN: interpolate vertex normals across the triangle face (Blender /
        // Sokol / OpenGL approach). On a curved surface like a can, each pixel
        // gets a slightly different smooth normal, so the ray hits the correct
        // region of the source texture instead of the flat face direction.
        let normal;
        if (n0 && n1 && n2) {
          const interp = mixVec3(n0, n1, n2, bary);
          normal = interp.lengthSq() > 0.01 ? interp.normalize() : faceNormal;
        } else {
          normal = faceNormal;
        }

        const hit = castToSource(sourceMesh, worldPoint, normal);
        if (!hit || !hit.uv) continue;

        const [r, g, b, a] = sampleImageData(sourceImageData, hit.uv);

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
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
    }
  }

  if (onProgress) onProgress(1);

  // Expand filled pixels outward so seam edges don't bleed to background color.
  dilate(out, textureSize);

  ctx.putImageData(out, 0, 0);

  const bakedTexture = new THREE.CanvasTexture(canvas);
  // flipY = true (the default): the GPU flips the canvas image when uploading
  // so that UV v=0 maps to the canvas BOTTOM row, which is where we wrote the
  // v=0 colors (outY = textureSize-1-y flip). Without this, v=0 reads from
  // canvas row 0 (top), getting the wrong colors — the texture appears upside down.
  bakedTexture.flipY = true;
  bakedTexture.colorSpace = THREE.SRGBColorSpace;
  bakedTexture.needsUpdate = true;

  return {
    canvas,
    bakedTexture
  };
}
