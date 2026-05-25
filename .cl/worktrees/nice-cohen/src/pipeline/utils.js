// src/pipeline/utils.js
import * as THREE from "three";
import { mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";

export function getSingleMesh(rootOrMesh) {
  if (rootOrMesh.isMesh) return rootOrMesh;

  let mesh = null;
  rootOrMesh.traverse((child) => {
    if (child.isMesh && !mesh) mesh = child;
  });

  if (!mesh) throw new Error("No mesh found.");
  return mesh;
}

export function ensureIndexedGeometry(geometry) {
  let g = geometry.clone();

  // xatlas-three expects indexed geometry
  if (!g.index) {
    g = mergeVertices(g);
  }

  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();

  return g;
}

export function cloneMeshWithGeometry(mesh, geometry) {
  const cloned = mesh.clone();
  cloned.geometry = geometry;
  return cloned;
}