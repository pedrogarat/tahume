import * as THREE from 'three/webgpu';
import { createNoise2D } from './ocean.js';

// ============================================================================
// Cinematic Environment:
// 1. Volumetric Ship Light Halos & Wet Hull Bump
// 2. Continuous Coastal Cliffs + Islets with TRUE Polygon Contours for Sonar Map
// 3. WebGPU-Native 3D Sprite Fire & Thick Black Smoke Plumes
// ============================================================================

function createHaloTexture(innerColor, midColor, outerColor = 'rgba(0, 0, 0, 0.0)') {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 1, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, innerColor);
  g.addColorStop(0.28, midColor);
  g.addColorStop(0.65, outerColor);
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function attachVolumetricShipHalos(shipHullGroup) {
  const haloGroup = new THREE.Group();
  haloGroup.name = 'Ship_Volumetric_Halos';

  const whiteHaloTex = createHaloTexture('rgba(255, 252, 245, 0.95)', 'rgba(210, 232, 250, 0.45)', 'rgba(180, 210, 230, 0.10)');
  const warmHaloTex = createHaloTexture('rgba(255, 210, 145, 0.90)', 'rgba(255, 148, 56, 0.38)', 'rgba(255, 120, 40, 0.08)');
  const redHaloTex = createHaloTexture('rgba(255, 110, 95, 0.95)', 'rgba(255, 35, 25, 0.40)');
  const greenHaloTex = createHaloTexture('rgba(120, 255, 165, 0.95)', 'rgba(30, 230, 95, 0.40)');

  function addHalo(pos, scale, tex, opacity = 0.85) {
    const mat = new THREE.SpriteMaterial({
      map: tex,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sp = new THREE.Sprite(mat);
    sp.position.set(pos[0], pos[1], pos[2]);
    sp.scale.set(scale, scale, 1);
    haloGroup.add(sp);
    return sp;
  }

  addHalo([0.0, 10.65, -1.0], 3.8, whiteHaloTex, 0.90);
  addHalo([0.0, 12.05, -1.03], 3.2, whiteHaloTex, 0.82);
  addHalo([1.45, 6.95, 4.4], 4.6, whiteHaloTex, 0.80);
  addHalo([-1.45, 6.95, 4.4], 4.6, whiteHaloTex, 0.80);
  addHalo([0.0, 6.90, -1.2], 5.2, warmHaloTex, 0.65);
  addHalo([0.0, 5.45, 4.75], 5.5, warmHaloTex, 0.48);
  addHalo([2.95, 6.20, 3.95], 2.6, redHaloTex, 0.85);
  addHalo([-2.95, 6.20, 3.95], 2.6, greenHaloTex, 0.85);

  shipHullGroup.add(haloGroup);
  return haloGroup;
}

export function createWetHullNormalMap() {
  const size = 256;
  const n = createNoise2D(909);
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      h[y * size + x] = 0.55 * n(u, v, 8, 24) + 0.30 * n(u, v, 24, 48) + 0.15 * n(u, v, 48, 48);
    }
  }
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const strength = 2.2;
  for (let y = 0; y < size; y++) {
    const ym = (y - 1 + size) % size;
    const yp = (y + 1) % size;
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const dx = (h[y * size + xp] - h[y * size + xm]) * strength;
      const dy = (h[yp * size + x] - h[ym * size + x]) * strength;
      const nx = -dx, ny = -dy, nz = 1.0;
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const idx = (y * size + x) * 4;
      img.data[idx] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      img.data[idx + 2] = Math.round((nz * inv * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  return tex;
}

// ============================================================================
// Continuous Coastline Cliffs + Organic Islets with Real Radar Map Polygons
// ============================================================================
export function createStormCoastline() {
  const group = new THREE.Group();
  group.name = 'Storm_Coastline_And_Islets';
  const noise = createNoise2D(1337);
  const obstacles = [];

  // Real map polygons for Sonar rendering (continuous shorelines + craggy islet shapes!)
  const westCoastPoly = [];
  const eastCoastPoly = [];
  const isletPolys = [];

  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x1a222a,
    roughness: 0.88,
    metalness: 0.08,
    flatShading: false,
  });

  function buildRockMass(x, z, radiusX, radiusZ, height, seedOffset, type) {
    const geo = new THREE.ConeGeometry(1.0, height, 36, 16);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let vx = pos.getX(i);
      let vy = pos.getY(i) + height * 0.44;
      let vz = pos.getZ(i);
      const ang = Math.atan2(vz, vx);
      const u = (ang / (Math.PI * 2) + 1) % 1;
      const v = Math.max(0, Math.min(1, (vy + 10) / (height + 15)));
      const crown = 1.0 + 0.35 * Math.sin(v * Math.PI);
      const crag =
        0.74 +
        0.36 * noise(u + seedOffset, v, 5, 5) +
        0.18 * noise(u * 2 + seedOffset, v * 2, 11, 11);
      vx *= radiusX * crag * crown;
      vz *= radiusZ * crag * crown;
      vy += (noise(u + seedOffset, v, 7, 7) - 0.5) * 10.0 * (1 - v * 0.4);
      pos.setXYZ(i, vx, vy - 14, vz);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, rockMat);
    mesh.position.set(x, 0, z);
    group.add(mesh);

    const colRadius = Math.max(radiusX, radiusZ) * 0.86;
    obstacles.push({ x, z, radius: colRadius, type });

    if (type === 'islet') {
      // Build organic craggy 16-vertex map polygon matching the islet's actual shoreline
      const pts = [];
      const steps = 16;
      for (let k = 0; k < steps; k++) {
        const a = (k / steps) * Math.PI * 2;
        const u = k / steps;
        const rScale = 0.72 + 0.36 * noise(u + seedOffset, 0.2, 5, 5) + 0.16 * noise(u * 2 + seedOffset, 0.4, 11, 11);
        pts.push([x + Math.cos(a) * radiusX * rScale * 0.92, z + Math.sin(a) * radiusZ * rScale * 0.92]);
      }
      isletPolys.push({ x, z, maxR: colRadius * 1.25, pts });
    }
  }

  // Helper: continuous coastline shoreline X(z)
  const westEdgeX = (z) => -190 + Math.sin(z * 0.0042) * 56 + Math.cos(z * 0.0095) * 28 + Math.sin(z * 0.023) * 12;
  const eastEdgeX = (z) => 205 + Math.cos(z * 0.0038 + 0.8) * 60 + Math.sin(z * 0.0085) * 26 + Math.cos(z * 0.021) * 12;

  // Build continuous shoreline map polygons (sampled every 35m -> crisp nautical chart contours!)
  westCoastPoly.push([-750, -1350]);
  for (let z = -1350; z <= 1450; z += 35) {
    westCoastPoly.push([westEdgeX(z), z]);
  }
  westCoastPoly.push([-750, 1450]);

  eastCoastPoly.push([750, -1350]);
  for (let z = -1350; z <= 1450; z += 35) {
    eastCoastPoly.push([eastEdgeX(z), z]);
  }
  eastCoastPoly.push([750, 1450]);

  // 1. CONTINUOUS WEST COASTLINE 3D CLIFF WALL
  for (let z = -1250; z <= 1350; z += 95) {
    const edge = westEdgeX(z);
    const rx = 105 + (Math.sin(z * 0.017) * 0.5 + 0.5) * 30;
    const rz = 92 + (Math.cos(z * 0.013) * 0.5 + 0.5) * 28;
    const h = 75 + (Math.sin(z * 0.011 + 1.2) * 0.5 + 0.5) * 65;
    buildRockMass(edge - rx * 0.85, z, rx, rz, h, Math.abs(z * 0.0013) % 1, 'coast');
  }

  // 2. CONTINUOUS EAST COASTLINE 3D CLIFF WALL
  for (let z = -1250; z <= 1350; z += 95) {
    const edge = eastEdgeX(z);
    const rx = 105 + (Math.cos(z * 0.015) * 0.5 + 0.5) * 30;
    const rz = 94 + (Math.sin(z * 0.019) * 0.5 + 0.5) * 28;
    const h = 72 + (Math.cos(z * 0.012) * 0.5 + 0.5) * 68;
    buildRockMass(edge + rx * 0.85, z, rx, rz, h, (Math.abs(z * 0.0019) + 0.37) % 1, 'coast');
  }

  // 3. SCATTERED ROCKY ISLETS (Islotes)
  const islets = [
    { x: -72,  z: 195,  rx: 26, rz: 22, h: 36, s: 0.12 },
    { x: 92,   z: 410,  rx: 32, rz: 26, h: 44, s: 0.29 },
    { x: -64,  z: 660,  rx: 24, rz: 30, h: 38, s: 0.47 },
    { x: 78,   z: -230, rx: 28, rz: 24, h: 40, s: 0.63 },
    { x: -85,  z: -510, rx: 30, rz: 32, h: 46, s: 0.81 },
    { x: 42,   z: 880,  rx: 27, rz: 24, h: 35, s: 0.91 },
  ];
  for (const isl of islets) {
    buildRockMass(isl.x, isl.z, isl.rx, isl.rz, isl.h, isl.s, 'islet');
  }

  function isPointInLand(x, z, margin = 0) {
    if (!group.visible) return false;
    if (x < westEdgeX(z) + margin) return true;
    if (x > eastEdgeX(z) - margin) return true;
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (o.type !== 'islet') continue;
      const dx = x - o.x;
      const dz = z - o.z;
      const r = o.radius + margin;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  }

  function checkCollision(x, z, shipMargin = 2.5) {
    if (!group.visible) return null;
    // Check continuous west cliff wall
    const wx = westEdgeX(z);
    if (x < wx + shipMargin) {
      return { nx: 1, nz: 0, penetration: wx + shipMargin - x, type: 'coast' };
    }
    // Check continuous east cliff wall
    const ex = eastEdgeX(z);
    if (x > ex - shipMargin) {
      return { nx: -1, nz: 0, penetration: x - (ex - shipMargin), type: 'coast' };
    }
    // Check rocky islets
    for (let i = 0; i < obstacles.length; i++) {
      const o = obstacles[i];
      if (o.type !== 'islet') continue;
      const dx = x - o.x;
      const dz = z - o.z;
      const distSq = dx * dx + dz * dz;
      const minR = o.radius + shipMargin;
      if (distSq < minR * minR) {
        const dist = Math.max(0.01, Math.sqrt(distSq));
        return { nx: dx / dist, nz: dz / dist, penetration: minR - dist, type: 'islet' };
      }
    }
    return null;
  }

  return {
    group,
    obstacles,
    mapPolys: { westCoastPoly, eastCoastPoly, isletPolys },
    isPointInLand,
    checkCollision,
  };
}

// ============================================================================
// WebGPU-Native 3D Sprite Fire & Thick Billowing Smoke FX (Always Big & Visible!)
// ============================================================================
export class ShipDamageFX {
  constructor(shipHullGroup) {
    this.group = new THREE.Group();
    this.group.name = 'Ship_Damage_FX';
    shipHullGroup.add(this.group);

    // Local 3D coordinates on the Tahume for the 3 side-profile damage zones
    this.zoneOrigins = {
      bow: new THREE.Vector3(0, 3.8, 12.5),
      mid: new THREE.Vector3(0, 5.2, 0.5),
      stern: new THREE.Vector3(0, 4.4, -11.5),
    };

    const smokeTex = createHaloTexture('rgba(20, 22, 26, 0.92)', 'rgba(35, 38, 44, 0.58)', 'rgba(18, 20, 24, 0.16)');
    const fireTex = createHaloTexture('rgba(255, 252, 200, 1.0)', 'rgba(255, 130, 20, 0.88)', 'rgba(220, 38, 12, 0.25)');

    // 26 large 3D Sprite billowing black smoke puffs
    this.smokes = [];
    for (let i = 0; i < 26; i++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      this.group.add(sp);
      this.smokes.push({ sp, vel: new THREE.Vector3(), life: 0, maxLife: 1 });
    }

    // 22 large 3D Sprite roaring fire flames (AdditiveBlending -> triggers WebGPU Bloom!)
    this.flames = [];
    for (let i = 0; i < 22; i++) {
      const mat = new THREE.SpriteMaterial({
        map: fireTex,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      this.group.add(sp);
      this.flames.push({ sp, vel: new THREE.Vector3(), life: 0, maxLife: 1, baseScale: 3.5 });
    }

    // Bright flickering fire light casting orange glow across the Tahume's wet deck & bridge
    this.fireLight = new THREE.PointLight(0xff5510, 0, 32, 1.4);
    this.fireLight.position.set(0, 5.5, 4.0);
    this.group.add(this.fireLight);

    this.smCursor = 0;
    this.flCursor = 0;
    this.spawnTimer = 0;
  }

  reset() {
    for (const s of this.smokes) {
      s.life = 0;
      s.sp.visible = false;
    }
    for (const f of this.flames) {
      f.life = 0;
      f.sp.visible = false;
    }
    this.fireLight.intensity = 0;
  }

  update(dt, now, damageZones) {
    const activeSmoke = [];
    const activeFire = [];
    let maxFire = 0;

    for (const [name, val] of Object.entries(damageZones)) {
      if (val >= 15) activeSmoke.push({ name, val });
      if (val >= 35) {
        activeFire.push({ name, val });
        if (val > maxFire) maxFire = val;
      }
    }

    this.spawnTimer += dt;
    if (this.spawnTimer >= 0.08) {
      this.spawnTimer = 0;

      // Spawn thick rising black smoke sprite
      if (activeSmoke.length > 0) {
        const pick = activeSmoke[Math.floor(Math.random() * activeSmoke.length)];
        const orig = this.zoneOrigins[pick.name];
        const s = this.smokes[this.smCursor];
        this.smCursor = (this.smCursor + 1) % this.smokes.length;
        s.sp.visible = true;
        s.sp.position.set(
          orig.x + (Math.random() - 0.5) * 2.2,
          orig.y + Math.random() * 0.8,
          orig.z + (Math.random() - 0.5) * 2.6
        );
        s.vel.set((Math.random() - 0.5) * 1.4, 3.6 + Math.random() * 2.4, -3.2 - Math.random() * 2.0);
        s.maxLife = 2.0 + Math.random() * 1.2;
        s.life = s.maxLife;
      }

      // Spawn bright roaring fire sprites!
      if (activeFire.length > 0) {
        for (let k = 0; k < 2; k++) {
          const pick = activeFire[Math.floor(Math.random() * activeFire.length)];
          const orig = this.zoneOrigins[pick.name];
          const f = this.flames[this.flCursor];
          this.flCursor = (this.flCursor + 1) % this.flames.length;
          f.sp.visible = true;
          f.sp.position.set(
            orig.x + (Math.random() - 0.5) * 2.2,
            orig.y + Math.random() * 0.5,
            orig.z + (Math.random() - 0.5) * 2.6
          );
          f.vel.set((Math.random() - 0.5) * 0.9, 3.2 + Math.random() * 2.5, -1.2);
          f.maxLife = 0.48 + Math.random() * 0.35;
          f.life = f.maxLife;
          f.baseScale = 3.2 + (pick.val / 100) * 3.4;
        }
      }
    }

    // Update smoke sprites (expand & drift upward/aft)
    for (const s of this.smokes) {
      if (s.life > 0) {
        s.life -= dt;
        if (s.life <= 0) {
          s.sp.visible = false;
        } else {
          const t = 1.0 - s.life / s.maxLife; // 0 -> 1
          s.sp.position.addScaledVector(s.vel, dt);
          const sc = 3.2 + t * 9.5;
          s.sp.scale.set(sc, sc, 1);
          s.sp.material.opacity = Math.sin(t * Math.PI) * 0.85;
        }
      }
    }

    // Update fire sprites (flickering bright orange-yellow flames!)
    for (const f of this.flames) {
      if (f.life > 0) {
        f.life -= dt;
        if (f.life <= 0) {
          f.sp.visible = false;
        } else {
          const t = 1.0 - f.life / f.maxLife;
          f.sp.position.addScaledVector(f.vel, dt);
          const sc = f.baseScale * (1.0 - t * 0.55);
          f.sp.scale.set(sc * 0.85, sc * 1.25, 1);
          f.sp.material.opacity = (1.0 - t) * 0.95;
        }
      }
    }

    if (activeFire.length > 0) {
      const targetOrig = this.zoneOrigins[activeFire[0].name];
      this.fireLight.position.lerp(new THREE.Vector3(targetOrig.x, targetOrig.y + 1.8, targetOrig.z), 0.12);
      this.fireLight.intensity = (42 + (maxFire / 100) * 55) * (0.72 + 0.28 * Math.sin(now * 36));
    } else {
      this.fireLight.intensity = 0;
    }
  }
}

// ============================================================================
// World-Space Rising Smoke Column + Bubbling Boil over Sunken Wreck Spot
// Stays on the ocean surface after the Tahume goes to the bottom!
// ============================================================================
export class WreckSurfaceSmoke {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'Wreck_Surface_Smoke_Column';
    scene.add(this.group);

    const smokeTex = createHaloTexture('rgba(16, 18, 22, 0.94)', 'rgba(34, 38, 44, 0.62)', 'rgba(18, 22, 28, 0.16)');
    const bubbleTex = createHaloTexture('rgba(220, 238, 248, 0.85)', 'rgba(165, 200, 220, 0.42)', 'rgba(120, 160, 185, 0.0)');

    this.puffs = [];
    for (let i = 0; i < 42; i++) {
      const mat = new THREE.SpriteMaterial({ map: smokeTex, transparent: true, opacity: 0, depthWrite: false });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      this.group.add(sp);
      this.puffs.push({ sp, vel: new THREE.Vector3(), life: 0, maxLife: 1 });
    }

    this.bubbles = [];
    for (let i = 0; i < 20; i++) {
      const mat = new THREE.SpriteMaterial({ map: bubbleTex, transparent: true, opacity: 0, depthWrite: false });
      const sp = new THREE.Sprite(mat);
      sp.visible = false;
      this.group.add(sp);
      this.bubbles.push({ sp, vel: new THREE.Vector3(), life: 0, maxLife: 1 });
    }

    this.active = false;
    this.originX = 0;
    this.originZ = 0;
    this.pCursor = 0;
    this.bCursor = 0;
    this.timer = 0;
  }

  activate(x, z) {
    this.active = true;
    this.originX = x;
    this.originZ = z;
  }

  reset() {
    this.active = false;
    for (const p of this.puffs) {
      p.life = 0;
      p.sp.visible = false;
    }
    for (const b of this.bubbles) {
      b.life = 0;
      b.sp.visible = false;
    }
  }

  update(dt, waterY, windDeg) {
    if (!this.active) return;
    const windRad = (windDeg * Math.PI) / 180;
    const windX = Math.cos(windRad) * 2.8;
    const windZ = Math.sin(windRad) * 2.8;

    this.timer += dt;
    if (this.timer >= 0.11) {
      this.timer = 0;

      // Tall dramatic dark smoke column rising straight out of the ocean!
      const p = this.puffs[this.pCursor];
      this.pCursor = (this.pCursor + 1) % this.puffs.length;
      p.sp.visible = true;
      p.sp.position.set(
        this.originX + (Math.random() - 0.5) * 4.5,
        waterY + 0.6,
        this.originZ + (Math.random() - 0.5) * 4.5
      );
      p.vel.set(windX + (Math.random() - 0.5) * 1.2, 4.8 + Math.random() * 2.6, windZ + (Math.random() - 0.5) * 1.2);
      p.maxLife = 4.2 + Math.random() * 1.8;
      p.life = p.maxLife;

      // White air-pocket bubbles boiling on the surface
      const b = this.bubbles[this.bCursor];
      this.bCursor = (this.bCursor + 1) % this.bubbles.length;
      b.sp.visible = true;
      b.sp.position.set(
        this.originX + (Math.random() - 0.5) * 10.0,
        waterY + 0.35,
        this.originZ + (Math.random() - 0.5) * 10.0
      );
      b.vel.set((Math.random() - 0.5) * 0.8, 0.5 + Math.random() * 0.6, (Math.random() - 0.5) * 0.8);
      b.maxLife = 1.4 + Math.random() * 0.8;
      b.life = b.maxLife;
    }

    for (const p of this.puffs) {
      if (p.life > 0) {
        p.life -= dt;
        if (p.life <= 0) {
          p.sp.visible = false;
        } else {
          const t = 1.0 - p.life / p.maxLife;
          p.sp.position.addScaledVector(p.vel, dt);
          const sc = 4.5 + t * 18.0;
          p.sp.scale.set(sc, sc, 1);
          p.sp.material.opacity = Math.sin(t * Math.PI) * 0.88;
        }
      }
    }

    for (const b of this.bubbles) {
      if (b.life > 0) {
        b.life -= dt;
        if (b.life <= 0) {
          b.sp.visible = false;
        } else {
          const t = 1.0 - b.life / b.maxLife;
          b.sp.position.addScaledVector(b.vel, dt);
          const sc = 3.0 + t * 5.5;
          b.sp.scale.set(sc, sc, 1);
          b.sp.material.opacity = (1.0 - t) * 0.65;
        }
      }
    }
  }
}
