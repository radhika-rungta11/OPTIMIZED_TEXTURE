import * as THREE from "three";
import { ensureIndexedGeometry } from "./utils.js";

function generateFallbackUvGeometry(indexedGeometry) {
  // Duplicate vertices per-triangle so each face owns a unique UV region.
  const g = indexedGeometry.toNonIndexed();
  const pos = g.attributes.position;
  const numTris = Math.floor(pos.count / 3);
  const uv = new Float32Array(pos.count * 2);

  // Pack each triangle into its own non-overlapping cell in a square grid.
  // This eliminates UV overlap (the old per-axis planar projection mapped
  // opposite faces to identical UV regions, corrupting the bake).
  const cols = Math.ceil(Math.sqrt(numTris));
  const rows = Math.ceil(numTris / cols);
  const cellW = 1.0 / cols;
  const cellH = 1.0 / rows;

  for (let t = 0; t < numTris; t++) {
    const col = t % cols;
    const row = Math.floor(t / cols);
    const uMin = col * cellW;
    const vMin = row * cellH;
    const uMax = uMin + cellW;
    const vMax = vMin + cellH;

    const vi = t * 3;
    // Three vertices → three corners of the cell as a right triangle.
    uv[(vi + 0) * 2 + 0] = uMin;
    uv[(vi + 0) * 2 + 1] = vMin;
    uv[(vi + 1) * 2 + 0] = uMax;
    uv[(vi + 1) * 2 + 1] = vMin;
    uv[(vi + 2) * 2 + 0] = uMin;
    uv[(vi + 2) * 2 + 1] = vMax;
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