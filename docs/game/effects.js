import * as THREE from 'three';
import { createTrafficCarMesh } from './vehicle-meshes.js';

const MAX_PARTICLES = 180;
const MAX_RINGS = 16;
const MAX_SKIDS = 120;

const reducedMotionQuery = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;

export function isReducedMotion() {
  return Boolean(reducedMotionQuery?.matches);
}

export function createEffects(scene) {
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  // --- Particle pool (dust, sparks, drift smoke, boost trail, confetti) ---
  const particleGeo = new THREE.BoxGeometry(1, 1, 1);
  const particleMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const particleMesh = new THREE.InstancedMesh(particleGeo, particleMat, MAX_PARTICLES);
  particleMesh.count = 0;
  particleMesh.frustumCulled = false;
  particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  particleMesh.renderOrder = 6;
  scene.add(particleMesh);

  const particles = [];

  function spawnParticle({ x, y, z, vx = 0, vy = 0, vz = 0, life = 0.5, size = 0.25, grow = 0.4, gravity = 0, hex = 0xe8d9d2 }) {
    if (isReducedMotion() && particles.length > 18) return;
    if (particles.length >= MAX_PARTICLES) particles.shift();
    particles.push({ x, y, z, vx, vy, vz, age: 0, life, size, grow, gravity, hex });
  }

  function burst({ x, y = 0.35, z, count = 18, speed = 7, up = 3.5, hex = 0x7df8eb, size = 0.24, life = 0.55, gravity = 6 }) {
    const n = isReducedMotion() ? Math.min(6, count) : count;
    for (let i = 0; i < n; i++) {
      const theta = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.45;
      const spd = speed * (0.45 + Math.random() * 0.75);
      spawnParticle({
        x, y, z,
        vx: Math.cos(theta) * spd,
        vy: up * (0.4 + Math.random() * 0.9),
        vz: Math.sin(theta) * spd,
        life: life * (0.7 + Math.random() * 0.55),
        size: size * (0.7 + Math.random() * 0.6),
        grow: -0.25,
        gravity,
        hex,
      });
    }
  }

  function confetti({ x, y = 2.0, z, count = 34 }) {
    const palette = [0xffda4b, 0x80f7e5, 0xff7797, 0xfff5e4, 0x62d9ff];
    const n = isReducedMotion() ? 8 : count;
    for (let i = 0; i < n; i++) {
      const theta = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 8.5;
      spawnParticle({
        x, y: y + Math.random() * 0.6, z,
        vx: Math.cos(theta) * spd,
        vy: 5.5 + Math.random() * 7.5,
        vz: Math.sin(theta) * spd,
        life: 0.9 + Math.random() * 0.9,
        size: 0.26 + Math.random() * 0.2,
        grow: -0.1,
        gravity: 9.8,
        hex: palette[i % palette.length],
      });
    }
  }

  // --- Expanding shockwave / ripple rings ---
  const ringGeo = new THREE.RingGeometry(0.76, 1.0, 36);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const rings = [];
  for (let i = 0; i < MAX_RINGS; i++) {
    const mesh = new THREE.Mesh(ringGeo, ringMat.clone());
    mesh.visible = false;
    mesh.renderOrder = 5;
    scene.add(mesh);
    rings.push({ mesh, active: false, age: 0, life: 0.6, from: 1, to: 6, vy: 0 });
  }

  function pulseRing({ x, y = 0.14, z, from = 1.2, to = 8.0, life = 0.55, hex = 0x7df8eb, vy = 0 }) {
    const slot = rings.find(r => !r.active) ?? rings[0];
    slot.active = true;
    slot.age = 0;
    slot.life = life;
    slot.from = from;
    slot.to = to;
    slot.vy = vy;
    slot.mesh.position.set(x, y, z);
    slot.mesh.scale.setScalar(from);
    slot.mesh.material.color.setHex(hex);
    slot.mesh.material.opacity = 0.82;
    slot.mesh.visible = true;
  }

  // --- Ground tire skid / glow trail ---
  const skidGeo = new THREE.PlaneGeometry(0.32, 0.95);
  skidGeo.rotateX(-Math.PI / 2);
  const skidMat = new THREE.MeshBasicMaterial({
    color: 0x181322,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  const skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, MAX_SKIDS);
  skidMesh.count = 0;
  skidMesh.frustumCulled = false;
  skidMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  skidMesh.renderOrder = 1;
  scene.add(skidMesh);
  const skids = [];

  function addSkid(x, y, z, heading, hex = 0x181322) {
    if (skids.length >= MAX_SKIDS) skids.shift();
    skids.push({ x, y, z, heading, hex, age: 0, life: 3.4 });
  }

  // --- Drone vertical tether line + ground scanning reticle ---
  const tetherPositions = new Float32Array(6);
  const tetherGeo = new THREE.BufferGeometry();
  tetherGeo.setAttribute('position', new THREE.BufferAttribute(tetherPositions, 3));
  const tetherMat = new THREE.LineBasicMaterial({
    color: 0x4bf4ff,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const tether = new THREE.Line(tetherGeo, tetherMat);
  tether.visible = false;
  tether.frustumCulled = false;
  scene.add(tether);

  const scanGroup = new THREE.Group();
  scanGroup.visible = false;
  scene.add(scanGroup);
  const scanOuter = new THREE.Mesh(
    new THREE.RingGeometry(2.1, 2.32, 40).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x4bf4ff, transparent: true, opacity: 0.52, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  const scanInner = new THREE.Mesh(
    new THREE.RingGeometry(0.9, 1.04, 32).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xaefcff, transparent: true, opacity: 0.65, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  const scanSweepGeo = new THREE.RingGeometry(0.05, 2.1, 28, 1, 0, Math.PI * 0.45).rotateX(-Math.PI / 2);
  const scanSweep = new THREE.Mesh(
    scanSweepGeo,
    new THREE.MeshBasicMaterial({ color: 0x3be6ff, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  scanGroup.add(scanOuter, scanInner, scanSweep);

  let dustTimer = 0;
  let rippleTimer = 0;
  let skidTimer = 0;

  function updateDroneTelemetry({ active, x, z, altitude, groundY = 0.08, time, boosting = false }) {
    tether.visible = active;
    scanGroup.visible = active;
    if (!active) return;

    tetherPositions[0] = x;
    tetherPositions[1] = groundY + 0.05;
    tetherPositions[2] = z;
    tetherPositions[3] = x;
    tetherPositions[4] = groundY + Math.max(0.2, altitude - 0.35);
    tetherPositions[5] = z;
    tetherGeo.attributes.position.needsUpdate = true;
    tetherMat.opacity = boosting ? 0.85 : 0.48 + Math.sin(time * 8) * 0.12;

    scanGroup.position.set(x, groundY + 0.04, z);
    const pulse = 1 + Math.sin(time * 4.5) * 0.08;
    scanOuter.scale.setScalar(pulse + (boosting ? 0.25 : 0));
    scanInner.scale.setScalar(0.85 + ((time * 1.4) % 1) * 1.15);
    scanInner.material.opacity = (1 - ((time * 1.4) % 1)) * 0.65;
    scanSweep.rotation.y = time * (boosting ? 5.2 : 2.8);
  }

  function emitVehicleTrails({ dt, x, z, heading, speed, altitude, isDrone, boosting, drifting, brake, wheelOffsets, groundY = 0.08, accentHex = 0xffda4b }) {
    const absSpeed = Math.abs(speed);
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    const rightX = cos;
    const rightZ = sin;

    if (isDrone) {
      rippleTimer += dt;
      const rate = boosting ? 0.14 : 0.28;
      if (rippleTimer >= rate) {
        rippleTimer = 0;
        pulseRing({
          x, y: groundY + Math.max(0.25, altitude - 0.6), z,
          from: boosting ? 1.1 : 0.9,
          to: boosting ? 4.4 : 3.2,
          life: boosting ? 0.42 : 0.56,
          hex: boosting ? 0xa5fbff : 0x3be6ff,
          vy: -2.4,
        });
      }
      if (boosting || absSpeed > 14) {
        dustTimer += dt;
        if (dustTimer >= (boosting ? 0.025 : 0.055)) {
          dustTimer = 0;
          spawnParticle({
            x: x - sin * 1.1 + (Math.random() - 0.5) * 1.4,
            y: groundY + altitude + (Math.random() - 0.5) * 0.25,
            z: z + cos * 1.1 + (Math.random() - 0.5) * 1.4,
            vx: -sin * 2.5 + (Math.random() - 0.5) * 1.2,
            vy: -0.4 + (Math.random() - 0.5) * 0.6,
            vz: cos * 2.5 + (Math.random() - 0.5) * 1.2,
            life: 0.34,
            size: boosting ? 0.26 : 0.16,
            grow: 0.2,
            hex: boosting ? 0xc0feff : 0x4bf4ff,
          });
        }
      }
      return;
    }

    // Ground vehicle dust, boost flames, and drift skid marks
    if (absSpeed > 2.5) {
      dustTimer += dt;
      const interval = boosting ? 0.024 : drifting ? 0.032 : 0.095;
      if (dustTimer >= interval) {
        dustTimer = 0;
        const offsets = wheelOffsets?.length ? wheelOffsets : [[-1.05, 0.1, 1.4], [1.05, 0.1, 1.4]];
        for (const [ox, , oz] of offsets) {
          const wx = x + rightX * ox - sin * oz;
          const wz = z + rightZ * ox + cos * oz;
          spawnParticle({
            x: wx + (Math.random() - 0.5) * 0.18,
            y: groundY + 0.18,
            z: wz + (Math.random() - 0.5) * 0.18,
            vx: (Math.random() - 0.5) * (drifting ? 1.8 : 0.8),
            vy: 0.55 + Math.random() * 0.85,
            vz: (Math.random() - 0.5) * (drifting ? 1.8 : 0.8),
            life: boosting ? 0.38 : drifting ? 0.55 : 0.36,
            size: boosting ? 0.22 : drifting ? 0.28 : 0.18,
            grow: drifting ? 0.55 : 0.25,
            hex: boosting ? accentHex : drifting ? 0xffe4d6 : 0xbca9b8,
          });
        }
      }
    }

    if ((drifting || (brake > 0.5 && absSpeed > 8) || boosting) && absSpeed > 4) {
      skidTimer += dt;
      if (skidTimer >= 0.035) {
        skidTimer = 0;
        const offsets = wheelOffsets?.length ? wheelOffsets : [[-1.05, 0.1, 1.4], [1.05, 0.1, 1.4]];
        for (const [ox, , oz] of offsets) {
          const wx = x + rightX * ox - sin * oz;
          const wz = z + rightZ * ox + cos * oz;
          addSkid(wx, groundY + 0.032, wz, -heading, boosting ? accentHex : 0x16111e);
        }
      }
    }
  }

  function update(dt) {
    // Update particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        particles.splice(i, 1);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y = Math.max(0.05, p.y + p.vy * dt);
      p.z += p.vz * dt;
      const t = p.age / p.life;
      const scale = Math.max(0.02, p.size * (1 + p.grow * t) * (1 - t * 0.65));
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.age * 4, p.age * 3, 0);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      particleMesh.setMatrixAt(i, dummy.matrix);
      color.setHex(p.hex);
      particleMesh.setColorAt(i, color);
    }
    particleMesh.count = particles.length;
    if (particles.length > 0) {
      particleMesh.instanceMatrix.needsUpdate = true;
      if (particleMesh.instanceColor) particleMesh.instanceColor.needsUpdate = true;
    }

    // Update shockwave rings
    for (const r of rings) {
      if (!r.active) continue;
      r.age += dt;
      if (r.age >= r.life) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = r.age / r.life;
      const ease = 1 - Math.pow(1 - t, 3);
      r.mesh.scale.setScalar(THREE.MathUtils.lerp(r.from, r.to, ease));
      r.mesh.position.y += r.vy * dt;
      r.mesh.material.opacity = (1 - t) * 0.78;
    }

    // Update skid marks
    for (let i = skids.length - 1; i >= 0; i--) {
      const s = skids[i];
      s.age += dt;
      if (s.age >= s.life) {
        skids.splice(i, 1);
        continue;
      }
      const fade = 1 - s.age / s.life;
      dummy.position.set(s.x, s.y, s.z);
      dummy.rotation.set(0, s.heading, 0);
      dummy.scale.set(0.8 + fade * 0.25, 1, 1);
      dummy.updateMatrix();
      skidMesh.setMatrixAt(i, dummy.matrix);
      color.setHex(s.hex).multiplyScalar(0.55 + fade * 0.45);
      skidMesh.setColorAt(i, color);
    }
    skidMesh.count = skids.length;
    if (skids.length > 0) {
      skidMesh.instanceMatrix.needsUpdate = true;
      if (skidMesh.instanceColor) skidMesh.instanceColor.needsUpdate = true;
    }
  }

  return {
    spawnParticle,
    burst,
    confetti,
    pulseRing,
    emitVehicleTrails,
    updateDroneTelemetry,
    update,
  };
}

export function createWaypointMarker(scene) {
  const group = new THREE.Group();
  group.visible = false;
  scene.add(group);

  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xc89bff, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const baseRing = new THREE.Mesh(new THREE.RingGeometry(1.4, 1.82, 32).rotateX(-Math.PI / 2), ringMat);
  baseRing.position.y = 0.12;
  const gemMat = new THREE.MeshBasicMaterial({ color: 0xd9a8ff });
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.52), gemMat);
  gem.position.y = 2.6;
  const wire = new THREE.LineSegments(
    new THREE.EdgesGeometry(gem.geometry),
    new THREE.LineBasicMaterial({ color: 0xffffff })
  );
  gem.add(wire);
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.55, 8, 12, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xb77dff, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  beam.position.y = 4.05;
  group.add(baseRing, gem, beam);

  return function update(waypoint, time, elevation = 0) {
    group.visible = Boolean(waypoint);
    if (!waypoint) return;
    const wx = Array.isArray(waypoint) ? waypoint[0] : waypoint.x;
    const wz = Array.isArray(waypoint) ? waypoint[1] : waypoint.z;
    group.position.set(wx, 0, wz);
    const pulse = 1 + Math.sin(time * 5.2) * 0.16;
    baseRing.scale.setScalar(pulse);
    gem.position.y = 2.6 + elevation + Math.sin(time * 3.1) * 0.28;
    gem.rotation.y = time * 1.6;
    beam.position.y = 4.05 + elevation * 0.5;
    beam.scale.y = 1 + elevation * 0.12;
  };
}

export function createCameraRig() {
  let shakeAmount = 0;
  let fovCurrent = 54;

  function kick(amount = 0.35) {
    if (isReducedMotion()) return;
    shakeAmount = Math.min(1.0, Math.max(shakeAmount, amount));
  }

  function updateFov(camera, { aspect, speed, boosting, isDrone, overview, cameraMode, step }) {
    const baseFov = aspect < 0.8 ? 64 : cameraMode === 'close' ? 60 : 54;
    const speedBoost = Math.min(12, Math.abs(speed) * 0.24);
    const boostExtra = boosting ? 6.5 : 0;
    const droneExtra = isDrone ? 4 : 0;
    const overviewExtra = overview || cameraMode === 'overview' ? 6 : 0;
    const targetFov = baseFov + speedBoost + boostExtra + droneExtra + overviewExtra;
    const k = step > 0 ? 1 - Math.exp(-step * 6.5) : 1;
    fovCurrent = THREE.MathUtils.lerp(fovCurrent, targetFov, k);
    if (Math.abs(camera.fov - fovCurrent) > 0.05) {
      camera.fov = fovCurrent;
      camera.updateProjectionMatrix();
    }
  }

  function applyShake(camera, step, time) {
    if (shakeAmount <= 0.002) {
      shakeAmount = 0;
      return;
    }
    const mag = shakeAmount * 0.28;
    camera.position.x += Math.sin(time * 53.7) * mag;
    camera.position.y += Math.cos(time * 67.3) * mag * 0.65;
    camera.position.z += Math.sin(time * 43.1 + 1.4) * mag * 0.6;
    shakeAmount *= Math.exp(-step * 7.5);
  }

  return { kick, updateFov, applyShake };
}

export const TIME_MODES = ['sunset', 'night', 'day'];

export const LIGHTING_PRESETS = {
  sunset: {
    label: 'Sunset',
    fogHex: 0xad788c,
    fogDensity: 0.0052,
    hemiSky: 0xffdac7,
    hemiGround: 0x594a88,
    hemiIntensity: 2.0,
    sunHex: 0xffb779,
    sunIntensity: 2.25,
    bounceHex: 0xbcbfff,
    bounceIntensity: 0.6,
    nightFactor: 0.25,
    skyTint: [1.0, 0.96, 1.0],
  },
  night: {
    label: 'Night',
    fogHex: 0x10132b,
    fogDensity: 0.0068,
    hemiSky: 0x45589e,
    hemiGround: 0x1a1533,
    hemiIntensity: 1.15,
    sunHex: 0x7b98ff,
    sunIntensity: 0.9,
    bounceHex: 0xff4ea3,
    bounceIntensity: 0.72,
    nightFactor: 1.0,
    skyTint: [0.22, 0.24, 0.42],
  },
  day: {
    label: 'Day',
    fogHex: 0xc9dff5,
    fogDensity: 0.0028,
    hemiSky: 0xffffff,
    hemiGround: 0x6f7a8f,
    hemiIntensity: 2.4,
    sunHex: 0xfff3d9,
    sunIntensity: 2.6,
    bounceHex: 0xb7d5ff,
    bounceIntensity: 0.8,
    nightFactor: 0.0,
    skyTint: [1.08, 1.14, 1.28],
  },
};

export function applyLightingPreset(mode, { scene, hemi, sun, bounce, sky }) {
  const preset = LIGHTING_PRESETS[mode] ?? LIGHTING_PRESETS.sunset;
  if (scene.fog) {
    scene.fog.color.setHex(preset.fogHex);
    scene.fog.density = preset.fogDensity;
  }
  if (hemi) {
    hemi.color.setHex(preset.hemiSky);
    hemi.groundColor.setHex(preset.hemiGround);
    hemi.intensity = preset.hemiIntensity;
  }
  if (sun) {
    sun.color.setHex(preset.sunHex);
    sun.intensity = preset.sunIntensity;
  }
  if (bounce) {
    bounce.color.setHex(preset.bounceHex);
    bounce.intensity = preset.bounceIntensity;
  }
  if (sky) {
    sky.visible = mode !== 'night' && mode !== 'day';
    scene.background = new THREE.Color(mode === 'night' ? 0x0b0e24 : mode === 'day' ? 0x99c6f0 : preset.fogHex);
  }
  return preset;
}

export function createTrafficPool(scene, groundY = 0.05) {
  const cars = [];
  const policeRig = createTrafficCarMesh(0x141a2b, true);
  policeRig.root.visible = false;
  scene.add(policeRig.root);

  function ensureCar(index, colorHex) {
    while (cars.length <= index) {
      const rig = createTrafficCarMesh(colorHex ?? 0x8ea1b5, false);
      rig.root.visible = false;
      scene.add(rig.root);
      cars.push(rig);
    }
    return cars[index];
  }

  function update(trafficList = [], policeState = null, time = 0) {
    for (let i = 0; i < trafficList.length; i++) {
      const item = trafficList[i];
      const rig = ensureCar(i, item.color);
      rig.root.visible = true;
      rig.root.position.set(item.x, groundY, item.z);
      rig.root.rotation.y = -item.heading;
    }
    for (let i = trafficList.length; i < cars.length; i++) {
      cars[i].root.visible = false;
    }

    if (policeState) {
      policeRig.root.visible = true;
      policeRig.root.position.set(policeState.x, groundY, policeState.z);
      policeRig.root.rotation.y = -policeState.heading;
      const flash = Math.sin((policeState.sirenPhase ?? time * 12)) > 0;
      if (policeRig.redLight && policeRig.blueLight) {
        policeRig.redLight.material.color.setHex(flash ? 0xff4565 : 0x45121d);
        policeRig.blueLight.material.color.setHex(flash ? 0x163868 : 0x4da8ff);
      }
    } else {
      policeRig.root.visible = false;
    }
  }

  return { update };
}
