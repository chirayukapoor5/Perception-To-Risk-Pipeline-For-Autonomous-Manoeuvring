// Time the complete destination change (street split + all shortest paths).
// Run in a fresh Node process with the same district and computer for comparisons.
import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import { cpus } from "node:os";
import { network } from "../docs/game/helsinki/network.js";
import assert from "node:assert/strict";

const directory = new URL("../docs/game/helsinki/", import.meta.url);
const data = JSON.parse(await readFile(new URL("district.json", directory), "utf8"));
const candidates = [{ name: "current", build: network, times: [] }];
if (process.argv[2]) {
  const prior = await import(pathToFileURL(process.argv[2]));
  candidates.push({name: "baseline", build: prior.network, times: []});
  for (const address of data.addresses) {
    const current = network(data, address);
    const previous = prior.network(data, address);
    assert.deepEqual(current.costs, previous.costs, address.label);
    assert.deepEqual(current.guidance(current.start), previous.guidance(previous.start), address.label);
  }
  console.log("Matched every junction distance and depot route against the baseline.");
}

function run(candidate, measured) {
  let total = 0;
  const start = performance.now();
  for (const address of data.addresses) {
    const graph = candidate.build(data, address);
    total += graph.costs.get(graph.start);
  }
  const elapsed = performance.now() - start;
  assert.ok(Number.isFinite(total) && total > 0);
  if (measured) candidate.times.push(elapsed);
}

for (const candidate of candidates) run(candidate, false);
for (let round = 0; round < 7; round++) {
  for (const candidate of candidates) run(candidate, true);
  candidates.reverse();
}
console.log(process.version, cpus()[0].model, data.addresses.length, "destinations per pass");
for (const {name, times} of candidates) {
  times.sort((a,b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  console.log(name, "median pass", median.toFixed(1), "ms,",
    (median / data.addresses.length).toFixed(3), "ms per destination");
}
