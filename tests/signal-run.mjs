import assert from "node:assert/strict";
import { createDrive, levels } from "../docs/game/drive.js";

const directions = [
  ["north", 0, -40], ["east", 40, 0], ["south", 0, 40], ["west", -40, 0],
];
const key = (node) => [node.x, node.z].join(",");
const edgeKey = (a, b) => [key(a), key(b)].sort().join("/");
const meters = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z);
const equal = (a, b) => meters(a, b) < 1e-7;

function assertRoute(state) {
  assert.ok(equal(state.route[0], state));
  if (state.finished === "won") {
    assert.equal(state.remaining, 0);
    return;
  }
  assert.ok(equal(state.route[1], state.junction));
  assert.ok(equal(state.route.at(-1), state.goal));
  const blocked = new Set(state.blocked.map(([a, b]) => edgeKey(a, b)));
  let remaining = 0;
  for (let index = 1; index < state.route.length; index++) {
    const a = state.route[index - 1];
    const b = state.route[index];
    const length = meters(a, b);
    assert.ok(a.x === b.x || a.z === b.z, "Route segments stay on the street grid");
    if (index > 1) {
      assert.equal(length, 40);
      assert.ok(!blocked.has(edgeKey(a, b)), "The planned route avoids closures");
    }
    remaining += length;
  }
  assert.ok(Math.abs(remaining - state.remaining) < 1e-7);
  assert.ok(state.fix.x % 40 === 0 || state.fix.z % 40 === 0, "GPS fix projects to a street");
}

for (const [index, level] of levels.entries()) {
  const drive = createDrive(index);
  const { state } = drive;
  const initialClosures = state.blocked.length;
  let previousFix;
  let sawBlackout = false;

  assert.deepEqual([state.x, state.z, state.heading], [120, 240, 0]);

  while (!state.finished) {
    assertRoute(state);
    const [, junction, next] = state.route;
    if (next) {
      const cardinal = directions.find(([, dx, dz]) => junction.x + dx === next.x && junction.z + dz === next.z);
      assert.ok(cardinal);
      if (index % 2 === 0) assert.ok(drive.aim(next.x, next.z));
      else assert.ok(drive.turn(cardinal[0]));
    }

    drive.step(0.1);

    if (state.gps) previousFix = state.fix;
    else {
      sawBlackout = true;
      assert.deepEqual(state.fix, previousFix, "The GPS fix freezes during an outage");
      assert.equal(state.instruction, "GPS signal lost");
    }
  }

  assert.equal(state.finished, "won", level.name);
  assert.equal(state.stars, 3, level.name);
  assert.ok(state.score > 3000);
  assert.ok(equal(state, level.goal));
  assert.equal(state.blocked.length, initialClosures + (level.closures?.length ?? 0));
  assert.equal(sawBlackout, Boolean(level.blackouts));
  assertRoute(state);
  console.log(level.name + " completed in " + state.elapsed.toFixed(1) + "s with three stars");
}

const reroute = createDrive();
assert.equal(reroute.turn("left"), true);
assert.equal(reroute.state.queued, "Left");
reroute.step(3.7);
assert.equal(reroute.state.notice, "Route recalculated");
assert.equal(reroute.state.queued, "");
assert.equal(reroute.state.junction.x, 80);
assertRoute(reroute.state);

const closed = createDrive(1);
closed.step(3.7);
assert.ok(closed.turn("west"));
closed.step(3.5);
assert.deepEqual(closed.state.junction, { x: 80, z: 160 });
assert.equal(closed.aim(80, 120), false);
assert.equal(closed.state.notice, "Road closed");
assertRoute(closed.state);

const timedOut = createDrive(1);
timedOut.step(levels[1].timeLimit + 10);
assert.equal(timedOut.state.finished, "lost");
assert.equal(timedOut.state.timeLeft, 0);
assert.equal(timedOut.state.speed, 0);
assert.equal(timedOut.state.stars, 0);
const before = { ...timedOut.state };
timedOut.step(3);
assert.deepEqual(timedOut.state, before);
console.log("Wrong-turn rerouting, road closure rejection, and timeout passed");
