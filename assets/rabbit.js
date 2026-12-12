(function () {
  "use strict";

  const THREE_URL = "/assets/three.module.js";
  const GLTF_URL  = "/assets/GLTFLoader.js";
  const MODEL_URL = "assets/rabbit.glb";

  const HOME_NX    = 0.72;
  const HOME_NY    = 0.78;
  const BASE_SCALE = 0.52;
  const SLEEP_AFTER_MS = 14000;
  const HEX_BASE   = 0x00C8FF;
  const HEX_CHARGE = 0xA8F0FF;
  const HEX_SLEEP  = 0x003344;
  const RING_COUNT = 48;

  let THREE_mod, GLTFLoader_cls;
  let scene, camera, renderer;
  let rabbitRoot = null;
  let emissiveMat = null;
  let glowSprite  = null;
  let ringPoints  = null;
  let ringPositions = null;
  let rabbitPointLight = null;

  let state = "listen";
  let chargeLevel = 0.0;
  let jumpT       = 0.0;
  let landT       = 0.0;
  let jumpFromNX  = HOME_NX, jumpFromNY = HOME_NY;
  let jumpToNX    = HOME_NX, jumpToNY   = HOME_NY;
  let ptrNX = HOME_NX, ptrNY = HOME_NY;
  let rabbitNX = HOME_NX, rabbitNY = HOME_NY;
  let lastActivityAt = 0;
  let elapsedMs  = 0;
  let canvas3d   = null;
  let playerPatched = false;

  function lerp(a, b, t) { return a + (b - a) * t; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function easeOut(t) { return 1 - (1 - t) * (1 - t); }
  function easeInOut(t) { return t < 0.5 ? 2*t*t : 1 - Math.pow(-2*t+2,2)/2; }

  function normToWorld(nx, ny) {
    const W = canvas3d ? canvas3d.width  : window.innerWidth;
    const H = canvas3d ? canvas3d.height : window.innerHeight;
    const aspect = W / H;
    return { x: (nx - 0.5) * 2.0 * aspect, y: -(ny - 0.5) * 2.0 };
  }

  function buildScene() {
    scene  = new THREE_mod.Scene();
    camera = new THREE_mod.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    camera.position.z = 5;

    // Key light — warm white from upper-left, creates strong highlight
    const keyLight = new THREE_mod.DirectionalLight(0xffffff, 3.2);
    keyLight.position.set(-2.5, 3.5, 4);
    scene.add(keyLight);

    // Fill light — cool electric blue from right, defines the colour identity
    const fillLight = new THREE_mod.DirectionalLight(0x60e0ff, 1.8);
    fillLight.position.set(3, 1, 2);
    scene.add(fillLight);

    // Rim / back light — bright cyan from behind, separates silhouette
    const rimLight = new THREE_mod.DirectionalLight(0x00ffee, 2.4);
    rimLight.position.set(0.5, -1.5, -3);
    scene.add(rimLight);

    // Soft ambient so shadows aren't pure black
    const ambient = new THREE_mod.AmbientLight(0x0a0a1a, 1.0);
    scene.add(ambient);

    // Point light that follows the rabbit for inner glow
    rabbitPointLight = new THREE_mod.PointLight(0x00C8FF, 1.2, 2.5);
    scene.add(rabbitPointLight);

    // Soft glow sprite behind model
    const spriteGeo = new THREE_mod.PlaneGeometry(0.9, 0.9);
    const spriteMat = new THREE_mod.MeshBasicMaterial({
      color: HEX_BASE,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      blending: THREE_mod.AdditiveBlending
    });
    glowSprite = new THREE_mod.Mesh(spriteGeo, spriteMat);
    glowSprite.renderOrder = 0;
    scene.add(glowSprite);

    // Electric landing ring (line loop)
    const ringGeo = new THREE_mod.BufferGeometry();
    ringPositions = new Float32Array(RING_COUNT * 3);
    ringGeo.setAttribute("position", new THREE_mod.BufferAttribute(ringPositions, 3));
    const ringMat = new THREE_mod.LineBasicMaterial({
      color: HEX_CHARGE,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      blending: THREE_mod.AdditiveBlending
    });
    ringPoints = new THREE_mod.LineLoop(ringGeo, ringMat);
    ringPoints.renderOrder = 2;
    scene.add(ringPoints);
  }

  function buildRabbitMesh(gltf) {
    rabbitRoot = new THREE_mod.Group();
    gltf.scene.traverse(function (child) {
      if (child.isMesh) {
        const geo = child.geometry.clone();
        // Recompute normals for proper lighting
        geo.computeVertexNormals();

        // Main body — Phong so direct lights drive the blue visibly without IBL
        emissiveMat = new THREE_mod.MeshPhongMaterial({
          color: new THREE_mod.Color(0x0088ee),
          emissive: new THREE_mod.Color(0x0033aa),
          emissiveIntensity: 1.0,
          specular: new THREE_mod.Color(0x88ddff),
          shininess: 120,
          transparent: false,
          opacity: 1.0,
          depthWrite: true,
        });
        const mesh = new THREE_mod.Mesh(geo, emissiveMat);
        mesh.castShadow = false;
        mesh.renderOrder = 1;
        rabbitRoot.add(mesh);

        // Rim outline — wider, brighter electric cyan
        const rimGeo = geo.clone();
        const rimMat = new THREE_mod.MeshBasicMaterial({
          color: new THREE_mod.Color(0x00f0ff),
          side: THREE_mod.BackSide,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
        });
        const rimMesh = new THREE_mod.Mesh(rimGeo, rimMat);
        rimMesh.scale.setScalar(1.07);
        rimMesh.renderOrder = 0;
        rabbitRoot.add(rimMesh);
      }
    });

    // Auto-fit scale and store as _baseScale
    const box = new THREE_mod.Box3().setFromObject(rabbitRoot);
    const size = new THREE_mod.Vector3();
    box.getSize(size);
    const maxDim = Math.max(size.x, size.y, size.z);
    if (maxDim > 0.001) {
      const s = BASE_SCALE / maxDim;
      rabbitRoot.scale.set(s, s, s);
      rabbitRoot._baseScale = s;
    } else {
      rabbitRoot._baseScale = BASE_SCALE;
    }

    // Rotate to face camera
    rabbitRoot.rotation.y = Math.PI;
    scene.add(rabbitRoot);
  }

  async function loadModel() {
    try {
      const { GLTFLoader } = await import(GLTF_URL);
      return new Promise(function (resolve, reject) {
        new GLTFLoader().load(MODEL_URL, resolve, null, reject);
      });
    } catch (e) {
      return null;
    }
  }

  function updateRing(cx, cy, radius, opacity) {
    for (let i = 0; i < RING_COUNT; i++) {
      const angle = (i / RING_COUNT) * Math.PI * 2;
      const jitter = 1 + (Math.sin(elapsedMs * 0.004 + i * 0.7) * 0.06);
      ringPositions[i * 3]     = cx + Math.cos(angle) * radius * jitter;
      ringPositions[i * 3 + 1] = cy + Math.sin(angle) * radius * 0.38 * jitter;
      ringPositions[i * 3 + 2] = 0;
    }
    ringPoints.geometry.attributes.position.needsUpdate = true;
    ringPoints.material.opacity = opacity;
  }

  function resize() {
    if (!renderer || !canvas3d) return;
    const W = window.innerWidth;
    const H = window.innerHeight * (window.visualViewport ? window.visualViewport.scale : 1);
    const aspect = W / H;
    renderer.setSize(W, H, false);
    camera.left   = -aspect;
    camera.right  =  aspect;
    camera.top    =  1;
    camera.bottom = -1;
    camera.updateProjectionMatrix();
  }


  function tick(ts) {
    requestAnimationFrame(tick);
    const dt = Math.min(ts - (elapsedMs || ts), 80);
    elapsedMs = ts;

    if (!rabbitRoot) return;

    const idle = ts - lastActivityAt;

    // --- State transitions ---
    if (state === "sleep" && idle < SLEEP_AFTER_MS) {
      state = "listen";
    }
    if (state !== "sleep" && idle > SLEEP_AFTER_MS) {
      state = "sleep";
      chargeLevel = 0;
    }

    // --- Smooth rabbit position toward pointer or home ---
    const targetNX = (state === "sleep") ? HOME_NX : ptrNX;
    const targetNY = (state === "sleep") ? HOME_NY : ptrNY;
    const lerpSpeed = state === "jump" ? 0 : (1 - Math.exp(-dt * 0.004));
    if (state !== "jump" && state !== "land") {
      rabbitNX += (targetNX - rabbitNX) * lerpSpeed;
      rabbitNY += (targetNY - rabbitNY) * lerpSpeed;
    }

    // --- Jump arc ---
    let posNX = rabbitNX, posNY = rabbitNY;
    if (state === "jump") {
      jumpT = clamp(jumpT + dt * 0.0025, 0, 1);
      const t = easeInOut(jumpT);
      posNX = lerp(jumpFromNX, jumpToNX, t);
      posNY = lerp(jumpFromNY, jumpToNY, t) - Math.sin(jumpT * Math.PI) * 0.14;
      rabbitNX = posNX;
      rabbitNY = posNY;
      if (jumpT >= 1) { state = "land"; landT = 0; }
    }

    // --- Landing electric ring ---
    if (state === "land") {
      landT = clamp(landT + dt * 0.003, 0, 1);
      if (landT >= 1) { state = "listen"; }
    }

    // --- Charge breathing ---
    if (state === "charge") {
      chargeLevel = clamp(chargeLevel + dt * 0.00055, 0, 1);
    } else if (state !== "jump") {
      chargeLevel = clamp(chargeLevel - dt * 0.0012, 0, 1);
    }

    // --- Convert normalised → world coords ---
    const W = canvas3d.width;
    const H = canvas3d.height;
    const aspect = W / H;
    function nw(nx, ny) {
      return { x: (nx - 0.5) * 2.0 * aspect, y: -(ny - 0.5) * 2.0 };
    }
    const wp = nw(posNX, posNY);

    // --- Idle bobbing ---
    const bob = Math.sin(ts * 0.0018) * 0.015;
    const tilt = (ptrNX - posNX) * 0.5;

    rabbitRoot.position.set(wp.x, wp.y + bob, 0);
    rabbitRoot.rotation.z = tilt;

    // Ear/body squash on land
    const landSquash = state === "land" ? 1 - Math.sin(easeOut(landT) * Math.PI) * 0.18 : 1;
    const chargeGrow = 1 + chargeLevel * 0.12;
    const jumpStretch = state === "jump" ? (1 + Math.sin(jumpT * Math.PI) * 0.14) : 1;
    const bs = rabbitRoot._baseScale || BASE_SCALE;
    rabbitRoot.scale.set(
      bs * chargeGrow * landSquash,
      bs * chargeGrow * jumpStretch / Math.max(landSquash, 0.01),
      bs
    );

    // Update point light to follow rabbit
    if (rabbitPointLight) {
      rabbitPointLight.position.set(wp.x, wp.y + bob, 1.5);
      rabbitPointLight.intensity = 0.8 + chargeLevel * 2.0;
      rabbitPointLight.color.set(chargeLevel > 0.5 ? 0xaaeeff : 0x00C8FF);
    }

    // --- Emissive material colour ---
    const sleepFade  = state === "sleep" ? clamp(1 - (idle - SLEEP_AFTER_MS) / 1200, 0, 1) : 1;
    const baseCol    = new THREE_mod.Color(0x0088ee);
    const chargeCol  = new THREE_mod.Color(0x88eeff);
    const sleepCol   = new THREE_mod.Color(0x002244);
    const curCol     = state === "sleep"
      ? sleepCol
      : baseCol.clone().lerp(chargeCol, chargeLevel);
    emissiveMat.color.copy(curCol);
    emissiveMat.emissive.copy(curCol.clone().multiplyScalar(0.5));
    emissiveMat.emissiveIntensity = (1.0 + chargeLevel * 2.5 + Math.sin(ts * 0.003) * 0.1) * sleepFade;

    // --- Glow sprite ---
    glowSprite.position.set(wp.x, wp.y + bob, -0.1);
    const glowScale = 0.22 + chargeLevel * 0.35 + (state === "land" ? easeOut(1 - landT) * 0.28 : 0);
    glowSprite.scale.setScalar(glowScale);
    glowSprite.material.opacity = (0.12 + chargeLevel * 0.28) * sleepFade;
    glowSprite.material.color.copy(curCol);

    // --- Landing ring ---
    if (state === "land") {
      const r = easeOut(landT) * aspect * 0.28;
      const opacity = (1 - landT) * 0.85;
      updateRing(wp.x, wp.y, r, opacity);
    } else {
      ringPoints.material.opacity = 0;
    }

    renderer.render(scene, camera);
  }


  function patchPlayer() {
    if (playerPatched || !window.zoomPlayer) return;
    playerPatched = true;
    const player = window.zoomPlayer;

    const origUpdateHand = player.updateHandPointer?.bind(player);
    if (origUpdateHand) {
      player.updateHandPointer = function (opts) {
        origUpdateHand(opts);
        onHandPointer(opts);
      };
    }

    const origPulse = player.triggerPulse?.bind(player);
    if (origPulse) {
      player.triggerPulse = function (nx, ny, strong, reverse) {
        origPulse(nx, ny, strong, reverse);
        onPulse(nx, ny, strong, reverse);
      };
    }

    const origRelease = player.releaseHand?.bind(player);
    if (origRelease) {
      player.releaseHand = function () {
        origRelease();
        onReleaseHand();
      };
    }

    // Also listen for pointer events directly on the main canvas
    const mainCanvas = document.getElementById("zc");
    if (mainCanvas) {
      mainCanvas.addEventListener("pointermove", function (e) {
        ptrNX = clamp(e.clientX / window.innerWidth,  0, 1);
        ptrNY = clamp(e.clientY / window.innerHeight, 0, 1);
        lastActivityAt = performance.now();
        if (state === "sleep") state = "listen";
      }, { passive: true });

      mainCanvas.addEventListener("pointerdown", function () {
        lastActivityAt = performance.now();
        if (state === "listen") state = "charge";
      }, { passive: true });

      mainCanvas.addEventListener("pointerup", function () {
        if (state === "charge" && chargeLevel > 0.15) {
          doJump();
        } else {
          state = "listen";
        }
        lastActivityAt = performance.now();
      }, { passive: true });
    }
  }

  function onHandPointer(opts) {
    lastActivityAt = performance.now();
    ptrNX = clamp(opts.x, 0, 1);
    ptrNY = clamp(opts.y, 0, 1);
    if (opts.holding) {
      if (state === "listen") state = "charge";
    }
    if (state === "sleep") state = "listen";
  }

  function onPulse(nx, ny, strong) {
    lastActivityAt = performance.now();
    if (strong && chargeLevel > 0.12) {
      doJump();
    }
  }

  function onReleaseHand() {
    if (state === "charge" && chargeLevel > 0.15) {
      doJump();
    } else if (state === "charge") {
      state = "listen";
    }
  }

  function doJump() {
    jumpFromNX = rabbitNX;
    jumpFromNY = rabbitNY;
    // land near pointer but not on top of it
    const spread = 0.18 + Math.random() * 0.14;
    const angle  = Math.random() * Math.PI * 2;
    jumpToNX = clamp(ptrNX + Math.cos(angle) * spread * 0.5, 0.08, 0.92);
    jumpToNY = clamp(ptrNY + Math.sin(angle) * spread * 0.28, 0.1, 0.9);
    state    = "jump";
    jumpT    = 0;
  }

  async function init() {
    // Create transparent overlay canvas
    canvas3d = document.createElement("canvas");
    canvas3d.style.cssText = [
      "position:fixed", "inset:0", "width:100vw", "height:100dvh",
      "z-index:7", "pointer-events:none"
    ].join(";");
    document.body.appendChild(canvas3d);

    const THREE_IMPORT = await import(THREE_URL);
    const THREE = THREE_IMPORT.default || THREE_IMPORT;
    THREE_mod = THREE;

    renderer = new THREE_mod.WebGLRenderer({
      canvas: canvas3d,
      alpha: true,
      antialias: true,
      premultipliedAlpha: false
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);

    buildScene();
    resize();
    window.addEventListener("resize", resize);

    lastActivityAt = performance.now();

    const gltf = await loadModel();
    if (gltf) {
      buildRabbitMesh(gltf);
    } else {
      // Fallback: a glowing torus knot
      const geo = new THREE_mod.TorusKnotGeometry(0.12, 0.04, 80, 12);
      emissiveMat = new THREE_mod.MeshStandardMaterial({
        color: HEX_BASE, emissive: new THREE_mod.Color(HEX_BASE),
        emissiveIntensity: 1.2, metalness: 0.3, roughness: 0.3,
        transparent: true, opacity: 0.92
      });
      const mesh = new THREE_mod.Mesh(geo, emissiveMat);
      mesh.renderOrder = 1;
      rabbitRoot = new THREE_mod.Group();
      rabbitRoot.add(mesh);
      scene.add(rabbitRoot);
    }

    // Patch player as soon as it is ready
    if (window.zoomPlayer) {
      patchPlayer();
    } else {
      const obs = setInterval(function () {
        if (window.zoomPlayer) {
          clearInterval(obs);
          patchPlayer();
        }
      }, 120);
    }

    requestAnimationFrame(tick);
  }

  // Derive _baseScale once after model loads, inside init after buildRabbitMesh
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  window.rabbitController = {
    getState: function () { return { state, chargeLevel }; },
    jump: doJump
  };

})();


