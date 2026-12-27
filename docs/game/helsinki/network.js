export const distance = (a,b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function length(points) {
  let total = 0;
  for (let i=1; i<points.length; i++) total += distance(points[i-1], points[i]);
  return total;
}

export function interpolate(a, b, fraction) {
  return a.map((v, i) => v + (b[i] - v) * fraction);
}

// Insert a terminal at the nearest point of the addressed street. Keep its curved
// geometry for both the delivery animation and the distance charged to the player.
export function network(data, address) {
  const edges = new Map();
  const nodes = new Map();
  const end = -1;
  function connect(a, b, name, path) {
    const metres = length(path);
    for (const [from, to, points] of [[a,b,path], [b,a,path.slice().reverse()]]) {
      if (!edges.has(from)) edges.set(from, []);
      nodes.set(from, points[0]);
      edges.get(from).push({to, path:points, name, metres, point:points.at(-1)});
    }
  }
  data.roads.forEach(({a,b,name,points}, i) => {
    if (i !== address.road) {
      connect(a,b,name,points);
      return;
    }
    const k = address.segment;
    const stop = interpolate(points[k], points[k+1], address.fraction);
    connect(a,end,name,[...points.slice(0,k+1),stop]);
    connect(end,b,name,[stop,...points.slice(k+1)]);
  });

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
