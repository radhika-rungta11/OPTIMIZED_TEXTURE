import * as THREE from "three";
import { ensureIndexedGeometry } from "./utils.js";

function safeRange(value) {
  return Math.max(value, 1e-8);
}

// Map a 3D point to a normalised [0,1]² UV using planar projection on `axis`.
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

// Return a slot index 0-5 for the face, based on which of the six ±X/Y/Z
// half-spaces the face normal points into.  Each slot occupies an exclusive
// horizontal strip [slot/6 .. (slot+1)/6] of the UV atlas, so faces from
// different directions can never overlap.
//   0 = +X   1 = -X   2 = +Y   3 = -Y   4 = +Z   5 = -Z
function faceSlot(normal) {
  const ax = Math.abs(normal.x);
  const ay = Math.abs(normal.y);
  const az = Math.abs(normal.z);
  if (ax >= ay && ax >= az) return normal.x >= 0 ? 0 : 1;
  if (ay >= ax && ay >= az) return normal.y >= 0 ? 2 : 3;
  return normal.z >= 0 ? 4 : 5;
}

// Map a [0,1]² planar UV into the atlas strip reserved for `slot`.
// The U axis is divided into 6 equal strips; V is unchanged.
function remapUvToSlot(uv, slot) {
  const STRIPS = 6;
  return new THREE.Vector2(
    (uv.x + slot) / STRIPS,
    uv.y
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

function faceNormal(p0, p1, p2) {
  return p1.clone().sub(p0).cross(p2.clone().sub(p0)).normalize();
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

    const n    = faceNormal(p0, p1, p2);
    const axis = faceMajorAxis(p0, p1, p2);
    const slot = faceSlot(n);

    // Project into [0,1]² then remap into the exclusive UV strip for this slot.
    const uv0 = remapUvToSlot(projectPointToUv(p0, axis, bounds), slot);
    const uv1 = remapUvToSlot(projectPointToUv(p1, axis, bounds), slot);
    const uv2 = remapUvToSlot(projectPointToUv(p2, axis, bounds), slot);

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

export async function unwrapOptimizedGeometry(geometry) {
  const indexed = ensureIndexedGeometry(geometry);
  const unwrapped = generateFallbackUvGeometry(indexed);

  if (!unwrapped.attributes.uv) {
    throw new Error("UV unwrap failed: no uv attribute generated.");
  }

  return unwrapped;
}