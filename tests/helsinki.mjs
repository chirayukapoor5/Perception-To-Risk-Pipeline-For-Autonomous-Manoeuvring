import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { network, distance, length } from "../docs/game/helsinki/network.js";

const data = JSON.parse(await readFile(new URL("../docs/game/helsinki/district.json",import.meta.url)));
assert.ok(data.addresses.length > 0);
for (const address of data.addresses) {
  const graph = network(data,address);
  const road = data.roads[address.road];
  assert.ok(address.label.startsWith(road.name + " "));
  assert.ok(graph.costs.size === graph.nodes.size, address.label + " disconnected");
  assert.ok(distance(address.point,graph.nodes.get(graph.end)) <= 55.01);
  const route = graph.guidance(graph.start);
  assert.ok(graph.costs.get(graph.start) > 0);
  assert.ok(Math.abs(length(route) - graph.costs.get(graph.start)) < 0.001);
  assert.deepEqual(route.at(-1),graph.nodes.get(graph.end));
  for (const [id,edges] of graph.edges) {
    for (const edge of edges) {
      assert.ok(graph.costs.get(id) <= edge.metres + graph.costs.get(edge.to) + 1e-6);
    }
  }
}
console.log("Verified street matching, connectivity and shortest routes for", data.addresses.length, "addresses.");
