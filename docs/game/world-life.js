// Pure JS ambient traffic, collisions, GTA-style Heat/Wanted chase AI, and combo tracker.
// Zero DOM / Three.js dependencies so simulations stay clean and fast.

const TRAFFIC_PALETTE = [
  0x8ea1b5, 0xc77d5c, 0x5c8b7f, 0xd8c3a5, 0x6f7391,
  0x9a4c62, 0x4b749f, 0xb89c61, 0xd4d6dd, 0x5e6b78,
];

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createWorldLife({ roadPaths = [], count = 14, patrolSpawn = null, worldBounds = null }) {
  const traffic = [];
  if (roadPaths.length) {
    for (let i = 0; i < count; i++) {
      const road = roadPaths[i % roadPaths.length];
      if (!road || road.length < 2) continue;
      const forward = i % 2 === 0;
      const segIdx = Math.floor((i / roadPaths.length) * (road.length - 1)) % (road.length - 1);
      const a = road[segIdx];
      const b = road[segIdx + 1];
      const t = 0.2 + ((i * 0.37) % 0.65);
      const x = a[0] + (b[0] - a[0]) * t;
      const z = a[1] + (b[1] - a[1]) * t;
      const dir = forward ? 1 : -1;
      const dx = (b[0] - a[0]) * dir;
      const dz = (b[1] - a[1]) * dir;
      traffic.push({
        id: i,
        roadIdx: i % roadPaths.length,
        segIdx,
        dir,
        t,
        x,
        z,
        heading: Math.atan2(dx, -dz),
        baseSpeed: 7.2 + (i % 5) * 1.45,
        speed: 7.2 + (i % 5) * 1.45,
        color: TRAFFIC_PALETTE[i % TRAFFIC_PALETTE.length],
        nearMissCooldown: 0,
        bumpTimer: 0,
        knockVx: 0,
        knockVz: 0,
        isPolice: false,
      });
    }
  }

  const startPatrol = patrolSpawn ?? (traffic[0] ? [traffic[0].x + 35, traffic[0].z + 35] : [0, 0]);
  const police = {
    active: false,
    x: startPatrol[0],
    z: startPatrol[1],
    vx: 0,
    vz: 0,
    heading: 0,
    speed: 0,
    sirenPhase: 0,
    isPolice: true,
    bumpTimer: 0,
  };

  let heatPoints = 0;
  let wantedStars = 0;
  let cooldown = 0;
  let driftScore = 0;
  let driftTime = 0;
  let comboLabel = "";
  let comboPoints = 0;
  let comboUntil = 0;
  let totalBonus = 0;
  let collisionCooldown = 0;

  function triggerCombo(label, pts, elapsed) {
    comboLabel = label;
    comboPoints = pts;
    comboUntil = elapsed + 2.2;
    totalBonus += pts;
  }

  function addHeat(amount, elapsed) {
    heatPoints = clamp(heatPoints + amount, 0, 100);
    cooldown = elapsed + 8.5;
    const prev = wantedStars;
    wantedStars = heatPoints >= 72 ? 3 : heatPoints >= 38 ? 2 : heatPoints >= 15 ? 1 : 0;
    if (wantedStars > 0 && !police.active) {
      police.active = true;
    }
    return wantedStars > prev;
  }

  function reset(spawnPos) {
    heatPoints = 0;
    wantedStars = 0;
    driftScore = 0;
    driftTime = 0;
    comboLabel = "";
    comboPoints = 0;
    comboUntil = 0;
    totalBonus = 0;
    police.active = false;
    police.vx = police.vz = police.speed = 0;
    if (spawnPos) {
      police.x = spawnPos[0] + 65;
      police.z = spawnPos[1] + 65;
    }
  }

  function step(dt, player, elapsed, onEvent) {
    if (dt <= 0) return;
    collisionCooldown = Math.max(0, collisionCooldown - dt);
    if (elapsed > comboUntil) {
      comboLabel = "";
      comboPoints = 0;
    }

    const px = player.x;
    const pz = player.z;
    const pSpeed = Math.abs(player.speed || 0);
    const isDrone = Boolean(player.isDrone);
    const pRadius = player.radius || 2.1;
    const pMass = player.mass || 1.0;

    // 1. Update ambient AI traffic along roads
    for (const car of traffic) {
      const road = roadPaths[car.roadIdx];
      if (!road || road.length < 2) continue;
      car.nearMissCooldown = Math.max(0, car.nearMissCooldown - dt);
      car.bumpTimer = Math.max(0, car.bumpTimer - dt);

      if (car.bumpTimer > 0) {
        car.x += car.knockVx * dt;
        car.z += car.knockVz * dt;
        const decay = Math.exp(-4.5 * dt);
        car.knockVx *= decay;
        car.knockVz *= decay;
      } else {
        // Gently slow down if player car is parked right ahead
        const distToPlayer = Math.hypot(px - car.x, pz - car.z);
        let targetSpd = car.baseSpeed;
        if (!isDrone && distToPlayer < 13) {
          const toPx = (px - car.x) / (distToPlayer || 1);
          const toPz = (pz - car.z) / (distToPlayer || 1);
          const fwdDot = toPx * Math.sin(car.heading) - toPz * Math.cos(car.heading);
          if (fwdDot > 0.65) targetSpd = 0.8;
        }
        car.speed += (targetSpd - car.speed) * (1 - Math.exp(-3.5 * dt));

        let seg = car.segIdx;
        const a = road[seg];
        const b = road[seg + 1];
        const segLen = Math.max(0.5, Math.hypot(b[0] - a[0], b[1] - a[1]));
        const nextT = car.t + (car.speed * dt * car.dir) / segLen;
        if (nextT >= 1) {
          if (seg + 1 < road.length - 1) {
            car.segIdx = seg + 1;
            car.t = nextT - 1;
          } else {
            car.dir = -1;
            car.t = 1;
          }
        } else if (nextT <= 0) {
          if (seg > 0) {
            car.segIdx = seg - 1;
            car.t = 1 + nextT;
          } else {
            car.dir = 1;
            car.t = 0;
          }
        } else {
          car.t = nextT;
        }
        const sa = road[car.segIdx];
        const sb = road[car.segIdx + 1];
        car.x = sa[0] + (sb[0] - sa[0]) * car.t;
        car.z = sa[1] + (sb[1] - sa[1]) * car.t;
        const dx = (sb[0] - sa[0]) * car.dir;
        const dz = (sb[1] - sa[1]) * car.dir;
        const targetHeading = Math.atan2(dx, -dz);
        // Right-hand lane offset slightly for realistic two-way feel
        const laneOff = 2.05;
        car.renderX = car.x + Math.cos(targetHeading) * laneOff;
        car.renderZ = car.z + Math.sin(targetHeading) * laneOff;
        car.heading = wrapAngle(car.heading + wrapAngle(targetHeading - car.heading) * (1 - Math.exp(-8 * dt)));
      }

      const cx = car.renderX ?? car.x;
      const cz = car.renderZ ?? car.z;
      const d = Math.hypot(px - cx, pz - cz);

      // Collision (ground only — drone flies safely over traffic!)
      if (!isDrone && d < pRadius + 1.85) {
        const nx = (px - cx) / (d || 1);
        const nz = (pz - cz) / (d || 1);
        const overlap = pRadius + 1.85 - d;
        const pushRatio = 1.1 / (pMass + 1.1);
        player.x += nx * overlap * pushRatio;
        player.z += nz * overlap * pushRatio;
        if (player.vx !== undefined && collisionCooldown <= 0) {
          const bounce = 5.5 + Math.min(10, pSpeed * 0.35);
          player.vx += nx * bounce * pushRatio;
          player.vz += nz * bounce * pushRatio;
          player.speed *= Math.max(0.45, 0.72 + (pMass - 1) * 0.14);
          car.knockVx = -nx * bounce * (1.2 - pushRatio * 0.5);
          car.knockVz = -nz * bounce * (1.2 - pushRatio * 0.5);
          car.bumpTimer = 0.65;
          collisionCooldown = 0.25;
          const escalated = addHeat(pSpeed > 18 ? 19 : 11, elapsed);
          onEvent?.("impact", [(px + cx) * 0.5, (pz + cz) * 0.5]);
          triggerCombo(escalated ? "HEAT UP! ★" : "FENDER BENDER", 50, elapsed);
        }
      } else if (!isDrone && pSpeed > 19 && d < 6.4 && d > pRadius + 2.0 && car.nearMissCooldown <= 0) {
        car.nearMissCooldown = 2.4;
        triggerCombo("NEAR MISS", Math.round(120 + pSpeed * 2), elapsed);
        addHeat(3, elapsed);
      }
    }

    // 2. Speeding & Drift combos + Heat escalation
    if (!isDrone && pSpeed > 33) {
      addHeat(dt * 3.8, elapsed);
    }
    if (!isDrone && player.drifting && pSpeed > 11) {
      driftTime += dt;
      driftScore += dt * pSpeed * 5.2;
      if (driftTime > 1.4 && Math.floor(driftScore) % 100 < 15) {
        triggerCombo("DRIFT CHAIN", Math.round(driftScore), elapsed);
      }
    } else {
      if (driftTime > 0.9 && driftScore > 80) {
        triggerCombo("DRIFT!", Math.round(driftScore), elapsed);
        addHeat(Math.min(12, driftScore * 0.025), elapsed);
      }
      driftTime = 0;
      driftScore = 0;
    }

    // 3. Cool down Heat when flying Drone or staying clean/slow
    if (wantedStars > 0 && (isDrone || elapsed > cooldown)) {
      heatPoints = Math.max(0, heatPoints - dt * (isDrone ? 12 : 7.5));
      wantedStars = heatPoints >= 72 ? 3 : heatPoints >= 38 ? 2 : heatPoints >= 15 ? 1 : 0;
      if (wantedStars === 0) {
        police.active = false;
        triggerCombo("HEAT CLEARED", 250, elapsed);
      }
    }

    // 4. Active Police Interceptor chase AI
    if (police.active) {
      police.sirenPhase += dt * 11;
      police.bumpTimer = Math.max(0, police.bumpTimer - dt);
      const dx = px - police.x;
      const dz = pz - police.z;
      const dist = Math.hypot(dx, dz) || 1;
      // Respawn closer behind player if way too far away
      if (dist > 220) {
        const backHeading = (player.heading || 0) + Math.PI;
        police.x = px + Math.sin(backHeading) * 85;
        police.z = pz - Math.cos(backHeading) * 85;
      }
      const targetHeading = Math.atan2(dx, -dz);
      police.heading = wrapAngle(police.heading + wrapAngle(targetHeading - police.heading) * (1 - Math.exp(-3.6 * dt)));
      const chaseSpeed = Math.min(34, 16 + wantedStars * 5.5 + (dist > 40 ? 5 : 0));
      police.speed += ((isDrone ? chaseSpeed * 0.7 : chaseSpeed) - police.speed) * (1 - Math.exp(-2.8 * dt));
      police.x += Math.sin(police.heading) * police.speed * dt;
      police.z -= Math.cos(police.heading) * police.speed * dt;

      if (worldBounds) {
        police.x = clamp(police.x, worldBounds.minX, worldBounds.maxX);
        police.z = clamp(police.z, worldBounds.minZ, worldBounds.maxZ);
      }

      if (!isDrone && dist < pRadius + 2.0 && collisionCooldown <= 0) {
        const nx = dx / dist;
        const nz = dz / dist;
        const bounce = 9.0 / Math.sqrt(pMass);
        if (player.vx !== undefined) {
          player.vx += nx * bounce;
          player.vz += nz * bounce;
        }
        player.speed *= 0.65;
        police.speed *= 0.35;
        police.bumpTimer = 0.4;
        collisionCooldown = 0.45;
        onEvent?.("impact", [police.x, police.z]);
        triggerCombo("INTERCEPTOR HIT!", 0, elapsed);
      }
    }
  }

  return {
    traffic,
    police,
    step,
    reset,
    addHeat,
    getSnapshot() {
      return {
        wantedStars,
        heat: clamp(heatPoints / 100, 0, 1),
        comboLabel,
        comboPoints,
        totalBonus,
        traffic: traffic.map(c => ({ x: c.renderX ?? c.x, z: c.renderZ ?? c.z, heading: c.heading, color: c.color, isPolice: false })),
        police: police.active ? { x: police.x, z: police.z, heading: police.heading, sirenPhase: police.sirenPhase, isPolice: true } : null,
      };
    },
  };
}
