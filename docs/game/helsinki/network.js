export const distance = (a,b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function length(points) {
  let total = 0;
  for (let i=1; i<points.length; i++) total += distance(points[i-1], points[i]);
  return total;
}

export function interpolate(a, b, fraction) {
  return a.map((v, i) => v + (b[i] - v) * fraction);
}

const districts = new WeakMap();

function pair(a, b, name, path) {
  const metres = length(path);
  return [
    {to: b, path, name, metres, point: path.at(-1)},
    {to: a, path: path.slice().reverse(), name, metres, point: path[0]},
  ];
}

// Geometry and distances are immutable for the life of a loaded district.
// Store both adjacency slots so parallel roads can be split independently.
function prepare(data) {
  const edges = new Map();
  const nodes = new Map();
  function append(id, edge) {
    if (!edges.has(id)) edges.set(id, []);
    nodes.set(id, edge.path[0]);
    return edges.get(id).push(edge) - 1;
  }
  const slots = data.roads.map(({a,b,name,points}) => {
    const [forward, reverse] = pair(a,b,name,points);
    return [append(a,forward), append(b,reverse)];
  });
  const district = {nodes, edges, slots};
  districts.set(data, district);
  return district;
}

export function network(data, address) {
  const base = districts.get(data) ?? prepare(data);
  const nodes = new Map(base.nodes);
  const edges = new Map(base.edges);
  const end = -1;
  const {a,b,name,points} = data.roads[address.road];
  const [slotA,slotB] = base.slots[address.road];
  const k = address.segment;
  const stop = interpolate(points[k], points[k+1], address.fraction);
  const [fromA,toA] = pair(a,end,name,[...points.slice(0,k+1),stop]);
  const [toB,fromB] = pair(end,b,name,[stop,...points.slice(k+1)]);
  // Copy only the two junction lists that change for this delivery.
  edges.set(a, base.edges.get(a).slice());
  edges.set(b, base.edges.get(b).slice());
  edges.get(a)[slotA] = fromA;
  edges.get(b)[slotB] = fromB;
  nodes.set(end, stop);
  edges.set(end, [toA,toB]);

  // One reverse Dijkstra search supplies an exact remaining distance from
  // every junction, including side streets chosen after a missed turn.
  const costs = new Map([[end,0]]);
  const next = new Map();
  const pending = new Set([end]);
  while (pending.size) {
    let v;
    for (const id of pending) {
      if (v === undefined || costs.get(id) < costs.get(v)) v = id;
    }
    pending.delete(v);
    for (const edge of edges.get(v)) {
      const candidate = costs.get(v) + edge.metres;
      if (candidate >= (costs.get(edge.to) ?? Infinity)) continue;
      costs.set(edge.to,candidate);
      next.set(edge.to,edges.get(edge.to).find(e => e.to === v && e.metres === edge.metres));
      pending.add(edge.to);
    }
  }
  function guidance(from) {
    const line = [nodes.get(from)];
    while (from !== end) {
      const edge = next.get(from);
      line.push(...edge.path.slice(1));
      from = edge.to;
    }
    return line;
  }
  // Use two depots so that even an address beside the first one gets a trip.
  function junction(street) {
    return [...edges].find(([id,roads]) =>
      id !== end && roads.some(e => e.name === street) &&
      roads.some(e => e.name === "Pohjoisesplanadi"))?.[0];
  }
  const primary = junction("Mikonkatu");
  const start = costs.get(primary) < 70 ? junction("Fabianinkatu") : primary;
  if (!nodes.has(start)) throw new Error("This extract is missing a Helsinki depot.");
  return {nodes, edges, costs, next, start, end, guidance};
}

export function direction(path) {
  const [x,z] = path[0];
  const [east,south] = path.find(p => distance(p,path[0]) > 4) ?? path.at(-1);
  const sector = Math.round(Math.atan2(east-x, z-south) * 4 / Math.PI);
  return ["N","NE","E","SE","S","SW","W","NW"][(sector+8)%8];
}

export function getDistrictGraph(data) {
  return districts.get(data) ?? prepare(data);
}

const edgeId = (a, b) => a < b ? `${a}-${b}` : `${b}-${a}`;

export function nearestNode(graph, point) {
  let bestId = null;
  let bestDist = Infinity;
  for (const [id, coord] of graph.nodes) {
    if (id < 0) continue;
    const d = distance(point, coord);
    if (d < bestDist) {
      bestDist = d;
      bestId = id;
    }
  }
  return bestId;
}

// A* street route finder with optional edge penalties for genuine alternate branches
export function findAStarRoute(graph, startId, goalId, penalized = null, penaltyFactor = 2.6) {
  if (!graph.nodes.has(startId) || !graph.nodes.has(goalId)) return null;
  if (startId === goalId) {
    return { points: [graph.nodes.get(startId)], names: [], metres: 0, edgeKeys: [] };
  }
  const goalCoord = graph.nodes.get(goalId);
  const gScore = new Map([[startId, 0]]);
  const cameFrom = new Map();
  const open = [{ id: startId, f: distance(graph.nodes.get(startId), goalCoord), g: 0 }];
  const closed = new Set();

  while (open.length) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open.splice(bestIdx, 1)[0];
    if (closed.has(cur.id)) continue;
    if (cur.id === goalId) {
      const chain = [];
      let n = cur.id;
      while (cameFrom.has(n)) {
        const prev = cameFrom.get(n);
        chain.push({ from: prev.from, to: n, edge: prev.edge });
        n = prev.from;
      }
      chain.reverse();
      const points = [graph.nodes.get(startId)];
      const names = [];
      const edgeKeys = [];
      let metres = 0;
      for (const step of chain) {
        points.push(...step.edge.path.slice(1));
        names.push(...step.edge.path.slice(1).map(() => step.edge.name));
        edgeKeys.push(edgeId(step.from, step.to));
        metres += step.edge.metres;
      }
      return { points, names, metres, edgeKeys };
    }
    closed.add(cur.id);
    const list = graph.edges.get(cur.id) ?? [];
    for (const edge of list) {
      if (closed.has(edge.to)) continue;
      const mult = penalized?.has(edgeId(cur.id, edge.to)) ? penaltyFactor : 1;
      const tentative = cur.g + edge.metres * mult;
      if (tentative >= (gScore.get(edge.to) ?? Infinity)) continue;
      gScore.set(edge.to, tentative);
      cameFrom.set(edge.to, { from: cur.id, edge });
      open.push({
        id: edge.to,
        g: tentative,
        f: tentative + distance(graph.nodes.get(edge.to), goalCoord),
      });
    }
  }
  return null;
}

// --- Real OSM building spatial grid + fast obstacle-avoiding Drone pathfinder ---
const buildingGrids = new WeakMap();
const BLDG_CELL = 28;
const DRONE_DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2],
];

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

export function buildBuildingGrid(data) {
  if (buildingGrids.has(data)) return buildingGrids.get(data);
  const cells = new Map();
  for (const b of data.buildings || []) {
    const ring = b.points;
    if (!ring || ring.length < 3) continue;
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const entry = { ring, minX, maxX, minZ, maxZ, height: Math.max(3, Number(b.height) || 15) };
    const cx0 = Math.floor((minX - 4) / BLDG_CELL);
    const cx1 = Math.floor((maxX + 4) / BLDG_CELL);
    const cz0 = Math.floor((minZ - 4) / BLDG_CELL);
    const cz1 = Math.floor((maxZ + 4) / BLDG_CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const k = `${cx},${cz}`;
        if (!cells.has(k)) cells.set(k, []);
        cells.get(k).push(entry);
      }
    }
  }
  const grid = { cells };
  buildingGrids.set(data, grid);
  return grid;
}

export function roofHeightAt(grid, x, z) {
  const bucket = grid.cells.get(`${Math.floor(x / BLDG_CELL)},${Math.floor(z / BLDG_CELL)}`);
  if (!bucket) return 0;
  let maxH = 0;
  for (const b of bucket) {
    if (b.height > maxH && x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ && pointInRing(x, z, b.ring)) {
      maxH = b.height;
    }
  }
  return maxH;
}

function isAirBlocked(grid, x, z, alt, pad = 2.5) {
  const samples = pad > 0 ? [[x, z], [x + pad, z], [x - pad, z], [x, z + pad], [x, z - pad]] : [[x, z]];
  for (const [sx, sz] of samples) {
    const bucket = grid.cells.get(`${Math.floor(sx / BLDG_CELL)},${Math.floor(sz / BLDG_CELL)}`);
    if (!bucket) continue;
    for (const b of bucket) {
      if (b.height > alt - 1.5 && sx >= b.minX && sx <= b.maxX && sz >= b.minZ && sz <= b.maxZ && pointInRing(sx, sz, b.ring)) {
        return true;
      }
    }
  }
  return false;
}

function airClear(grid, a, b, alt) {
  const dist = distance(a, b);
  const steps = Math.max(2, Math.ceil(dist / 5));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isAirBlocked(grid, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, alt, 2.0)) return false;
  }
  return true;
}

export function findDronePath(from, to, grid, cruiseAlt = 19.5, bias = null) {
  const directDist = distance(from, to);
  if (directDist < 5) return { points: [from, to], safeAlt: cruiseAlt };
  if (!bias && airClear(grid, from, to, cruiseAlt)) return { points: [from, to], safeAlt: cruiseAlt };

  // Fast coarse local A* grid around the straight corridor
  const cell = Math.max(12, Math.min(22, directDist / 24));
  const margin = 120;
  const minX = Math.min(from[0], to[0]) - margin;
  const maxX = Math.max(from[0], to[0]) + margin;
  const minZ = Math.min(from[1], to[1]) - margin;
  const maxZ = Math.max(from[1], to[1]) + margin;
  const cols = Math.min(56, Math.max(6, Math.ceil((maxX - minX) / cell)));
  const rows = Math.min(56, Math.max(6, Math.ceil((maxZ - minZ) / cell)));
  const stepX = (maxX - minX) / cols;
  const stepZ = (maxZ - minZ) / rows;
  const toIx = x => Math.max(0, Math.min(cols, Math.round((x - minX) / stepX)));
  const toIz = z => Math.max(0, Math.min(rows, Math.round((z - minZ) / stepZ)));
  const toWx = ix => minX + ix * stepX;
  const toWz = iz => minZ + iz * stepZ;

  const sx = toIx(from[0]), sz = toIz(from[1]);
  const gx = toIx(to[0]), gz = toIz(to[1]);
  const key = (ix, iz) => iz * (cols + 1) + ix;
  const open = [{ ix: sx, iz: sz, g: 0, f: Math.hypot(gx - sx, gz - sz), parent: null }];
  const best = new Map([[key(sx, sz), 0]]);
  let hit = null;
  let expanded = 0;

  while (open.length && expanded < 700) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open.splice(bestIdx, 1)[0];
    if (cur.ix === gx && cur.iz === gz) {
      hit = cur;
      break;
    }
    if (cur.g > best.get(key(cur.ix, cur.iz))) continue;
    expanded++;
    for (const [dx, dz, len] of DRONE_DIRS) {
      const nx = cur.ix + dx;
      const nz = cur.iz + dz;
      if (nx < 0 || nx > cols || nz < 0 || nz > rows) continue;
      const wx = toWx(nx);
      const wz = toWz(nz);
      let extra = 0;
      if (!(nx === gx && nz === gz) && isAirBlocked(grid, wx, wz, cruiseAlt, 1.8)) {
        // Soft penalty for climbing over roofs instead of completely blocking narrow canyons
        extra += 4.5;
      }
      if (bias) {
        const db = Math.hypot(wx - bias[0], wz - bias[1]);
        if (db < 60) extra += (60 - db) * 0.05;
      }
      const ng = cur.g + len + extra;
      const k = key(nx, nz);
      if (ng >= (best.get(k) ?? Infinity)) continue;
      best.set(k, ng);
      open.push({ ix: nx, iz: nz, g: ng, f: ng + Math.hypot(gx - nx, gz - nz), parent: cur });
    }
  }

  let pts = [from, to];
  if (hit) {
    const raw = [];
    for (let n = hit; n; n = n.parent) raw.push([toWx(n.ix), toWz(n.iz)]);
    raw.reverse();
    raw[0] = from;
    raw[raw.length - 1] = to;
    // String-pulling smooth
    pts = [raw[0]];
    let i = 0;
    while (i < raw.length - 1) {
      let far = i + 1;
      for (let j = raw.length - 1; j > i + 1; j--) {
        if (airClear(grid, raw[i], raw[j], cruiseAlt)) {
          far = j;
          break;
        }
      }
      pts.push(raw[far]);
      i = far;
    }
  }

  let safeAlt = cruiseAlt;
  for (const [px, pz] of pts) {
    const roof = roofHeightAt(grid, px, pz);
    if (roof + 3.5 > safeAlt) safeAlt = Math.min(46, roof + 3.5);
  }
  return { points: pts, safeAlt };
}
