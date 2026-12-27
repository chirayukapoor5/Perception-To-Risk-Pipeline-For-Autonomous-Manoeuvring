"""Build the Helsinki arcade district from a BBBike OpenStreetMap PBF extract."""
import argparse
import json
import subprocess
from collections import defaultdict
from pathlib import Path

import osmium

STREETS = {"residential", "tertiary", "secondary", "primary", "unclassified",
           "living_street", "pedestrian"}


def inside(node):
    return node.location.valid() and 60.159 < node.lat < 60.171 and 24.932 < node.lon < 24.957


def project(lat, lon):
    return [round((lon - 24.932) * 55396, 2), round((60.171 - lat) * 111320, 2)]


def height(tags):
    try:
        metres = float(tags.get("height", "").split(" ")[0])
    except ValueError:
        try:
            metres = float(tags.get("building:levels", "5")) * 3.35
        except ValueError:
            metres = 16
    return round(max(3, min(72, metres)), 1)


class District(osmium.SimpleHandler):
    def __init__(self):
        super().__init__()
        self.addresses = {}
        self.buildings = []
        self.parks = []
        self.neighbors = defaultdict(dict)
        self.points = {}

    def record(self, tags, lat, lon):
        street = tags.get("addr:street")
        number = tags.get("addr:housenumber")
        if not street or not number or not number[0].isdigit():
            return
        label = f"{street} {number}"
        self.addresses.setdefault(label, dict(label=label, lat=round(lat, 7), lon=round(lon, 7),
                                              point=project(lat, lon), street=street))

    def node(self, node):
        if "addr:street" in node.tags and inside(node):
            self.record(node.tags, node.lat, node.lon)

    def way(self, way):
        tags = way.tags
        road = tags.get("highway") in STREETS
        if not (tags.get("building") or road or tags.get("leisure") == "park"):
            return
        if not any(map(inside, way.nodes)) or not all(n.location.valid() for n in way.nodes):
            return
        nodes = list(way.nodes)
        if (road and tags.get("name") and tags.get("area") != "yes"
                and tags.get("access") != "private" and not tags.get("tunnel")):
            for a, b in zip(nodes, nodes[1:]):
                if not inside(a) or not inside(b) or a.ref == b.ref:
                    continue
                self.points[a.ref] = project(a.lat, a.lon)
                self.points[b.ref] = project(b.lat, b.lon)
                # The game treats streets as undirected, including pedestrian streets.
                self.neighbors[a.ref][b.ref] = self.neighbors[b.ref][a.ref] = tags["name"]
        if not way.is_closed() or len(nodes) < 4:
            return
        vertices = nodes[:-1]
        outline = [project(n.lat, n.lon) for n in vertices]
        if tags.get("building") and tags["building"] not in {"roof", "bridge", "no"}:
            self.buildings.append(dict(points=outline, height=height(tags)))
            if "addr:street" in tags:
                self.record(tags, sum(n.lat for n in vertices) / len(vertices),
                            sum(n.lon for n in vertices) / len(vertices))
        elif tags.get("leisure") == "park":
            self.parks.append(outline)

    def roads(self):
        # Keep the largest connected component so every delivery is reachable.
        unseen = set(self.neighbors)
        largest = set()
        while unseen:
            pending = [unseen.pop()]
            component = set(pending)
            while pending:
                for neighbor in self.neighbors[pending.pop()]:
                    if neighbor in unseen:
                        unseen.remove(neighbor)
                        component.add(neighbor)
                        pending.append(neighbor)
            if len(component) > len(largest):
                largest = component
        junctions = sorted(n for n in largest if len(self.neighbors[n]) != 2 or
                           len(set(self.neighbors[n].values())) > 1)
        ids = {node: i for i, node in enumerate(junctions)}
        visited = set()
        for start in junctions:
            for current, name in self.neighbors[start].items():
                if (start, current) in visited:
                    continue
                previous = start
                path = [self.points[start], self.points[current]]
                while current not in ids:
                    following = next(n for n in self.neighbors[current] if n != previous)
                    previous, current = current, following
                    path.append(self.points[current])
                visited.add((current, previous))
                if current != start:
                    yield dict(a=ids[start], b=ids[current], name=name, points=path)


def match(executable, roads, addresses):
    names = {road["name"]: i for i, road in enumerate(roads)}
    rows = []
    for road_id, road in enumerate(roads):
        points = road["points"]
        for index, (a, b) in enumerate(zip(points, points[1:])):
            rows.append([names[road["name"]], road_id, index, *a, *b])
    lines = [[len(rows), len(addresses)], *rows]
    lines.extend([names.get(a["street"], -1), *a["point"]] for a in addresses)
    raw = "\n".join(" ".join(map(str, line)) for line in lines) + "\n"
    result = subprocess.run([executable.resolve()], input=raw, text=True, capture_output=True, check=True)
    for address, line in zip(addresses, result.stdout.splitlines(), strict=True):
        road, segment, fraction, distance = line.split()
        if int(road) >= 0 and float(distance) <= 55:
            yield dict(label=address["label"], lat=address["lat"], lon=address["lon"],
                       point=address["point"], road=int(road), segment=int(segment),
                       fraction=round(float(fraction), 6))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path)
    parser.add_argument("matcher", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    city = District()
    city.apply_file(str(args.pbf), locations=True, idx="sparse_mem_array")
    roads = list(city.roads())
    addresses = sorted(city.addresses.values(), key=lambda item: item["label"])
    data = dict(attribution="© OpenStreetMap contributors, ODbL 1.0", buildings=city.buildings,
                roads=roads, parks=city.parks, addresses=list(match(args.matcher, roads, addresses)))
    print({k: len(v) for k, v in data.items() if isinstance(v, list)})
    args.output.parent.mkdir(exist_ok=True, parents=True)
    args.output.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
