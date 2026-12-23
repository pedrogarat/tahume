import * as THREE from 'three/webgpu';
import { pass } from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { StormAudioEngine } from './audio.js';
import { FishSonarSystem } from './sonar.js';
import {
  attachVolumetricShipHalos,
  createWetHullNormalMap,
  createStormCoastline,
  ShipDamageFX,
  WreckSurfaceSmoke,
} from './environment.js';
import {
  createTSLOcean,
  createNoise2D,
  sampleWaveHeight,
  DEFAULT_OCEAN_PARAMS,
  KelvinWakeRibbon,
  BowSplashSystem,
} from './ocean.js';

// ============================================================================
// TAHUME UL-666 — Thunder Passage Cinema Edition (WebGPU + TSL + Bloom + Audio)
// ============================================================================

const STORM_HORIZON = new THREE.Color(0x4a5764);
const SUNNY_HORIZON = new THREE.Color(0x9bc4e2);

function createStormSkyTexture() {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;
  const noise = createNoise2D(777);

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const elev = Math.max(0, 1.0 - v * 2.0);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const fbm =
        0.52 * noise(u, v * 1.4, 4, 4) +
        0.28 * noise(u, v * 1.4, 9, 8) +
        0.14 * noise(u, v * 1.4, 20, 16) +
        0.06 * noise(u, v * 1.4, 40, 32);

      const horizonBand = Math.exp(-Math.pow((v - 0.50) / 0.12, 2));
      // Bright silver-white break in storm clouds aligned with ocean specular glitter!
      const silverBreak = Math.pow(Math.max(0, Math.cos((u - 0.32) * Math.PI * 2)), 4.0) * horizonBand;

      let r = 18 + horizonBand * 56 + silverBreak * 110 + fbm * (26 + elev * 24) * (1 - horizonBand * 0.7);
      let g = 24 + horizonBand * 62 + silverBreak * 118 + fbm * (30 + elev * 26) * (1 - horizonBand * 0.7);
      let b = 31 + horizonBand * 68 + silverBreak * 124 + fbm * (34 + elev * 28) * (1 - horizonBand * 0.7);

      if (v > 0.52) {
        const below = Math.min(1, (v - 0.52) / 0.16);
        r = r * (1 - below) + 12 * below;
        g = g * (1 - below) + 18 * below;
        b = b * (1 - below) + 24 * below;
      }

      const idx = (y * w + x) * 4;
      data[idx] = Math.min(255, Math.max(0, Math.round(r)));
      data[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
      data[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSunnySkyTexture() {
  const w = 1024;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(w, h);
  const data = img.data;
  const noise = createNoise2D(404);

  for (let y = 0; y < h; y++) {
    const v = y / (h - 1);
    const elev = Math.max(0, 1.0 - v * 2.0);
    for (let x = 0; x < w; x++) {
      const u = x / w;
      const cloudNoise =
        0.55 * noise(u, v * 1.6, 5, 4) +
        0.30 * noise(u, v * 1.6, 12, 8) +
        0.15 * noise(u, v * 1.6, 26, 18);
      const clouds = Math.max(0, (cloudNoise - 0.54) / 0.35) * Math.sin(Math.min(1, elev) * Math.PI);

      const hz = Math.pow(1.0 - elev, 1.85);
      let r = 34 * (1 - hz) + 155 * hz + clouds * 95;
      let g = 102 * (1 - hz) + 196 * hz + clouds * 65;
      let b = 186 * (1 - hz) + 226 * hz + clouds * 35;

      const sunAz = Math.cos((u - 0.32) * Math.PI * 2);
      const sunEl = Math.exp(-Math.pow((v - 0.31) / 0.08, 2));
      const sunGlow = Math.pow(Math.max(0, sunAz), 24.0) * sunEl;
      r += sunGlow * 130;
      g += sunGlow * 115;
      b += sunGlow * 75;

      if (v > 0.51) {
        const below = Math.min(1, (v - 0.51) / 0.14);
        r = r * (1 - below) + 24 * below;
        g = g * (1 - below) + 74 * below;
        b = b * (1 - below) + 128 * below;
      }

      const idx = (y * w + x) * 4;
      data[idx] = Math.min(255, Math.max(0, Math.round(r)));
      data[idx + 1] = Math.min(255, Math.max(0, Math.round(g)));
      data[idx + 2] = Math.min(255, Math.max(0, Math.round(b)));
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildLightningBolt(start, end) {
  const pts = [];
  function subdivide(a, b, displace, depth) {
    if (depth === 0) {
      pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
      return;
    }
    const mid = a.clone().lerp(b, 0.5);
    mid.x += (Math.random() - 0.5) * displace;
    mid.z += (Math.random() - 0.5) * displace;
    subdivide(a, mid, displace * 0.55, depth - 1);
    subdivide(mid, b, displace * 0.55, depth - 1);
    if (depth === 3 && Math.random() < 0.80) {
      const branchEnd = mid.clone().add(
        new THREE.Vector3((Math.random() - 0.5) * 34, -26 - Math.random() * 20, (Math.random() - 0.5) * 18)
      );
      subdivide(mid, branchEnd, displace * 0.45, depth - 1);
    }
  }
  subdivide(start, end, 26, 4);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  return geo;
}

async function init() {
  // Detect mobile device for agile physics & high-FPS performance tuning (desktop untouched!)
  const isMobile =
    window.matchMedia('(max-width: 768px)').matches ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  // --- WebGPU Renderer ---
  const renderer = new THREE.WebGPURenderer({ antialias: !isMobile });
  renderer.setPixelRatio(isMobile ? 0.85 : Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  document.body.appendChild(renderer.domElement);

  await renderer.init();

  const backendBadge = document.getElementById('backend-badge');
  const isWebGPU = Boolean(renderer.backend && renderer.backend.isWebGPUBackend);
  backendBadge.textContent = isWebGPU ? 'THREE.JS · WEBGPU + TSL' : 'THREE.JS · WEBGL2 + TSL';

  // --- Scene, Sky Domes & Horizon Fog ---
  const scene = new THREE.Scene();
  const stormSkyTex = createStormSkyTexture();
  const sunnySkyTex = createSunnySkyTexture();
  scene.background = stormSkyTex;
  scene.environment = stormSkyTex;
  scene.environmentIntensity = 1.25;

  const activeFogColor = STORM_HORIZON.clone();
  scene.fog = new THREE.FogExp2(activeFogColor.getHex(), 0.0038);

  // --- Camera & OrbitControls ---
  const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.5, 2400);
  camera.position.set(16, 10.0, -32);

  const orbitControls = new OrbitControls(camera, renderer.domElement);
  orbitControls.enableDamping = true;
  orbitControls.dampingFactor = 0.06;
  orbitControls.maxPolarAngle = Math.PI * 0.49;
  orbitControls.minDistance = 14;
  orbitControls.maxDistance = 180;
  orbitControls.enabled = false;

  // --- WebGPU PostProcessing (Bloom on desktop; direct fast render on mobile for 50-60 FPS!) ---
  let postProcessing = null;
  if (!isMobile) {
    try {
      postProcessing = new THREE.PostProcessing(renderer);
      const scenePass = pass(scene, camera);
      const scenePassColor = scenePass.getTextureNode('output');
      const bloomPass = bloom(scenePassColor, 0.16, 0.35, 1.18);
      postProcessing.outputNode = scenePassColor.add(bloomPass);
    } catch (e) {
      console.warn('PostProcessing fallback:', e);
      postProcessing = null;
    }
  }

  // --- Lighting ---
  const hemiLight = new THREE.HemisphereLight(0x829bb5, 0x0b121a, 0.78);
  scene.add(hemiLight);

  const mainDirLight = new THREE.DirectionalLight(0xc8ddf2, 1.65);
  mainDirLight.position.set(-85, 38, 120);
  scene.add(mainDirLight);

  const fillDirLight = new THREE.DirectionalLight(0x5c748c, 0.42);
  fillDirLight.position.set(60, 42, -55);
  scene.add(fillDirLight);

  // Lightning flash + 3D forked bolt
  const lightningLight = new THREE.DirectionalLight(0xe8f4ff, 0.0);
  scene.add(lightningLight);

  const boltMat = new THREE.LineBasicMaterial({ color: 0xf4faff, transparent: true, opacity: 0.0 });
  const lightningBolt = new THREE.LineSegments(
    buildLightningBolt(new THREE.Vector3(0, 120, 220), new THREE.Vector3(10, 0, 220)),
    boltMat
  );
  lightningBolt.frustumCulled = false;
  scene.add(lightningBolt);

  // --- 100% GPU TSL Ocean + Wake + Splash/Mist + Sea Cliffs ---
  const ocean = createTSLOcean(isMobile);
  scene.add(ocean.mesh);

  const wakeRibbon = new KelvinWakeRibbon(isMobile);
  scene.add(wakeRibbon.mesh);

  const bowSplash = new BowSplashSystem(isMobile);
  scene.add(bowSplash.group);

  const coastline = createStormCoastline();
  const seaCliffs = coastline.group;
  scene.add(seaCliffs);

  // --- Rain Particle System ---
  const RAIN_COUNT = isMobile ? 350 : 2600;
  const rainPositions = new Float32Array(RAIN_COUNT * 6);
  for (let i = 0; i < RAIN_COUNT; i++) {
    const rx = (Math.random() - 0.5) * 145;
    const ry = Math.random() * 58;
    const rz = (Math.random() - 0.5) * 145;
    const idx = i * 6;
    rainPositions[idx] = rx;
    rainPositions[idx + 1] = ry;
    rainPositions[idx + 2] = rz;
    rainPositions[idx + 3] = rx - 0.28;
    rainPositions[idx + 4] = ry - 0.95;
    rainPositions[idx + 5] = rz - 0.16;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.LineBasicMaterial({ color: 0xaec6da, transparent: true, opacity: 0.12 });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  scene.add(rainLines);

  // --- Ship Root & Dynamic Rig ---
  const shipPivot = new THREE.Group();
  const shipHullGroup = new THREE.Group();
  shipPivot.add(shipHullGroup);
  scene.add(shipPivot);

  // Volumetric Light Halos + 3D Hull Damage Smoke & Fire FX + Surface Wreck Smoke
  const shipHalos = attachVolumetricShipHalos(shipHullGroup);
  const damageFX = new ShipDamageFX(shipHullGroup);
  const wreckSmoke = new WreckSurfaceSmoke(scene);

  const bridgeWarmLight = new THREE.PointLight(0xff9636, 28, 20, 1.5);
  bridgeWarmLight.position.set(0, 5.4, 3.8);
  shipHullGroup.add(bridgeWarmLight);

  const aftDeckLight = new THREE.PointLight(0xffbe74, 18, 18, 1.5);
  aftDeckLight.position.set(0, 5.0, -9.0);
  shipHullGroup.add(aftDeckLight);

  const navPortLight = new THREE.PointLight(0xff2a20, 9, 14, 1.8);
  navPortLight.position.set(3.2, 6.2, 4.0);
  shipHullGroup.add(navPortLight);

  const navStbdLight = new THREE.PointLight(0x20ff5a, 9, 14, 1.8);
  navStbdLight.position.set(-3.2, 6.2, 4.0);
  shipHullGroup.add(navStbdLight);

  const searchlight = new THREE.SpotLight(0xfff1d6, 145, 190, Math.PI / 7, 0.55, 1.1);
  searchlight.position.set(0, 7.0, 5.2);
  const searchTarget = new THREE.Object3D();
  searchTarget.position.set(0, 0.0, 52.0);
  shipHullGroup.add(searchlight);
  shipHullGroup.add(searchTarget);
  searchlight.target = searchTarget;

  const animParts = { propeller: null, rudder: null, radars: [] };
  // Breakable / deformable ship parts on heavy damage
  const breakableParts = {}; // name -> { mesh, origPos, origRot, broken: false, fallVel }

  // --- Load tahume.glb + enhance wet-metal bump sheen ---
  const loader = new GLTFLoader();
  const loadingEl = document.getElementById('loading');
  const loadingText = document.getElementById('loading-text');
  const wetNormalMap = createWetHullNormalMap();

  try {
    const gltf = await loader.loadAsync('./tahume.glb', (xhr) => {
      if (xhr.total > 0) {
        const pct = Math.min(100, Math.round((xhr.loaded / xhr.total) * 100));
        loadingText.textContent = `Cargando TAHUME (${pct}%)…`;
      }
    });

    const model = gltf.scene;
    model.traverse((child) => {
      if (child.isMesh) {
        if (child.material) {
          child.material.envMapIntensity = 1.65;
          if (child.name.includes('Hull') || child.name.includes('White_Paint') || child.name.includes('Deck')) {
            child.material.normalMap = wetNormalMap;
            child.material.normalScale = new THREE.Vector2(0.35, 0.35);
            child.material.needsUpdate = true;
          }
        }
        if (child.name === 'Anim_Propeller') animParts.propeller = child;
        else if (child.name === 'Anim_Rudder') animParts.rudder = child;
        else if (child.name.startsWith('Anim_Radar_')) animParts.radars.push(child);

        // Register breakable parts so they visibly bend/detach when damaged!
        if (
          child.name === 'Static_Crane_Green' ||
          child.name === 'Static_Lifebuoy_Orange' ||
          child.name === 'Static_Blue_Tarp' ||
          child.name.startsWith('Anim_Radar_')
        ) {
          breakableParts[child.name] = {
            mesh: child,
            origPos: child.position.clone(),
            origRot: child.rotation.clone(),
            broken: false,
            falling: false,
            vel: new THREE.Vector3(),
            rotVel: new THREE.Vector3(),
          };
        }
      }
    });

    shipHullGroup.add(model);
    loadingEl.classList.add('hidden');
  } catch (err) {
    console.error('Error cargando tahume.glb:', err);
    loadingText.textContent = 'Error cargando /tahume.glb. Revisa la consola.';
  }

  // --- Spatialized Storm Audio & Marine Sonar Game ---
  const audio = new StormAudioEngine();
  const sonarCanvas = document.getElementById('sonar-canvas');
  const sonar = new FishSonarSystem(scene, sonarCanvas, audio, coastline);

  const sonarBox = document.getElementById('sonar-box');
  const btnSonarToggle = document.getElementById('btn-sonar-toggle');
  const elSonarDist = document.getElementById('sonar-dist');
  const elSonarSpecies = document.getElementById('sonar-species');
  const elSonarDepth = document.getElementById('sonar-depth');
  const btnFish = document.getElementById('btn-fish');
  const haulBarWrap = document.getElementById('haul-bar-wrap');
  const haulBarFill = document.getElementById('haul-bar-fill');
  const elKg = document.getElementById('val-kg');
  const elEuros = document.getElementById('val-euros');
  const catchToast = document.getElementById('catch-toast');
  let toastTimer = 0;

  function showToast(msg, borderColor = 'rgba(74, 222, 128, 0.65)') {
    catchToast.textContent = msg;
    catchToast.style.borderColor = borderColor;
    catchToast.classList.remove('hidden');
    toastTimer = 4.2;
  }

  function toggleSonar() {
    const hidden = sonarBox.classList.toggle('hidden');
    btnSonarToggle.classList.toggle('active', !hidden);
  }
  btnSonarToggle.addEventListener('click', toggleSonar);
  btnFish.addEventListener('click', () => sonar.startHauling());

  // --- 3-Minute Fishing Session Timer & Persistent High-Score Records ---
  const SESSION_SECONDS = 180; // 3 minutes
  const RECORDS_KEY = 'tahume_webgpu_records_v1';
  const CAPTAIN_KEY = 'tahume_captain_name';

  let timeLeft = SESSION_SECONDS;
  let lastBeepSec = 11;
  let sessionEnded = false;
  let scoreSavedForSession = false;

  // --- Hull Damage & Sinking State ---
  const hullDamage = { bow: 0, mid: 0, stern: 0 };
  let crashCooldown = 0;
  let alarmTimer = 0;
  let damagedListSign = 1;
  let isSinking = false;
  let sinkProgress = 0; // 0 .. 1 (1 = fully sunk beneath waves)
  let sunkModalTimer = -1;

  const elIntegrity = document.getElementById('val-integrity');
  const elHullNote = document.getElementById('hull-status-note');
  const svgZones = {
    bow: document.getElementById('dmg-bow'),
    mid: document.getElementById('dmg-mid'),
    stern: document.getElementById('dmg-stern'),
  };

  function getHullIntegrity() {
    const avgDmg = (hullDamage.bow + hullDamage.mid + hullDamage.stern) / 3.0;
    return Math.max(0, Math.round(100 - avgDmg));
  }

  function applyZoneDamage(zone, amount) {
    // Primary damage on hit zone + structural shock spillover so integrity can reach 0%!
    const prev = hullDamage[zone];
    const next = prev + amount;
    hullDamage[zone] = Math.min(100, next);
    const overflow = Math.max(0, next - 100) + amount * 0.28;
    const neighbors = zone === 'bow' ? ['mid'] : zone === 'stern' ? ['mid'] : ['bow', 'stern'];
    for (const nb of neighbors) {
      hullDamage[nb] = Math.min(100, hullDamage[nb] + overflow / neighbors.length);
    }

    // Trigger visible falling / bent ship parts on heavy structural damage!
    if (hullDamage.bow >= 45 && breakableParts['Static_Crane_Green'] && !breakableParts['Static_Crane_Green'].broken) {
      const bp = breakableParts['Static_Crane_Green'];
      bp.broken = true;
      bp.falling = true;
      bp.vel.set(2.5, 2.2, 1.5);
      bp.rotVel.set(0.9, 0.4, 1.4);
    }
    if (hullDamage.mid >= 40) {
      for (const rName of ['Anim_Radar_0', 'Anim_Radar_1', 'Anim_Radar_2']) {
        const bp = breakableParts[rName];
        if (bp && !bp.broken) {
          bp.broken = true;
          bp.falling = true;
          bp.vel.set((Math.random() - 0.5) * 3.5, 2.8, (Math.random() - 0.5) * 2.5);
          bp.rotVel.set(1.8, 1.2, 1.5);
        }
      }
      if (breakableParts['Static_Blue_Tarp'] && !breakableParts['Static_Blue_Tarp'].broken) {
        breakableParts['Static_Blue_Tarp'].broken = true;
        breakableParts['Static_Blue_Tarp'].mesh.rotation.z = 0.55;
      }
    }
    if (hullDamage.stern >= 45 && breakableParts['Static_Lifebuoy_Orange'] && !breakableParts['Static_Lifebuoy_Orange'].broken) {
      const bp = breakableParts['Static_Lifebuoy_Orange'];
      bp.broken = true;
      bp.falling = true;
      bp.vel.set(-2.2, 1.8, -1.2);
      bp.rotVel.set(1.1, 0.8, 1.3);
    }
    const curInt = getHullIntegrity();
    if (curInt < 20 && !isSinking) {
      isSinking = true;
      sinkProgress = 0;
      sunkModalTimer = -1;
      wreckSmoke.activate(shipState.x, shipState.z);
      audio.playSinkingFlood();
      audio.playEndSiren();
      showToast('🚨 ¡VÍA DE AGUA CRÍTICA (<20%)! EL TAHUME SE ESTÁ HUNDIENDO', 'rgba(239, 68, 68, 0.95)');
    }
    updateHullStatusUI();
  }

  function resetBreakableParts() {
    for (const bp of Object.values(breakableParts)) {
      bp.broken = false;
      bp.falling = false;
      bp.mesh.position.copy(bp.origPos);
      bp.mesh.rotation.copy(bp.origRot);
      bp.mesh.visible = true;
    }
  }

  function updateHullStatusUI() {
    const integrity = getHullIntegrity();
    elIntegrity.textContent = `${integrity}%`;
    elIntegrity.style.color = integrity > 70 ? '#4ade80' : integrity > 35 ? '#facc15' : '#f87171';

    for (const [z, el] of Object.entries(svgZones)) {
      if (!el) continue;
      const d = hullDamage[z];
      el.classList.remove('ok', 'warn', 'crit');
      el.classList.add(d >= 40 ? 'crit' : d >= 15 ? 'warn' : 'ok');
    }

    const speedPct = Math.round((0.25 + 0.75 * (integrity / 100)) * 100);
    if (isSinking) {
      elHullNote.textContent = sinkProgress >= 1 ? '☠️ TAHUME HUNDIDO EN EL FONDO' : '🌊 ¡HUNDIÉNDOSE! ABANDONEN EL BUQUE';
      elHullNote.style.color = '#ef4444';
    } else if (integrity >= 95) {
      elHullNote.textContent = 'Casco intacto · 100% potencia';
      elHullNote.style.color = '#93acc4';
    } else if (integrity > 50) {
      elHullNote.textContent = `⚠️ Avería estructural · Vel. máx ${speedPct}%`;
      elHullNote.style.color = '#fde047';
    } else {
      elHullNote.textContent = `🚨 ¡ALARMA / INCENDIO! · Vel. ${speedPct}%`;
      elHullNote.style.color = '#fca5a5';
    }
  }

  const timerPill = document.getElementById('timer-pill');
  const elTimer = document.getElementById('val-timer');
  const elBest = document.getElementById('val-best');
  const btnRecords = document.getElementById('btn-records');
  const recordsModal = document.getElementById('records-modal');
  const recordsTitle = document.getElementById('records-title');
  const sessionSummary = document.getElementById('session-summary');
  const newRecordBadge = document.getElementById('new-record-badge');
  const sumEuros = document.getElementById('sum-euros');
  const sumKg = document.getElementById('sum-kg');
  const sumCatches = document.getElementById('sum-catches');
  const saveScoreRow = document.getElementById('save-score-row');
  const inputCaptain = document.getElementById('input-captain');
  const btnSaveRecord = document.getElementById('btn-save-record');
  const leaderboardList = document.getElementById('leaderboard-list');
  const btnNewMarea = document.getElementById('btn-new-marea');
  const btnCloseRecords = document.getElementById('btn-close-records');

  const savedCaptain = localStorage.getItem(CAPTAIN_KEY);
  if (savedCaptain) inputCaptain.value = savedCaptain;

  function loadRecords() {
    try {
      const raw = localStorage.getItem(RECORDS_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  function saveRecords(list) {
    try {
      localStorage.setItem(RECORDS_KEY, JSON.stringify(list));
    } catch {}
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function renderLeaderboard() {
    const recs = loadRecords();
    const best = recs.length > 0 ? recs[0].euros : 0;
    elBest.textContent = `${best.toLocaleString('es-ES')} €`;

    if (recs.length === 0) {
      leaderboardList.innerHTML = '<div class="lb-empty">Aún no hay récords registrados. ¡Completa una marea de 3 minutos!</div>';
      return;
    }
    leaderboardList.innerHTML = recs
      .map(
        (r, i) => `
        <div class="lb-row ${i === 0 ? 'top1' : ''}">
          <span class="lb-rank">#${i + 1}</span>
          <span class="lb-name">${r.name.replace(/</g, '&lt;')}</span>
          <span class="lb-kg">${r.kg.toLocaleString('es-ES')} kg</span>
          <span class="lb-eur">${r.euros.toLocaleString('es-ES')} €</span>
        </div>`
      )
      .join('');
  }

  function openRecordsModal(isEndOfSession) {
    renderLeaderboard();
    recordsModal.classList.remove('hidden');
    if (isEndOfSession) {
      recordsTitle.textContent = isSinking ? '☠️ ¡Naufragio! El Tahume se ha hundido' : '⏱ Fin de Marea (03:00)';
      sessionSummary.style.display = 'block';
      sumEuros.textContent = `${sonar.totalEuros.toLocaleString('es-ES')} €`;
      sumKg.textContent = `${sonar.totalKg.toLocaleString('es-ES')} kg`;
      sumCatches.textContent = String(sonar.catchesCount);

      const recs = loadRecords();
      const isNewBest = sonar.totalEuros > 0 && (recs.length === 0 || sonar.totalEuros > recs[0].euros);
      newRecordBadge.classList.toggle('hidden', !isNewBest);
      saveScoreRow.classList.toggle('hidden', scoreSavedForSession || sonar.totalEuros <= 0);
    } else {
      recordsTitle.textContent = '🏆 Récords del Gran Sol';
      sessionSummary.style.display = 'none';
    }
  }

  function startNewMarea() {
    timeLeft = SESSION_SECONDS;
    lastBeepSec = 11;
    sessionEnded = false;
    scoreSavedForSession = false;
    hullDamage.bow = 0;
    hullDamage.mid = 0;
    hullDamage.stern = 0;
    isSinking = false;
    sinkProgress = 0;
    sunkModalTimer = -1;
    damageFX.reset();
    wreckSmoke.reset();
    resetBreakableParts();
    updateHullStatusUI();
    shipState.x = 0;
    shipState.z = 0;
    shipState.yaw = 0;
    shipState.speed = 4.2;
    shipState.throttle = 0.50;
    sonar.resetSession(0, 0);
    elKg.textContent = '0';
    elEuros.textContent = '0 €';
    elTimer.textContent = formatTime(timeLeft);
    timerPill.classList.remove('warn', 'danger');
    recordsModal.classList.add('hidden');
    if (isPaused) togglePause();
    showToast('⚓ ¡Nueva marea de 3 minutos iniciada! Esquiva los islotes con el sonar.', 'rgba(56, 189, 248, 0.75)');
  }

  btnSaveRecord.addEventListener('click', () => {
    if (scoreSavedForSession) return;
    const name = (inputCaptain.value || 'Patrón Tahume').trim().slice(0, 18) || 'Patrón Tahume';
    localStorage.setItem(CAPTAIN_KEY, name);
    const recs = loadRecords();
    recs.push({
      name,
      euros: sonar.totalEuros,
      kg: sonar.totalKg,
      catches: sonar.catchesCount,
      date: new Date().toLocaleDateString('es-ES'),
    });
    recs.sort((a, b) => b.euros - a.euros || b.kg - a.kg);
    saveRecords(recs.slice(0, 5));
    scoreSavedForSession = true;
    saveScoreRow.classList.add('hidden');
    renderLeaderboard();
  });

  btnRecords.addEventListener('click', () => openRecordsModal(sessionEnded));
  btnNewMarea.addEventListener('click', startNewMarea);
  btnCloseRecords.addEventListener('click', () => recordsModal.classList.add('hidden'));

  renderLeaderboard();
  const btnAudio = document.getElementById('btn-audio');
  function updateAudioBtn() {
    btnAudio.textContent = audio.enabled ? '🔊 Sonido' : '🔇 Sonido';
    btnAudio.classList.toggle('active', audio.enabled);
  }
  btnAudio.addEventListener('click', () => {
    audio.toggle();
    updateAudioBtn();
  });

  let audioAutoTried = false;
  function tryAutoAudio() {
    if (audioAutoTried) return;
    audioAutoTried = true;
    if (!audio.enabled) {
      audio.setEnabled(true);
      updateAudioBtn();
    }
  }
  window.addEventListener('pointerdown', tryAutoAudio, { once: true });
  window.addEventListener('keydown', tryAutoAudio, { once: true });

  // --- Live Ocean Studio Parameters ---
  const oceanParams = { ...DEFAULT_OCEAN_PARAMS };
  const WAVE_PRESETS = {
    calm: { amplitude: 0.16, wavelength: 1.25, speed: 0.65, steepness: 0.25, foam: 0.12 },
    moderate: { amplitude: 0.55, wavelength: 1.05, speed: 0.90, steepness: 0.50, foam: 0.55 },
    storm: { amplitude: 1.00, wavelength: 1.00, speed: 1.00, steepness: 0.68, foam: 1.05 },
    extreme: { amplitude: 1.75, wavelength: 1.15, speed: 1.25, steepness: 0.92, foam: 1.65 },
  };

  const wavePanel = document.getElementById('wave-panel');
  const btnWavePanel = document.getElementById('btn-wave-panel');
  const btnWaveClose = document.getElementById('btn-wave-close');
  const presetBtns = Array.from(document.querySelectorAll('.preset-btn'));

  function toggleWavePanel() {
    const hidden = wavePanel.classList.toggle('hidden');
    btnWavePanel.classList.toggle('active', !hidden);
  }
  btnWavePanel.addEventListener('click', toggleWavePanel);
  btnWaveClose.addEventListener('click', toggleWavePanel);

  const paramBindings = [
    ['amp', 'amplitude'],
    ['len', 'wavelength'],
    ['spd', 'speed'],
    ['steep', 'steepness'],
    ['foam', 'foam'],
    ['wind', 'windDeg'],
  ];

  function refreshWaveUI() {
    for (const [id, key] of paramBindings) {
      const val = oceanParams[key];
      const rng = document.getElementById(`rng-${id}`);
      const num = document.getElementById(`num-${id}`);
      if (rng) rng.value = String(val);
      if (num) num.value = key === 'windDeg' ? String(Math.round(val)) : val.toFixed(2);
    }
  }

  for (const [id, key] of paramBindings) {
    const rng = document.getElementById(`rng-${id}`);
    const num = document.getElementById(`num-${id}`);
    if (rng && num) {
      rng.addEventListener('input', () => {
        oceanParams[key] = parseFloat(rng.value);
        num.value = key === 'windDeg' ? String(Math.round(oceanParams[key])) : oceanParams[key].toFixed(2);
        presetBtns.forEach((b) => b.classList.remove('active'));
      });
      num.addEventListener('input', () => {
        const v = parseFloat(num.value);
        if (!Number.isNaN(v)) {
          oceanParams[key] = Math.max(parseFloat(rng.min), Math.min(parseFloat(rng.max), v));
          rng.value = String(oceanParams[key]);
          presetBtns.forEach((b) => b.classList.remove('active'));
        }
      });
    }
  }

  function applyWavePreset(name) {
    const p = WAVE_PRESETS[name];
    if (!p) return;
    Object.assign(oceanParams, p);
    refreshWaveUI();
    presetBtns.forEach((b) => b.classList.toggle('active', b.dataset.preset === name));
  }
  presetBtns.forEach((btn) => btn.addEventListener('click', () => applyWavePreset(btn.dataset.preset)));

  // --- Multi-Camera Zoom & Look-Around (Wheel + Keyboard +/- + Mobile Pinch-to-Zoom!) ---
  let gtaYawOffset = -0.35;
  let gtaPitchOffset = 0.16;
  let gtaDistance = 33.0;
  let highRearDistance = 54.0; // Camera 1: Aérea Popa (atrás y arriba)
  let topDownHeight = 82.0;    // Camera 2: Planta (cenital desde arriba)

  function adjustCameraZoom(delta) {
    if (camMode === 0) {
      gtaDistance = Math.max(16, Math.min(95, gtaDistance + delta));
    } else if (camMode === 1) {
      highRearDistance = Math.max(22, Math.min(180, highRearDistance + delta * 1.4));
    } else if (camMode === 2) {
      topDownHeight = Math.max(28, Math.min(260, topDownHeight + delta * 1.8));
    } else if (camMode === 3) {
      // Zoom OrbitControls in Free mode
      const dir = camera.position.clone().sub(orbitControls.target);
      const len = Math.max(14, Math.min(240, dir.length() + delta * 1.3));
      dir.setLength(len);
      camera.position.copy(orbitControls.target).add(dir);
    }
  }

  let isDragging = false;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let idleMouseTimer = 0;
  let pinchDist = 0;

  renderer.domElement.addEventListener('pointerdown', (e) => {
    if (camMode === 0 || camMode === 1) {
      isDragging = true;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      idleMouseTimer = 0;
    }
  });
  window.addEventListener('pointerup', () => {
    isDragging = false;
  });
  window.addEventListener('pointermove', (e) => {
    if (isDragging && (camMode === 0 || camMode === 1)) {
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      gtaYawOffset -= dx * 0.0055;
      gtaPitchOffset = Math.max(-0.08, Math.min(0.88, gtaPitchOffset + dy * 0.0045));
      idleMouseTimer = 0;
    }
  });
  renderer.domElement.addEventListener(
    'wheel',
    (e) => {
      if (camMode !== 3) {
        adjustCameraZoom(e.deltaY * 0.032);
      }
    },
    { passive: true }
  );

  // Mobile 2-finger pinch-to-zoom on canvas
  renderer.domElement.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 2) {
        pinchDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
      }
    },
    { passive: true }
  );
  renderer.domElement.addEventListener(
    'touchmove',
    (e) => {
      if (e.touches.length === 2 && pinchDist > 0) {
        const d = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const diff = pinchDist - d;
        pinchDist = d;
        adjustCameraZoom(diff * 0.18);
      }
    },
    { passive: true }
  );
  renderer.domElement.addEventListener(
    'touchend',
    (e) => {
      if (e.touches.length < 2) pinchDist = 0;
    },
    { passive: true }
  );

  // --- Cinema Controls (Pause, Slow-Mo, Lightning, Cliffs, Weather, HUD) ---
  let isSunny = false;
  let weatherMix = 0.0;
  let camMode = 0;
  let searchlightOn = true;
  let isPaused = false;
  let timeScale = 1.0;
  let cliffsVisible = true;

  const btnStorm = document.getElementById('btn-storm');
  const btnCam = document.getElementById('btn-cam');
  const btnLight = document.getElementById('btn-light');
  const btnCliffs = document.getElementById('btn-cliffs');
  const btnLightning = document.getElementById('btn-lightning');
  const btnHideHud = document.getElementById('btn-hide-hud');
  const btnPause = document.getElementById('btn-pause');
  const btnSlowmo = document.getElementById('btn-slowmo');
  const pausedBanner = document.getElementById('paused-banner');

  function toggleWeather() {
    isSunny = !isSunny;
    if (isSunny) {
      applyWavePreset('calm');
      scene.background = sunnySkyTex;
      scene.environment = sunnySkyTex;
      scene.environmentIntensity = 1.15;
      rainLines.visible = false;
      shipHalos.visible = false;
      boltMat.opacity = 0;
      lightningFlash = 0;
      document.body.classList.add('sunny-mode');
      btnStorm.textContent = '☀️ Buen Tiempo';
      btnStorm.classList.remove('active');
    } else {
      applyWavePreset('storm');
      scene.background = stormSkyTex;
      scene.environment = stormSkyTex;
      scene.environmentIntensity = 1.25;
      rainLines.visible = true;
      shipHalos.visible = true;
      document.body.classList.remove('sunny-mode');
      btnStorm.textContent = '⛈ Tormenta';
      btnStorm.classList.add('active');
    }
  }

  function cycleCamera() {
    camMode = (camMode + 1) % 5;
    orbitControls.enabled = camMode === 3;
    if (camMode === 3) {
      orbitControls.target.set(shipState.x, shipState.heave + 4.0, shipState.z);
    }
    btnCam.textContent = ['🎥 GTA VI', '🎥 Aérea Popa', '🎥 Planta', '🎥 Libre', '🎥 Puente'][camMode];
    btnCam.classList.toggle('active', camMode <= 2);
  }

  function toggleSearchlight() {
    searchlightOn = !searchlightOn;
    searchlight.intensity = searchlightOn ? 145 : 0;
    btnLight.textContent = searchlightOn ? '🔦 Foco' : '🔦 Foco OFF';
    btnLight.classList.toggle('active', searchlightOn);
  }

  function toggleCliffs() {
    cliffsVisible = !cliffsVisible;
    seaCliffs.visible = cliffsVisible;
    btnCliffs.textContent = cliffsVisible ? '⛰ Acantilados' : '🌊 Mar Abierto';
    btnCliffs.classList.toggle('active', cliffsVisible);
  }

  function togglePause() {
    isPaused = !isPaused;
    pausedBanner.classList.toggle('hidden', !isPaused);
    btnPause.textContent = isPaused ? '▶ Reanudar' : '⏸ Pausa';
    btnPause.classList.toggle('active', isPaused);
  }

  function toggleSlowmo() {
    timeScale = timeScale < 0.5 ? 1.0 : 0.25;
    btnSlowmo.textContent = timeScale < 0.5 ? '0.25×' : '1×';
    btnSlowmo.classList.toggle('active', timeScale < 0.5);
  }

  function toggleHud() {
    document.body.classList.toggle('hud-hidden');
  }

  function triggerLightning() {
    if (isSunny) return;
    lightningFlash = 1.0;
    nextLightning = 5.5 + Math.random() * 9.0;
    const spread = (Math.random() - 0.5) * 0.9;
    const boltAngle = shipState.yaw + spread;
    const dist = 230 + Math.random() * 110;
    const bx = shipState.x + Math.sin(boltAngle) * dist;
    const bz = shipState.z + Math.cos(boltAngle) * dist;
    lightningBolt.geometry.dispose();
    lightningBolt.geometry = buildLightningBolt(
      new THREE.Vector3(bx, 135, bz),
      new THREE.Vector3(bx + (Math.random() - 0.5) * 28, 0, bz + (Math.random() - 0.5) * 28)
    );
    lightningLight.position.set(bx, 135, bz);
    audio.playThunder(new THREE.Vector3(bx, 45, bz), dist / 340.0);
    camShake = Math.min(0.85, camShake + 0.38);
  }

  btnStorm.addEventListener('click', toggleWeather);
  btnCam.addEventListener('click', cycleCamera);
  btnLight.addEventListener('click', toggleSearchlight);
  btnCliffs.addEventListener('click', toggleCliffs);
  btnLightning.addEventListener('click', triggerLightning);
  btnHideHud.addEventListener('click', toggleHud);
  btnPause.addEventListener('click', togglePause);
  btnSlowmo.addEventListener('click', toggleSlowmo);

  const keys = {};
  window.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    keys[e.code] = true;
    if (e.code === 'Space') {
      e.preventDefault();
      togglePause();
    }
    if (e.code === 'KeyC') cycleCamera();
    if (e.code === 'KeyL') toggleSearchlight();
    if (e.code === 'KeyR') toggleWeather();
    if (e.code === 'KeyO') toggleWavePanel();
    if (e.code === 'KeyT') triggerLightning();
    if (e.code === 'KeyH') toggleHud();
    if (e.code === 'KeyN') toggleSonar();
    if (e.code === 'KeyE') sonar.startHauling();
    if (e.code === 'KeyX') shipState.throttle = 0;
    if (e.code === 'Equal' || e.code === 'NumpadAdd') adjustCameraZoom(-6);
    if (e.code === 'Minus' || e.code === 'NumpadSubtract') adjustCameraZoom(6);
    if (e.code === 'KeyM') {
      audio.toggle();
      updateAudioBtn();
    }
  });
  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
  });

  // Bind Mobile Touch Controls (virtual helm & throttle D-pad)
  const touchBindings = [
    ['mc-up', 'KeyW'],
    ['mc-down', 'KeyS'],
    ['mc-left', 'KeyA'],
    ['mc-right', 'KeyD'],
  ];
  for (const [btnId, code] of touchBindings) {
    const el = document.getElementById(btnId);
    if (!el) continue;
    const press = (e) => {
      e.preventDefault();
      tryAutoAudio();
      keys[code] = true;
      el.classList.add('pressed');
    };
    const release = () => {
      keys[code] = false;
      el.classList.remove('pressed');
    };
    el.addEventListener('pointerdown', press);
    el.addEventListener('pointerup', release);
    el.addEventListener('pointerleave', release);
    el.addEventListener('pointercancel', release);
  }

  // Mobile + / - zoom buttons
  const btnZoomIn = document.getElementById('mc-zoom-in');
  const btnZoomOut = document.getElementById('mc-zoom-out');
  if (btnZoomIn) btnZoomIn.addEventListener('click', () => adjustCameraZoom(-10));
  if (btnZoomOut) btnZoomOut.addEventListener('click', () => adjustCameraZoom(10));

  // --- Ship Physics State ---
  const shipState = {
    x: 0,
    z: 0,
    yaw: 0.0,
    throttle: 0.55,
    speed: 4.8,
    rudder: 0,
    heave: 0,
    pitch: 0,
    roll: 0,
  };

  const elKnots = document.getElementById('val-knots');
  const elHeading = document.getElementById('val-heading');
  const elThrottle = document.getElementById('val-throttle');
  const elRoll = document.getElementById('val-roll');
  const elFps = document.getElementById('val-fps');

  const tmpCamPos = new THREE.Vector3();
  const tmpLookAt = new THREE.Vector3();
  const tmpCamFwd = new THREE.Vector3();
  const tmpBowWorld = new THREE.Vector3();

  let simTime = 0;
  let nextLightning = 3.2;
  let lightningFlash = 0.0;
  let camShake = 0.0;
  let prevBowWorldY = 0.0;
  let bowWasAirborne = false;
  let slamCooldown = 0.0;
  let hullShudder = 0.0;
  let fpsAccum = 0;
  let fpsFrames = 0;

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // --- Main Render Loop ---
  let lastRealTime = performance.now() * 0.001;

  function animate() {
    const realNow = performance.now() * 0.001;
    const realDt = Math.min(0.05, Math.max(0.001, realNow - lastRealTime));
    lastRealTime = realNow;

    // Live FPS Counter
    fpsAccum += realDt;
    fpsFrames++;
    if (fpsAccum >= 0.4) {
      elFps.textContent = String(Math.round(fpsFrames / fpsAccum));
      fpsAccum = 0;
      fpsFrames = 0;
    }

    const dt = isPaused ? 0.0 : realDt * timeScale;
    simTime += dt;
    const now = simTime;

    // Weather interpolation (runs even smoothly with realDt)
    const targetMix = isSunny ? 1.0 : 0.0;
    weatherMix += (targetMix - weatherMix) * Math.min(1, realDt * 2.0);

    activeFogColor.copy(STORM_HORIZON).lerp(SUNNY_HORIZON, weatherMix);
    scene.fog.density = 0.0038 * (1 - weatherMix) + 0.00145 * weatherMix;
    ocean.uniforms.uWeatherMix.value = weatherMix;
    ocean.uniforms.uHorizonColor.value.copy(activeFogColor);

    hemiLight.color.setHex(0x88a2bc).lerp(new THREE.Color(0xbce0ff), weatherMix);
    hemiLight.groundColor.setHex(0x0b121a).lerp(new THREE.Color(0x1b4568), weatherMix);
    hemiLight.intensity = 0.85 + weatherMix * 0.75;

    mainDirLight.color.setHex(0xc8ddf2).lerp(new THREE.Color(0xfff4df), weatherMix);
    mainDirLight.intensity = 1.65 + weatherMix * 1.45;
    fillDirLight.intensity = 0.42 + weatherMix * 0.65;
    renderer.toneMappingExposure = 0.98 + weatherMix * 0.18;

    if (!isPaused) {
      // 1. Input (disabled once ship is sinking; snappier response on mobile!)
      const throttleRate = isMobile ? 0.95 : 0.55;
      const rudderRate = isMobile ? 7.5 : 4.5;
      if (!isSinking) {
        if (keys['KeyW'] || keys['ArrowUp']) shipState.throttle = Math.min(1.0, shipState.throttle + dt * throttleRate);
        if (keys['KeyS'] || keys['ArrowDown']) shipState.throttle = Math.max(-0.5, shipState.throttle - dt * throttleRate);

        let steerInput = 0;
        if (keys['KeyA'] || keys['ArrowLeft']) steerInput += 1;
        if (keys['KeyD'] || keys['ArrowRight']) steerInput -= 1;
        shipState.rudder += (steerInput - shipState.rudder) * Math.min(1, dt * rudderRate);
      } else {
        shipState.throttle = 0;
        shipState.rudder *= 0.92;
      }

      // 2. Hydrodynamics (agile speed & turn boost ONLY on mobile!)
      const integrityFrac = getHullIntegrity() / 100;
      const speedCap = isSinking ? 0.0 : 0.25 + 0.75 * integrityFrac;
      const baseMaxSpeed = isMobile ? 9.8 : 7.6;
      const accelResp = isMobile ? 2.1 : 1.1;
      const targetSpeed = shipState.throttle * baseMaxSpeed * speedCap;
      shipState.speed += (targetSpeed - shipState.speed) * Math.min(1, dt * accelResp);
      const turnMult = isMobile ? 1.50 : 1.0;
      const turnAuthority = (0.24 + Math.min(1, Math.abs(shipState.speed) / 4.0) * 0.40) * turnMult;
      shipState.yaw += shipState.rudder * turnAuthority * (shipState.speed >= -0.1 ? 1 : -1) * dt;

      shipState.x += Math.sin(shipState.yaw) * shipState.speed * dt;
      shipState.z += Math.cos(shipState.yaw) * shipState.speed * dt;

      // 2a. Sinking Progression (<20% integrity -> capsizes and goes to the bottom over ~11s!)
      if (isSinking) {
        sinkProgress = Math.min(1.0, sinkProgress + dt / 11.0);
        wreckSmoke.originX = shipState.x;
        wreckSmoke.originZ = shipState.z;
        const surfY = sampleWaveHeight(shipState.x, shipState.z, now, oceanParams);
        wreckSmoke.update(dt, surfY, oceanParams.windDeg);

        if (sinkProgress >= 1.0 && sunkModalTimer < 0) {
          sunkModalTimer = 4.0;
          updateHullStatusUI();
        }
        if (sunkModalTimer > 0) {
          sunkModalTimer -= dt;
          if (sunkModalTimer <= 0 && !sessionEnded) {
            sessionEnded = true;
            openRecordsModal(true);
          }
        }
      }

      // 2b. Cliff & Islet Collision Detection (checks Midships flanks FIRST so center damage registers easily!)
      crashCooldown = Math.max(0, crashCooldown - dt);
      const sinC = Math.sin(shipState.yaw);
      const cosC = Math.cos(shipState.yaw);
      const probePoints = [
        { zone: 'mid',   label: 'PUENTE / CENTRO', lx: 3.8,  lz: 0.5,   margin: 3.0 },
        { zone: 'mid',   label: 'PUENTE / CENTRO', lx: -3.8, lz: 0.5,   margin: 3.0 },
        { zone: 'mid',   label: 'PUENTE / CENTRO', lx: 3.4,  lz: -5.0,  margin: 2.8 },
        { zone: 'mid',   label: 'PUENTE / CENTRO', lx: -3.4, lz: -5.0,  margin: 2.8 },
        { zone: 'bow',   label: 'PROA',            lx: 0.0,  lz: 16.0,  margin: 3.2 },
        { zone: 'stern', label: 'POPA',            lx: 0.0,  lz: -15.5, margin: 3.2 },
      ];
      for (const pr of probePoints) {
        const px = shipState.x + pr.lx * cosC + pr.lz * sinC;
        const pz = shipState.z - pr.lx * sinC + pr.lz * cosC;
        const hit = coastline.checkCollision(px, pz, pr.margin);
        if (hit) {
          shipState.x += hit.nx * (hit.penetration + 0.8);
          shipState.z += hit.nz * (hit.penetration + 0.8);
          if (crashCooldown <= 0) {
            crashCooldown = 1.15;
            damagedListSign = pr.lx >= 0 ? 1 : -1;
            const impactSpeed = Math.max(2.2, Math.abs(shipState.speed));
            const dmgAdd = Math.round(24 + impactSpeed * 6.5);
            applyZoneDamage(pr.zone, dmgAdd);
            shipState.speed *= -0.35;
            shipState.throttle = Math.min(shipState.throttle, 0.25);
            camShake = 1.25;
            hullShudder = 1.0;
            audio.playCrashImpact(Math.min(1.0, impactSpeed / 6.5));
            showToast(
              `💥 ¡IMPACTO EN ${pr.label}! Integridad del casco: ${getHullIntegrity()}%`,
              'rgba(239, 68, 68, 0.90)'
            );
          }
          break;
        }
      }

      // Animate falling detached parts (crane, radars, lifebuoys)
      for (const bp of Object.values(breakableParts)) {
        if (bp.falling) {
          bp.vel.y -= dt * 11.5;
          bp.mesh.position.addScaledVector(bp.vel, dt);
          bp.mesh.rotation.x += bp.rotVel.x * dt;
          bp.mesh.rotation.y += bp.rotVel.y * dt;
          bp.mesh.rotation.z += bp.rotVel.z * dt;
          if (bp.mesh.position.y < -14) {
            bp.falling = false;
            bp.mesh.visible = false;
          }
        }
      }

      // Emergency ship klaxon alarm when hull integrity <= 50% (stops once fully sunk underwater!)
      if (getHullIntegrity() <= 50 && sinkProgress < 0.85) {
        alarmTimer -= dt;
        if (alarmTimer <= 0) {
          alarmTimer = 1.75;
          audio.playEmergencyAlarmPulse();
        }
      }

      // Update 3D Sprite smoke & fire plumes (extinguished once underwater; wreckSmoke continues on surface!)
      if (sinkProgress < 0.65) {
        damageFX.update(dt, now, hullDamage);
      } else {
        damageFX.reset();
      }

      shipPivot.position.set(shipState.x, 0, shipState.z);
      shipPivot.rotation.y = shipState.yaw;

      // 3. 4-Point Physical Buoyancy
      const sinY = Math.sin(shipState.yaw);
      const cosY = Math.cos(shipState.yaw);
      const toWX = (lx, lz) => shipState.x + lx * cosY + lz * sinY;
      const toWZ = (lx, lz) => shipState.z - lx * sinY + lz * cosY;

      const bowWX = toWX(0, 15.0);
      const bowWZ = toWZ(0, 15.0);
      const hBow = sampleWaveHeight(bowWX, bowWZ, now, oceanParams);
      const hStern = sampleWaveHeight(toWX(0, -15.0), toWZ(0, -15.0), now, oceanParams);
      const hPort = sampleWaveHeight(toWX(3.4, 0), toWZ(3.4, 0), now, oceanParams);
      const hStbd = sampleWaveHeight(toWX(-3.4, 0), toWZ(-3.4, 0), now, oceanParams);

      const targetHeave = (hBow + hStern + hPort + hStbd) * 0.25 - 0.16;
      const targetPitch = -Math.atan2(hBow - hStern, 30.0) * 0.88;
      const targetRoll = Math.atan2(hPort - hStbd, 6.8) * 0.94 - shipState.rudder * shipState.speed * 0.016;

      shipState.heave += (targetHeave - shipState.heave) * Math.min(1, dt * 3.5);
      shipState.pitch += (targetPitch - shipState.pitch) * Math.min(1, dt * 3.2);
      shipState.roll += (targetRoll - shipState.roll) * Math.min(1, dt * 2.6);

      // Permanent structural list, trim & full dramatic sinking to the ocean floor!
      const dmgFrac = 1.0 - integrityFrac;
      const sinkEase = sinkProgress * sinkProgress;
      const permanentList = (dmgFrac * 0.24 + sinkEase * 0.75) * damagedListSign;
      const permanentTrim = ((hullDamage.bow - hullDamage.stern) / 100) * 0.08 + sinkEase * 0.58;
      const floodSink = dmgFrac * 0.85 + sinkEase * 24.0;

      shipHullGroup.position.y = shipState.heave - floodSink;
      shipHullGroup.rotation.x = shipState.pitch + permanentTrim;
      shipHullGroup.rotation.z = shipState.roll + permanentList;

      // === PHYSICAL PANTOCAZO (BOW SLAM) DETECTOR ===
      // 1. Track bow height above wave surface & downward impact velocity
      const bowWorldY = shipState.heave - Math.sin(shipState.pitch) * 15.5;
      const bowClearance = bowWorldY - hBow; // >0 = bow out of water, <0 = bow plunging into wave
      const bowVelY = dt > 0 ? (bowWorldY - prevBowWorldY) / dt : 0;
      prevBowWorldY = bowWorldY;
      slamCooldown = Math.max(0, slamCooldown - dt);

      if (bowClearance > 0.35) {
        bowWasAirborne = true;
      }

      let bowSlam = 0;
      const plungingHard = bowClearance < 0.08 && bowVelY < -0.55;
      if (slamCooldown <= 0 && oceanParams.amplitude > 0.35 && (bowWasAirborne || plungingHard) && bowClearance < 0.12 && bowVelY < -0.35) {
        bowWasAirborne = false;
        slamCooldown = 1.25;
        const slamPower = Math.min(
          1.75,
          (Math.abs(bowVelY) * 0.55 + Math.abs(Math.min(0, bowClearance)) * 0.45) *
            (0.65 + Math.abs(shipState.speed) / 8.5)
        );
        bowSlam = slamPower * 3.0;
        // Trigger explosive water curtains on both bow cheeks!
        bowSplash.triggerBowSlam(
          shipState.x,
          shipState.z,
          shipState.yaw,
          hBow,
          shipState.speed,
          slamPower,
          oceanParams.windDeg
        );
        // Physical hull shudder, hydrodynamic speed check, camera jolt & 3D thud audio!
        hullShudder = Math.min(1.0, slamPower * 0.65);
        shipState.speed *= 0.88;
        camShake = Math.min(0.90, camShake + slamPower * 0.42);
        tmpBowWorld.set(bowWX, hBow, bowWZ);
        audio.playBowSplash(Math.min(1.0, slamPower * 0.75), tmpBowWorld);
      }

      // Apply brief high-frequency steel hull shudder vibration on pantocazo impact
      if (hullShudder > 0.001) {
        hullShudder = Math.max(0, hullShudder - dt * 2.8);
        const vib = Math.sin(now * 58.0) * hullShudder;
        shipHullGroup.position.y += vib * 0.14;
        shipHullGroup.rotation.x += vib * 0.012;
      }

      // 4. Animate Radars (only intact ones!), Propeller & Rudder
      animParts.radars.forEach((r, idx) => {
        const bp = breakableParts[r.name];
        if (!bp || !bp.broken) {
          r.rotation.y += dt * (2.2 + idx * 0.45);
        }
      });
      if (animParts.propeller) animParts.propeller.rotation.z += dt * (shipState.speed * 3.8);
      if (animParts.rudder) animParts.rudder.rotation.y = -shipState.rudder * 0.6;

      // 5. Update Wake & Bow Splashes + Hull Mist
      wakeRibbon.update(dt, now, shipState.x, shipState.z, shipState.yaw, shipState.speed, shipState.rudder, oceanParams);
      bowSplash.update(dt, now, shipState.x, shipState.z, shipState.yaw, shipState.speed, shipState.rudder, oceanParams, Math.min(1.5, bowSlam * 0.25));

      // 5b. Update Marine Sonar & Fish Schools Gameplay
      const sRes = sonar.update(dt, now, shipState.x, shipState.z, shipState.yaw, shipState.speed, oceanParams);
      if (sRes.closest && sRes.closestDist <= sonar.rangeMeters) {
        elSonarDist.textContent = `${Math.round(sRes.closestDist)} m`;
        if (sRes.closestDist < 120) {
          elSonarSpecies.textContent = sRes.closest.species.name;
          elSonarSpecies.style.color = sRes.closest.species.color;
          elSonarDepth.textContent = `Prof: ${sRes.closest.depth} m · ~${sRes.closest.kg} kg`;
        } else {
          elSonarSpecies.textContent = 'Eco detectado en sonar';
          elSonarSpecies.style.color = '#99f6e4';
          elSonarDepth.textContent = `Acércate (< 120 m) para identificar`;
        }
      } else {
        elSonarDist.textContent = '-- m';
        elSonarSpecies.textContent = 'Buscando cardumen…';
        elSonarSpecies.style.color = '#e2f5f2';
        elSonarDepth.textContent = 'Profundidad: -- m';
      }

      btnFish.classList.toggle('hidden', !sRes.canFish);
      haulBarWrap.classList.toggle('hidden', !sRes.hauling);
      if (sRes.hauling) {
        haulBarFill.style.width = `${Math.min(100, Math.round(sRes.haulProgress * 100))}%`;
      }

      if (sRes.caughtEvent) {
        if (sRes.caughtEvent.type === 'caught') {
          elKg.textContent = sonar.totalKg.toLocaleString('es-ES');
          elEuros.textContent = `${sonar.totalEuros.toLocaleString('es-ES')} €`;
          showToast(
            `🐟 ¡CAPTURA A BORDO! +${sRes.caughtEvent.kg} kg ${sRes.caughtEvent.species} (+${sRes.caughtEvent.euros.toLocaleString('es-ES')} €)`,
            sRes.caughtEvent.color
          );
        } else if (sRes.caughtEvent.type === 'aborted') {
          showToast('⚠️ ¡Te alejaste demasiado del cardumen! Aparejo perdido.', 'rgba(248, 113, 113, 0.75)');
        }
      }

      if (toastTimer > 0) {
        toastTimer -= dt;
        if (toastTimer <= 0) catchToast.classList.add('hidden');
      }

      // 5c. 3-Minute Fishing Session Countdown + Last-10s Alert Tick-Tock + End Siren
      if (!sessionEnded) {
        timeLeft = Math.max(0, timeLeft - realDt);
        const secCeil = Math.ceil(timeLeft);
        elTimer.textContent = formatTime(timeLeft);
        timerPill.classList.toggle('warn', timeLeft <= 30 && timeLeft > 10);
        timerPill.classList.toggle('danger', timeLeft <= 10);

        if (secCeil <= 10 && secCeil >= 1 && secCeil < lastBeepSec) {
          lastBeepSec = secCeil;
          audio.playCountdownTick(secCeil);
        }

        if (timeLeft <= 0) {
          sessionEnded = true;
          if (!isPaused) togglePause();
          audio.playEndSiren();
          openRecordsModal(true);
        }
      }

      // 6. Rain & Automatic Lightning
      if (!isSunny) {
        rainLines.position.set(shipState.x, 0, shipState.z);
        const rArr = rainGeo.attributes.position.array;
        const fallY = dt * 45.0;
        const windX = dt * -12.5;
        for (let i = 0; i < RAIN_COUNT; i++) {
          const idx = i * 6;
          let ry = rArr[idx + 1] - fallY;
          let rx = rArr[idx] + windX;
          if (ry < -2) {
            ry += 58;
            rx = (Math.random() - 0.5) * 145;
          }
          rArr[idx] = rx;
          rArr[idx + 1] = ry;
          rArr[idx + 3] = rx - 0.28;
          rArr[idx + 4] = ry - 0.95;
        }
        rainGeo.attributes.position.needsUpdate = true;

        nextLightning -= dt;
        if (nextLightning <= 0) triggerLightning();
      }
    }

    // Always update Ocean GPU uniforms (so live parameter sliders work even while PAUSED!)
    const snapStep = 12.0;
    const snapX = Math.round(shipState.x / snapStep) * snapStep;
    const snapZ = Math.round(shipState.z / snapStep) * snapStep;
    ocean.mesh.position.set(snapX, 0, snapZ);

    ocean.uniforms.uTime.value = now;
    ocean.uniforms.uAmpScale.value = oceanParams.amplitude;
    ocean.uniforms.uLenScale.value = oceanParams.wavelength;
    ocean.uniforms.uSpeedScale.value = oceanParams.speed;
    ocean.uniforms.uSteepness.value = oceanParams.steepness;
    ocean.uniforms.uFoamAmount.value = oceanParams.foam;
    ocean.uniforms.uWindRad.value = (oceanParams.windDeg * Math.PI) / 180;
    ocean.uniforms.uOffset.value.set(snapX, snapZ);
    ocean.uniforms.uShipPos.value.set(shipState.x, shipState.z);

    if (lightningFlash > 0 && !isSunny) {
      if (!isPaused) lightningFlash = Math.max(0, lightningFlash - dt * 4.8);
      const flicker = lightningFlash * (0.72 + 0.28 * Math.sin(realNow * 95));
      lightningLight.intensity = flicker * 12.0;
      boltMat.opacity = Math.min(1.0, flicker * 1.6);
      scene.fog.color.copy(activeFogColor).lerp(new THREE.Color(0xa6c4de), flicker * 0.45);
    } else {
      lightningLight.intensity = 0;
      boltMat.opacity = 0;
      scene.fog.color.copy(activeFogColor);
    }

    // 7. Cameras (always responsive with realDt so you can orbit while PAUSED!)
    camShake = Math.max(0, camShake - realDt * 1.6);
    const shakeX = isPaused ? 0 : (Math.random() - 0.5) * camShake * 0.45;
    const shakeY = isPaused ? 0 : (Math.random() - 0.5) * camShake * 0.45;

    if (camMode === 0) {
      if (!isDragging && !isPaused) {
        idleMouseTimer += realDt;
        if (idleMouseTimer > 2.2) {
          gtaYawOffset += (0 - gtaYawOffset) * Math.min(1, realDt * 1.8);
          gtaPitchOffset += (0.14 - gtaPitchOffset) * Math.min(1, realDt * 1.5);
        }
      }

      const camYaw = shipState.yaw + gtaYawOffset - (isPaused ? 0 : shipState.rudder * 0.18);
      const horizDist = Math.cos(gtaPitchOffset) * gtaDistance;
      const vertHeight = Math.sin(gtaPitchOffset) * gtaDistance + 4.8;

      tmpCamPos.set(
        shipState.x - Math.sin(camYaw) * horizDist + shakeX,
        Math.max(2.4, shipState.heave + vertHeight + shakeY),
        shipState.z - Math.cos(camYaw) * horizDist
      );
      camera.position.lerp(tmpCamPos, Math.min(1, realDt * (isPaused ? 10.0 : 5.2)));

      // Keep observer camera above the water watching the sinking & rising smoke column!
      const lookY = isSinking ? Math.max(1.5, shipState.heave + 4.5 - sinkProgress * 3.0) : shipState.heave + 5.0;
      tmpLookAt.set(
        shipState.x + Math.sin(shipState.yaw) * (isSinking ? 2.0 : 8.0),
        lookY,
        shipState.z + Math.cos(shipState.yaw) * (isSinking ? 2.0 : 8.0)
      );
      camera.lookAt(tmpLookAt);

      const targetFov = 46 + Math.min(1, Math.abs(shipState.speed) / 7.5) * 9.0;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * Math.min(1, realDt * 3.0);
        camera.updateProjectionMatrix();
      }
    } else if (camMode === 1) {
      // Camera 1: Aérea Popa (elevated ~42 deg behind the stern + zoomable!)
      if (!isDragging && !isPaused) {
        idleMouseTimer += realDt;
        if (idleMouseTimer > 2.2) {
          gtaYawOffset += (0 - gtaYawOffset) * Math.min(1, realDt * 1.8);
        }
      }
      const camYaw = shipState.yaw + gtaYawOffset - (isPaused ? 0 : shipState.rudder * 0.14);
      const elev = 0.72; // ~41 deg above horizon
      const horiz = Math.cos(elev) * highRearDistance;
      const vert = Math.sin(elev) * highRearDistance + 4.0;

      tmpCamPos.set(
        shipState.x - Math.sin(camYaw) * horiz + shakeX,
        shipState.heave + vert + shakeY,
        shipState.z - Math.cos(camYaw) * horiz
      );
      camera.position.lerp(tmpCamPos, Math.min(1, realDt * (isPaused ? 10.0 : 5.5)));
      tmpLookAt.set(
        shipState.x + Math.sin(shipState.yaw) * 6.0,
        shipState.heave + 2.5,
        shipState.z + Math.cos(shipState.yaw) * 6.0
      );
      camera.lookAt(tmpLookAt);
    } else if (camMode === 2) {
      // Camera 2: Planta (Top-Down tactical overhead view aligned with bow UP + zoomable!)
      tmpCamPos.set(
        shipState.x - Math.sin(shipState.yaw) * (topDownHeight * 0.14),
        Math.max(18, shipState.heave + topDownHeight),
        shipState.z - Math.cos(shipState.yaw) * (topDownHeight * 0.14)
      );
      camera.position.lerp(tmpCamPos, Math.min(1, realDt * 6.5));
      tmpLookAt.set(
        shipState.x + Math.sin(shipState.yaw) * 3.0,
        shipState.heave,
        shipState.z + Math.cos(shipState.yaw) * 3.0
      );
      camera.lookAt(tmpLookAt);
    } else if (camMode === 3) {
      orbitControls.update();
    } else if (camMode === 4) {
      tmpCamPos.set(3.4, 6.2, 1.5).applyMatrix4(shipHullGroup.matrixWorld);
      tmpLookAt.set(0.0, 2.5, 34.0).applyMatrix4(shipHullGroup.matrixWorld);
      camera.position.lerp(tmpCamPos, 0.25);
      camera.lookAt(tmpLookAt);
    }

    // 8. Audio & HUD
    camera.getWorldDirection(tmpCamFwd);
    audio.update(
      now,
      isPaused ? 0 : shipState.speed,
      isPaused ? 0 : shipState.throttle,
      Math.min(1.5, oceanParams.amplitude),
      camera.position,
      tmpCamFwd,
      camera.up
    );

    elKnots.textContent = (shipState.speed * 1.94384).toFixed(1);
    const deg = (((-shipState.yaw * 180) / Math.PI) % 360 + 360) % 360;
    elHeading.textContent = String(Math.round(deg)).padStart(3, '0');
    const thrPct = Math.round(shipState.throttle * 100);
    elThrottle.textContent = thrPct === 0 ? 'STOP' : thrPct > 0 ? `AV ${thrPct}%` : `AT ${Math.abs(thrPct)}%`;
    elRoll.textContent = ((shipState.roll * 180) / Math.PI).toFixed(1);

    // 9. Render
    if (postProcessing) {
      postProcessing.render();
    } else {
      renderer.render(scene, camera);
    }
  }

  renderer.setAnimationLoop(animate);
}

init();
