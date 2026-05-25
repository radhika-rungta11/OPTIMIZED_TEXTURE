const app = document.getElementById("app") || document.body;
const bootStatusEl = document.getElementById("bootStatus");

function setBootStatus(message) {
  console.log("[BOOT]", message);
  if (bootStatusEl) {
    bootStatusEl.innerHTML = `<b>${message}</b>`;
  }
}

let THREE;
let OrbitControls;
let OBJExporter;
let loadObjTextureFromFile;
let unwrapOptimizedGeometry;
let bakeTexture;
let ensureIndexedGeometry;

let scene;
let camera;
let renderer;
let controls;

let previewMesh = null;
let debugCanvas = null;

let originalObjInput = null;
let optimizedObjInput = null;
let textureInput = null;
let textureSizeSelect = null;
let bakeBtn = null;
let genCheckerBtn = null;
let downloadBtn = null;
let downloadObjBtn = null;
let downloadMtlBtn = null;
let statusEl = null;
let bakedTextureDownloadUrl = null;
let optimizedObjDownloadUrl = null;
let optimizedMtlDownloadUrl = null;
let isPipelineRunning = false;

async function importOrThrow(path, label) {
  try {
    setBootStatus(`Loading ${label}...`);
    return await import(path);
  } catch (error) {
    console.error(`Failed to import ${label}:`, error);
    throw new Error(`Failed to import ${label}: ${error.message}`);
  }
}

async function loadDependencies() {
  const threeMod = await importOrThrow("three", "three");
  THREE = threeMod;

  const controlsMod = await importOrThrow(
    "three/addons/controls/OrbitControls.js",
    "OrbitControls"
  );
  OrbitControls = controlsMod.OrbitControls;
  const exporterMod = await importOrThrow(
    "three/addons/exporters/OBJExporter.js",
    "OBJExporter"
  );
  OBJExporter = exporterMod.OBJExporter;

  const loadMeshMod = await importOrThrow(
    "./pipeline/loadMesh.js",
    "pipeline/loadMesh.js"
  );
  loadObjTextureFromFile = loadMeshMod.loadObjTextureFromFile;

  const unwrapMod = await importOrThrow(
    "./pipeline/unwrap.js",
    "pipeline/unwrap.js"
  );
  unwrapOptimizedGeometry = unwrapMod.unwrapOptimizedGeometry;

  const bakeMod = await importOrThrow(
    "./pipeline/bake.js",
    "pipeline/bake.js"
  );
  bakeTexture = bakeMod.bakeTexture;

  const utilsMod = await importOrThrow(
    "./pipeline/utils.js",
    "pipeline/utils.js"
  );
  ensureIndexedGeometry = utilsMod.ensureIndexedGeometry;

  if (!OrbitControls) {
    throw new Error("OrbitControls export not found.");
  }
  if (!loadObjTextureFromFile) {
    throw new Error("loadObjTextureFromFile export not found.");
  }
  if (!unwrapOptimizedGeometry) {
    throw new Error("unwrapOptimizedGeometry export not found.");
  }
  if (!bakeTexture) {
    throw new Error("bakeTexture export not found.");
  }
  if (!ensureIndexedGeometry) {
    throw new Error("ensureIndexedGeometry export not found.");
  }
  if (!OBJExporter) {
    throw new Error("OBJExporter export not found.");
  }
}

function initScene() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x202025);

  camera = new THREE.PerspectiveCamera(
    45,
    window.innerWidth / window.innerHeight,
    0.01,
    1000
  );
  camera.position.set(0, 0, 3);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  scene.add(new THREE.HemisphereLight(0xffffff, 0x444444, 1.5));

  const dir = new THREE.DirectionalLight(0xffffff, 1.0);
  dir.position.set(2, 2, 2);
  scene.add(dir);

  window.addEventListener("resize", onWindowResize);
}

function createUI() {
  const existingUI = document.getElementById("textureBakeUI");
  if (existingUI) existingUI.remove();

  const ui = document.createElement("div");
  ui.id = "textureBakeUI";
  ui.style.position = "absolute";
  ui.style.top = "10px";
  ui.style.left = "10px";
  ui.style.zIndex = "20";
  ui.style.padding = "12px";
  ui.style.borderRadius = "10px";
  ui.style.background = "rgba(0,0,0,0.7)";
  ui.style.color = "white";
  ui.style.fontFamily = "Arial, sans-serif";
  ui.style.width = "320px";
  ui.innerHTML = `
    <div style="margin-bottom:10px; font-weight:bold;">Texture Baking Pipeline</div>

    <div style="margin-bottom:8px;">
      <label>Original OBJ:</label><br />
      <input id="originalObjInput" type="file" accept=".obj" />
    </div>

    <div style="margin-bottom:8px;">
      <label>Optimized OBJ:</label><br />
      <input id="optimizedObjInput" type="file" accept=".obj" />
    </div>

    <div style="margin-bottom:8px;">
      <label>Texture Image:</label><br />
      <input id="textureInput" type="file" accept=".png,.jpg,.jpeg" /><br />
      <button id="genCheckerBtn" style="margin-top:4px; padding:4px 8px; font-size:12px; cursor:pointer;">
        Generate UV Checker (no image needed)
      </button>
    </div>

    <div style="margin-bottom:8px;">
      <label>Texture Size:</label><br />
      <select id="textureSizeSelect">
        <option value="512">512</option>
        <option value="1024" selected>1024</option>
        <option value="2048">2048</option>
      </select>
    </div>

    <button id="bakeBtn" style="padding:8px 12px; cursor:pointer;">Bake Texture</button>
    <a
      id="downloadBtn"
      href="#"
      download="optimized_baked_texture.png"
      style="margin-left:8px; color:#9ad6ff; pointer-events:none; opacity:0.5;"
    >
      Download Baked Texture
    </a>
    <a
      id="downloadObjBtn"
      href="#"
      download="optimized_baked_mesh.obj"
      style="margin-left:8px; color:#9ad6ff; pointer-events:none; opacity:0.5;"
    >
      OBJ
    </a>
    <a
      id="downloadMtlBtn"
      href="#"
      download="optimized_baked_mesh.mtl"
      style="margin-left:8px; color:#9ad6ff; pointer-events:none; opacity:0.5;"
    >
      MTL
    </a>

    <div id="status" style="margin-top:10px; font-size:13px;">Status: Ready.</div>
  `;

  document.body.appendChild(ui);

  originalObjInput = document.getElementById("originalObjInput");
  optimizedObjInput = document.getElementById("optimizedObjInput");
  textureInput = document.getElementById("textureInput");
  textureSizeSelect = document.getElementById("textureSizeSelect");
  bakeBtn = document.getElementById("bakeBtn");
  genCheckerBtn = document.getElementById("genCheckerBtn");
  downloadBtn = document.getElementById("downloadBtn");
  downloadObjBtn = document.getElementById("downloadObjBtn");
  downloadMtlBtn = document.getElementById("downloadMtlBtn");
  statusEl = document.getElementById("status");

  bakeBtn.addEventListener("click", () => {
    runPipelineFromUploads();
  });

  genCheckerBtn.addEventListener("click", () => {
    generateAndInjectCheckerTexture();
  });
}

function setStatus(message) {
  console.log("[PIPELINE]", message);
  if (statusEl) {
    statusEl.textContent = `Status: ${message}`;
  }
}

function waitForUiPaint() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function setPipelineRunning(running) {
  isPipelineRunning = running;
  if (!bakeBtn) return;
  bakeBtn.disabled = running;
  bakeBtn.style.opacity = running ? "0.6" : "1";
  bakeBtn.style.cursor = running ? "not-allowed" : "pointer";
  bakeBtn.textContent = running ? "Processing..." : "Bake Texture";
}

function clearOldPreview() {
  if (bakedTextureDownloadUrl) {
    URL.revokeObjectURL(bakedTextureDownloadUrl);
    bakedTextureDownloadUrl = null;
  }

  if (downloadBtn) {
    downloadBtn.href = "#";
    downloadBtn.style.pointerEvents = "none";
    downloadBtn.style.opacity = "0.5";
  }
  if (optimizedObjDownloadUrl) {
    URL.revokeObjectURL(optimizedObjDownloadUrl);
    optimizedObjDownloadUrl = null;
  }
  if (optimizedMtlDownloadUrl) {
    URL.revokeObjectURL(optimizedMtlDownloadUrl);
    optimizedMtlDownloadUrl = null;
  }
  if (downloadObjBtn) {
    downloadObjBtn.href = "#";
    downloadObjBtn.style.pointerEvents = "none";
    downloadObjBtn.style.opacity = "0.5";
  }
  if (downloadMtlBtn) {
    downloadMtlBtn.href = "#";
    downloadMtlBtn.style.pointerEvents = "none";
    downloadMtlBtn.style.opacity = "0.5";
  }

  if (previewMesh) {
    scene.remove(previewMesh);

    if (previewMesh.geometry) {
      previewMesh.geometry.dispose();
    }

    if (previewMesh.material) {
      if (Array.isArray(previewMesh.material)) {
        previewMesh.material.forEach((m) => {
          if (m.map) m.map.dispose();
          m.dispose();
        });
      } else {
        if (previewMesh.material.map) previewMesh.material.map.dispose();
        previewMesh.material.dispose();
      }
    }

    previewMesh = null;
  }

  if (debugCanvas && debugCanvas.parentNode) {
    debugCanvas.parentNode.removeChild(debugCanvas);
    debugCanvas = null;
  }
}

function fitCameraToObject(object) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const maxDim = Math.max(size.x, size.y, size.z);
  const fov = camera.fov * (Math.PI / 180);
  let cameraZ = Math.abs(maxDim / 2 / Math.tan(fov / 2));
  cameraZ *= 2.0;

  camera.position.set(center.x, center.y, center.z + cameraZ);
  camera.near = Math.max(0.01, cameraZ / 100);
  camera.far = cameraZ * 100;
  camera.updateProjectionMatrix();

  controls.target.copy(center);
  controls.update();
}

function getObjectURL(file) {
  return URL.createObjectURL(file);
}

// Generate a UV checker-grid texture (512×512) as a canvas Blob and
// programmatically set it on the texture file input so the pipeline can use
// it without the user supplying an image file.
function generateCheckerTexture(size = 512, cells = 16) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");

  const cellSize = size / cells;
  for (let row = 0; row < cells; row++) {
    for (let col = 0; col < cells; col++) {
      const isLight = (row + col) % 2 === 0;
      ctx.fillStyle = isLight ? "#ffffff" : "#ff6600";
      ctx.fillRect(col * cellSize, row * cellSize, cellSize, cellSize);
    }
  }

  // Draw UV grid labels every 4 cells.
  ctx.fillStyle = "#000";
  ctx.font = `bold ${Math.round(cellSize * 0.9)}px monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const step = Math.max(1, Math.floor(cells / 4));
  for (let row = 0; row < cells; row += step) {
    for (let col = 0; col < cells; col += step) {
      const u = (col / cells).toFixed(1);
      const v = (1 - row / cells).toFixed(1);
      ctx.fillText(`${u},${v}`, (col + 0.5) * cellSize, (row + 0.5) * cellSize);
    }
  }

  return canvas;
}

function generateAndInjectCheckerTexture() {
  const canvas = generateCheckerTexture(512, 16);
  canvas.toBlob((blob) => {
    if (!blob) {
      setStatus("Failed to generate checker texture.");
      return;
    }
    // Create a synthetic File so the existing pipeline code sees it as a
    // texture file upload.
    const file = new File([blob], "checker_uv.png", { type: "image/png" });
    const dt = new DataTransfer();
    dt.items.add(file);
    textureInput.files = dt.files;
    setStatus("UV checker texture generated — click Bake Texture to use it.");
  }, "image/png");
}

async function runPipelineFromUploads() {
  if (isPipelineRunning) return;

  const originalObjFile = originalObjInput?.files?.[0];
  const optimizedObjFile = optimizedObjInput?.files?.[0];
  const textureFile = textureInput?.files?.[0];
  const textureSize = Number(textureSizeSelect?.value || 1024);

  if (!originalObjFile || !optimizedObjFile || !textureFile) {
    setStatus("Please upload original.obj, optimized.obj, and texture.png");
    return;
  }

  clearOldPreview();
  setPipelineRunning(true);

  try {
    setStatus(`Loading original source mesh (${originalObjFile.name})...`);
    const source = await loadObjTextureFromFile({
      objFile: originalObjFile,
      textureFile
    });

    if (!source.texture) {
      throw new Error("Source texture could not be loaded.");
    }

    const sourceTriCount = Math.floor(
      source.mesh.geometry.attributes.position.count / 3
    );
    setStatus(`Source loaded (${sourceTriCount} triangles).`);

    setStatus(`Loading optimized target mesh (${optimizedObjFile.name})...`);
    const target = await loadObjTextureFromFile({
      objFile: optimizedObjFile
    });

    const targetTriCount = Math.floor(
      target.mesh.geometry.attributes.position.count / 3
    );
    setStatus(`Optimized target mesh loaded (${targetTriCount} triangles).`);

    setStatus("Checking source mesh UVs...");
    if (!source.mesh.geometry.attributes.uv) {
      throw new Error(
        "original.obj does not contain UV coordinates. The source mesh must have UVs."
      );
    }

    setStatus("Preparing optimized geometry...");
    let optimizedGeometry = ensureIndexedGeometry(target.mesh.geometry);

    setStatus("Generating new UVs on optimized mesh...");
    optimizedGeometry = await unwrapOptimizedGeometry(optimizedGeometry);

    setStatus("Projecting color and baking new texture...");
    await waitForUiPaint();
    const { bakedTexture, canvas } = await bakeTexture({
      sourceMesh: source.mesh,
      sourceTexture: source.texture,
      targetGeometry: optimizedGeometry,
      textureSize,
      onProgress: (ratio) => {
        const pct = Math.round(ratio * 100);
        setStatus(`Projecting color and baking new texture... ${pct}%`);
      }
    });

    setStatus("Creating preview...");
    const material = new THREE.MeshStandardMaterial({
      map: bakedTexture
    });

    previewMesh = new THREE.Mesh(optimizedGeometry, material);
    scene.add(previewMesh);

    fitCameraToObject(previewMesh);

    debugCanvas = canvas;
    document.body.appendChild(debugCanvas);
    debugCanvas.style.position = "absolute";
    debugCanvas.style.right = "10px";
    debugCanvas.style.top = "10px";
    debugCanvas.style.width = "256px";
    debugCanvas.style.height = "256px";
    debugCanvas.style.border = "1px solid white";
    debugCanvas.style.zIndex = "20";

    bakedTextureDownloadUrl = await new Promise((resolve) => {
      canvas.toBlob((blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        resolve(URL.createObjectURL(blob));
      }, "image/png");
    });

    if (!bakedTextureDownloadUrl) {
      throw new Error("Failed to create baked texture PNG.");
    }

    if (downloadBtn) {
      downloadBtn.href = bakedTextureDownloadUrl;
      downloadBtn.style.pointerEvents = "auto";
      downloadBtn.style.opacity = "1";
    }

    setStatus("Exporting optimized OBJ and MTL...");
    const exportMesh = new THREE.Mesh(
      optimizedGeometry,
      new THREE.MeshStandardMaterial({ name: "OptimizedBakedMaterial" })
    );
    exportMesh.name = "optimized_baked_mesh";

    const exporter = new OBJExporter();
    let objText = exporter.parse(exportMesh);
    if (!objText.includes("mtllib optimized_baked_mesh.mtl")) {
      objText = `mtllib optimized_baked_mesh.mtl\n${objText}`;
    }

    const mtlText = [
      "newmtl OptimizedBakedMaterial",
      "Ka 1.000000 1.000000 1.000000",
      "Kd 1.000000 1.000000 1.000000",
      "Ks 0.000000 0.000000 0.000000",
      "d 1.0",
      "illum 2",
      "map_Kd optimized_baked_texture.png",
      ""
    ].join("\n");

    optimizedObjDownloadUrl = URL.createObjectURL(
      new Blob([objText], { type: "text/plain" })
    );
    optimizedMtlDownloadUrl = URL.createObjectURL(
      new Blob([mtlText], { type: "text/plain" })
    );

    if (downloadObjBtn) {
      downloadObjBtn.href = optimizedObjDownloadUrl;
      downloadObjBtn.style.pointerEvents = "auto";
      downloadObjBtn.style.opacity = "1";
    }
    if (downloadMtlBtn) {
      downloadMtlBtn.href = optimizedMtlDownloadUrl;
      downloadMtlBtn.style.pointerEvents = "auto";
      downloadMtlBtn.style.opacity = "1";
    }

    setStatus("Bake complete. Showing optimized textured mesh.");
  } catch (error) {
    console.error(error);
    setStatus(`Error: ${error.message}`);
  } finally {
    setPipelineRunning(false);
  }
}

function animate() {
  requestAnimationFrame(animate);

  if (controls) controls.update();
  if (renderer && scene && camera) {
    renderer.render(scene, camera);
  }
}

function onWindowResize() {
  if (!camera || !renderer) return;

  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

async function bootstrap() {
  try {
    setBootStatus("Starting main.js...");
    await loadDependencies();
    setBootStatus("Dependencies loaded.");

    initScene();
    createUI();
    setStatus("Ready. Upload files and click Bake Texture.");

    animate();

    setBootStatus("main.js loaded successfully");
  } catch (error) {
    console.error("Bootstrap error:", error);
    setBootStatus(`Bootstrap failed: ${error.message}`);
  }
}

bootstrap();