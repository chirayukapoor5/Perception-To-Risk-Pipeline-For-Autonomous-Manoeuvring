const BLOCK = 40;
const GRID_SIZE = 7;
const CRUISE_SPEED = 11.6;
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

const nodeKey = ({ x, z }) => (z / BLOCK) * GRID_SIZE + x / BLOCK;
const edgeKey = (a, b) => [nodeKey(a), nodeKey(b)].sort((x, y) => x - y).join("-");
const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
const sameNode = (a, b) => a.x === b.x && a.z === b.z;
const rotate = (direction, offset) => (direction + offset + 4) % 4;
const label = (name) => name[0].toUpperCase() + name.slice(1);

function neighbor(node, direction) {
  const offset = DIRECTIONS[direction];
  const next = point(node.x + BLOCK * offset.x, node.z + BLOCK * offset.z);
  const max = BLOCK * (GRID_SIZE - 1);
  return next.x >= 0 && next.x <= max && next.z >= 0 && next.z <= max ? next : null;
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

function findRoute(start, goal, direction, blocked) {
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

    const cost = current.cost + BLOCK;
    for (const offset of [0, 1, -1, 2]) {
      const nextDirection = rotate(current.direction, offset);
      const next = openNeighbor(current.node, nextDirection, blocked);
      if (!next) continue;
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

function projectFix(x, z, elapsed, blocked, currentEdge) {
  const rawX = x + 3.2 * Math.sin(elapsed * 2.1) + 1.1 * Math.sin(elapsed * 4.7);
  const rawZ = z + 2.4 * Math.sin(elapsed * 1.6) + 0.9 * Math.sin(elapsed * 3.7);
  let nearest = point(x, z);
  let error = Infinity;

  for (const { start, end, key } of segments) {
    if (key !== currentEdge && blocked.has(key)) continue;
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    const t = Math.max(0, Math.min(1, ((rawX - start.x) * dx + (rawZ - start.z) * dz) / (BLOCK ** 2)));
    const px = start.x + t * dx;
    const pz = start.z + t * dz;
    const difference = (rawX - px) ** 2 + (rawZ - pz) ** 2;
    if (difference < error) {
      nearest = point(px, pz);
      error = difference;
    }
  }
  return nearest;
}

export function createDrive(levelIndex = 0) {
  const level = levels[levelIndex] ?? levels[0];
  const blocked = new Set(level.blocked?.map(([a, b]) => edgeKey(a, b)) ?? []);
  let from = START;
  let to = neighbor(from, 0);
  let direction = 0;
  let progress = 0;
  let traveled = 0;
  let planned = [];
  let plannedDistance = 0;
  let queued = null;
  let nextClosure = 0;
  let noticeUntil = 0;
  const state = {
    x: START.x, z: START.z, heading: 0, speed: 0,
    route: [], blocked: [...(level.blocked ?? [])], goal: { ...level.goal },
    elapsed: 0, timeLeft: level.timeLimit, remaining: 0, turnIn: BLOCK,
    instruction: "", queued: "", gps: true, notice: "",
    finished: null, stars: 0, score: 0, junction: { ...to }, fix: { ...START },
  };

  function updatePlan() {
    planned = findRoute(to, level.goal, direction, blocked);
    plannedDistance = (planned.length - 1) * BLOCK;
  }

  updatePlan();
  const optimal = BLOCK + plannedDistance;

  function notify(message) {
    state.notice = message;
    noticeUntil = state.elapsed + 2.5;
  }

  function publish() {
    state.route = [point(state.x, state.z), ...planned];
    state.turnIn = Math.max(0, BLOCK - progress);
    state.remaining = state.turnIn + plannedDistance;
    state.junction = { ...to };
    if (state.gps) {
      state.fix = projectFix(state.x, state.z, state.elapsed, blocked, edgeKey(from, to));
    }
    if (state.finished) state.instruction = state.finished === "won" ? "Delivery complete" : "Time expired";
    else if (!state.gps) state.instruction = "GPS signal lost";
    else if (sameNode(to, level.goal)) state.instruction = "Arrive at drop-off";
    else if (planned.length > 1) {
      const nextDirection = headingTo(to, planned[1]);
      state.instruction = INSTRUCTIONS[rotate(nextDirection, -direction)];
    } else state.instruction = "Find an open road";
  }

  function finish(outcome) {
    state.finished = outcome;
    state.speed = 0;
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
      state.score = Math.round(state.stars * 1000 + state.timeLeft * 20);
      planned = [];
      plannedDistance = 0;
    }
  }

  function advanceJunction() {
    if (sameNode(to, level.goal)) {
      finish("won");
      return;
    }
    const requested = queued?.direction;
    const chosen = [requested, direction, rotate(direction, 1), rotate(direction, -1), rotate(direction, 2)]
      .find((candidate) => candidate !== undefined && openNeighbor(to, candidate, blocked));
    if (requested !== undefined && requested !== chosen) notify("Road closed");
    else if (state.gps && planned.length > 1 && !sameNode(neighbor(to, chosen), planned[1])) {
      notify("Route recalculated");
    }
    from = to;
    to = neighbor(from, chosen);
    direction = chosen;
    progress = 0;
    queued = null;
    state.queued = "";
    updatePlan();
  }

  function tick(dt) {
    const timeAvailable = Math.min(dt, state.timeLeft);
    state.elapsed += timeAvailable;
    state.timeLeft = Math.max(0, level.timeLimit - state.elapsed);
    if (state.elapsed >= noticeUntil) state.notice = "";

    const hasSignal = !level.blackouts?.some(([start, end]) => state.elapsed >= start && state.elapsed < end);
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
      notify("Road closure reported");
    }

    state.speed = Math.min(CRUISE_SPEED, state.speed + 33 * timeAvailable);
    const remaining = BLOCK - progress;
    const movement = Math.min(remaining, state.speed * timeAvailable);
    const radians = direction * Math.PI / 2;
    const difference = Math.atan2(Math.sin(radians - state.heading), Math.cos(radians - state.heading));
    state.heading += difference * (1 - Math.exp(-13 * timeAvailable));
    progress += movement;
    traveled += movement;
    const fraction = progress / BLOCK;
    state.x = from.x + (to.x - from.x) * fraction;
    state.z = from.z + (to.z - from.z) * fraction;
    if (progress >= BLOCK - 1e-8) {
      if (sameNode(to, level.goal)) {
        advanceJunction();
      } else {
        const spare = state.speed * timeAvailable - movement;
        advanceJunction();
        progress = spare;
        traveled += spare;
        state.x = from.x + (to.x - from.x) * (progress / BLOCK);
        state.z = from.z + (to.z - from.z) * (progress / BLOCK);
      }
    }
    if (state.timeLeft <= 1e-8 && !state.finished) finish("lost");
  }

  function queue(directionIndex, name) {
    if (state.finished) return false;
    const next = openNeighbor(to, directionIndex, blocked);
    if (!next) {
      notify(neighbor(to, directionIndex) ? "Road closed" : "No road that way");
      return false;
    }
    queued = { direction: directionIndex };
    state.queued = label(name);
    return true;
  }

  publish();
  return {
    state,
    step(dt) {
      if (!Number.isFinite(dt) || dt <= 0 || state.finished) return state;
      while (dt > 1e-8 && !state.finished) {
        const frame = Math.min(dt, 0.05);
        tick(frame);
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
      if (!Number.isFinite(x) || !Number.isFinite(z) || sameNode(to, point(x, z))) return false;
      const absolute = headingTo(to, Math.abs(x - to.x) >= Math.abs(z - to.z) ? point(x, to.z) : point(to.x, z));
      return queue(absolute, DIRECTIONS[absolute].name);
    },
  };
}
