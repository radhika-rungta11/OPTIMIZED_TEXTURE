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

/**
 * Generates a procedural UV-grid texture entirely in code.
 * Useful for testing the bake pipeline when you don't have a real texture yet.
 * Returns a THREE.Texture.
 */
export function generateProceduralTexture(size = 512) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  const cells = 16;
  const cellSize = size / cells;

  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      const isEven = (row + col) % 2 === 0;
      ctx.fillStyle = isEven ? "#e8e8e8" : "#444466";
      ctx.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
    }
  }

  // Draw UV coordinate labels in corners so you can see orientation
  ctx.fillStyle = "#ff4444";
  ctx.font = `bold ${Math.floor(cellSize * 0.8)}px monospace`;
  ctx.fillText("U0V0", 4, size - 4);
  ctx.fillStyle = "#44ff44";
  ctx.fillText("U1V0", size - cellSize * 2.5, size - 4);
  ctx.fillStyle = "#4444ff";
  ctx.fillText("U0V1", 4, cellSize);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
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
      fallbackTexture.colorSpace = THREE.SRGBColorSpace;
      fallbackTexture.needsUpdate = true;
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