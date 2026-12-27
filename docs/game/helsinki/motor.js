import {
  distance,
  length as polylineLength,
  network,
  getDistrictGraph,
  nearestNode,
  findAStarRoute,
  buildBuildingGrid,
  findDronePath,
  roofHeightAt,
} from "./network.js";
import { DEFAULT_VEHICLE_ID, getVehicle, isDroneVehicle } from "../vehicles.js";
import { createWorldLife } from "../world-life.js";

const CELL = 24;
const ROAD_LIMIT = 4.65;
const DROP_RADIUS = 6;
const DRONE_DROP_RADIUS = 10;
const SUBSTEP = 1 / 30;
const indexes = new WeakMap();
const bldgCache = new WeakMap();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const angle = (dx, dz) => Math.atan2(dx, -dz);
const difference = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const towards = (value, target, amount) => value + clamp(target - value, -amount, amount);
const edgeKey = (a, b) => a < b ? `${a}-${b}` : `${b}-${a}`;

function segment(a, b, start, road, index) {
  const metres = distance(a, b);
  if (!metres) return null;
  const dx = (b[0] - a[0]) / metres;
  const dz = (b[1] - a[1]) / metres;
  return { a, b, dx, dz, metres, start, road, index, bearing: angle(dx, dz) };
}

function project(x, z, edge) {
  const offset = clamp((x - edge.a[0]) * edge.dx + (z - edge.a[1]) * edge.dz, 0, edge.metres);
  const px = edge.a[0] + edge.dx * offset;
  const pz = edge.a[1] + edge.dz * offset;
  return { edge, x: px, z: pz, along: edge.start + offset, distance: Math.hypot(x - px, z - pz) };
}

function roadIndex(data) {
  if (indexes.has(data)) return indexes.get(data);
  const bins = new Map();
  const all = [];
  const roads = data.roads.map((road, id) => {
    let start = 0;
    for (let i = 0; i < road.points.length - 1; i++) {
      const edge = segment(road.points[i], road.points[i + 1], start, id, i);
      if (!edge) continue;
      start += edge.metres;
      all.push(edge);
      const lowX = Math.floor((Math.min(edge.a[0], edge.b[0]) - 9) / CELL);
      const highX = Math.floor((Math.max(edge.a[0], edge.b[0]) + 9) / CELL);
      const lowZ = Math.floor((Math.min(edge.a[1], edge.b[1]) - 9) / CELL);
      const highZ = Math.floor((Math.max(edge.a[1], edge.b[1]) + 9) / CELL);
      for (let x = lowX; x <= highX; x++) {
        for (let z = lowZ; z <= highZ; z++) {
          const key = x + "," + z;
          if (!bins.has(key)) bins.set(key, []);
          bins.get(key).push(edge);
        }
      }
    }
    return { ...road, metres: start };
  });
  const index = { roads, bins, all };
  indexes.set(data, index);
  return index;
}

// Fast spatial index of solid OSM building edges for realistic wall sliding collisions in free-roam
function buildingEdgeIndex(data) {
  if (bldgCache.has(data)) return bldgCache.get(data);
  const bins = new Map();
  const cell = 28;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const polys = [];
  for (const b of data.buildings || []) {
    const ring = b.points;
    if (!ring || ring.length < 3) continue;
    let bMinX = Infinity, bMaxX = -Infinity, bMinZ = Infinity, bMaxZ = -Infinity;
    for (const [x, z] of ring) {
      if (x < bMinX) bMinX = x; if (x > bMaxX) bMaxX = x;
      if (z < bMinZ) bMinZ = z; if (z > bMaxZ) bMaxZ = z;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const edges = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i];
      const c = ring[(i + 1) % ring.length];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < 0.1) continue;
      edges.push({ ax: a[0], az: a[1], bx: c[0], bz: c[1], dx: (c[0] - a[0]) / len, dz: (c[1] - a[1]) / len, len });
    }
    const entry = { ring, minX: bMinX, maxX: bMaxX, minZ: bMinZ, maxZ: bMaxZ, edges };
    polys.push(entry);
    for (let cx = Math.floor((bMinX - 4) / cell); cx <= Math.floor((bMaxX + 4) / cell); cx++) {
      for (let cz = Math.floor((bMinZ - 4) / cell); cz <= Math.floor((bMaxZ + 4) / cell); cz++) {
        const k = `${cx},${cz}`;
        if (!bins.has(k)) bins.set(k, []);
        bins.get(k).push(entry);
      }
    }
  }
  // Pick a curated list of longer main roads for lively Helsinki ambient AI traffic
  const trafficRoads = data.roads
    .filter(r => r.points.length >= 3 && polylineLength(r.points) > 95)
    .sort((a, b) => polylineLength(b.points) - polylineLength(a.points))
    .slice(0, 22)
    .map(r => r.points);
  const res = { bins, cell, bounds: { minX: minX - 40, maxX: maxX + 40, minZ: minZ - 40, maxZ: maxZ + 40 }, trafficRoads };
  bldgCache.set(data, res);
  return res;
}

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    const intersect = (zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function collideHelsinkiBuildings(body, bIdx, radius) {
  let hit = false;
  const bucket = bIdx.bins.get(`${Math.floor(body.x / bIdx.cell)},${Math.floor(body.z / bIdx.cell)}`);
  if (bucket) {
    for (const b of bucket) {
      if (body.x < b.minX - radius || body.x > b.maxX + radius || body.z < b.minZ - radius || body.z > b.maxZ + radius) continue;
      let bestDist = Infinity, bestNx = 0, bestNz = 0;
      for (const e of b.edges) {
        const off = clamp((body.x - e.ax) * e.dx + (body.z - e.az) * e.dz, 0, e.len);
        const cx = e.ax + e.dx * off;
        const cz = e.az + e.dz * off;
        const dx = body.x - cx;
        const dz = body.z - cz;
        const d = Math.hypot(dx, dz);
        if (d < bestDist) {
          bestDist = d;
          if (d > 0.001) { bestNx = dx / d; bestNz = dz / d; }
          else { bestNx = -e.dz; bestNz = e.dx; }
        }
      }
      const inside = pointInRing(body.x, body.z, b.ring);
      if (inside || bestDist < radius) {
        hit = true;
        const push = inside ? -(bestDist + radius + 0.15) : (radius - bestDist);
        const nx = inside ? -bestNx : bestNx;
        const nz = inside ? -bestNz : bestNz;
        body.x += nx * Math.abs(push);
        body.z += nz * Math.abs(push);
        const vn = body.vx * nx + body.vz * nz;
        if (vn < 0) {
          body.vx -= nx * vn * 1.25;
          body.vz -= nz * vn * 1.25;
        }
      }
    }
  }
  const { minX, maxX, minZ, maxZ } = bIdx.bounds;
  if (body.x < minX) { body.x = minX; body.vx = Math.abs(body.vx) * 0.25; hit = true; }
  if (body.x > maxX) { body.x = maxX; body.vx = -Math.abs(body.vx) * 0.25; hit = true; }
  if (body.z < minZ) { body.z = minZ; body.vz = Math.abs(body.vz) * 0.25; hit = true; }
  if (body.z > maxZ) { body.z = maxZ; body.vz = -Math.abs(body.vz) * 0.25; hit = true; }
  return hit;
}

function candidates(index, x, z) {
  return index.bins.get(Math.floor(x / CELL) + "," + Math.floor(z / CELL)) ?? index.all;
}

function nearest(index, x, z, heading, previous, preferRoad) {
  let closest, match, best = Infinity;
  for (const edge of candidates(index, x, z)) {
    const hit = project(x, z, edge);
    if (!closest || hit.distance < closest.distance) closest = hit;
    let cost = hit.distance;
    if (heading !== undefined) cost += 2.8 * (1 - Math.abs(Math.cos(heading - edge.bearing)));
    if (previous && edge.road !== previous.edge.road) cost += 1.15;
    if (preferRoad !== undefined && edge.road !== preferRoad) cost += 1.4;
    if (cost < best) { match = hit; best = cost; }
  }
  return { closest, match: match?.distance < 7.5 ? match : closest };
}

function routePlan(points, names) {
  const edges = [];
  let metres = 0;
  for (let i = 1; i < points.length; i++) {
    const edge = segment(points[i - 1], points[i], metres, names[i - 1], i - 1);
    if (!edge) continue;
    edges.push(edge);
    metres += edge.metres;
  }
  return { edges, metres, cursor: 0, progress: 0 };
}

function edgeAt(plan, amount) {
  if (!plan.edges.length) return 0;
  let index = clamp(plan.cursor, 0, plan.edges.length - 1);
  while (index > 0 && plan.edges[index].start > amount) index--;
  while (index + 1 < plan.edges.length && plan.edges[index + 1].start < amount) index++;
  return index;
}

function pointAt(plan, amount) {
  if (!plan.edges.length) return [0, 0];
  const edge = plan.edges[edgeAt(plan, amount)];
  const offset = clamp(amount - edge.start, 0, edge.metres);
  return [edge.a[0] + offset * edge.dx, edge.a[1] + offset * edge.dz];
}

function advance(plan, x, z) {
  if (!plan.edges.length) return;
  let best = Infinity;
  let progress = plan.progress;
  for (let i = Math.max(0, plan.cursor - 1); i < plan.edges.length; i++) {
    const edge = plan.edges[i];
    if (edge.start > plan.progress + 9) break;
    const hit = project(x, z, edge);
    if (hit.along > plan.progress + 12) continue;
    const cost = hit.distance + Math.abs(hit.along - plan.progress) * 0.035;
    if (cost >= best) continue;
    best = cost;
    progress = hit.along;
  }
  plan.progress = Math.max(plan.progress, progress);
  plan.cursor = edgeAt(plan, plan.progress);
}

function nextTurn(plan) {
  for (let i = plan.cursor + 1; i < plan.edges.length; i++) {
    const edge = plan.edges[i];
    const before = pointAt(plan, Math.max(0, edge.start - 4.5));
    const after = pointAt(plan, Math.min(plan.metres, edge.start + 4.5));
    const turn = difference(
      angle(edge.a[0] - before[0], edge.a[1] - before[1]),
      angle(after[0] - edge.a[0], after[1] - edge.a[1])
    );
    if (Math.abs(turn) > 0.51) {
      const afterTurn = plan.edges[edgeAt(plan, Math.min(plan.metres, edge.start + 9))];
      return { offset: edge.start, turn, street: afterTurn.road };
    }
  }
  return { offset: plan.metres, turn: 0, street: "" };
}

function samePoint(a, b) {
  return a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1.5;
}

export function createMotor(data, address, options = {}) {
  const graph = network(data, address);
  const baseGraph = getDistrictGraph(data);
  const index = roadIndex(data);
  const freeRoam = Boolean(options.freeRoam);
  let sandbox = Boolean(options.sandbox);
  const bldgEdges = freeRoam ? buildingEdgeIndex(data) : null;
  const targetRoad = index.roads[address.road];
  const centre = graph.nodes.get(graph.end);
  const targetSegment = segment(
    targetRoad.points[address.segment],
    targetRoad.points[address.segment + 1],
    0,
    address.road,
    address.segment
  );
  const side = Math.sign(
    (address.point[0] - centre[0]) * targetSegment.dz -
    (address.point[1] - centre[1]) * targetSegment.dx
  ) || 1;
  const goal = [centre[0] + side * targetSegment.dz * 3.2, centre[1] - side * targetSegment.dx * 3.2];
  const optimal = graph.costs.get(graph.start);
  const limit = 28 + optimal / 11.5;
  const tails = new Map();
  const interactive = Boolean(options.interactive);
  let buildingGrid = null;

  let vehicle = getVehicle(options.vehicleId ?? DEFAULT_VEHICLE_ID);
  let lastGroundId = isDroneVehicle(vehicle.id) ? DEFAULT_VEHICLE_ID : vehicle.id;
  let energy = freeRoam ? vehicle.freeRoam.energyCapacity : vehicle.helsinki.energyCapacity;
  let boostHeld = false;
  let match, assistPlan, manualChoice;
  let recoveries = 0;
  let usedAssist = false;
  let noticeUntil = 0;
  let rerouteFlashUntil = 0;
  let waypointNode = null;
  let waypointPoint = null;
  let useAlternate = false;
  let altRoutePoints = [];
  let customPlan = null;
  let dronePathPoints = [];
  let droneSafeAlt = isDroneVehicle(vehicle.id) ? (freeRoam ? vehicle.freeRoam.cruiseAltitude : vehicle.helsinki.cruiseAltitude) : 0;
  let droneAltBias = 0;
  let droneRerouteTimer = 0;
  let droneBias = null;
  let eventSeq = 0;
  let prevHeading = 0;
  let prevSpeed = 0;
  let altCacheNode = null;
  let gpsNodeCache = null;

  function ensureBuildings() {
    if (!buildingGrid) buildingGrid = buildBuildingGrid(data);
    return buildingGrid;
  }

  function tail(node) {
    if (tails.has(node)) return tails.get(node);
    const origin = node;
    const points = [graph.nodes.get(node)];
    const names = [];
    const edgeKeys = [];
    while (node !== graph.end) {
      const edge = graph.next.get(node);
      points.push(...edge.path.slice(1));
      names.push(...edge.path.slice(1).map(() => edge.name));
      edgeKeys.push(edgeKey(node, edge.to));
      node = edge.to;
    }
    const route = { points, names, edgeKeys };
    tails.set(origin, route);
    return route;
  }

  function planned(direction, hit) {
    const { edge } = hit;
    const road = index.roads[edge.road];
    const from = [hit.x, hit.z];
    const to = direction === 1 ? road.b : road.a;
    const onward = tail(to);
    const lead = direction === 1
      ? road.points.slice(edge.index + 1)
      : road.points.slice(0, edge.index + 1).reverse();
    return routePlan(
      [from, ...lead, ...onward.points.slice(1)],
      [...lead.map(() => road.name), ...onward.names]
    );
  }

  function buildRouteThroughNode(fromPos, midNodeId, penalized = null, penalty = 2.8) {
    const startNode = nearestNode(baseGraph, fromPos);
    if (startNode === null) return null;
    if (midNodeId !== null && midNodeId !== undefined) {
      const leg1 = findAStarRoute(graph, startNode, midNodeId, penalized, penalty);
      const leg2 = findAStarRoute(graph, midNodeId, graph.end, penalized, penalty);
      if (!leg1 || !leg2) return null;
      const pts = [fromPos, ...leg1.points, ...leg2.points.slice(1)];
      const nms = [state.street || "", ...leg1.names, ...leg2.names];
      return {
        plan: routePlan(pts, nms),
        points: [...pts, goal],
        edgeKeys: [...leg1.edgeKeys, ...leg2.edgeKeys],
      };
    }
    const full = findAStarRoute(graph, startNode, graph.end, penalized, penalty);
    if (!full) return null;
    const pts = [fromPos, ...full.points];
    const nms = [state.street || "", ...full.names];
    return {
      plan: routePlan(pts, nms),
      points: [...pts, goal],
      edgeKeys: full.edgeKeys,
    };
  }

  function chooseRoute(hit, heading, preferred) {
    const { edge } = hit;
    const road = index.roads[edge.road];
    const forward = planned(1, hit);
    const backward = planned(-1, hit);
    const options = [{ direction: 1, plan: forward }, { direction: -1, plan: backward }];

    if (edge.road === address.road) {
      const from = [hit.x, hit.z];
      const ahead = edge.index < address.segment ||
        (edge.index === address.segment && hit.along - edge.start <= targetSegment.metres * address.fraction);
      const lead = ahead ? road.points.slice(edge.index + 1, address.segment + 1)
        : road.points.slice(address.segment + 1, edge.index + 1).reverse();
      const direct = routePlan([from, ...lead, centre], Array(lead.length + 1).fill(road.name));
      options.push({ direction: ahead ? 1 : -1, plan: direct });
    }
    let choice, best = Infinity;
    for (const option of options) {
      const first = option.plan.edges[0];
      const turn = heading === undefined || !first ? 0 : Math.abs(difference(heading, first.bearing));
      const change = preferred?.road === edge.road && preferred.direction !== option.direction ? 5 : 0;
      const cost = option.plan.metres + 18 * (1 - Math.cos(turn)) / 2 + change;
      if (cost >= best) continue;
      choice = option;
      best = cost;
    }
    return { ...choice, road: edge.road };
  }

  const depot = tail(graph.start);
  const initial = routePlan(depot.points, depot.names);
  const body = {
    x: depot.points[0][0], z: depot.points[0][1], vx: 0, vz: 0,
    heading: initial.edges[0].bearing, speed: 0,
    isDrone: isDroneVehicle(vehicle.id), drifting: false,
    radius: vehicle.freeRoam.radius, mass: vehicle.freeRoam.mass,
  };
  const worldLife = freeRoam
    ? createWorldLife({
        roadPaths: bldgEdges.trafficRoads,
        count: 20,
        patrolSpawn: [depot.points[0][0] + 60, depot.points[0][1] + 55],
        worldBounds: bldgEdges.bounds,
      })
    : null;

  const state = {
    position: [...depot.points[0]], heading: initial.edges[0].bearing, speed: 0,
    route: [], alternateRoute: [], goal, waypoint: null,
    elapsed: 0, timeLeft: limit, travelled: 0, optimal,
    remaining: optimal, eta: optimal / (vehicle.helsinki.maxSpeed * 0.8), altEtaDelta: 0,
    turnIn: optimal, instruction: "Continue straight",
    street: initial.edges[0].road, nextStreet: "", finished: null, score: 0, stars: 0, notice: "",
    vehicleId: vehicle.id,
    vehicleName: vehicle.name,
    isDrone: isDroneVehicle(vehicle.id),
    lastGroundId,
    energy: 1,
    energyMax: freeRoam ? vehicle.freeRoam.energyCapacity : vehicle.helsinki.energyCapacity,
    boosting: false,
    drifting: false,
    reversing: false,
    handbraking: false,
    offRoad: false,
    freeRoam,
    sandbox,
    gear: "N",
    steerAngle: 0,
    brakeAmount: 0,
    accelAmount: 0,
    bank: 0,
    pitch: 0,
    altitude: droneSafeAlt,
    usingAlternate: false,
    rerouteHz: Math.round((1 / (freeRoam ? vehicle.freeRoam.rerouteInterval : vehicle.helsinki.rerouteInterval)) * 10) / 10,
    rerouteFlash: false,
    event: null,
    visualOffsetX: 0,
    visualOffsetZ: 0,
    // GTA-style living Helsinki traffic, wanted stars & stunt combos
    traffic: [],
    police: null,
    wantedStars: 0,
    heat: 0,
    comboLabel: "",
    comboPoints: 0,
    bonusScore: 0,
    slipAngle: 0,
  };
  let stationaryPlan = initial;
  prevHeading = state.heading;

  function emit(type, pos = state.position) {
    eventSeq++;
    state.event = { type, seq: eventSeq, x: pos[0], z: pos[1] };
  }

  function notify(msg, flash = false) {
    state.notice = msg;
    noticeUntil = state.elapsed + 2.4;
    if (flash) rerouteFlashUntil = state.elapsed + 0.55;
  }

  function refreshAlternate(force = false) {
    if (state.isDrone) {
      const cur = state.position;
      const mid = [
        (cur[0] + goal[0]) * 0.5 + (goal[1] - cur[1]) * 0.16,
        (cur[1] + goal[1]) * 0.5 - (goal[0] - cur[0]) * 0.16,
      ];
      const alt = findDronePath(cur, goal, ensureBuildings(), vehicle.helsinki.cruiseAltitude, droneBias ? null : mid);
      altRoutePoints = alt.points;
      state.alternateRoute = altRoutePoints;
      return;
    }
    const startNode = nearestNode(baseGraph, state.position);
    if (!force && startNode === altCacheNode && altRoutePoints.length > 1) return;
    altCacheNode = startNode;
    const primary = findAStarRoute(graph, startNode, graph.end);
    if (!primary || !primary.edgeKeys.length) {
      altRoutePoints = []; state.alternateRoute = []; return;
    }
    const alt = findAStarRoute(graph, startNode, graph.end, new Set(primary.edgeKeys), 2.8);
    if ((alt && alt.points.length > 1 && Math.abs(alt.metres - primary.metres) > 12) ||
      (alt && alt.points.length > 2 && !samePoint(alt.points[1], primary.points[1]))) {
      altRoutePoints = [state.position, ...alt.points, goal];
    } else {
      altRoutePoints = [];
    }
    state.alternateRoute = altRoutePoints;
  }

  function updateDronePlan() {
    const grid = ensureBuildings();
    const cur = state.position;
    if (waypointPoint) {
      const l1 = findDronePath(cur, waypointPoint, grid, freeRoam ? vehicle.freeRoam.cruiseAltitude : vehicle.helsinki.cruiseAltitude, droneBias);
      const l2 = findDronePath(waypointPoint, goal, grid, freeRoam ? vehicle.freeRoam.cruiseAltitude : vehicle.helsinki.cruiseAltitude, null);
      dronePathPoints = [...l1.points, ...l2.points.slice(1)];
      droneSafeAlt = Math.max(l1.safeAlt, l2.safeAlt);
    } else {
      const path = findDronePath(cur, goal, grid, freeRoam ? vehicle.freeRoam.cruiseAltitude : vehicle.helsinki.cruiseAltitude, droneBias);
      dronePathPoints = path.points;
      droneSafeAlt = path.safeAlt;
    }
  }

  function computeGear(speed, spec, reversing) {
    if (state.isDrone) return "AIR";
    if (reversing || speed < -0.5) return "R";
    if (Math.abs(speed) < 0.8) return "N";
    const ratio = clamp(Math.abs(speed) / spec.boostSpeed, 0, 1);
    return String(Math.max(1, Math.min(spec.gears || 5, Math.ceil(ratio * (spec.gears || 5)))));
  }

  function updateTelemetry() {
    const spec = freeRoam ? vehicle.freeRoam : vehicle.helsinki;
    const baseCruise = state.isDrone ? spec.maxSpeed * 0.85 : spec.maxSpeed * 0.72;
    const expectedSpeed = Math.max(baseCruise, Math.abs(state.speed) * (state.boosting ? 1.04 : 1));
    state.eta = state.finished === "won" ? 0 : state.remaining / expectedSpeed;
    state.altEtaDelta = altRoutePoints.length > 1
      ? Math.round((polylineLength(altRoutePoints) - state.remaining) / expectedSpeed)
      : 0;
    state.vehicleId = vehicle.id;
    state.vehicleName = vehicle.name;
    state.energyMax = spec.energyCapacity;
    state.energy = clamp(energy / spec.energyCapacity, 0, 1);
    state.usingAlternate = useAlternate;
    state.waypoint = waypointPoint ? [...waypointPoint] : null;
    state.alternateRoute = altRoutePoints;
    state.rerouteHz = Math.round((1 / spec.rerouteInterval) * 10) / 10;
    state.rerouteFlash = state.elapsed < rerouteFlashUntil;
    state.sandbox = sandbox;
    if (freeRoam) state.gear = computeGear(state.speed, spec, state.reversing);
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
  }

  function guidance(plan) {
    const edge = plan.edges[plan.cursor];
    const route = [state.position];
    if (edge) {
      const point = pointAt(plan, plan.progress);
      if (distance(state.position, point) > 0.15) route.push(point);
      for (let i = plan.cursor; i < plan.edges.length; i++) route.push(plan.edges[i].b);
    }
    route.push(goal);
    state.route = route;
    state.remaining = Math.max(0, plan.metres - plan.progress);
    const { offset, turn, street } = nextTurn(plan);
    state.turnIn = Math.max(0, offset - plan.progress);
    state.nextStreet = street || targetRoad.name;
    const upcoming = edge && pointAt(plan, Math.min(plan.progress + 7, plan.metres));
    const reorient = upcoming && state.remaining > 9 &&
      Math.abs(difference(state.heading, angle(upcoming[0] - state.position[0], upcoming[1] - state.position[1]))) > 2.25;
    if (reorient) { state.instruction = "Turn around"; state.turnIn = 0; }
    else if (turn) state.instruction = turn > 0 ? "Turn right" : "Turn left";
    else state.instruction = state.remaining < 24 ? "Deliver ahead" : "Continue straight";
    updateTelemetry();
  }

  function guidanceDrone() {
    const route = dronePathPoints.length > 1
      ? [state.position, ...dronePathPoints.slice(1)]
      : [state.position, goal];
    state.route = route;
    state.remaining = polylineLength(route);
    state.turnIn = route.length > 1 ? distance(state.position, route[1]) : state.remaining;
    state.street = "Air Corridor";
    state.nextStreet = targetRoad.name;
    state.instruction = state.remaining < 26 ? "Deliver ahead" : waypointPoint ? "Vector to waypoint" : "Direct air vector";
    updateTelemetry();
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

    // Optional GPS autopilot ONLY when explicitly enabled AND no manual steering/braking
    const useAuto = controls.assist && gas && !brake && !left && !right && !handbrake;
    if (useAuto) {
      usedAssist = true;
      const aimList = state.isDrone ? dronePathPoints : state.route;
      if (aimList.length > 1) {
        const target = aimList[Math.min(2, aimList.length - 1)];
        const err = difference(body.heading, angle(target[0] - body.x, target[1] - body.z));
        steer = clamp(err * 2.6, -1, 1);
      }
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

    // Drone 12.5 Hz building-avoiding path update
    if (state.isDrone) {
      droneRerouteTimer += dt;
      if (droneRerouteTimer >= spec.rerouteInterval || dronePathPoints.length < 2) {
        droneRerouteTimer = 0;
        updateDronePlan();
      }
      if (waypointPoint && distance(state.position, waypointPoint) < 12) {
        waypointPoint = null; waypointNode = null;
        notify("Waypoint reached", true);
        emit("waypoint", state.position);
        updateDronePlan();
      }
      const roofHere = roofHeightAt(ensureBuildings(), body.x, body.z);
      const targetAlt = clamp(Math.max(droneSafeAlt, roofHere + 3.8) + droneAltBias, 6, 52);
      state.altitude += (targetAlt - state.altitude) * (1 - Math.exp(-5.0 * dt));
    } else {
      state.altitude += (0 - state.altitude) * (1 - Math.exp(-8.5 * dt));
    }

    // Sync body coordinates in case position was externally moved (e.g. live retargeting)
    body.x = state.position[0];
    body.z = state.position[1];

    const fwdX = Math.sin(body.heading);
    const fwdZ = -Math.cos(body.heading);
    const rightX = Math.cos(body.heading);
    const rightZ = Math.sin(body.heading);
    let vFwd = body.vx * fwdX + body.vz * fwdZ;
    let vLat = body.vx * rightX + body.vz * rightZ;

    // Surface check: smooth asphalt vs parks/plazas (off-road grip varies per vehicle!)
    const hitRoad = state.isDrone ? null : nearest(index, body.x, body.z).closest;
    state.offRoad = !state.isDrone && hitRoad && hitRoad.distance > 6.8;
    const surfaceMult = state.offRoad ? spec.offroadGrip : 1.0;
    const maxSpd = (canBoost ? spec.boostSpeed : spec.maxSpeed) * (state.offRoad ? Math.max(0.84, spec.offroadGrip) : 1.0);
    const accel = (canBoost ? spec.boostAccel : spec.accel) * (state.offRoad ? 0.92 : 1.0);

    let brakeAmt = 0;
    let accelAmt = 0;
    if (brake) {
      if (vFwd > 0.6) { vFwd = Math.max(0, vFwd - spec.brakeDecel * dt); brakeAmt = 1; }
      else { vFwd = Math.max(-spec.reverseSpeed, vFwd - spec.accel * 0.65 * dt); state.reversing = true; }
    } else if (gas || canBoost) {
      state.reversing = false;
      if (vFwd < maxSpd) { vFwd = Math.min(maxSpd, vFwd + accel * dt); accelAmt = canBoost ? 1 : 0.75; }
      else vFwd = Math.max(maxSpd, vFwd - spec.coastDrag * 2.5 * dt);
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

    const speedRatio = clamp(Math.abs(vFwd) / spec.maxSpeed, 0, 1);
    const turnAuth = state.isDrone ? 1.0 : clamp(Math.abs(vFwd) / 4.2, 0, 1);
    const steerFactor = spec.steerRate * (1 - speedRatio * spec.steerSpeedFalloff) * (handbrake ? 1.35 : 1.0);
    body.heading = difference(0, body.heading + steer * steerFactor * turnAuth * (vFwd < -0.4 ? -1 : 1) * dt);

    const grip = state.isDrone ? spec.lateralGrip : (handbrake ? spec.handbrakeGrip : spec.lateralGrip) * surfaceMult;
    vLat *= Math.exp(-grip * dt);

    const nFwdX = Math.sin(body.heading);
    const nFwdZ = -Math.cos(body.heading);
    const nRightX = Math.cos(body.heading);
    const nRightZ = Math.sin(body.heading);
    body.vx = nFwdX * vFwd + nRightX * vLat;
    body.vz = nFwdZ * vFwd + nRightZ * vLat;
    body.x += body.vx * dt;
    body.z += body.vz * dt;
    body.isDrone = state.isDrone;
    body.radius = spec.radius;
    body.mass = spec.mass;

    // REAL solid building polygon wall-sliding (ZERO invisible road curb cage!)
    if (!state.isDrone && collideHelsinkiBuildings(body, bldgEdges, spec.radius)) {
      if (Math.abs(vFwd) > 10) {
        emit("impact", [body.x, body.z]);
        worldLife?.addHeat(6, state.elapsed);
      }
    } else if (state.isDrone) {
      body.x = clamp(body.x, bldgEdges.bounds.minX, bldgEdges.bounds.maxX);
      body.z = clamp(body.z, bldgEdges.bounds.minZ, bldgEdges.bounds.maxZ);
    }

    body.speed = Math.hypot(body.vx, body.vz) * (vFwd < -0.2 ? -1 : 1);
    body.drifting = !state.isDrone && Math.abs(vFwd) > 9 && (Math.abs(vLat) > 3.6 || (handbrake && Math.abs(steer) > 0.1));

    // Ambient Helsinki traffic, collisions, near-misses, drift combos & police pursuit
    worldLife?.step(dt, body, state.elapsed, (evType, pos) => {
      emit(evType, pos);
    });

    const moved = Math.hypot(body.x - state.position[0], body.z - state.position[1]);
    state.position = [body.x, body.z];
    state.heading = body.heading;
    state.speed = body.speed;
    state.travelled += moved;
    state.drifting = body.drifting;
    state.handbraking = handbrake;
    state.slipAngle = clamp(vLat / Math.max(8, Math.abs(vFwd)), -0.7, 0.7);
    state.brakeAmount = brakeAmt;
    state.accelAmount = accelAmt;

    const yawRate = dt > 0 ? difference(prevHeading, state.heading) / dt : 0;
    const accelRate = dt > 0 ? (state.speed - prevSpeed) / dt : 0;
    state.steerAngle = clamp(steer * 0.52, -0.52, 0.52);
    if (state.isDrone) {
      state.bank += (clamp(yawRate * 0.25, -0.55, 0.55) - state.bank) * (1 - Math.exp(-9 * dt));
      state.pitch += (clamp((vFwd / spec.boostSpeed) * 0.30 + accelRate * 0.009, -0.24, 0.42) - state.pitch) * (1 - Math.exp(-8 * dt));
    } else {
      state.bank += (clamp(yawRate * 0.06 * spec.bodyRoll + state.slipAngle * 0.09, -0.18, 0.18) - state.bank) * (1 - Math.exp(-10 * dt));
      state.pitch += (clamp(-accelRate * spec.noseDive * 0.06, -0.11, 0.11) - state.pitch) * (1 - Math.exp(-9 * dt));
    }
    prevHeading = state.heading;
    prevSpeed = state.speed;
  }

  function tickEnergy(dt, activeBoost, drifting) {
    const spec = vehicle.helsinki;
    const canBoost = activeBoost && energy > 0.06 && !state.finished;
    state.boosting = canBoost;
    if (canBoost) {
      energy = Math.max(0, energy - spec.boostDrain * dt);
      if (energy <= 0.001) boostHeld = false;
    } else {
      const driftBonus = vehicle.id === "sports" && drifting ? 0.28 : 0;
      const syncBonus = state.isDrone ? getVehicle(lastGroundId).droneRegenBonus : 1;
      energy = Math.min(spec.energyCapacity, energy + (spec.energyRegen * syncBonus + driftBonus) * dt);
    }
    return canBoost;
  }

  function moveDroneClassic(dt, controls) {
    const spec = vehicle.helsinki;
    const { gas, brake, left, right } = controls;
    const boosting = tickEnergy(dt, boostHeld || Boolean(controls.boost), false);
    droneRerouteTimer += dt;
    if (droneRerouteTimer >= spec.rerouteInterval || dronePathPoints.length < 2) {
      droneRerouteTimer = 0;
      updateDronePlan();
      if (waypointPoint && distance(state.position, waypointPoint) < 11) {
        waypointPoint = null; waypointNode = null;
        notify("Waypoint reached", true);
        emit("waypoint", state.position);
        updateDronePlan();
      }
    }
    const roofHere = roofHeightAt(ensureBuildings(), state.position[0], state.position[1]);
    const targetAlt = Math.max(droneSafeAlt, roofHere + 3.5);
    state.altitude += (targetAlt - state.altitude) * (1 - Math.exp(-4.8 * dt));
    let steer = Number(Boolean(right)) - Number(Boolean(left));
    const maxSpd = boosting ? spec.boostSpeed : spec.maxSpeed;
    const accel = boosting ? spec.boostAccel : spec.accel;
    const autoAssist = controls.assist && gas && !brake && !left && !right;
    if (autoAssist) usedAssist = true;
    if (autoAssist && dronePathPoints.length > 1) {
      const aim = dronePathPoints[1];
      const error = difference(state.heading, angle(aim[0] - state.position[0], aim[1] - state.position[1]));
      steer = clamp(error * 3.2, -1, 1);
      const cruise = Math.max(7, maxSpd * (1 - Math.min(0.45, Math.abs(error) * 0.45)));
      state.speed = towards(state.speed, cruise, accel * dt);
    } else if (brake) state.speed = towards(state.speed, state.speed > 0 ? 0 : -spec.reverseSpeed, (state.speed > 0 ? spec.brake : spec.reverseAccel) * dt);
    else if (gas || boosting) state.speed = towards(state.speed, maxSpd, accel * dt);
    else state.speed = towards(state.speed, 0, (4.5 + Math.abs(state.speed) * 0.25) * dt);
    const turnRate = spec.turnBase - Math.min(1, Math.abs(state.speed) / spec.boostSpeed) * spec.turnSpeedDrop;
    state.heading = difference(0, state.heading + steer * turnRate * dt);
    const nx = state.position[0] + Math.sin(state.heading) * state.speed * dt;
    const nz = state.position[1] - Math.cos(state.heading) * state.speed * dt;
    state.travelled += Math.hypot(nx - state.position[0], nz - state.position[1]);
    state.position = [nx, nz];
    const yawRate = dt > 0 ? difference(prevHeading, state.heading) / dt : 0;
    const accelRate = dt > 0 ? (state.speed - prevSpeed) / dt : 0;
    state.bank += (clamp(yawRate * 0.26, -0.52, 0.52) - state.bank) * (1 - Math.exp(-10 * dt));
    state.pitch += (clamp((state.speed / spec.boostSpeed) * 0.26 + accelRate * 0.008, -0.22, 0.38) - state.pitch) * (1 - Math.exp(-8 * dt));
    state.steerAngle = steer * 0.45;
    prevHeading = state.heading; prevSpeed = state.speed;
  }

  function moveGroundClassic(dt, controls, assistance) {
    const spec = vehicle.helsinki;
    const { gas, brake, left, right } = controls;
    let steer = Number(Boolean(right)) - Number(Boolean(left));
    const boosting = tickEnergy(dt, boostHeld || Boolean(controls.boost), false);
    const topSpeed = boosting ? spec.boostSpeed : spec.maxSpeed;
    let cruise = topSpeed;
    state.altitude += (0 - state.altitude) * (1 - Math.exp(-8.5 * dt));
    if (assistance?.edges.length) {
      advance(assistance, ...state.position);
      const lookAhead = spec.lookAheadBase + Math.max(0, state.speed) * spec.lookAheadSpeed;
      const aim = pointAt(assistance, assistance.progress + lookAhead);
      const error = difference(state.heading, angle(aim[0] - state.position[0], aim[1] - state.position[1]));
      steer = clamp(error * 2.8, -1, 1);
      const turn = nextTurn(assistance);
      const nearTurn = clamp((turn.offset - assistance.progress - 2) / 19, 0, 1);
      const curveBase = boosting ? 7.5 : 4.5;
      const cruiseCap = boosting ? topSpeed * 0.92 : (vehicle.id === "sports" ? 24.5 : vehicle.id === "suv" ? 18 : 19);
      const curveSpeed = turn.turn ? curveBase + 6 * (1 - Math.abs(turn.turn) / Math.PI) : 6;
      cruise = Math.min(curveSpeed + (cruiseCap - curveSpeed) * nearTurn, Math.max(0.7, cruiseCap - Math.abs(error) * 14));
    }
    const accelRateSetting = boosting ? spec.boostAccel : spec.accel;
    if (brake) state.speed = towards(state.speed, state.speed > 0 ? 0 : -spec.reverseSpeed, (state.speed > 0 ? spec.brake : spec.reverseAccel) * dt);
    else if (gas || boosting) state.speed = towards(state.speed, cruise, (state.speed > cruise ? 19 : accelRateSetting) * dt);
    else state.speed = towards(state.speed, 0, (1.7 + Math.abs(state.speed) * 0.18) * dt);
    const turnRate = spec.turnBase - Math.min(1, Math.abs(state.speed) / spec.maxSpeed) * spec.turnSpeedDrop;
    state.heading = difference(0, state.heading + steer * turnRate * dt * (state.speed < -0.15 ? -1 : 1));
    const yawRate = dt > 0 ? difference(prevHeading, state.heading) / dt : 0;
    const accelRate = dt > 0 ? (state.speed - prevSpeed) / dt : 0;
    state.drifting = Math.abs(steer) > 0.45 && Math.abs(state.speed) > (vehicle.id === "sports" ? 10 : 15);
    state.bank += (clamp(yawRate * 0.08 * spec.bankFactor, -0.16, 0.16) - state.bank) * (1 - Math.exp(-10 * dt));
    state.pitch += (clamp(-accelRate * spec.pitchFactor * 0.09, -0.09, 0.09) - state.pitch) * (1 - Math.exp(-9 * dt));
    state.steerAngle = clamp(steer * 0.48, -0.52, 0.52);
    prevHeading = state.heading; prevSpeed = state.speed;
    if (!state.speed) return;
    const x = state.position[0] + Math.sin(state.heading) * state.speed * dt;
    const z = state.position[1] - Math.cos(state.heading) * state.speed * dt;
    const { closest } = nearest(index, x, z);
    const ratio = Math.min(1, ROAD_LIMIT / Math.max(0.0001, closest.distance));
    const next = [closest.x + (x - closest.x) * ratio, closest.z + (z - closest.z) * ratio];
    const moved = distance(state.position, next);
    if (ratio < 1) state.speed *= clamp(moved / (Math.abs(state.speed) * dt), spec.curbRetention, 1);
    state.position = next;
    state.travelled += moved;
  }

  function deliver() {
    state.remaining = 0; state.turnIn = 0;
    state.instruction = "Delivered";
    state.street = targetRoad.name;
    state.nextStreet = "";
    state.route = [state.position, goal];
    state.alternateRoute = [];
    state.finished = "won";
    state.speed = 0;
    body.vx = body.vz = 0;
    state.boosting = false; state.drifting = false;
    const efficiency = Math.min(1, optimal / Math.max(1, state.travelled));
    const timeBonus = state.timeLeft / limit;
    state.score = Math.max(100, Math.round(600 * efficiency + 400 * timeBonus - recoveries * 70 + state.bonusScore));
    state.stars = !usedAssist && state.score >= 780 ? 3 : state.score >= 570 ? 2 : 1;
    state.notice = "";
    emit("delivered", goal);
    updateTelemetry();
  }

  function step(dt, controls = {}) {
    if (state.finished || !Number.isFinite(dt) || dt <= 0) return state;
    const blend = Math.exp(-9 * Math.min(dt, 0.1));
    state.visualOffsetX *= blend; state.visualOffsetZ *= blend;
    if (Math.abs(state.visualOffsetX) < 0.01) state.visualOffsetX = 0;
    if (Math.abs(state.visualOffsetZ) < 0.01) state.visualOffsetZ = 0;

    if (freeRoam) {
      const timeBudget = sandbox ? dt : Math.min(dt, state.timeLeft);
      for (let left = timeBudget; left > 1e-8 && !state.finished;) {
        const tick = Math.min(left, SUBSTEP);
        tickFreeRoam(tick, controls);
        state.elapsed += tick;
        if (!sandbox) state.timeLeft = Math.max(0, limit - state.elapsed);
        left -= tick;
        if (distance(state.position, goal) <= (state.isDrone ? DRONE_DROP_RADIUS + 2 : DROP_RADIUS + 3)) {
          if (sandbox) {
            emit("delivered", goal);
            notify("Arrived! Click map for a new pin", true);
          } else {
            deliver();
          }
        }
      }
      if (state.finished) return state;
      if (!sandbox && state.timeLeft <= 1e-8) {
        state.finished = "lost"; state.speed = 0; body.vx = body.vz = 0; state.timeLeft = 0;
        state.instruction = "Time’s up"; state.notice = "";
        updateTelemetry(); return state;
      }
      if (state.elapsed > noticeUntil) state.notice = "";
      if (state.isDrone) {
        guidanceDrone();
      } else {
        match = nearest(index, ...state.position, state.heading, match).match;
        state.street = state.offRoad ? "Plaza / Park" : index.roads[match.edge.road].name;
        if (waypointPoint && distance(state.position, waypointPoint) < 14) {
          waypointPoint = null; waypointNode = null; customPlan = null; useAlternate = false;
          notify("Waypoint reached", true); emit("waypoint", state.position);
          refreshAlternate(true);
        }
        const curNode = nearestNode(baseGraph, state.position);
        if (curNode !== gpsNodeCache) {
          gpsNodeCache = curNode;
          if (waypointNode !== null) {
            const rebuilt = buildRouteThroughNode(state.position, waypointNode);
            if (rebuilt?.plan.edges.length) customPlan = rebuilt.plan;
          } else if (useAlternate && customPlan) {
            advance(customPlan, ...state.position);
            if (distance(state.position, pointAt(customPlan, customPlan.progress)) > 26) {
              customPlan = null; useAlternate = false;
            }
          }
          if (interactive && !useAlternate && !waypointNode) refreshAlternate(false);
          rerouteFlashUntil = state.elapsed + 0.35;
        }
        if (customPlan) {
          advance(customPlan, ...state.position);
          guidance(customPlan);
        } else {
          manualChoice = chooseRoute(match, state.heading, manualChoice);
          guidance(manualChoice.plan);
        }
      }
      return state;
    }

    // Legacy road-clamped mode for tests/motor.mjs compatibility
    if (state.isDrone) {
      for (let left = Math.min(dt, state.timeLeft); left > 1e-8 && !state.finished;) {
        const tick = Math.min(left, SUBSTEP);
        moveDroneClassic(tick, controls);
        state.elapsed += tick; state.timeLeft = Math.max(0, limit - state.elapsed); left -= tick;
        if (distance(state.position, goal) <= DRONE_DROP_RADIUS) deliver();
      }
      if (state.finished) return state;
      if (state.timeLeft <= 1e-8) {
        state.finished = "lost"; state.speed = 0; state.timeLeft = 0; state.instruction = "Time’s up"; state.notice = "";
        state.route = [state.position, ...state.route.slice(1)]; updateTelemetry(); return state;
      }
      if (state.elapsed > noticeUntil) state.notice = "";
      guidanceDrone(); return state;
    }

    const activeAssist = controls.assist && (controls.gas || boostHeld || controls.boost) && !controls.brake && !controls.left && !controls.right;
    if (activeAssist) usedAssist = true;
    if (activeAssist && !assistPlan) {
      assistPlan = customPlan ?? stationaryPlan ?? chooseRoute(match ?? nearest(index, ...state.position).match, state.heading, manualChoice).plan;
    } else if (!activeAssist) assistPlan = null;
    for (let left = Math.min(dt, state.timeLeft); left > 1e-8 && !state.finished;) {
      const tick = Math.min(left, SUBSTEP);
      const previous = state.position;
      moveGroundClassic(tick, controls, assistPlan);
      if (state.position !== previous || controls.left || controls.right) stationaryPlan = null;
      state.elapsed += tick; state.timeLeft = Math.max(0, limit - state.elapsed); left -= tick;
      if (distance(state.position, goal) <= DROP_RADIUS && project(...state.position, targetSegment).distance < ROAD_LIMIT) deliver();
    }
    if (state.finished) return state;
    if (state.timeLeft <= 1e-8) {
      state.finished = "lost"; state.speed = 0; state.timeLeft = 0; state.instruction = "Time’s up"; state.notice = "";
      state.route = [state.position, ...state.route.slice(1)]; updateTelemetry(); return state;
    }
    if (state.elapsed > noticeUntil) state.notice = "";
    match = nearest(index, ...state.position, state.heading, match).match;
    state.street = index.roads[match.edge.road].name;
    if (waypointPoint && distance(state.position, waypointPoint) < 12) {
      waypointPoint = null; waypointNode = null; customPlan = null; useAlternate = false;
      notify("Waypoint reached", true); emit("waypoint", state.position);
      if (interactive) refreshAlternate(true);
    }
    if (customPlan) {
      advance(customPlan, ...state.position);
      if (distance(state.position, pointAt(customPlan, customPlan.progress)) > 22) {
        if (waypointNode !== null) {
          const rebuilt = buildRouteThroughNode(state.position, waypointNode);
          if (rebuilt?.plan.edges.length) { customPlan = rebuilt.plan; if (assistPlan) assistPlan = customPlan; notify("Route recalculated", true); emit("reroute", state.position); }
        } else {
          customPlan = null; useAlternate = false; manualChoice = chooseRoute(match, state.heading, manualChoice);
          notify("Route recalculated", true); emit("reroute", state.position);
        }
      }
      guidance(customPlan ?? manualChoice.plan);
    } else if (assistPlan) { advance(assistPlan, ...state.position); guidance(assistPlan); }
    else if (stationaryPlan) { state.street = stationaryPlan.edges[0].road; guidance(stationaryPlan); }
    else { manualChoice = chooseRoute(match, state.heading, manualChoice); guidance(manualChoice.plan); }
    if (interactive && !useAlternate && !waypointNode) refreshAlternate(false);
    return state;
  }

  function recover() {
    if (state.finished) return state;
    const { closest } = nearest(index, ...state.position);
    state.position = [closest.x, closest.z];
    body.x = closest.x; body.z = closest.z; body.vx = body.vz = 0;
    state.speed = 0;
    match = closest; assistPlan = null; customPlan = null;
    waypointNode = null; waypointPoint = null; useAlternate = false;
    manualChoice = chooseRoute(closest);
    stationaryPlan = manualChoice.plan;
    const first = stationaryPlan.edges[0];
    state.heading = first?.bearing ?? closest.edge.bearing;
    body.heading = state.heading;
    state.street = first?.road ?? index.roads[closest.edge.road].name;
    recoveries++;
    notify("Back on route", true);
    guidance(stationaryPlan);
    if (interactive) refreshAlternate(true);
    return state;
  }

  function switchRoute() {
    if (state.finished) return false;
    if (state.isDrone) {
      const cur = state.position;
      droneBias = droneBias ? null : [
        (cur[0] + goal[0]) * 0.5 + (goal[1] - cur[1]) * 0.18,
        (cur[1] + goal[1]) * 0.5 - (goal[0] - cur[0]) * 0.18,
      ];
      updateDronePlan(); refreshAlternate(true);
      notify("Flight corridor shifted", true); emit("reroute", state.position);
      guidanceDrone(); return true;
    }
    const startNode = nearestNode(baseGraph, state.position);
    if (!useAlternate) {
      const primary = findAStarRoute(graph, startNode, graph.end);
      const pen = new Set(primary?.edgeKeys ?? []);
      const alt = buildRouteThroughNode(state.position, waypointNode, pen, 2.8);
      if (!alt || !alt.plan.edges.length) { notify("No alternate route"); return false; }
      customPlan = alt.plan; assistPlan = customPlan; stationaryPlan = customPlan;
      useAlternate = true;
      altRoutePoints = primary ? [state.position, ...primary.points, goal] : [];
      notify("Alternate GPS route", true); emit("reroute", state.position);
      guidance(customPlan); return true;
    } else {
      customPlan = null; useAlternate = false;
      match = nearest(index, ...state.position, state.heading, match).match;
      manualChoice = chooseRoute(match, state.heading);
      assistPlan = manualChoice.plan; stationaryPlan = manualChoice.plan;
      if (interactive) refreshAlternate(true);
      notify("Fastest GPS route", true); emit("reroute", state.position);
      guidance(manualChoice.plan); return true;
    }
  }

  function setWaypoint(x, z) {
    if (state.finished || !Number.isFinite(x) || !Number.isFinite(z)) return false;
    if (state.isDrone) {
      waypointPoint = [x, z]; waypointNode = null; droneBias = null;
      updateDronePlan(); notify("Air waypoint pin set", true); emit("waypoint", waypointPoint);
      guidanceDrone(); return true;
    }
    const node = nearestNode(baseGraph, [x, z]);
    if (node === null) return false;
    waypointNode = node; waypointPoint = baseGraph.nodes.get(node);
    const built = buildRouteThroughNode(state.position, waypointNode);
    if (!built || !built.plan.edges.length) return false;
    customPlan = built.plan; assistPlan = customPlan; stationaryPlan = customPlan;
    useAlternate = false; altRoutePoints = [];
    notify("Waypoint pin locked", true); emit("waypoint", waypointPoint);
    guidance(customPlan); return true;
  }

  function clearWaypoint() {
    if (!waypointPoint && !customPlan) return false;
    waypointPoint = null; waypointNode = null; customPlan = null; useAlternate = false;
    if (state.isDrone) {
      droneBias = null; updateDronePlan(); notify("Waypoint cleared", true); emit("reroute", state.position); guidanceDrone();
    } else {
      match = nearest(index, ...state.position, state.heading, match).match;
      manualChoice = chooseRoute(match, state.heading);
      assistPlan = manualChoice.plan; stationaryPlan = manualChoice.plan;
      if (interactive) refreshAlternate(true);
      notify("Waypoint cleared", true); emit("reroute", state.position); guidance(manualChoice.plan);
    }
    return true;
  }

  function setVehicle(nextId) {
    const nextVehicle = getVehicle(nextId);
    if (nextVehicle.id === vehicle.id) return false;
    const prevDrone = state.isDrone;
    const oldPos = [...state.position];
    const oldCap = freeRoam ? vehicle.freeRoam.energyCapacity : vehicle.helsinki.energyCapacity;
    const newCap = freeRoam ? nextVehicle.freeRoam.energyCapacity : nextVehicle.helsinki.energyCapacity;
    const oldRatio = clamp(energy / oldCap, 0, 1);

    vehicle = nextVehicle;
    const nowDrone = isDroneVehicle(vehicle.id);
    if (!nowDrone) lastGroundId = vehicle.id;
    state.isDrone = nowDrone; state.lastGroundId = lastGroundId;
    body.isDrone = nowDrone; body.mass = vehicle.freeRoam.mass; body.radius = vehicle.freeRoam.radius;
    energy = Math.max(0.25, oldRatio * newCap);
    droneBias = null; droneAltBias = 0;

    if (!prevDrone && nowDrone) {
      useAlternate = false; droneRerouteTimer = 0;
      updateDronePlan(); refreshAlternate(true);
      notify(`${vehicle.name} airborne · 12.5 Hz`, true); guidanceDrone();
    } else if (prevDrone && !nowDrone) {
      useAlternate = false;
      if (freeRoam) {
        body.x = oldPos[0]; body.z = oldPos[1];
        collideHelsinkiBuildings(body, bldgEdges, vehicle.freeRoam.radius);
        state.position = [body.x, body.z];
      } else {
        const { closest } = nearest(index, oldPos[0], oldPos[1]);
        state.position = [closest.x, closest.z];
        state.visualOffsetX += oldPos[0] - closest.x;
        state.visualOffsetZ += oldPos[1] - closest.z;
      }
      state.speed = Math.min(state.speed, freeRoam ? vehicle.freeRoam.maxSpeed : vehicle.helsinki.maxSpeed);
      match = nearest(index, ...state.position).closest;
      customPlan = null; assistPlan = null;
      manualChoice = chooseRoute(match, state.heading);
      stationaryPlan = manualChoice.plan;
      if (interactive) refreshAlternate(true);
      notify(`${vehicle.name} active`, true); guidance(stationaryPlan);
    } else {
      state.speed = Math.min(state.speed, (freeRoam ? vehicle.freeRoam.maxSpeed : vehicle.helsinki.maxSpeed) * 1.15);
      notify(`Switched to ${vehicle.name}`, true); updateTelemetry();
    }
    emit("vehicle", state.position);
    return true;
  }

  function toggleDrone() { return setVehicle(state.isDrone ? lastGroundId : "drone"); }
  function setBoost(active) {
    const next = Boolean(active) && energy > 0.06 && !state.finished;
    if (next && !boostHeld) emit("boost", state.position);
    boostHeld = next; state.boosting = next;
    return next;
  }
  function setSandbox(on) {
    sandbox = Boolean(on); state.sandbox = sandbox;
    notify(sandbox ? "Free Roam · No timer" : "Timed delivery");
    return sandbox;
  }
  function adjustAltitude(dir) {
    if (!state.isDrone) return false;
    droneAltBias = clamp(droneAltBias + dir * 4.5, -8, 26);
    return true;
  }

  if (state.isDrone) { updateDronePlan(); guidanceDrone(); refreshAlternate(true); }
  else { guidance(initial); if (interactive) refreshAlternate(true); }

  return {
    state, step, recover, setVehicle, toggleDrone, setBoost,
    switchRoute, setWaypoint, clearWaypoint, refreshAlternate, setSandbox, adjustAltitude,
  };
}
