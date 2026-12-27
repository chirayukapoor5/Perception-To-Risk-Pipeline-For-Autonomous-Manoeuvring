import { DEFAULT_VEHICLE_ID, getVehicle, isDroneVehicle } from "./vehicles.js";
import { createWorldLife } from "./world-life.js";

const BLOCK = 40;
const GRID_SIZE = 7;
const MAX_COORD = BLOCK * (GRID_SIZE - 1);
const START = { x: 120, z: 240 };
const DIRECTIONS = [
  { x: 0, z: -1, name: "north" },
  { x: 1, z: 0, name: "east" },
  { x: 0, z: 1, name: "south" },
  { x: -1, z: 0, name: "west" },
];
const RELATIVE = { straight: 0, right: 1, back: 2, left: 3 };
const INSTRUCTIONS = ["Go straight", "Turn right", "Make a U-turn", "Turn left"];
const point = (x, z) => ({ x, z });
const edge = (ax, az, bx, bz) => [point(ax, az), point(bx, bz)];
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export const levels = [
  {
    name: "First Drop",
    brief: "Take the express parcel to the waterfront café.",
    goal: point(200, 160),
    timeLimit: 40,
  },
  {
    name: "Harbor Cut",
    brief: "Reach the west quay while road crews work on the middle blocks.",
    goal: point(40, 80),
    timeLimit: 55,
    blocked: [edge(120, 160, 120, 120), edge(80, 160, 80, 120), edge(80, 120, 40, 120)],
  },
  {
    name: "Fog Line",
    brief: "Deliver a repair kit to the marina through a brief GPS outage.",
    goal: point(200, 40),
    timeLimit: 62,
    blocked: [edge(120, 120, 120, 80), edge(160, 120, 200, 120)],
    blackouts: [[9, 16]],
  },
  {
    name: "High Tide",
    brief: "Get the pump parts to the north quay before the streets flood.",
    goal: point(40, 40),
    timeLimit: 65,
    blocked: [edge(120, 80, 120, 40), edge(80, 120, 80, 80), edge(40, 160, 40, 120)],
    closures: [{ at: 8.5, edge: edge(120, 120, 120, 80) }],
    blackouts: [[15, 22]],
  },
  {
    name: "Last Light",
    brief: "Bring a spare lamp to the coast station through two GPS outages.",
    goal: point(240, 0),
    timeLimit: 76,
    blocked: [
      edge(120, 160, 120, 120), edge(160, 200, 160, 160), edge(200, 200, 200, 160),
      edge(160, 120, 160, 80), edge(200, 120, 200, 80), edge(240, 120, 240, 80),
      edge(200, 40, 200, 0),
    ],
    closures: [{ at: 13, edge: edge(120, 120, 120, 80) }],
    blackouts: [[7.4, 14.5], [25, 30]],
  },
];

// Deterministic obstacle footprints inside each city block matching city.js
const DRONE_OBSTACLES = [];
const BUILDING_BOXES = [];
for (let bx = 0; bx < GRID_SIZE - 1; bx++) {
  for (let bz = 0; bz < GRID_SIZE - 1; bz++) {
    const cx = (bx + 0.5) * BLOCK;
    const cz = (bz + 0.5) * BLOCK;
    // Ground-level solid building footprint (leaves wide sidewalks & roads open for free-roam!)
    BUILDING_BOXES.push({ cx, cz, halfW: 8.8, halfD: 8.8 });
    const tall = !((bz === 5 && (bx === 2 || bx === 3)) || (bx + bz) % 4 === 0);
    if (tall) {
      DRONE_OBSTACLES.push({ cx, cz, halfW: 9.2, halfD: 9.2 });
    }
  }
}

// Straight avenue & cross-street paths for ambient AI city traffic
const CLASSIC_TRAFFIC_PATHS = [];
for (let k = 0; k < GRID_SIZE; k++) {
  const c = k * BLOCK;
  CLASSIC_TRAFFIC_PATHS.push([[c, 0], [c, MAX_COORD]]);
  CLASSIC_TRAFFIC_PATHS.push([[0, c], [MAX_COORD, c]]);
}

const nodeKey = ({ x, z }) => (z / BLOCK) * GRID_SIZE + x / BLOCK;
const edgeKey = (a, b) => [nodeKey(a), nodeKey(b)].sort((x, y) => x - y).join("-");
const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
const euclid = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const sameNode = (a, b) => a && b && a.x === b.x && a.z === b.z;
const rotate = (direction, offset) => (direction + offset + 4) % 4;
const label = (name) => name[0].toUpperCase() + name.slice(1);
const snapNode = (x, z) => point(
  clamp(Math.round(x / BLOCK) * BLOCK, 0, MAX_COORD),
  clamp(Math.round(z / BLOCK) * BLOCK, 0, MAX_COORD)
);

function neighbor(node, direction) {
  const offset = DIRECTIONS[direction];
  const next = point(node.x + BLOCK * offset.x, node.z + BLOCK * offset.z);
  return next.x >= 0 && next.x <= MAX_COORD && next.z >= 0 && next.z <= MAX_COORD ? next : null;
}

function headingTo(from, to) {
  if (to.x > from.x) return 1;
  if (to.x < from.x) return 3;
  return to.z > from.z ? 2 : 0;
}

function openNeighbor(node, direction, blocked) {
  const next = neighbor(node, direction);
  return next && !blocked.has(edgeKey(node, next)) ? next : null;
}

function findRoute(start, goal, direction, blocked, penalized = null, penalty = 60) {
  const first = { node: start, parent: null, direction, cost: 0, estimate: distance(start, goal) };
  const frontier = [first];
  const best = new Map([[nodeKey(start), 0]]);

  while (frontier.length) {
    frontier.sort((a, b) => a.cost + a.estimate - b.cost - b.estimate || a.estimate - b.estimate);
    const current = frontier.shift();
    if (sameNode(current.node, goal)) {
      const route = [];
      for (let entry = current; entry; entry = entry.parent) route.push(entry.node);
      return route.reverse();
    }
    if (current.cost > best.get(nodeKey(current.node))) continue;

    for (const offset of [0, 1, -1, 2]) {
      const nextDirection = rotate(current.direction, offset);
      const next = openNeighbor(current.node, nextDirection, blocked);
      if (!next) continue;
      const eKey = edgeKey(current.node, next);
      const stepCost = BLOCK + (penalized?.has(eKey) ? penalty : 0);
      const cost = current.cost + stepCost;
      const key = nodeKey(next);
      if (cost >= (best.get(key) ?? Infinity)) continue;
      best.set(key, cost);
      frontier.push({
        node: next, parent: current, direction: nextDirection, cost, estimate: distance(next, goal),
      });
    }
  }
  return [start];
}

function routesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!sameNode(a[i], b[i])) return false;
  }
  return true;
}

function findRouteWithWaypoint(start, waypoint, goal, direction, blocked, penalized = null, penalty = 60) {
  if (!waypoint || sameNode(start, waypoint) || sameNode(waypoint, goal)) {
    return findRoute(start, goal, direction, blocked, penalized, penalty);
  }
  const leg1 = findRoute(start, waypoint, direction, blocked, penalized, penalty);
  if (leg1.length < 2 || !sameNode(leg1.at(-1), waypoint)) {
    return findRoute(start, goal, direction, blocked, penalized, penalty);
  }
  const endDir = headingTo(leg1.at(-2), leg1.at(-1));
  const leg2 = findRoute(waypoint, goal, endDir, blocked, penalized, penalty);
  if (leg2.length < 2) return leg1;
  return [...leg1, ...leg2.slice(1)];
}

const DRONE_CELL = 10;
const DRONE_STEPS = MAX_COORD / DRONE_CELL + 1;
const DRONE_DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

function isDroneBlocked(x, z, pad = 2.0) {
  if (x < -14 || x > MAX_COORD + 14 || z < -14 || z > MAX_COORD + 14) return true;
  for (const obs of DRONE_OBSTACLES) {
    if (Math.abs(x - obs.cx) < obs.halfW + pad && Math.abs(z - obs.cz) < obs.halfD + pad) return true;
  }
  return false;
}

function hasDroneLineOfSight(a, b) {
  const dist = euclid(a, b);
  const steps = Math.max(2, Math.ceil(dist / 3.5));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isDroneBlocked(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t, 1.4)) return false;
  }
  return true;
}

function findDroneVector(start, goal, biasOffset = null) {
  const pStart = point(clamp(start.x, -10, MAX_COORD + 10), clamp(start.z, -10, MAX_COORD + 10));
  const pGoal = point(clamp(goal.x, 0, MAX_COORD), clamp(goal.z, 0, MAX_COORD));
  if (euclid(pStart, pGoal) < 4) return [pStart, pGoal];
  if (hasDroneLineOfSight(pStart, pGoal) && !biasOffset) return [pStart, pGoal];

  const toGrid = (v) => clamp(Math.round(v / DRONE_CELL), 0, DRONE_STEPS - 1);
  let sx = toGrid(pStart.x);
  let sz = toGrid(pStart.z);
  const gx = toGrid(pGoal.x);
  const gz = toGrid(pGoal.z);
  if (isDroneBlocked(sx * DRONE_CELL, sz * DRONE_CELL, 1.4)) {
    outer: for (let r = 1; r <= 3; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          const cx = clamp(sx + dx, 0, DRONE_STEPS - 1);
          const cz = clamp(sz + dz, 0, DRONE_STEPS - 1);
          if (!isDroneBlocked(cx * DRONE_CELL, cz * DRONE_CELL, 1.4)) {
            sx = cx; sz = cz; break outer;
          }
        }
      }
    }
  }

  const key = (cx, cz) => cz * DRONE_STEPS + cx;
  const open = [{ cx: sx, cz: sz, g: 0, f: Math.hypot(gx - sx, gz - sz), parent: null }];
  const best = new Map([[key(sx, sz), 0]]);
  let hit = null;

  while (open.length) {
    open.sort((a, b) => a.f - b.f);
    const cur = open.shift();
    if (cur.cx === gx && cur.cz === gz) { hit = cur; break; }
    if (cur.g > best.get(key(cur.cx, cur.cz))) continue;
    for (const [dx, dz, stepLen] of DRONE_DIRS) {
      const nx = cur.cx + dx;
      const nz = cur.cz + dz;
      if (nx < 0 || nx >= DRONE_STEPS || nz < 0 || nz >= DRONE_STEPS) continue;
      const wx = nx * DRONE_CELL;
      const wz = nz * DRONE_CELL;
      if (!(nx === gx && nz === gz) && isDroneBlocked(wx, wz, 1.4)) continue;
      let extra = 0;
      if (biasOffset) {
        const dBias = Math.hypot(wx - biasOffset.x, wz - biasOffset.z);
        if (dBias < 34) extra += (34 - dBias) * 0.08;
      }
      const ng = cur.g + stepLen + extra;
      const k = key(nx, nz);
      if (ng >= (best.get(k) ?? Infinity)) continue;
      best.set(k, ng);
      open.push({ cx: nx, cz: nz, g: ng, f: ng + Math.hypot(gx - nx, gz - nz), parent: cur });
    }
  }

  if (!hit) return [pStart, pGoal];
  const raw = [];
  for (let node = hit; node; node = node.parent) raw.push(point(node.cx * DRONE_CELL, node.cz * DRONE_CELL));
  raw.reverse();
  raw[0] = pStart;
  raw[raw.length - 1] = pGoal;

  const smoothed = [raw[0]];
  let i = 0;
  while (i < raw.length - 1) {
    let furthest = i + 1;
    for (let j = raw.length - 1; j > i + 1; j--) {
      if (hasDroneLineOfSight(raw[i], raw[j])) { furthest = j; break; }
    }
    smoothed.push(raw[furthest]);
    i = furthest;
  }
  return smoothed;
}

const segments = [];
for (let row = 0; row < GRID_SIZE; row++) {
  for (let column = 0; column < GRID_SIZE; column++) {
    const start = point(BLOCK * column, BLOCK * row);
    for (const direction of [1, 2]) {
      const end = neighbor(start, direction);
      if (end) segments.push({ start, end, key: edgeKey(start, end) });
    }
  }
}

function nearestSegment(x, z, blocked, currentEdge = null) {
  let nearest = { start: START, end: neighbor(START, 0), t: 0, x: START.x, z: START.z, key: edgeKey(START, neighbor(START, 0)) };
  let error = Infinity;
  for (const seg of segments) {
    if (seg.key !== currentEdge && blocked.has(seg.key)) continue;
    const dx = seg.end.x - seg.start.x;
    const dz = seg.end.z - seg.start.z;
    const t = clamp(((x - seg.start.x) * dx + (z - seg.start.z) * dz) / (BLOCK ** 2), 0, 1);
    const px = seg.start.x + t * dx;
    const pz = seg.start.z + t * dz;
    const diff = (x - px) ** 2 + (z - pz) ** 2;
    if (diff < error) { error = diff; nearest = { ...seg, t, x: px, z: pz }; }
  }
  return nearest;
}

function projectFix(x, z, elapsed, blocked, currentEdge) {
  const rawX = x + 3.2 * Math.sin(elapsed * 2.1) + 1.1 * Math.sin(elapsed * 4.7);
  const rawZ = z + 2.4 * Math.sin(elapsed * 1.6) + 0.9 * Math.sin(elapsed * 3.7);
  const hit = nearestSegment(rawX, rawZ, blocked, currentEdge);
  return point(hit.x, hit.z);
}

function polylineLength(pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += euclid(pts[i - 1], pts[i]);
  return total;
}

function isOffRoad(x, z) {
  const roadX = Math.abs(x - Math.round(x / BLOCK) * BLOCK);
  const roadZ = Math.abs(z - Math.round(z / BLOCK) * BLOCK);
  return Math.min(roadX, roadZ) > 6.3;
}

// Solid ground building collision resolution (slides smoothly along facades!)
function collideBuildings(body, radius) {
  let hit = false;
  for (const box of BUILDING_BOXES) {
    const dx = body.x - box.cx;
    const dz = body.z - box.cz;
    const px = box.halfW + radius - Math.abs(dx);
    const pz = box.halfD + radius - Math.abs(dz);
    if (px > 0 && pz > 0) {
      hit = true;
      if (px < pz) {
        body.x += dx >= 0 ? px : -px;
        body.vx *= -0.22;
      } else {
        body.z += dz >= 0 ? pz : -pz;
        body.vz *= -0.22;
      }
    }
  }
  const minBound = -16 + radius;
  const maxBound = MAX_COORD + 16 - radius;
  if (body.x < minBound) { body.x = minBound; body.vx = Math.abs(body.vx) * 0.25; hit = true; }
  if (body.x > maxBound) { body.x = maxBound; body.vx = -Math.abs(body.vx) * 0.25; hit = true; }
  if (body.z < minBound) { body.z = minBound; body.vz = Math.abs(body.vz) * 0.25; hit = true; }
  if (body.z > maxBound) { body.z = maxBound; body.vz = -Math.abs(body.vz) * 0.25; hit = true; }
  return hit;
}

export function createDrive(levelIndex = 0, options = {}) {
  const level = levels[levelIndex] ?? levels[0];
  const freeRoam = Boolean(options.freeRoam);
  let sandbox = Boolean(options.sandbox);
  const blocked = new Set(level.blocked?.map(([a, b]) => edgeKey(a, b)) ?? []);
  let vehicle = getVehicle(options.vehicleId ?? DEFAULT_VEHICLE_ID);
  let lastGroundId = isDroneVehicle(vehicle.id) ? DEFAULT_VEHICLE_ID : vehicle.id;

  let from = START;
  let to = neighbor(from, 0);
  let direction = 0;
  let progress = 0;
  let traveled = 0;
  let planned = [];
  let alternatePlanned = [];
  let plannedDistance = 0;
  let queued = null;
  let nextClosure = 0;
  let noticeUntil = 0;
  let activeGoal = { ...level.goal };
  let waypoint = null;
  let useAlternate = false;
  let boostHeld = false;
  let autopilot = false;
  let energy = freeRoam ? vehicle.freeRoam.energyCapacity : vehicle.classic.energyCapacity;
  let droneSteerDir = 0;
  let droneTargetAltitude = isDroneVehicle(vehicle.id) ? (freeRoam ? vehicle.freeRoam.cruiseAltitude : vehicle.classic.cruiseAltitude) : 0;
  let droneAltBias = 0;
  let droneRerouteTimer = 0;
  let gpsRerouteTimer = 0;
  let dronePath = [];
  let eventSeq = 0;
  let laneTarget = 0;
  let laneCurrent = 0;
  let prevHeading = 0;
  let prevSpeed = 0;
  let rerouteFlashUntil = 0;
  let droneBias = null;
  let lastGpsNode = START;

  // True 2D free-roam physics body
  const body = { x: START.x, z: START.z, vx: 0, vz: 0, speed: 0, heading: 0, isDrone: isDroneVehicle(vehicle.id), drifting: false, radius: vehicle.freeRoam.radius, mass: vehicle.freeRoam.mass };
  const worldLife = freeRoam
    ? createWorldLife({
        roadPaths: CLASSIC_TRAFFIC_PATHS,
        count: 14,
        patrolSpawn: [START.x - 50, START.z - 80],
        worldBounds: { minX: -14, maxX: MAX_COORD + 14, minZ: -14, maxZ: MAX_COORD + 14 },
      })
    : null;

  const state = {
    x: START.x, z: START.z, heading: 0, speed: 0,
    route: [], alternateRoute: [], blocked: [...(level.blocked ?? [])],
    goal: { ...activeGoal }, waypoint: null,
    elapsed: 0, timeLeft: level.timeLimit, remaining: 0, eta: 0, altEtaDelta: 0, turnIn: BLOCK,
    instruction: "", queued: "", gps: true, notice: "",
    finished: null, stars: 0, score: 0, junction: { ...to }, fix: { ...START },
    vehicleId: vehicle.id,
    vehicleName: vehicle.name,
    isDrone: isDroneVehicle(vehicle.id),
    lastGroundId,
    energy: 1,
    energyMax: freeRoam ? vehicle.freeRoam.energyCapacity : vehicle.classic.energyCapacity,
    boosting: false,
    drifting: false,
    reversing: false,
    handbraking: false,
    offRoad: false,
    freeRoam,
    sandbox,
    autopilot,
    gear: "1",
    steerAngle: 0,
    brakeAmount: 0,
    accelAmount: 0,
    bank: 0,
    pitch: 0,
    altitude: droneTargetAltitude,
    laneOffset: 0,
    usingAlternate: false,
    rerouteHz: Math.round((1 / (freeRoam ? vehicle.freeRoam.rerouteInterval : vehicle.classic.rerouteInterval)) * 10) / 10,
    rerouteCount: 0,
    rerouteFlash: false,
    event: null,
    visualOffsetX: 0,
    visualOffsetZ: 0,
    customDestination: false,
    // GTA-style living city & wanted telemetry
    traffic: [],
    police: null,
    wantedStars: 0,
    heat: 0,
    comboLabel: "",
    comboPoints: 0,
    bonusScore: 0,
    slipAngle: 0,
  };

  function emit(type, x = state.x, z = state.z) {
    eventSeq++;
    state.event = { type, seq: eventSeq, x, z };
  }

  function notify(message, flash = false) {
    state.notice = message;
    noticeUntil = state.elapsed + 2.4;
    if (flash) {
      rerouteFlashUntil = state.elapsed + 0.55;
      state.rerouteCount++;
    }
  }

  function buildPenalizedSet(route) {
    const set = new Set();
    for (let i = 1; i < route.length; i++) set.add(edgeKey(route[i - 1], route[i]));
    return set;
  }

  function updateGroundPlan(startNode = to) {
    const headingDir = freeRoam
      ? ((Math.round((state.heading / (Math.PI / 2))) % 4) + 4) % 4
      : direction;
    const primary = findRouteWithWaypoint(startNode, waypoint, activeGoal, headingDir, blocked);
    const penSet = buildPenalizedSet(primary);
    let alt = findRouteWithWaypoint(startNode, waypoint, activeGoal, headingDir, blocked, penSet, 95);
    if (routesEqual(primary, alt)) {
      for (const offset of [1, -1, 2]) {
        const nextDir = rotate(headingDir, offset);
        const branch = openNeighbor(startNode, nextDir, blocked);
        if (!branch) continue;
        const candidate = [startNode, ...findRouteWithWaypoint(branch, waypoint, activeGoal, nextDir, blocked)];
        if (candidate.length > 2 && !routesEqual(primary, candidate)) {
          alt = candidate;
          break;
        }
      }
    }
    if (useAlternate && alt.length > 1 && !routesEqual(primary, alt)) {
      planned = alt;
      alternatePlanned = primary;
    } else {
      useAlternate = false;
      planned = primary;
      alternatePlanned = alt.length > 1 && !routesEqual(primary, alt) ? alt : [];
    }
    plannedDistance = (planned.length - 1) * BLOCK;
  }

  function updateDronePlan() {
    const cur = point(state.x, state.z);
    if (waypoint) {
      const leg1 = findDroneVector(cur, waypoint, droneBias);
      const leg2 = findDroneVector(waypoint, activeGoal, null);
      dronePath = [...leg1, ...leg2.slice(1)];
    } else {
      dronePath = findDroneVector(cur, activeGoal, droneBias);
    }
    const altBias = droneBias ? null : point(
      (cur.x + activeGoal.x) * 0.5 + (activeGoal.z - cur.z) * 0.16,
      (cur.z + activeGoal.z) * 0.5 - (activeGoal.x - cur.x) * 0.16
    );
    alternatePlanned = altBias ? findDroneVector(cur, activeGoal, altBias) : [];
    planned = dronePath.slice(1);
    plannedDistance = polylineLength(dronePath);
  }

  function updatePlan() {
    if (state.isDrone) updateDronePlan();
    else updateGroundPlan(freeRoam ? snapNode(state.x, state.z) : to);
  }

  updatePlan();
  const optimal = BLOCK + plannedDistance;

  function computeGear(speed, spec, reversing) {
    if (state.isDrone) return "AIR";
    if (reversing || speed < -0.5) return "R";
    if (Math.abs(speed) < 0.8) return "N";
    const ratio = clamp(Math.abs(speed) / spec.boostSpeed, 0, 1);
    return String(Math.max(1, Math.min(spec.gears || 5, Math.ceil(ratio * (spec.gears || 5)))));
  }

  function publish() {
    const spec = freeRoam ? vehicle.freeRoam : vehicle.classic;
    if (state.isDrone) {
      state.route = dronePath.length > 1 ? [point(state.x, state.z), ...dronePath.slice(1)] : [point(state.x, state.z), activeGoal];
      state.alternateRoute = alternatePlanned.length > 1 ? alternatePlanned : [];
      state.remaining = polylineLength(state.route);
      state.turnIn = dronePath.length > 1 ? euclid(state, dronePath[1]) : state.remaining;
      state.junction = dronePath.length > 1 ? { ...dronePath[1] } : { ...activeGoal };
      if (state.gps) state.fix = point(state.x, state.z);
    } else if (freeRoam) {
      const rPts = planned.length > 0 ? [point(state.x, state.z), ...planned] : [point(state.x, state.z), activeGoal];
      state.route = rPts;
      state.alternateRoute = alternatePlanned.length > 1 ? [point(state.x, state.z), ...alternatePlanned] : [];
      state.remaining = polylineLength(rPts);
      const nextNode = planned.length > 1 ? planned[1] : planned[0] ?? activeGoal;
      state.junction = { ...nextNode };
      state.turnIn = euclid(state, nextNode);
      if (state.gps) state.fix = point(state.x, state.z);
    } else {
      state.route = [point(state.x, state.z), ...planned];
      state.alternateRoute = alternatePlanned.length > 1 ? [point(state.x, state.z), ...alternatePlanned] : [];
      state.turnIn = Math.max(0, BLOCK - progress);
      state.remaining = state.turnIn + plannedDistance;
      state.junction = { ...to };
      if (state.gps) state.fix = projectFix(state.x, state.z, state.elapsed, blocked, edgeKey(from, to));
    }

    const baseCruise = freeRoam ? spec.maxSpeed * 0.78 : spec.cruiseSpeed * 0.92;
    const expectedSpeed = Math.max(baseCruise, Math.abs(state.speed) * (state.boosting ? 1.05 : 1));
    state.eta = state.finished === "won" ? 0 : state.remaining / expectedSpeed;
    if (state.alternateRoute.length > 1) {
      state.altEtaDelta = Math.round((polylineLength(state.alternateRoute) - state.remaining) / expectedSpeed);
    } else {
      state.altEtaDelta = 0;
    }

    state.vehicleId = vehicle.id;
    state.vehicleName = vehicle.name;
    state.energyMax = spec.energyCapacity;
    state.energy = clamp(energy / spec.energyCapacity, 0, 1);
    state.usingAlternate = useAlternate;
    state.waypoint = waypoint ? { ...waypoint } : null;
    state.goal = { ...activeGoal };
    state.rerouteHz = Math.round((1 / spec.rerouteInterval) * 10) / 10;
    state.rerouteFlash = state.elapsed < rerouteFlashUntil;
    state.autopilot = autopilot;
    state.sandbox = sandbox;
    state.gear = computeGear(state.speed, spec, state.reversing);

    if (worldLife) {
      const life = worldLife.getSnapshot();
      state.traffic = life.traffic;
      state.police = life.police;
      state.wantedStars = life.wantedStars;
      state.heat = life.heat;
      state.comboLabel = life.comboLabel;
      state.comboPoints = life.comboPoints;
      state.bonusScore = life.totalBonus;
    }

    if (state.finished) {
      state.instruction = state.finished === "won" ? "Delivery complete" : "Time expired";
    } else if (!state.gps && !state.isDrone) {
      state.instruction = "GPS signal lost";
    } else if (state.isDrone) {
      state.instruction = state.remaining < 18 ? "Arrive at drop-off" : waypoint ? "Vector to waypoint" : "Direct air vector";
    } else if (euclid(state, activeGoal) < 42) {
      state.instruction = "Arrive at drop-off";
    } else if (planned.length > 1) {
      const nextDirection = headingTo(planned[0], planned[1]);
      const headingDir = freeRoam
        ? ((Math.round((state.heading / (Math.PI / 2))) % 4) + 4) % 4
        : direction;
      state.instruction = INSTRUCTIONS[rotate(nextDirection, -headingDir)];
    } else {
      state.instruction = freeRoam ? "Follow blue line or roam" : "Find an open road";
    }
  }

  function finish(outcome) {
    state.finished = outcome;
    state.speed = 0;
    body.vx = body.vz = 0;
    state.boosting = false;
    state.drifting = false;
    state.queued = "";
    state.notice = "";
    if (outcome === "lost") {
      state.elapsed = level.timeLimit;
      state.timeLeft = 0;
    } else {
      const extraBlocks = (traveled - optimal) / BLOCK;
      const fullStarsLimit = level.closures ? 2 : 0;
      state.stars = extraBlocks < fullStarsLimit + 0.01 && state.timeLeft > 5
        ? 3 : extraBlocks < fullStarsLimit + 4.01 && state.timeLeft > 2 ? 2 : 1;
      state.score = Math.round(state.stars * 1000 + state.timeLeft * 20 + state.bonusScore);
      planned = [];
      alternatePlanned = [];
      dronePath = [];
      plannedDistance = 0;
      emit("delivered", activeGoal.x, activeGoal.z);
    }
  }

  function tickFreeRoam(dt, controls) {
    const spec = vehicle.freeRoam;
    let gas = Boolean(controls.gas);
    let brake = Boolean(controls.brake);
    let left = Boolean(controls.left);
    let right = Boolean(controls.right);
    const handbrake = Boolean(controls.handbrake);
    const boostInput = boostHeld || Boolean(controls.boost);
    let steer = Number(right) - Number(left);

    // Optional GPS autopilot only when explicitly enabled AND no manual keys pressed
    if (autopilot && !left && !right && !brake && (planned.length > 1 || dronePath.length > 1 || activeGoal)) {
      const aimList = state.isDrone ? dronePath : planned;
      const target = aimList.length > 1 ? aimList[1] : aimList[0] ?? activeGoal;
      const err = wrapAngle(Math.atan2(target.x - state.x, -(target.z - state.z)) - state.heading);
      steer = clamp(err * 2.4, -1, 1);
      gas = true;
    }

    // Energy / Nitro boost
    const canBoost = boostInput && energy > 0.05 && !state.finished;
    state.boosting = canBoost;
    if (canBoost) {
      energy = Math.max(0, energy - spec.boostDrain * dt);
      if (energy <= 0.001) boostHeld = false;
    } else {
      const driftBonus = state.drifting ? spec.driftCharge : 0;
      const syncBonus = state.isDrone ? getVehicle(lastGroundId).droneRegenBonus : 1;
      energy = Math.min(spec.energyCapacity, energy + (spec.energyRegen * syncBonus + driftBonus) * dt);
    }

    // Periodically refresh Google Maps-style advisory route as player roams freely
    if (state.isDrone) {
      droneRerouteTimer += dt;
      if (droneRerouteTimer >= spec.rerouteInterval || dronePath.length < 2) {
        droneRerouteTimer = 0;
        updateDronePlan();
      }
      if (waypoint && euclid(state, waypoint) < 11) {
        waypoint = null;
        notify("Waypoint reached", true);
        emit("waypoint", state.x, state.z);
        updateDronePlan();
      }
    } else {
      gpsRerouteTimer += dt;
      const snap = snapNode(state.x, state.z);
      if (waypoint && euclid(state, waypoint) < 14) {
        waypoint = null;
        notify("Waypoint reached", true);
        emit("waypoint", state.x, state.z);
        updateGroundPlan(snap);
      } else if (gpsRerouteTimer >= spec.rerouteInterval || !sameNode(snap, lastGpsNode)) {
        gpsRerouteTimer = 0;
        if (!sameNode(snap, lastGpsNode)) {
          lastGpsNode = snap;
          updateGroundPlan(snap);
          rerouteFlashUntil = state.elapsed + 0.35;
        }
      }
    }

    // Altitude handling
    if (state.isDrone) {
      const overBlock = isDroneBlocked(state.x, state.z, 0.2);
      const baseAlt = Math.max(overBlock ? 22 : spec.cruiseAltitude, 6);
      droneTargetAltitude = clamp(baseAlt + droneAltBias, 5, 42);
      state.altitude += (droneTargetAltitude - state.altitude) * (1 - Math.exp(-5.5 * dt));
    } else {
      state.altitude += (0 - state.altitude) * (1 - Math.exp(-8.5 * dt));
    }

    const fwdX = Math.sin(body.heading);
    const fwdZ = -Math.cos(body.heading);
    const rightX = Math.cos(body.heading);
    const rightZ = Math.sin(body.heading);

    // Decompose true 2D velocity into forward & lateral components
    let vFwd = body.vx * fwdX + body.vz * fwdZ;
    let vLat = body.vx * rightX + body.vz * rightZ;

    state.offRoad = !state.isDrone && isOffRoad(body.x, body.z);
    const surfaceMult = state.offRoad ? spec.offroadGrip : 1.0;
    const maxSpd = (canBoost ? spec.boostSpeed : spec.maxSpeed) * (state.offRoad ? Math.max(0.84, spec.offroadGrip) : 1.0);
    const accel = (canBoost ? spec.boostAccel : spec.accel) * (state.offRoad ? 0.92 : 1.0);

    // Throttle, real distinct Braking, Reverse & Handbrake
    let brakeAmt = 0;
    let accelAmt = 0;
    if (brake) {
      if (vFwd > 0.6) {
        vFwd = Math.max(0, vFwd - spec.brakeDecel * dt);
        brakeAmt = 1;
      } else {
        vFwd = Math.max(-spec.reverseSpeed, vFwd - spec.accel * 0.65 * dt);
        state.reversing = true;
      }
    } else if (gas || canBoost) {
      state.reversing = false;
      if (vFwd < maxSpd) {
        vFwd = Math.min(maxSpd, vFwd + accel * dt);
        accelAmt = canBoost ? 1.0 : 0.75;
      } else {
        vFwd = Math.max(maxSpd, vFwd - spec.coastDrag * 2.5 * dt);
      }
    } else {
      state.reversing = vFwd < -0.4;
      const drag = spec.coastDrag + Math.abs(vFwd) * 0.085 + (state.offRoad ? 1.8 : 0);
      if (vFwd > 0) vFwd = Math.max(0, vFwd - drag * dt);
      else if (vFwd < 0) vFwd = Math.min(0, vFwd + drag * dt);
    }

    if (handbrake && !state.isDrone) {
      const decel = spec.handbrakeDecel * dt;
      if (vFwd > 0) vFwd = Math.max(0, vFwd - decel);
      else if (vFwd < 0) vFwd = Math.min(0, vFwd + decel);
      brakeAmt = 1;
    }

    // Responsive steering scaling smoothly with speed & reversing
    const speedRatio = clamp(Math.abs(vFwd) / spec.maxSpeed, 0, 1);
    const turnAuthority = state.isDrone ? 1.0 : clamp(Math.abs(vFwd) / 4.2, 0, 1);
    const steerFactor = spec.steerRate * (1 - speedRatio * spec.steerSpeedFalloff) * (handbrake ? 1.32 : 1.0);
    const dirSign = vFwd < -0.4 ? -1 : 1;
    body.heading = wrapAngle(body.heading + steer * steerFactor * turnAuthority * dirSign * dt);

    // Real lateral grip & drift slip angle!
    const grip = state.isDrone
      ? spec.lateralGrip
      : (handbrake ? spec.handbrakeGrip : spec.lateralGrip) * surfaceMult;
    vLat *= Math.exp(-grip * dt);

    // Recombine velocity along the new heading
    const nFwdX = Math.sin(body.heading);
    const nFwdZ = -Math.cos(body.heading);
    const nRightX = Math.cos(body.heading);
    const nRightZ = Math.sin(body.heading);
    body.vx = nFwdX * vFwd + nRightX * vLat;
    body.vz = nFwdZ * vFwd + nRightZ * vLat;
    body.x += body.vx * dt;
    body.z += body.vz * dt;
    body.speed = Math.hypot(body.vx, body.vz) * (vFwd < -0.2 ? -1 : 1);
    body.isDrone = state.isDrone;
    body.radius = spec.radius;
    body.mass = spec.mass;

    // Physical building wall collisions (ground only!)
    if (!state.isDrone && collideBuildings(body, spec.radius)) {
      if (Math.abs(vFwd) > 10) {
        emit("impact", body.x, body.z);
        worldLife?.addHeat(6, state.elapsed);
      }
      body.speed = Math.hypot(body.vx, body.vz) * (vFwd < -0.2 ? -1 : 1);
    } else if (state.isDrone) {
      body.x = clamp(body.x, -20, MAX_COORD + 20);
      body.z = clamp(body.z, -20, MAX_COORD + 20);
    }

    const slip = Math.abs(vLat);
    body.drifting = !state.isDrone && Math.abs(vFwd) > 9 && (slip > 3.6 || (handbrake && Math.abs(steer) > 0.1));

    // Ambient AI traffic, collisions, near-misses, drift combos & police pursuit
    worldLife?.step(dt, body, state.elapsed, (evType, [ex, ez]) => {
      emit(evType, ex, ez);
    });

    const moved = Math.hypot(body.x - state.x, body.z - state.z);
    traveled += moved;
    state.x = body.x;
    state.z = body.z;
    state.heading = body.heading;
    state.speed = body.speed;
    state.drifting = body.drifting;
    state.handbraking = handbrake;
    state.slipAngle = clamp(vLat / Math.max(8, Math.abs(vFwd)), -0.7, 0.7);
    state.brakeAmount = brakeAmt;
    state.accelAmount = accelAmt;

    const turnRate = dt > 0 ? wrapAngle(state.heading - prevHeading) / dt : 0;
    const accelRate = dt > 0 ? (state.speed - prevSpeed) / dt : 0;
    state.steerAngle = clamp(steer * 0.52, -0.52, 0.52);
    if (state.isDrone) {
      state.bank += (clamp(turnRate * 0.25, -0.55, 0.55) - state.bank) * (1 - Math.exp(-9 * dt));
      state.pitch += (clamp((vFwd / spec.boostSpeed) * 0.30 + accelRate * 0.009, -0.24, 0.42) - state.pitch) * (1 - Math.exp(-8 * dt));
    } else {
      state.bank += (clamp(turnRate * 0.055 * spec.bodyRoll + state.slipAngle * 0.09, -0.18, 0.18) - state.bank) * (1 - Math.exp(-10 * dt));
      state.pitch += (clamp(-accelRate * spec.noseDive * 0.06, -0.11, 0.11) - state.pitch) * (1 - Math.exp(-9 * dt));
    }
    prevHeading = state.heading;
    prevSpeed = state.speed;

    // Goal delivery check (optional in sandbox free-roam — auto-celebrate if you drive into the pin!)
    if (euclid(state, activeGoal) <= (state.isDrone ? 11.5 : 8.5)) {
      if (sandbox) {
        emit("delivered", activeGoal.x, activeGoal.z);
        notify("Arrived! Click map for a new pin", true);
        // Move to a fun new random drop automatically? No — keep player free right here!
        const nextGoal = point(
          Math.floor(Math.random() * GRID_SIZE) * BLOCK,
          Math.floor(Math.random() * GRID_SIZE) * BLOCK
        );
        if (euclid(nextGoal, activeGoal) > 40) activeGoal = nextGoal;
        else activeGoal = point(activeGoal.x === 40 ? 200 : 40, activeGoal.z === 40 ? 200 : 40);
        updatePlan();
      } else {
        finish("won");
      }
    }
  }

  function advanceJunction() {
    if (waypoint && sameNode(to, waypoint)) {
      waypoint = null;
      notify("Waypoint cleared", true);
      emit("waypoint", to.x, to.z);
    }
    if (sameNode(to, activeGoal)) { finish("won"); return; }
    const requested = queued?.direction;
    let plannedNextDir;
    if (planned.length > 1) plannedNextDir = headingTo(to, planned[1]);
    const preferred = requested ?? (useAlternate ? plannedNextDir : undefined);
    const chosen = [preferred, direction, rotate(direction, 1), rotate(direction, -1), rotate(direction, 2)]
      .find((candidate) => candidate !== undefined && openNeighbor(to, candidate, blocked));
    if (requested !== undefined && requested !== chosen) notify("Road closed");
    else if (state.gps && planned.length > 1 && !sameNode(neighbor(to, chosen), planned[1])) {
      notify("Route recalculated", true);
      emit("reroute", to.x, to.z);
    }
    from = to;
    to = neighbor(from, chosen);
    direction = chosen;
    progress = 0;
    queued = null;
    state.queued = "";
    useAlternate = false;
    updatePlan();
  }

  function tickEnergyClassic(dt, isTurning) {
    const spec = vehicle.classic;
    const canBoost = boostHeld && energy > 0.08 && !state.finished;
    state.boosting = canBoost;
    if (canBoost) {
      energy = Math.max(0, energy - spec.boostDrain * dt);
      if (energy <= 0.001) boostHeld = false;
    } else {
      const driftBonus = vehicle.id === "sports" && isTurning ? 0.28 : 0;
      const syncBonus = state.isDrone ? getVehicle(lastGroundId).droneRegenBonus : 1;
      energy = Math.min(spec.energyCapacity, energy + (spec.energyRegen * syncBonus + driftBonus) * dt);
    }
  }

  function tickDroneClassic(dt) {
    const spec = vehicle.classic;
    const canBoost = boostHeld && energy > 0.05;
    tickEnergyClassic(dt, false);
    const overBlock = isDroneBlocked(state.x, state.z, 0.2);
    droneTargetAltitude = overBlock ? 21 : spec.cruiseAltitude;
    state.altitude += (droneTargetAltitude - state.altitude) * (1 - Math.exp(-5.5 * dt));
    droneRerouteTimer += dt;
    if (droneRerouteTimer >= spec.rerouteInterval || dronePath.length < 2) {
      droneRerouteTimer = 0;
      updateDronePlan();
      if (waypoint && euclid(state, waypoint) < 10) {
        waypoint = null;
        notify("Waypoint reached", true);
        emit("waypoint", state.x, state.z);
        updateDronePlan();
      }
    }
    const aimTarget = dronePath.length > 1 ? dronePath[1] : activeGoal;
    let dx = aimTarget.x - state.x;
    let dz = aimTarget.z - state.z;
    const dist = Math.hypot(dx, dz) || 1;
    dx /= dist; dz /= dist;
    if (droneSteerDir !== 0) {
      const perpX = -dz * droneSteerDir;
      const perpZ = dx * droneSteerDir;
      dx = dx * 0.65 + perpX * 0.76;
      dz = dz * 0.65 + perpZ * 0.76;
      const mag = Math.hypot(dx, dz) || 1;
      dx /= mag; dz /= mag;
      droneSteerDir *= Math.exp(-3.5 * dt);
      if (Math.abs(droneSteerDir) < 0.03) droneSteerDir = 0;
    }
    const targetSpeed = canBoost ? spec.boostSpeed : spec.cruiseSpeed;
    state.speed = Math.min(targetSpeed, state.speed + (canBoost ? spec.boostAccel : spec.accel) * dt);
    const targetHeading = Math.atan2(dx, -dz);
    state.heading = wrapAngle(state.heading + wrapAngle(targetHeading - state.heading) * (1 - Math.exp(-spec.turnEase * dt)));
    const stepDist = Math.min(euclid(state, activeGoal), state.speed * dt);
    state.x = clamp(state.x + Math.sin(state.heading) * stepDist, -6, MAX_COORD + 6);
    state.z = clamp(state.z - Math.cos(state.heading) * stepDist, -6, MAX_COORD + 6);
    traveled += stepDist;
    const turnRate = dt > 0 ? wrapAngle(state.heading - prevHeading) / dt : 0;
    const accelRate = dt > 0 ? (state.speed - prevSpeed) / dt : 0;
    state.bank += (clamp(turnRate * 0.24, -0.52, 0.52) - state.bank) * (1 - Math.exp(-9 * dt));
    state.pitch += (clamp(state.speed / spec.boostSpeed * 0.26 + accelRate * 0.008, -0.22, 0.38) - state.pitch) * (1 - Math.exp(-8 * dt));
    prevHeading = state.heading; prevSpeed = state.speed;
    if (euclid(state, activeGoal) <= 9.5) { state.x = activeGoal.x; state.z = activeGoal.z; finish("won"); }
  }

  function tickGroundClassic(dt) {
    const spec = vehicle.classic;
    const radians = direction * Math.PI / 2;
    const headingDiff = wrapAngle(radians - state.heading);
    const isTurning = Math.abs(headingDiff) > 0.14;
    tickEnergyClassic(dt, isTurning);
    state.altitude += (0 - state.altitude) * (1 - Math.exp(-8.5 * dt));
    const targetSpeed = state.boosting ? spec.boostSpeed : spec.cruiseSpeed;
    state.speed = state.speed < targetSpeed
      ? Math.min(targetSpeed, state.speed + (state.boosting ? spec.boostAccel : spec.accel) * dt)
      : Math.max(targetSpeed, state.speed - 28 * dt);
    const remaining = BLOCK - progress;
    const movement = Math.min(remaining, state.speed * dt);
    state.heading = wrapAngle(state.heading + headingDiff * (1 - Math.exp(-spec.turnEase * dt)));
    progress += movement; traveled += movement;
    const fraction = progress / BLOCK;
    state.x = from.x + (to.x - from.x) * fraction;
    state.z = from.z + (to.z - from.z) * fraction;
    laneCurrent += (laneTarget - laneCurrent) * (1 - Math.exp(-8 * dt));
    state.laneOffset = laneCurrent;
    const turnRate = dt > 0 ? wrapAngle(state.heading - prevHeading) / dt : 0;
    const accelRate = dt > 0 ? (state.speed - prevSpeed) / dt : 0;
    state.steerAngle = clamp(headingDiff * 0.75 + (laneTarget - laneCurrent) * 0.2, -0.52, 0.52);
    state.bank += (clamp(turnRate * 0.03 * spec.bankFactor, -0.14, 0.14) - state.bank) * (1 - Math.exp(-10 * dt));
    state.pitch += (clamp(-accelRate * spec.pitchFactor * 0.05, -0.09, 0.09) - state.pitch) * (1 - Math.exp(-9 * dt));
    state.drifting = isTurning && (vehicle.id === "sports" || state.boosting);
    prevHeading = state.heading; prevSpeed = state.speed;
    if (progress >= BLOCK - 1e-8) {
      if (sameNode(to, activeGoal)) advanceJunction();
      else {
        const spare = state.speed * dt - movement;
        advanceJunction();
        progress = spare; traveled += spare;
        state.x = from.x + (to.x - from.x) * (progress / BLOCK);
        state.z = from.z + (to.z - from.z) * (progress / BLOCK);
      }
    }
  }

  function tick(dt, controls) {
    const timeAvailable = sandbox ? dt : Math.min(dt, state.timeLeft);
    state.elapsed += timeAvailable;
    if (!sandbox) state.timeLeft = Math.max(0, level.timeLimit - state.elapsed);
    if (state.elapsed >= noticeUntil) state.notice = "";
    const blend = Math.exp(-9 * timeAvailable);
    state.visualOffsetX *= blend; state.visualOffsetZ *= blend;
    if (Math.abs(state.visualOffsetX) < 0.01) state.visualOffsetX = 0;
    if (Math.abs(state.visualOffsetZ) < 0.01) state.visualOffsetZ = 0;

    const hasSignal = sandbox || !level.blackouts?.some(([start, end]) => state.elapsed >= start && state.elapsed < end);
    if (state.gps !== hasSignal) {
      state.gps = hasSignal;
      notify(hasSignal ? "GPS restored" : "GPS signal lost");
    }
    const closure = level.closures?.[nextClosure];
    if (closure && state.elapsed >= closure.at) {
      const [a, b] = closure.edge;
      blocked.add(edgeKey(a, b));
      state.blocked.push(closure.edge);
      nextClosure++;
      updatePlan();
      notify(state.isDrone ? "Closure below · air route clear" : "Road closure reported", true);
      emit("reroute", state.x, state.z);
    }

    if (freeRoam) tickFreeRoam(timeAvailable, controls);
    else if (state.isDrone) tickDroneClassic(timeAvailable);
    else tickGroundClassic(timeAvailable);

    if (!sandbox && state.timeLeft <= 1e-8 && !state.finished) finish("lost");
  }

  function reverseMidBlock() {
    const prevFrom = from;
    from = to; to = prevFrom;
    direction = rotate(direction, 2);
    progress = Math.max(0, BLOCK - progress);
    queued = null; state.queued = ""; useAlternate = false;
  }

  function queue(directionIndex, name) {
    if (state.finished) return false;
    if (state.isDrone) {
      const target = neighbor(snapNode(state.x, state.z), directionIndex);
      if (target) {
        droneSteerDir = directionIndex === 1 ? 1 : directionIndex === 3 ? -1 : 0;
        droneBias = target;
        updateDronePlan();
        notify(`Vector ${name}`, true);
        emit("reroute", state.x, state.z);
        return true;
      }
      return false;
    }
    const next = openNeighbor(to, directionIndex, blocked);
    if (!next) { notify(neighbor(to, directionIndex) ? "Road closed" : "No road that way"); return false; }
    queued = { direction: directionIndex };
    state.queued = label(name);
    return true;
  }

  function switchRoute() {
    if (state.finished) return false;
    if (state.isDrone) {
      droneBias = droneBias ? null : point(
        (state.x + activeGoal.x) * 0.5 + (activeGoal.z - state.z) * 0.2,
        (state.z + activeGoal.z) * 0.5 - (activeGoal.x - state.x) * 0.2
      );
      updateDronePlan();
      notify("Flight vector shifted", true);
      emit("reroute", state.x, state.z);
      publish();
      return true;
    }
    if (!alternatePlanned.length) { notify("No alternate route"); return false; }
    useAlternate = !useAlternate;
    updateGroundPlan(freeRoam ? snapNode(state.x, state.z) : to);
    if (!freeRoam && planned.length > 1) {
      const nextDir = headingTo(to, planned[1]);
      if (openNeighbor(to, nextDir, blocked)) {
        queued = { direction: nextDir };
        state.queued = label(DIRECTIONS[nextDir].name);
      }
    }
    notify(useAlternate ? "Alternate GPS route" : "Fastest GPS route", true);
    emit("reroute", state.x, state.z);
    publish();
    return true;
  }

  function setWaypoint(x, z) {
    if (state.finished || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    const node = state.isDrone ? point(clamp(x, 0, MAX_COORD), clamp(z, 0, MAX_COORD)) : snapNode(x, z);
    waypoint = node;
    droneBias = null;
    useAlternate = false;
    if (!state.isDrone && !freeRoam) {
      const curEdgeBlocked = blocked.has(edgeKey(from, to));
      if (!curEdgeBlocked && euclid(from, node) + 20 < euclid(to, node) && progress > 3) reverseMidBlock();
      updateGroundPlan(to);
      if (planned.length > 1) {
        const nextDir = headingTo(to, planned[1]);
        if (openNeighbor(to, nextDir, blocked)) {
          queued = { direction: nextDir };
          state.queued = label(DIRECTIONS[nextDir].name);
        }
      }
    } else if (!state.isDrone) {
      updateGroundPlan(snapNode(state.x, state.z));
    } else {
      updateDronePlan();
    }
    notify("Waypoint pin locked", true);
    emit("waypoint", node.x, node.z);
    publish();
    return true;
  }

  function clearWaypoint() {
    if (!waypoint) return false;
    waypoint = null; droneBias = null;
    updatePlan();
    notify("Waypoint cleared", true);
    emit("reroute", state.x, state.z);
    publish();
    return true;
  }

  function setDestination(x, z) {
    if (state.finished || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    const node = snapNode(x, z);
    if (euclid(node, state) < 8) return false;
    activeGoal = node; waypoint = null; droneBias = null; useAlternate = false;
    state.customDestination = true;
    if (!state.isDrone && !freeRoam && euclid(from, node) + 20 < euclid(to, node) && progress > 3) reverseMidBlock();
    updatePlan();
    notify("Destination pin updated", true);
    emit("waypoint", node.x, node.z);
    publish();
    return true;
  }

  function setVehicle(nextId) {
    const nextVehicle = getVehicle(nextId);
    if (nextVehicle.id === vehicle.id) return false;
    const prevWasDrone = state.isDrone;
    const oldX = state.x; const oldZ = state.z;
    const oldCap = freeRoam ? vehicle.freeRoam.energyCapacity : vehicle.classic.energyCapacity;
    const newCap = freeRoam ? nextVehicle.freeRoam.energyCapacity : nextVehicle.classic.energyCapacity;
    const oldRatio = clamp(energy / oldCap, 0, 1);

    vehicle = nextVehicle;
    const nowDrone = isDroneVehicle(vehicle.id);
    if (!nowDrone) lastGroundId = vehicle.id;
    state.isDrone = nowDrone;
    state.lastGroundId = lastGroundId;
    body.isDrone = nowDrone;
    body.mass = vehicle.freeRoam.mass;
    body.radius = vehicle.freeRoam.radius;
    energy = Math.max(0.25, oldRatio * newCap);
    droneBias = null; droneSteerDir = 0; droneAltBias = 0;

    if (!prevWasDrone && nowDrone) {
      useAlternate = false;
      droneTargetAltitude = freeRoam ? vehicle.freeRoam.cruiseAltitude : vehicle.classic.cruiseAltitude;
      droneRerouteTimer = 0;
      updateDronePlan();
      notify(`${vehicle.name} airborne · 12.5 Hz`, true);
    } else if (prevWasDrone && !nowDrone) {
      useAlternate = false;
      if (freeRoam) {
        // Stay right where you are in free-roam — just push clear of any rooftop!
        collideBuildings(body, vehicle.freeRoam.radius);
        state.x = body.x; state.z = body.z;
        updateGroundPlan(snapNode(body.x, body.z));
      } else {
        const hit = nearestSegment(oldX, oldZ, blocked);
        if (euclid(hit.end, activeGoal) <= euclid(hit.start, activeGoal)) {
          from = hit.start; to = hit.end; progress = hit.t * BLOCK;
        } else {
          from = hit.end; to = hit.start; progress = (1 - hit.t) * BLOCK;
        }
        direction = headingTo(from, to);
        state.x = hit.x; state.z = hit.z;
        state.visualOffsetX += oldX - hit.x; state.visualOffsetZ += oldZ - hit.z;
        queued = null; state.queued = "";
        updateGroundPlan(to);
      }
      state.speed = Math.min(state.speed, freeRoam ? vehicle.freeRoam.maxSpeed : vehicle.classic.cruiseSpeed);
      notify(`${vehicle.name} active`, true);
    } else {
      state.speed = Math.min(state.speed, freeRoam ? vehicle.freeRoam.maxSpeed * 1.15 : vehicle.classic.cruiseSpeed * 1.15);
      notify(`Switched to ${vehicle.name}`, true);
    }
    emit("vehicle", state.x, state.z);
    publish();
    return true;
  }

  function toggleDrone() { return setVehicle(state.isDrone ? lastGroundId : "drone"); }
  function setBoost(active) {
    const next = Boolean(active) && energy > 0.06 && !state.finished;
    if (next && !boostHeld) emit("boost", state.x, state.z);
    boostHeld = next; state.boosting = next;
    return next;
  }
  function shiftLane(dir) {
    if (state.isDrone) {
      if (freeRoam) droneAltBias = clamp(droneAltBias + dir * 4.5, -6, 22);
      else droneSteerDir = clamp(droneSteerDir + dir * 0.9, -1, 1);
      return true;
    }
    laneTarget = clamp(laneTarget + dir * 2.2, -2.6, 2.6);
    return true;
  }
  function setAutopilot(on) {
    autopilot = Boolean(on);
    state.autopilot = autopilot;
    notify(autopilot ? "GPS Auto-Drive ON" : "Manual control · Free roam");
    return autopilot;
  }
  function setSandbox(on) {
    sandbox = Boolean(on);
    state.sandbox = sandbox;
    notify(sandbox ? "Free Roam · No timer" : "Timed delivery");
    return sandbox;
  }

  publish();
  return {
    state,
    step(dt, controls = {}) {
      if (!Number.isFinite(dt) || dt <= 0 || state.finished) return state;
      while (dt > 1e-8 && !state.finished) {
        const frame = Math.min(dt, 0.05);
        tick(frame, controls);
        dt -= frame;
      }
      publish();
      return state;
    },
    turn(name) {
      if (Object.hasOwn(RELATIVE, name)) return queue(rotate(direction, RELATIVE[name]), name);
      const absolute = DIRECTIONS.findIndex((entry) => entry.name === name);
      return absolute >= 0 && queue(absolute, name);
    },
    aim(x, z) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
      if (state.isDrone || freeRoam) return setWaypoint(x, z);
      if (sameNode(to, point(x, z))) return false;
      const absolute = headingTo(to, Math.abs(x - to.x) >= Math.abs(z - to.z) ? point(x, to.z) : point(to.x, z));
      return queue(absolute, DIRECTIONS[absolute].name);
    },
    setWaypoint,
    clearWaypoint,
    setDestination,
    switchRoute,
    setVehicle,
    toggleDrone,
    setBoost,
    shiftLane,
    setAutopilot,
    setSandbox,
    get alternateRoute() { return state.alternateRoute; },
  };
}
