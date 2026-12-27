// Recompute the published curb points with the compiled C++ matcher. Compare
// positions, since two adjacent segments can share the closest endpoint.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { distance, interpolate } from "../docs/game/helsinki/network.js";

const {roads, addresses} = JSON.parse(await readFile(
  new URL("../docs/game/helsinki/district.json",import.meta.url), "utf8"));
const streets = new Map(roads.map((road,i) => [road.name,i]));
const segments = [];
roads.forEach(({name,points}, id) => {
  for (let i=1; i<points.length; i++) {
    segments.push([streets.get(name),id,i-1,...points[i-1],...points[i]]);
  }
});

const queries = addresses.map(address => [streets.get(roads[address.road].name),...address.point]);
const rows = [[segments.length,queries.length],...segments,...queries];
const result = spawnSync(process.argv[2], [], {
  input: rows.map(row => row.join(" ")).join("\n") + "\n",
  encoding: "utf8",
});
if (result.error) throw result.error;
assert.equal(result.status,0,result.stderr);
const output = result.stdout.trim().split(/\r?\n/);
assert.equal(output.length,addresses.length);

function project(road, segment, fraction) {
  const points = roads[road].points;
  return interpolate(points[segment],points[segment+1],fraction);
}

addresses.forEach(({label,road,segment,fraction,point},index) => {
  const [id,k,t,metres] = output[index].split(/\s+/).map(Number);
  assert.ok(t >= 0 && t <= 1, label);
  assert.equal(roads[id].name,roads[road].name,label);
  const position = project(id,k,t);
  assert.ok(distance(position,project(road,segment,fraction)) < 0.001,label);
  assert.ok(Math.abs(distance(position,point) - metres) < 0.001,label);
});
console.log("Reproduced",addresses.length,"published street projections within 1 mm.");
