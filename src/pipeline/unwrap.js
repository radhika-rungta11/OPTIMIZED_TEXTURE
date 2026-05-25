import * as THREE from "three";
import { ensureIndexedGeometry } from "./utils.js";

function safeRange(value) {
  return Math.max(value, 1e-8);
}

function projectPointToUv(p, axis, bounds) {
  const sx = safeRange(bounds.max.x - bounds.min.x);
  const sy = safeRange(bounds.max.y - bounds.min.y);
  const sz = safeRange(bounds.max.z - bounds.min.z);

  if (axis === "x") {
    return new THREE.Vector2(
      (p.z - bounds.min.z) / sz,
      (p.y - bounds.min.y) / sy
    );
  }
  if (axis === "y") {
    return new THREE.Vector2(
      (p.x - bounds.min.x) / sx,
      (p.z - bounds.min.z) / sz
    );
  }

  return new THREE.Vector2(
    (p.x - bounds.min.x) / sx,
    (p.y - bounds.min.y) / sy
  );
}

function faceMajorAxis(p0, p1, p2) {
  const n = p1.clone().sub(p0).cross(p2.clone().sub(p0)).normalize();
  const ax = Math.abs(n.x);
  const ay = Math.abs(n.y);
  const az = Math.abs(n.z);

  if (ax >= ay && ax >= az) return "x";
  if (ay >= ax && ay >= az) return "y";
  return "z";
}

function generateFallbackUvGeometry(indexedGeometry) {
  // Duplicate vertices per-triangle so each face can own UVs.
  const g = indexedGeometry.toNonIndexed();
  const pos = g.attributes.position;
  const uv = new Float32Array(pos.count * 2);

  g.computeBoundingBox();
  const bounds = g.boundingBox;
  const p0 = new THREE.Vector3();
  const p1 = new THREE.Vector3();
  const p2 = new THREE.Vector3();

  for (let i = 0; i < pos.count; i += 3) {
    p0.fromBufferAttribute(pos, i + 0);
    p1.fromBufferAttribute(pos, i + 1);
    p2.fromBufferAttribute(pos, i + 2);

    const axis = faceMajorAxis(p0, p1, p2);
    const uv0 = projectPointToUv(p0, axis, bounds);
    const uv1 = projectPointToUv(p1, axis, bounds);
    const uv2 = projectPointToUv(p2, axis, bounds);

    uv[(i + 0) * 2 + 0] = uv0.x;
    uv[(i + 0) * 2 + 1] = uv0.y;
    uv[(i + 1) * 2 + 0] = uv1.x;
    uv[(i + 1) * 2 + 1] = uv1.y;
    uv[(i + 2) * 2 + 0] = uv2.x;
    uv[(i + 2) * 2 + 1] = uv2.y;
  }

  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));

  const IndexArray = pos.count > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray(pos.count);
  for (let i = 0; i < pos.count; i++) indices[i] = i;
  g.setIndex(new THREE.BufferAttribute(indices, 1));

  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export async function unwrapOptimizedGeometry(geometry, { force = true } = {}) {
  const indexed = ensureIndexedGeometry(geometry);
  if (!force && indexed.attributes.uv) {
    return indexed;
  }
  const unwrapped = generateFallbackUvGeometry(indexed);

  if (!unwrapped.attributes.uv) {
    throw new Error("UV unwrap failed: no uv attribute generated.");
  }

  return unwrapped;
}