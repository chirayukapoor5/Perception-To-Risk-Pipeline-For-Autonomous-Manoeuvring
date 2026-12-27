import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createMotor } from "../docs/game/helsinki/motor.js";
import { distance } from "../docs/game/helsinki/network.js";

const data = JSON.parse(await readFile(new URL("../docs/game/helsinki/district.json", import.meta.url)));
const find = label => data.addresses.find(address => address.label === label);
const mission = find("Aleksanterinkatu 52");
const assisted = { gas: true, assist: true };

function assertRoute(state) {
  assert.deepEqual(state.route[0], state.position);
  assert.deepEqual(state.route.at(-1), state.goal);
  assert.ok(state.route.every(point => point.every(Number.isFinite)));
}

function drive(motor, frames, controls) {
  for (let frame = 0; frame < frames && !motor.state.finished; frame++) {
    motor.step(0.1, typeof controls === "function" ? controls(frame) : controls);
  }
}

function distanceToRoad([x, z]) {
  let minimum = Infinity;
  for (const { points } of data.roads) {
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const scale = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
      const metres = Math.hypot(x - a[0] - dx * scale, z - a[1] - dz * scale);
      if (Number.isFinite(metres)) minimum = Math.min(minimum, metres);
    }
  }
  return minimum;
}

{
  const motor = createMotor(data, mission);
  const { state } = motor;
  const start = state.position;
  const startHeading = state.heading;
  const startTime = state.timeLeft;
  motor.step(0.5, { assist: true });
  assert.deepEqual(state.position, start, "assist still requires throttle");
  assert.ok(state.timeLeft < startTime);
  motor.step(0.25, { ...assisted, right: true });
  assert.ok(state.heading - startHeading > 0.4, "manual steering overrides assistance");
  assert.ok(state.speed > 0);
  motor.step(0.1, { brake: true });
  assert.ok(state.speed <= 0);
  motor.step(0.5, { brake: true });
  assert.ok(state.speed < -2, "holding the brake reverses after coming to a stop");
  assert.ok(state.travelled > 0);
  assertRoute(state);
}

{
  const motor = createMotor(data, mission);
  const { state } = motor;
  const startStreet = state.street;
  drive(motor, 80, frame => {
    assert.ok(distanceToRoad(state.position) < 4.66, "car remains in the street corridor");
    return { gas: true, right: frame < 7 };
  });
  assert.notEqual(state.street, startStreet, "the car can drive down a different road");
  assert.ok(state.remaining > state.optimal, "a missed turn recalculates the trip");
  assert.ok(state.travelled > 100, "the car continues sliding along the curb");
  assertRoute(state);
  const positionBeforeRecovery = state.position;
  const elapsedBeforeRecovery = state.elapsed;
  motor.recover();
  assert.ok(distance(positionBeforeRecovery, state.position) <= 4.66);
  assert.ok(distanceToRoad(state.position) < 0.001);
  assert.equal(state.speed, 0);
  assert.equal(state.elapsed, elapsedBeforeRecovery);
  assert.equal(state.notice, "Back on route");
  assertRoute(state);
  drive(motor, 1500, assisted);
  assert.equal(state.finished, "won", "delivery remains reachable after a detour and recovery");
}

{
  const motor = createMotor(data, find("Pohjoisesplanadi 11-13"));
  drive(motor, 600, { gas: true });
  assert.equal(motor.state.finished, "won", "manual driving delivers without steering assistance");
  assert.equal(motor.state.stars, 3, "a fast manual delivery earns the third star");
}

{
  const motor = createMotor(data, mission);
  motor.step(motor.state.timeLeft + 1);
  assert.equal(motor.state.finished, "lost");
  assert.equal(motor.state.timeLeft, 0);
  const expired = structuredClone(motor.state);
  motor.recover();
  motor.step(1, assisted);
  assert.deepEqual(motor.state, expired);
}

for (const address of data.addresses) {
  const motor = createMotor(data, address);
  assertRoute(motor.state);
  drive(motor, 2600, assisted);
  const { state } = motor;
  assert.equal(state.finished, "won", address.label);
  assert.ok(distance(state.position, state.goal) <= 6, address.label);
  assert.equal(state.remaining, 0);
  assert.ok(state.timeLeft > 0 && state.travelled > 0, address.label);
  assert.ok(state.stars >= 1 && state.stars <= 2 && state.score <= 1000, address.label);
  assertRoute(state);
}

console.log("Verified manual driving, recovery, timing and delivery to", data.addresses.length, "addresses.");
