import { distance, network } from "./network.js";

const CELL = 24;
const ROAD_LIMIT = 4.65;
const DROP_RADIUS = 6;
const MAX_SPEED = 23;
const REVERSE_SPEED = 7;
const SUBSTEP = 1 / 30;
const indexes = new WeakMap();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const angle = (dx, dz) => Math.atan2(dx, -dz);
const difference = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const towards = (value, target, amount) => value + clamp(target - value, -amount, amount);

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
    if (cost < best) {
      match = hit;
      best = cost;
    }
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
  let index = plan.cursor;
  while (index > 0 && plan.edges[index].start > amount) index--;
  while (index + 1 < plan.edges.length && plan.edges[index + 1].start < amount) index++;
  return index;
}

function pointAt(plan, amount) {
  const edge = plan.edges[edgeAt(plan, amount)];
  const offset = clamp(amount - edge.start, 0, edge.metres);
  return [edge.a[0] + offset * edge.dx, edge.a[1] + offset * edge.dz];
}

// Keep progress local to the current part of the planned polyline. Junctions
// and close parallel streets can place distant legs at the same map position.
function advance(plan, x, z) {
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
    const turn = difference(angle(edge.a[0] - before[0], edge.a[1] - before[1]),
      angle(after[0] - edge.a[0], after[1] - edge.a[1]));
    if (Math.abs(turn) > 0.51) {
      const afterTurn = plan.edges[edgeAt(plan, Math.min(plan.metres, edge.start + 9))];
      return { offset: edge.start, turn, street: afterTurn.road };
    }
  }
  return { offset: plan.metres, turn: 0, street: "" };
}

export function createMotor(data, address) {
  const graph = network(data, address);
  const index = roadIndex(data);
  const targetRoad = index.roads[address.road];
  const centre = graph.nodes.get(graph.end);
  const targetSegment = segment(targetRoad.points[address.segment],
    targetRoad.points[address.segment + 1], 0, address.road, address.segment);
  const side = Math.sign((address.point[0] - centre[0]) * targetSegment.dz -
    (address.point[1] - centre[1]) * targetSegment.dx) || 1;
  const goal = [centre[0] + side * targetSegment.dz * 3.2, centre[1] - side * targetSegment.dx * 3.2];
  const optimal = graph.costs.get(graph.start);
  const limit = 28 + optimal / 11.5;
  const tails = new Map();
  let match, assistPlan, manualChoice;
  let recoveries = 0;
  let usedAssist = false;
  let noticeUntil = 0;

  function tail(node) {
    if (tails.has(node)) return tails.get(node);
    const origin = node;
    const points = [graph.nodes.get(node)];
    const names = [];
    while (node !== graph.end) {
      const edge = graph.next.get(node);
      points.push(...edge.path.slice(1));
      names.push(...edge.path.slice(1).map(() => edge.name));
      node = edge.to;
    }
    const route = { points, names };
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
    return routePlan([from, ...lead, ...onward.points.slice(1)],
      [...lead.map(() => road.name), ...onward.names]);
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
  const state = {
    position: [...depot.points[0]], heading: initial.edges[0].bearing, speed: 0,
    route: [], goal, elapsed: 0, timeLeft: limit, travelled: 0, optimal,
    remaining: optimal, turnIn: optimal, instruction: "Continue straight",
    street: initial.edges[0].road, nextStreet: "", finished: null, score: 0, stars: 0, notice: "",
  };
  let stationaryPlan = initial;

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
    if (reorient) {
      state.instruction = "Turn around";
      state.turnIn = 0;
    } else if (turn) {
      state.instruction = turn > 0 ? "Turn right" : "Turn left";
    } else {
      state.instruction = state.remaining < 24 ? "Deliver ahead" : "Continue straight";
    }
  }

  function move(dt, controls, assistance) {
    const { gas, brake, left, right } = controls;
    let steer = Number(Boolean(right)) - Number(Boolean(left));
    let cruise = MAX_SPEED;
    if (assistance?.edges.length) {
      advance(assistance, ...state.position);
      const lookAhead = 3.0 + Math.max(0, state.speed) * 0.27;
      const aim = pointAt(assistance, assistance.progress + lookAhead);
      const error = difference(state.heading, angle(aim[0] - state.position[0], aim[1] - state.position[1]));
      steer = clamp(error * 2.8, -1, 1);
      const turn = nextTurn(assistance);
      const nearTurn = clamp((turn.offset - assistance.progress - 2) / 19, 0, 1);
      const curveSpeed = turn.turn ? 4.5 + 6 * (1 - Math.abs(turn.turn) / Math.PI) : 6;
      cruise = Math.min(curveSpeed + (19 - curveSpeed) * nearTurn,
        Math.max(0.7, 19 - Math.abs(error) * 14));
    }
    if (brake) {
      state.speed = towards(state.speed, state.speed > 0 ? 0 : -REVERSE_SPEED, (state.speed > 0 ? 21 : 5) * dt);
    } else if (gas) {
      state.speed = towards(state.speed, cruise, (state.speed > cruise ? 19 : 8) * dt);
    } else {
      state.speed = towards(state.speed, 0, (1.7 + Math.abs(state.speed) * 0.18) * dt);
    }
    const turnRate = 2.65 - Math.min(1, Math.abs(state.speed) / MAX_SPEED) * 1.6;
    state.heading = difference(0, state.heading + steer * turnRate * dt * (state.speed < -0.15 ? -1 : 1));
    if (!state.speed) return;
    const x = state.position[0] + Math.sin(state.heading) * state.speed * dt;
    const z = state.position[1] - Math.cos(state.heading) * state.speed * dt;
    const { closest } = nearest(index, x, z);
    const ratio = Math.min(1, ROAD_LIMIT / Math.max(0.0001, closest.distance));
    const next = [closest.x + (x - closest.x) * ratio, closest.z + (z - closest.z) * ratio];
    const moved = distance(state.position, next);
    if (ratio < 1) state.speed *= clamp(moved / (Math.abs(state.speed) * dt), 0.35, 1);
    state.position = next;
    state.travelled += moved;
  }

  function deliver() {
    state.remaining = 0;
    state.turnIn = 0;
    state.instruction = "Delivered";
    state.street = targetRoad.name;
    state.nextStreet = "";
    state.route = [state.position, goal];
    state.finished = "won";
    state.speed = 0;
    const efficiency = Math.min(1, optimal / Math.max(1, state.travelled));
    const timeBonus = state.timeLeft / limit;
    state.score = Math.max(100, Math.round(600 * efficiency + 400 * timeBonus - recoveries * 70));
    state.stars = !usedAssist && state.score >= 780 ? 3 : state.score >= 570 ? 2 : 1;
    state.notice = "";
  }

  function step(dt, controls = {}) {
    if (state.finished || !Number.isFinite(dt) || dt <= 0) return state;
    const activeAssist = controls.assist && controls.gas && !controls.brake && !controls.left && !controls.right;
    if (activeAssist) usedAssist = true;
    if (activeAssist && !assistPlan) {
      assistPlan = stationaryPlan ?? chooseRoute(match, state.heading, manualChoice).plan;
    } else if (!activeAssist) {
      assistPlan = null;
    }
    for (let left = Math.min(dt, state.timeLeft); left > 1e-8 && !state.finished;) {
      const tick = Math.min(left, SUBSTEP);
      const previous = state.position;
      move(tick, controls, assistPlan);
      if (state.position !== previous || controls.left || controls.right) stationaryPlan = null;
      state.elapsed += tick;
      state.timeLeft = Math.max(0, limit - state.elapsed);
      left -= tick;
      if (distance(state.position, goal) <= DROP_RADIUS &&
          project(...state.position, targetSegment).distance < ROAD_LIMIT) {
        deliver();
      }
    }
    if (state.finished) return state;
    if (state.timeLeft <= 1e-8) {
      state.finished = "lost";
      state.speed = 0;
      state.timeLeft = 0;
      state.instruction = "Time’s up";
      state.notice = "";
      state.route = [state.position, ...state.route.slice(1)];
      return state;
    }
    if (state.elapsed > noticeUntil) state.notice = "";
    match = nearest(index, ...state.position, state.heading, match).match;
    state.street = index.roads[match.edge.road].name;
    if (assistPlan) {
      advance(assistPlan, ...state.position);
      guidance(assistPlan);
    } else if (stationaryPlan) {
      state.street = stationaryPlan.edges[0].road;
      guidance(stationaryPlan);
    } else {
      manualChoice = chooseRoute(match, state.heading, manualChoice);
      guidance(manualChoice.plan);
    }
    return state;
  }

  function recover() {
    if (state.finished) return state;
    const { closest } = nearest(index, ...state.position);
    state.position = [closest.x, closest.z];
    state.speed = 0;
    match = closest;
    assistPlan = null;
    manualChoice = chooseRoute(closest);
    stationaryPlan = manualChoice.plan;
    const first = stationaryPlan.edges[0];
    state.heading = first?.bearing ?? closest.edge.bearing;
    state.street = first?.road ?? index.roads[closest.edge.road].name;
    recoveries++;
    state.notice = "Back on route";
    noticeUntil = state.elapsed + 3;
    guidance(stationaryPlan);
    return state;
  }

  guidance(initial);
  return { state, step, recover };
}
