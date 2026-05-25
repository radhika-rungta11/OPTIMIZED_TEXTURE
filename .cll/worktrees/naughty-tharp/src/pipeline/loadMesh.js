import * as THREE from "three";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";

function findFirstMesh(root) {
  let found = null;

  root.traverse((child) => {
    if (!found && child.isMesh) {
      found = child;
    }
  });

  return found;
}

function applyFallbackTextureToMesh(mesh, texture) {
  if (!mesh || !texture) return;

  texture.colorSpace = THREE.SRGBColorSpace;
  // flipY = true: standard OBJ UVs have v=0 at bottom-left, matching the
  // default WebGL convention after the flip. Without this the source mesh
  // preview and the CPU bake sampling are both inverted in V.
  texture.flipY = true;
  texture.needsUpdate = true;

  if (Array.isArray(mesh.material)) {
    mesh.material.forEach((material) => {
      material.map = texture;
      material.needsUpdate = true;
    });
  } else if (mesh.material) {
    mesh.material.map = texture;
    mesh.material.needsUpdate = true;
  } else {
    mesh.material = new THREE.MeshStandardMaterial({ map: texture });
  }
}

export async function loadObjTextureFromFile({
  objFile,
  textureFile = null
}) {
  if (!objFile) {
    throw new Error("objFile is required.");
  }

  const manager = new THREE.LoadingManager();
  const textureLoader = new THREE.TextureLoader(manager);
  const objLoader = new OBJLoader(manager);

  let fallbackTexture = null;
  if (textureFile) {
    const textureUrl = URL.createObjectURL(textureFile);
    try {
      fallbackTexture = await textureLoader.loadAsync(textureUrl);
    } finally {
      URL.revokeObjectURL(textureUrl);
    }
  }

  // Let UI update before parsing potentially large OBJ text.
  await new Promise((resolve) => setTimeout(resolve, 0));
  const objText = await objFile.text();
  if (!objText || !objText.trim()) {
    throw new Error(`OBJ file is empty: ${objFile.name}`);
  }

  await new Promise((resolve) => setTimeout(resolve, 0));
  const root = objLoader.parse(objText);
  const mesh = findFirstMesh(root);

  if (!mesh) {
    throw new Error("No mesh found inside OBJ.");
  }

  mesh.geometry.computeVertexNormals();

  if (fallbackTexture) {
    applyFallbackTextureToMesh(mesh, fallbackTexture);
  }

  return {
    root,
    mesh,
    materials: null,
    texture:
      fallbackTexture ||
      (Array.isArray(mesh.material)
        ? mesh.material[0]?.map || null
        : mesh.material?.map || null)
  };
}