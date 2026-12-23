import * as THREE from 'three/webgpu';
import { sampleWaveHeight } from './ocean.js';

// ============================================================================
// TAHUME UL-666 — Marine Sonar (Furuno-style PPI) + Fish Schools + Capture Game
// ============================================================================

const SPECIES = [
  { name: 'Caballa Atlántica', color: '#4ade80', valuePerKg: 3.5, minKg: 450, maxKg: 950, depthMin: 25, depthMax: 65, speed: 1.4, size: 16 },
  { name: 'Merluza del Gran Sol', color: '#22d3ee', valuePerKg: 6.2, minKg: 320, maxKg: 720, depthMin: 75, depthMax: 155, speed: 1.0, size: 14 },
  { name: 'Rape Negro', color: '#facc15', valuePerKg: 9.8, minKg: 180, maxKg: 420, depthMin: 135, depthMax: 220, speed: 0.65, size: 12 },
  { name: 'Bonito del Norte', color: '#fb923c', valuePerKg: 12.5, minKg: 260, maxKg: 580, depthMin: 35, depthMax: 95, speed: 2.1, size: 15 },
];

// Simple 3D seagull geometry (V-wings) circling over fish schools so captain can spot them visually!
function createGullMesh(mat) {
  const geo = new THREE.BufferGeometry();
  const verts = new Float32Array([
    0, 0, 0.35,   -0.85, 0.25, -0.15,   0, 0, -0.25,
    0, 0, 0.35,    0, 0, -0.25,          0.85, 0.25, -0.15,
  ]);
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

// Soft frothy surface ring texture for boiling fish school on the water
function createRippleRingTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.12, s / 2, s / 2, s * 0.48);
  g.addColorStop(0.0, 'rgba(180, 235, 225, 0.0)');
  g.addColorStop(0.45, 'rgba(180, 240, 230, 0.32)');
  g.addColorStop(0.75, 'rgba(210, 248, 242, 0.55)');
  g.addColorStop(1.0, 'rgba(180, 235, 225, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  return new THREE.CanvasTexture(c);
}

export class FishSonarSystem {
  constructor(scene, canvasEl, audioEngine, coastline = null) {
    this.scene = scene;
    this.canvas = canvasEl;
    this.ctx = canvasEl.getContext('2d');
    this.audio = audioEngine;
    this.coastline = coastline;

    this.rangeMeters = 320; // Sonar max detection range
    this.captureRadius = 42; // Distance to deploy gear
    this.sweepAngle = 0;
    this.prevSweepAngle = 0;

    this.schools = [];
    this.worldGroup = new THREE.Group();
    this.worldGroup.name = 'Fish_Schools_Visuals';
    this.scene.add(this.worldGroup);

    this.gullMat = new THREE.MeshBasicMaterial({ color: 0xeaf2f8, side: THREE.DoubleSide });
    this.ringTex = createRippleRingTexture();

    this.totalKg = 0;
    this.totalEuros = 0;
    this.catchesCount = 0;

    this.activeTarget = null;
    this.hauling = false;
    this.haulProgress = 0;
    this.haulDuration = 3.8;
    this.drawFrame = 0;

    for (let i = 0; i < 9; i++) {
      this.spawnSchool(0, 0, i < 2 ? 75 + i * 45 : 130 + Math.random() * 240);
    }
  }

  // Find a safe open-water coordinate strictly outside all cliffs and islets
  findOpenWaterPoint(centerX, centerZ, minDist, maxDist, baseAngle = null) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const ang = baseAngle !== null ? baseAngle + (Math.random() - 0.5) * 2.4 : Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      const x = centerX + Math.sin(ang) * dist;
      const z = centerZ + Math.cos(ang) * dist;
      if (!this.coastline || !this.coastline.isPointInLand(x, z, 40)) {
        return { x, z };
      }
    }
    // Safe fallback near channel center
    return { x: centerX * 0.25, z: centerZ + minDist };
  }

  resetSession(shipX, shipZ) {
    this.totalKg = 0;
    this.totalEuros = 0;
    this.catchesCount = 0;
    this.activeTarget = null;
    this.hauling = false;
    this.haulProgress = 0;
    this.schools.forEach((s, idx) => {
      const sp = SPECIES[Math.floor(Math.random() * SPECIES.length)];
      const pt = this.findOpenWaterPoint(shipX, shipZ, idx < 2 ? 70 : 120, idx < 2 ? 120 : 280);
      s.species = sp;
      s.x = pt.x;
      s.z = pt.z;
      s.kg = Math.round(sp.minKg + Math.random() * (sp.maxKg - sp.minKg));
      s.depth = Math.round(sp.depthMin + Math.random() * (sp.depthMax - sp.depthMin));
      s.pingGlow = 0;
    });
  }

  spawnSchool(centerX, centerZ, distOverride = null) {
    const sp = SPECIES[Math.floor(Math.random() * SPECIES.length)];
    const minD = distOverride !== null ? distOverride * 0.85 : 130;
    const maxD = distOverride !== null ? distOverride * 1.15 : 310;
    const pt = this.findOpenWaterPoint(centerX, centerZ, minD, maxD);
    const x = pt.x;
    const z = pt.z;
    const dir = Math.random() * Math.PI * 2;
    const kg = Math.round(sp.minKg + Math.random() * (sp.maxKg - sp.minKg));
    const depth = Math.round(sp.depthMin + Math.random() * (sp.depthMax - sp.depthMin));

    // 3D visual markers: surface ripple ring + 4 circling seagulls
    const group = new THREE.Group();
    const ringGeo = new THREE.PlaneGeometry(sp.size * 1.4, sp.size * 1.4);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      map: this.ringTex,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    group.add(ringMesh);

    const gulls = [];
    for (let g = 0; g < 4; g++) {
      const gm = createGullMesh(this.gullMat);
      const orbitR = 5 + Math.random() * 8;
      const orbitH = 7 + Math.random() * 7;
      const phase = (g / 4) * Math.PI * 2 + Math.random();
      group.add(gm);
      gulls.push({ mesh: gm, r: orbitR, h: orbitH, phase, speed: 0.7 + Math.random() * 0.5 });
    }

    this.worldGroup.add(group);

    this.schools.push({
      id: Math.random().toString(36).slice(2, 8),
      species: sp,
      x,
      z,
      vx: Math.cos(dir) * sp.speed,
      vz: Math.sin(dir) * sp.speed,
      kg,
      depth,
      pingGlow: 0, // 0..1 phosphor persistence on sonar screen
      group,
      ringMesh,
      gulls,
    });
  }

  startHauling() {
    if (this.hauling || !this.activeTarget) return false;
    this.hauling = true;
    this.haulProgress = 0;
    if (this.audio) this.audio.playWinchStart();
    return true;
  }

  update(dt, now, shipX, shipZ, shipYaw, shipSpeed, oceanParams) {
    // 1. Advance sonar sweep beam (~1 full rotation every 3.2 seconds)
    this.prevSweepAngle = this.sweepAngle;
    this.sweepAngle = (this.sweepAngle + dt * 1.95) % (Math.PI * 2);

    // Subtle periodic sonar ping at 12 o'clock
    if (this.prevSweepAngle > this.sweepAngle && this.audio) {
      this.audio.playSonarPing(false);
    }

    const sinY = Math.sin(shipYaw);
    const cosY = Math.cos(shipYaw);

    let closest = null;
    let closestDist = Infinity;

    // 2. Update fish schools movement, 3D visuals & sonar phosphor hits
    for (let i = 0; i < this.schools.length; i++) {
      const s = this.schools[i];
      const nextX = s.x + s.vx * dt;
      const nextZ = s.z + s.vz * dt;
      // Keep fish strictly in open water: bounce away from cliffs & islets!
      if (this.coastline && this.coastline.isPointInLand(nextX, nextZ, 34)) {
        s.vx = -s.vx;
        s.vz = -s.vz;
      } else {
        s.x = nextX;
        s.z = nextZ;
      }
      // Gentle meandering turn
      const turn = Math.sin(now * 0.25 + i * 1.7) * 0.15 * dt;
      const cT = Math.cos(turn);
      const sT = Math.sin(turn);
      const nvx = s.vx * cT - s.vz * sT;
      const nvz = s.vx * sT + s.vz * cT;
      s.vx = nvx;
      s.vz = nvz;

      const dx = s.x - shipX;
      const dz = s.z - shipZ;
      const dist = Math.hypot(dx, dz);

      // Recycle schools that drifted too far (> 460m) into open water
      if (dist > 460 && s !== this.activeTarget) {
        const pt = this.findOpenWaterPoint(shipX, shipZ, 165, 310, shipYaw);
        s.x = pt.x;
        s.z = pt.z;
        s.pingGlow = 0;
      }

      if (dist < closestDist) {
        closestDist = dist;
        closest = s;
      }

      // Compute relative bearing in Heading-Up radar space (0 = straight ahead of bow!)
      // Ship forward = (sinY, cosY), Ship right (starboard) = (-cosY, sinY)
      const fwd = dx * sinY + dz * cosY;
      const right = -dx * cosY + dz * sinY;
      let relAng = Math.atan2(right, fwd); // 0 = ahead, +PI/2 = starboard, -PI/2 = port
      if (relAng < 0) relAng += Math.PI * 2;

      // Did sweep beam just cross this school's bearing?
      const crossed =
        this.prevSweepAngle <= this.sweepAngle
          ? relAng >= this.prevSweepAngle && relAng <= this.sweepAngle
          : relAng >= this.prevSweepAngle || relAng <= this.sweepAngle;

      if (crossed && dist <= this.rangeMeters) {
        s.pingGlow = 1.0;
        if (dist < 140 && this.audio) {
          this.audio.playSonarPing(true); // Double-chirp fish echo!
        }
      } else {
        s.pingGlow = Math.max(0.08, s.pingGlow - dt * 0.28);
      }

      // Update 3D surface ripple & circling seagulls
      const wy = sampleWaveHeight(s.x, s.z, now, oceanParams);
      s.group.position.set(s.x, wy + 0.25, s.z);
      const pulse = 0.88 + 0.18 * Math.sin(now * 2.2 + i);
      s.ringMesh.scale.set(pulse, 1, pulse);
      s.ringMesh.material.opacity = dist < 240 ? 0.50 : 0.15;

      for (const g of s.gulls) {
        const a = now * g.speed + g.phase;
        g.mesh.position.set(
          Math.cos(a) * g.r,
          g.h + Math.sin(now * 3.0 + g.phase) * 0.7,
          Math.sin(a) * g.r
        );
        g.mesh.rotation.y = -a;
        g.mesh.rotation.z = Math.sin(now * 7.5 + g.phase) * 0.35; // gentle wing flap
      }
    }

    // 3. Check capture proximity & active hauling progress
    let caughtEvent = null;
    if (closest && closestDist <= this.captureRadius) {
      this.activeTarget = closest;
    } else if (!this.hauling) {
      this.activeTarget = null;
    }

    if (this.hauling && this.activeTarget) {
      const tDist = Math.hypot(this.activeTarget.x - shipX, this.activeTarget.z - shipZ);
      if (tDist > this.captureRadius * 1.65) {
        // Broke away too far while hauling!
        this.hauling = false;
        this.haulProgress = 0;
        caughtEvent = { type: 'aborted' };
      } else {
        this.haulProgress += dt / this.haulDuration;
        if (this.haulProgress >= 1.0) {
          const s = this.activeTarget;
          const euros = Math.round(s.kg * s.species.valuePerKg);
          this.totalKg += s.kg;
          this.totalEuros += euros;
          this.catchesCount += 1;
          caughtEvent = {
            type: 'caught',
            species: s.species.name,
            color: s.species.color,
            kg: s.kg,
            euros,
          };
          if (this.audio) this.audio.playCatchComplete();

          // Relocate caught school far away in open water
          const newSp = SPECIES[Math.floor(Math.random() * SPECIES.length)];
          const pt = this.findOpenWaterPoint(shipX, shipZ, 155, 310, shipYaw);
          s.species = newSp;
          s.x = pt.x;
          s.z = pt.z;
          s.kg = Math.round(newSp.minKg + Math.random() * (newSp.maxKg - newSp.minKg));
          s.depth = Math.round(newSp.depthMin + Math.random() * (newSp.depthMax - newSp.depthMin));
          s.pingGlow = 0;

          this.hauling = false;
          this.haulProgress = 0;
          this.activeTarget = null;
        }
      }
    }

    // 4. Render Furuno-Style Heading-Up PPI Sonar Display (throttled to ~20Hz on mobile for max FPS!)
    this.drawFrame++;
    const isMob = window.innerWidth <= 768;
    if (!isMob || this.drawFrame % 3 === 0) {
      this.renderSonarCanvas(shipX, shipZ, shipYaw, closest, closestDist);
    }

    return {
      closest,
      closestDist,
      canFish: Boolean(this.activeTarget && !this.hauling),
      hauling: this.hauling,
      haulProgress: this.haulProgress,
      caughtEvent,
    };
  }

  renderSonarCanvas(shipX, shipZ, shipYaw, closest, closestDist) {
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.min(cx, cy) - 10;

    ctx.clearRect(0, 0, w, h);

    // Dark marine CRT background
    const bg = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    bg.addColorStop(0, '#04221d');
    bg.addColorStop(0.7, '#031518');
    bg.addColorStop(1, '#020b0f');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Range rings (100m, 200m, 300m) + crosshairs
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.20)';
    ctx.lineWidth = 1;
    for (let k = 1; k <= 3; k++) {
      ctx.beginPath();
      ctx.arc(cx, cy, (r * k) / 3, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Capture zone ring (inner dashed circle)
    const capR = (this.captureRadius / this.rangeMeters) * r;
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = this.activeTarget ? 'rgba(250, 204, 21, 0.85)' : 'rgba(56, 189, 248, 0.35)';
    ctx.beginPath();
    ctx.arc(cx, cy, capR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Sweeping phosphor wedge (Heading-Up: 0 rad = straight up -PI/2 in canvas!)
    const canvasSweep = this.sweepAngle - Math.PI / 2;
    const sweepSteps = 12;
    for (let s = 0; s < sweepSteps; s++) {
      const a0 = canvasSweep - (s + 1) * 0.055;
      const a1 = canvasSweep - s * 0.055;
      const alpha = ((sweepSteps - s) / sweepSteps) * 0.24;
      ctx.fillStyle = `rgba(34, 211, 238, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, a0, a1);
      ctx.closePath();
      ctx.fill();
    }
    // Crisp leading sweep line
    ctx.strokeStyle = 'rgba(103, 232, 249, 0.90)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(canvasSweep) * r, cy + Math.sin(canvasSweep) * r);
    ctx.stroke();

    // Draw True Nautical Map Coastline & Craggy Islet Polygons on Furuno Sonar!
    const sinY = Math.sin(shipYaw);
    const cosY = Math.cos(shipYaw);
    if (this.coastline && this.coastline.group.visible && this.coastline.mapPolys) {
      const { westCoastPoly, eastCoastPoly, isletPolys } = this.coastline.mapPolys;

      const drawWorldPoly = (pts, fillStyle, strokeStyle) => {
        ctx.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const dx = pts[i][0] - shipX;
          const dz = pts[i][1] - shipZ;
          const fwd = dx * sinY + dz * cosY;
          const right = -dx * cosY + dz * sinY;
          const px = cx + (right / this.rangeMeters) * r;
          const py = cy - (fwd / this.rangeMeters) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = fillStyle;
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = 1.6;
        ctx.fill();
        ctx.stroke();
      };

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r - 1, 0, Math.PI * 2);
      ctx.clip();

      // Continuous West & East Coastline Shorelines
      drawWorldPoly(westCoastPoly, 'rgba(180, 83, 9, 0.42)', 'rgba(251, 191, 36, 0.85)');
      drawWorldPoly(eastCoastPoly, 'rgba(180, 83, 9, 0.42)', 'rgba(251, 191, 36, 0.85)');

      // Organic Craggy Rocky Islets
      for (const isl of isletPolys) {
        const odist = Math.hypot(isl.x - shipX, isl.z - shipZ);
        if (odist - isl.maxR > this.rangeMeters) continue;
        drawWorldPoly(isl.pts, 'rgba(217, 119, 6, 0.56)', 'rgba(253, 186, 116, 0.95)');
      }

      ctx.restore();
    }

    // Draw Fish School Echo Blips
    for (const s of this.schools) {
      const dx = s.x - shipX;
      const dz = s.z - shipZ;
      const dist = Math.hypot(dx, dz);
      if (dist > this.rangeMeters) continue;

      const fwd = dx * sinY + dz * cosY;
      const right = -dx * cosY + dz * sinY;
      // Map to radar pixels (fwd = UP, right = RIGHT)
      const px = cx + (right / this.rangeMeters) * r;
      const py = cy - (fwd / this.rangeMeters) * r;

      const glow = s.pingGlow;
      const blipR = 3.2 + (s.kg / 950) * 3.2;

      ctx.save();
      ctx.globalAlpha = Math.min(1, 0.25 + glow * 0.75);
      ctx.fillStyle = s.species.color;
      ctx.shadowColor = s.species.color;
      ctx.shadowBlur = 6 + glow * 10;
      ctx.beginPath();
      ctx.arc(px, py, blipR, 0, Math.PI * 2);
      ctx.fill();

      // Target lock ring if closest and within 90m
      if (s === closest && dist < 95) {
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(px, py, blipR + 4.5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Tahume boat icon at center (pointing UP = heading)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cx, cy - 6);
    ctx.lineTo(cx + 3.5, cy + 5);
    ctx.lineTo(cx - 3.5, cy + 5);
    ctx.closePath();
    ctx.fill();

    // Outer bezel ring & range labels
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(148, 224, 216, 0.75)';
    ctx.font = '600 9px Segoe UI, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('PROA', cx, cy - r + 11);
    ctx.fillText('320m', cx, cy + r - 4);
  }
}
