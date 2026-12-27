import * as THREE from 'three';

const PALETTE = {
  sky: 0x14182b, ground: 0x222944, park: 0x233d49,
  curb: 0x5d6688, asphalt: 0x262b46, centerline: 0x66617b,
  mint: 0x77f8e0, coral: 0xff6a86, amber: 0xffd456,
};
const ELEVATION = Math.PI * 0.315;
const PITCH_SCALE = Math.sin(ELEVATION);
const EMPTY = [];

export { pointHash, outline, quad, batch, geometry, fillPolygon, ribbon, pointInPolygon };

function pointHash(x, z, seed = 0) {
  const number = Math.sin(x * 12.9898 + z * 78.233 + seed * 31.441) * 43758.5453;
  return number - Math.floor(number);
}

function samePoint(first, second) {
  return first[0] === second[0] && first[1] === second[1];
}

function distinctPoints(points) {
  return points.filter((point, index) => !index || !samePoint(point, points[index - 1]));
}

function outline(points) {
  const ring = distinctPoints(points);
  if (ring.length > 1 && samePoint(ring[0], ring.at(-1))) ring.pop();
  return ring;
}

function triangle(batch, a, b, c, color) {
  batch.xyz.push(...a, ...b, ...c);
  if (color) batch.rgb.push(color.r, color.g, color.b, color.r, color.g, color.b, color.r, color.g, color.b);
}

function quad(batch, a, b, c, d, color) {
  triangle(batch, a, b, c, color);
  triangle(batch, a, c, d, color);
}

function batch() {
  return { xyz: [], rgb: [] };
}

function geometry(vertices) {
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.Float32BufferAttribute(vertices.xyz, 3));
  if (vertices.rgb.length) mesh.setAttribute('color', new THREE.Float32BufferAttribute(vertices.rgb, 3));
  return mesh;
}

function addMesh(parent, vertices, color, options = {}, order = 0) {
  const material = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, vertexColors: !!vertices.rgb.length, ...options });
  const mesh = new THREE.Mesh(geometry(vertices), material);
  mesh.renderOrder = order;
  parent.add(mesh);
  return mesh;
}

function fillPolygon(destination, ring, height, color) {
  if (ring.length < 3) return;
  const vectors = ring.map(([x, z]) => new THREE.Vector2(x, z));
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(vectors, [])) {
    const vertex = (index) => [ring[index][0], height, ring[index][1]];
    triangle(destination, vertex(a), vertex(b), vertex(c), color);
  }
}

function perpendicular(from, to) {
  const dx = to[0] - from[0];
  const dz = to[1] - from[1];
  const length = Math.hypot(dx, dz) || 1;
  return [-dz / length, dx / length];
}

function ribbon(destination, rawPoints, width, height, color) {
  const points = distinctPoints(rawPoints);
  if (points.length < 2) return;
  const sides = points.slice(1).map((point, index) => perpendicular(points[index], point));
  const edges = points.map(([x, z], index) => {
    const before = sides[Math.max(0, index - 1)];
    const after = sides[Math.min(index, sides.length - 1)];
    const denominator = 1 + before[0] * after[0] + before[1] * after[1];
    const miter = width / (2 * Math.max(0.55, denominator));
    const dx = (before[0] + after[0]) * miter;
    const dz = (before[1] + after[1]) * miter;
    return [[x + dx, height, z + dz], [x - dx, height, z - dz]];
  });
  for (let index = 1; index < edges.length; index += 1) {
    quad(destination, edges[index - 1][0], edges[index - 1][1], edges[index][1], edges[index][0], color);
  }
}

function dashedRibbon(destination, points, width, height, dashLength, step) {
  let traveled = 0;
  let nextDash = step * 0.4;
  for (let index = 1; index < points.length; index += 1) {
    const [x, z] = points[index - 1];
    const [toX, toZ] = points[index];
    const length = Math.hypot(toX - x, toZ - z);
    if (!length) continue;
    const along = (meters) => [x + (toX - x) * meters / length, z + (toZ - z) * meters / length];
    while (nextDash < traveled + length) {
      ribbon(destination, [along(nextDash - traveled), along(Math.min(length, nextDash - traveled + dashLength))], width, height);
      nextDash += step;
    }
    traveled += length;
  }
}

function roadStyle(road) {
  const kind = road.highway || road.kind || road.class || road.type;
  if (['motorway', 'trunk', 'primary'].includes(kind)) return 12;
  if (['secondary', 'tertiary'].includes(kind)) return 9;
  if (['footway', 'path', 'cycleway', 'pedestrian', 'steps'].includes(kind)) return 3.2;
  return road.name ? 6.7 : 4.5;
}

function keyStreetLabels(roads) {
  const locations = new Map();
  for (const road of roads) {
    if (!road.name) continue;
    let length = 0;
    let longest = 0;
    let anchor;
    for (let index = 1; index < road.points.length; index += 1) {
      const [x, z] = road.points[index - 1];
      const [toX, toZ] = road.points[index];
      const segment = Math.hypot(toX - x, toZ - z);
      length += segment;
      if (segment > longest) {
        longest = segment;
        anchor = [(x + toX) / 2, (z + toZ) / 2];
      }
    }
    if (!anchor) continue;
    const previous = locations.get(road.name);
    if (!previous) locations.set(road.name, { name: road.name, anchor, length, longest });
    else {
      previous.length += length;
      if (longest > previous.longest) Object.assign(previous, { longest, anchor });
    }
  }
  return [...locations.values()].filter((street) => street.length >= 30).sort((a, b) => b.length - a.length);
}

function drawRoads(scene, roads) {
  const curbs = batch();
  const asphalt = batch();
  const lanes = batch();
  for (const road of roads) {
    const width = roadStyle(road);
    ribbon(curbs, road.points, width + 1.5, 0.09);
    ribbon(asphalt, road.points, width, 0.14);
    if (width >= 9) dashedRibbon(lanes, road.points, 0.24, 0.19, 3.5, 13);
  }
  addMesh(scene, curbs, PALETTE.curb);
  addMesh(scene, asphalt, PALETTE.asphalt);
  addMesh(scene, lanes, PALETTE.centerline);
}

function pointInPolygon(x, z, ring) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [aX, aZ] = ring[index];
    const [bX, bZ] = ring[previous];
    if ((aZ > z) !== (bZ > z) && x < (bX - aX) * (z - aZ) / (bZ - aZ) + aX) inside = !inside;
  }
  return inside;
}

function drawParks(scene, parks) {
  const lawn = batch();
  const treeShadows = batch();
  const trees = [];
  for (const polygon of parks) {
    const ring = outline(polygon.points || polygon);
    if (ring.length < 3) continue;
    fillPolygon(lawn, ring, 0.06);
    const bounds = new THREE.Box2();
    for (const [x, z] of ring) bounds.expandByPoint(new THREE.Vector2(x, z));
    for (let x = bounds.min.x + 5; x < bounds.max.x; x += 11) {
      for (let z = bounds.min.y + 5; z < bounds.max.y && trees.length < 900; z += 12) {
        const treeX = x + pointHash(x, z) * 6;
        const treeZ = z + pointHash(x, z, 2) * 6;
        if (pointInPolygon(treeX, treeZ, ring)) trees.push([treeX, treeZ]);
      }
    }
  }
  addMesh(scene, lawn, PALETTE.park);
  if (!trees.length) return;
  const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), trees.length);
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.34, 0.48, 1, 5), new THREE.MeshBasicMaterial({ color: 0x3f455d }), trees.length);
  const transform = new THREE.Object3D();
  trees.forEach(([x, z], index) => {
    const scale = 2.6 + pointHash(x, z, 4) * 2.3;
    transform.position.set(x, scale * 1.35, z);
    transform.scale.set(scale, scale * 1.1, scale);
    transform.rotation.y = index * 0.65;
    transform.updateMatrix();
    crowns.setMatrixAt(index, transform.matrix);
    crowns.setColorAt(index, new THREE.Color(pointHash(x, z) < 0.6 ? 0x3f806f : 0x4e8078));
    transform.position.y = scale * 0.45;
    transform.scale.set(1, scale * 0.9, 1);
    transform.updateMatrix();
    trunks.setMatrixAt(index, transform.matrix);
    const shadow = [[x - scale, z], [x, z - scale], [x + scale * 1.7, z - scale * 0.4], [x + scale, z + scale * 0.55]];
    fillPolygon(treeShadows, shadow, 0.07);
  });
  addMesh(scene, treeShadows, 0x20323f);
  scene.add(trunks, crowns);
}

const ROOFS = [0x667298, 0x766c91, 0x747f9b, 0x596185, 0x637b98];
const WALLS = [0x414d74, 0x574c74, 0x4c597a, 0x3d4768, 0x455b7c];
const WINDOW_LIGHTS = [0xffba70, 0xffdfa1, 0xb9cdea, 0x929eca];

function roofBox(mesh, footprint, base, height, paint) {
  fillPolygon(mesh, footprint, base + height, paint);
  footprint.forEach(([x, z], index) => {
    const [nextX, nextZ] = footprint[(index + 1) % footprint.length];
    const shade = index % 2 ? 0.66 : 0.81;
    quad(mesh, [x, base, z], [nextX, base, nextZ], [nextX, base + height, nextZ], [x, base + height, z], paint.clone().multiplyScalar(shade));
  });
}

function drawBuildings(scene, buildings) {
  const solid = batch();
  const windows = batch();
  const outlines = batch();
  const shadow = batch();
  const inset = new THREE.Color(0x282e4c);
  const edge = new THREE.Color(0x8895b6);
  const shadowColor = new THREE.Color(0x1c2239);
  const windowLights = WINDOW_LIGHTS.map((color) => new THREE.Color(color));
  for (const building of buildings) {
    const points = outline(building.points);
    if (points.length < 3) continue;
    const [sourceX, sourceZ] = points[0];
    const level = Math.floor(pointHash(sourceX, sourceZ) * ROOFS.length);
    const height = THREE.MathUtils.clamp(Number(building.height) || 15, 3, 104);
    const roof = new THREE.Color(ROOFS[level]);
    fillPolygon(solid, points, height, roof);
    fillPolygon(shadow, points.map(([x, z]) => [x + height * 0.27, z - height * 0.2]), 0.03, shadowColor);
    const area = THREE.ShapeUtils.area(points.map(([x, z]) => new THREE.Vector2(x, z)));
    const winding = Math.sign(area) || 1;
    for (let index = 0; index < points.length; index += 1) {
      const [x, z] = points[index];
      const next = points[(index + 1) % points.length];
      const dx = next[0] - x;
      const dz = next[1] - z;
      const length = Math.hypot(dx, dz);
      if (length < 0.1) continue;
      const nx = winding * dz / length;
      const nz = -winding * dx / length;
      const shade = 0.93 + 0.22 * (-nx - nz * 0.55);
      const wall = new THREE.Color(WALLS[level]).multiplyScalar(shade);
      const wallPoint = (meters, y, offset = 0) => [x + dx * meters / length + nx * offset, y, z + dz * meters / length + nz * offset];
      quad(solid, wallPoint(0, 0), wallPoint(length, 0), wallPoint(length, height), wallPoint(0, height), wall);
      quad(outlines, wallPoint(0, height - 0.34, 0.07), wallPoint(length, height - 0.34, 0.07), wallPoint(length, height, 0.07), wallPoint(0, height, 0.07), edge.clone().multiplyScalar(shade));
      if (length < 3.2 || height < 5) continue;
      const columns = Math.min(20, Math.floor(length / 3.6));
      const rows = Math.min(15, Math.floor((height - 1.1) / 3.45));
      for (let row = 0; row < rows; row += 1) {
        const y = 2.05 + row * 3.45;
        for (let column = 0; column < columns; column += 1) {
          const random = pointHash(x + column * 5, z + row * 11, index);
          if (random < 0.21) continue;
          const center = length * (column + 0.5) / columns;
          const half = level === 1 ? 0.82 : 0.64;
          const color = random < 0.63 ? inset : windowLights[Math.floor(random * 31) % windowLights.length];
          quad(windows, wallPoint(center - half, y, 0.08), wallPoint(center + half, y, 0.08), wallPoint(center + half, y + 1.23, 0.08), wallPoint(center - half, y + 1.23, 0.08), color);
        }
      }
    }
    const center = points.reduce(([x, z], point) => [x + point[0] / points.length, z + point[1] / points.length], [0, 0]);
    const [cx, cz] = center;
    const variation = pointHash(sourceX, sourceZ, 12);
    const halfWidth = 1.4 + variation * 2.5;
    const halfLength = 1.8 + (1 - variation) * 3.5;
    const rooftop = [[cx - halfWidth, cz - halfLength], [cx + halfWidth, cz - halfLength], [cx + halfWidth, cz + halfLength], [cx - halfWidth, cz + halfLength]];
    if (Math.abs(area) < 75 || !rooftop.every(([x, z]) => pointInPolygon(x, z, points))) continue;
    const utilityHeight = 0.7 + variation * 1.65;
    roofBox(solid, rooftop, height, utilityHeight, roof.clone().multiplyScalar(1.31));
    if (variation > 0.48) {
      const cap = [[cx - 1.05, cz - 0.85], [cx + 1.05, cz - 0.85], [cx + 1.05, cz + 0.85], [cx - 1.05, cz + 0.85]];
      roofBox(solid, cap, height + utilityHeight, 0.9, new THREE.Color(0x9ca7c1));
    }
  }
  addMesh(scene, shadow, 0xffffff);
  addMesh(scene, solid, 0xffffff);
  addMesh(scene, outlines, 0xffffff);
  return addMesh(scene, windows, 0xffffff);
}

function overlayGeometry(scene, color, order, opacity = 1) {
  return addMesh(scene, batch(), color, { depthTest: false, depthWrite: false, transparent: true, opacity }, order);
}

function setRibbon(mesh, vertices) {
  mesh.geometry.dispose();
  mesh.geometry = geometry(vertices);
}

function markerMesh(geometry, color, order, opacity = 1) {
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = order;
  return mesh;
}

function markerRing(inner, outer, color, order, opacity) {
  const ring = markerMesh(new THREE.RingGeometry(inner, outer, 44), color, order, opacity);
  ring.rotation.x = -Math.PI / 2;
  return ring;
}

function vehicle(scene) {
  const car = new THREE.Group();
  const baseRing = markerRing(7.8, 8.6, PALETTE.mint, 20, 0.88);
  const haze = markerRing(6.7, 10.1, PALETTE.mint, 19, 0.15);
  const body = markerMesh(new THREE.BoxGeometry(4.3, 1.8, 8.6), PALETTE.amber, 23);
  body.position.y = 1.7;
  const top = markerMesh(new THREE.BoxGeometry(3.55, 1.4, 4.5), 0x30374f, 24);
  top.position.set(0, 3.1, 0.42);
  const topPaint = markerMesh(new THREE.BoxGeometry(3.65, 0.32, 2.45), 0xffe994, 25);
  topPaint.position.set(0, 3.86, 0.6);
  const stripe = markerMesh(new THREE.BoxGeometry(4.46, 0.65, 8.7), 0x97633b, 22);
  stripe.position.y = 0.98;
  const shadow = markerMesh(new THREE.CircleGeometry(7.7, 36), 0x112131, 20, 0.84);
  shadow.rotation.x = -Math.PI / 2;
  const lights = batch();
  for (const x of [-1.34, 1.34]) {
    quad(lights, [x - 0.55, 1.2, -4.34], [x + 0.55, 1.2, -4.34], [x + 0.55, 2.23, -4.34], [x - 0.55, 2.23, -4.34], new THREE.Color(0xfff0b5));
    quad(lights, [x - 0.5, 1.2, 4.34], [x + 0.5, 1.2, 4.34], [x + 0.5, 2.06, 4.34], [x - 0.5, 2.06, 4.34], new THREE.Color(0xff7c73));
  }
  addMesh(car, lights, 0xffffff, { depthTest: false, depthWrite: false, transparent: true }, 26);
  car.add(haze, shadow, baseRing, stripe, body, top, topPaint);
  scene.add(car);
  return car;
}

function makeElement(tag, styles, parent) {
  const element = document.createElement(tag);
  Object.assign(element.style, styles);
  parent.append(element);
  return element;
}

function makeMarkerOverlay(parent, text, styles = {}, tag = 'span') {
  const element = makeElement(tag, {
    position: 'absolute', top: '0', left: '0', transform: 'translate(-50%, -50%)',
    font: '700 11px/1 ui-monospace, monospace', color: '#edfaff',
    whiteSpace: 'nowrap', userSelect: 'none', ...styles,
  }, parent);
  element.textContent = text;
  return element;
}

function relocate(element, point, offsetX = 0, offsetY = 0) {
  element.style.left = `${Math.round(point.x + offsetX)}px`;
  element.style.top = `${Math.round(point.y + offsetY)}px`;
}

function choiceKey(choice) {
  return `${choice.point[0]},${choice.point[1]},${choice.name || ''}:${pathKey(choice.path)}`;
}

function pathKey(path = EMPTY) {
  return path.length ? `${path.length}:${path[0].join(',')}:${path.at(-1).join(',')}` : '';
}

function disposeNode(node) {
  node.traverse((child) => {
    child.geometry?.dispose();
    child.material?.dispose();
    if (child.isInstancedMesh) child.dispose();
  });
}

export function createView(container, data, onChoice) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(PALETTE.sky);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 4200);
  const canvas = makeElement('canvas', {
    display: 'block', position: 'absolute', inset: '0', width: '100%', height: '100%',
    background: '#14182b', touchAction: 'none', cursor: 'grab',
  }, container);
  canvas.setAttribute('aria-hidden', 'true');
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
  } catch (error) {
    canvas.remove();
    throw error;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
  const ui = makeElement('div', { position: 'absolute', inset: '0', overflow: 'hidden', pointerEvents: 'none' }, container);
  const style = document.createElement('style');
  style.textContent = `
    @keyframes helsinki-beacon { 0%, 100% { opacity: .63; } 50% { opacity: 1; } }
    .helsinki-drop-label { animation: helsinki-beacon 2.7s ease-in-out infinite; }
    .helsinki-choice-marker:is(:focus-visible, :hover) { background: #fff0a5 !important; color: #141931 !important; outline: 2px solid #fff4bf; }
    @media (prefers-reduced-motion: reduce) { .helsinki-drop-label { animation: none; } }
  `;
  ui.append(style);

  const bounds = new THREE.Box2();
  for (const { points } of [...data.roads, ...data.buildings]) {
    for (const [x, z] of points) bounds.expandByPoint(new THREE.Vector2(x, z));
  }
  for (const park of data.parks || EMPTY) {
    for (const [x, z] of park.points || park) bounds.expandByPoint(new THREE.Vector2(x, z));
  }
  if (bounds.isEmpty()) bounds.set(new THREE.Vector2(-400, -400), new THREE.Vector2(400, 400));
  const cityCenter = bounds.getCenter(new THREE.Vector2());
  const citySize = bounds.getSize(new THREE.Vector2());
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(citySize.x + 86, citySize.y + 86), new THREE.MeshBasicMaterial({ color: PALETTE.ground }));
  ground.position.set(cityCenter.x, -0.02, cityCenter.y);
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground, new THREE.HemisphereLight(0xc3ebff, 0x3c4867, 1.62));
  drawParks(scene, data.parks || EMPTY);
  drawRoads(scene, data.roads);
  const windows = drawBuildings(scene, data.buildings);

  const trailShadow = overlayGeometry(scene, 0x163f54, 2, 0.75);
  const trail = overlayGeometry(scene, PALETTE.mint, 3, 0.69);
  const suggestionShadow = overlayGeometry(scene, 0x102e45, 4, 0.82);
  const suggestion = overlayGeometry(scene, PALETTE.mint, 5, 0.94);
  const branches = overlayGeometry(scene, PALETTE.amber, 6, 0.55);
  const drop = new THREE.Group();
  const outerBeacon = markerRing(13.1, 14.2, PALETTE.coral, 8, 0.63);
  const innerBeacon = markerRing(8.7, 10, PALETTE.coral, 9, 0.96);
  const landingDisc = markerMesh(new THREE.CircleGeometry(8.7, 32), PALETTE.coral, 7, 0.24);
  landingDisc.rotation.x = -Math.PI / 2;
  const dropStem = markerMesh(new THREE.CylinderGeometry(0.65, 0.65, 15, 8), PALETTE.coral, 10, 0.9);
  dropStem.position.y = 7.5;
  const dropPin = markerMesh(new THREE.OctahedronGeometry(4.9), 0xff9aab, 11);
  dropPin.position.y = 17;
  drop.add(outerBeacon, innerBeacon, landingDisc, dropStem, dropPin);
  scene.add(drop);
  const car = vehicle(scene);
  let choiceMarkers = [];
  const streetLabels = keyStreetLabels(data.roads).slice(0, 80).map(({ name, anchor }) => {
    const node = makeMarkerOverlay(ui, name, {
      fontSize: '9px', letterSpacing: '.08em', textTransform: 'uppercase', fontWeight: '700',
      padding: '4px 5px', borderRadius: '3px', color: '#c0cae0', background: 'rgba(25,31,53,.86)',
    });
    node.setAttribute('aria-hidden', 'true');
    return { node, anchor, labelWidth: name.length * 6 + 12 };
  });
  const dropLabel = makeMarkerOverlay(ui, 'DROP', {
    padding: '5px 7px', borderRadius: '4px', border: '1px solid #f47e99', color: '#ffc0cd',
    background: '#392236', textShadow: '0 1px 5px #f86a85', letterSpacing: '.12em',
  });
  dropLabel.className = 'helsinki-drop-label';

  const aim = cityCenter.clone();
  const projection = new THREE.Vector3();
  let metersAcross = Math.max(270, citySize.x * 0.6);
  let width = 1;
  let height = 1;
  let state;
  let frame = 0;
  let disposed = false;
  let lastTrail;
  let lastSuggestion;
  let lastChoices;
  let markerScale = 1;
  let fitOnResize = true;
  const pointers = new Map();

  function project([x, z], elevation = 0) {
    projection.set(x, elevation, z).project(camera);
    return { x: (projection.x + 1) * width * 0.5, y: (1 - projection.y) * height * 0.5 };
  }

  function aimCamera() {
    const halfWidth = metersAcross / 2;
    const halfHeight = halfWidth * height / width;
    camera.left = -halfWidth;
    camera.right = halfWidth;
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.position.set(aim.x, PITCH_SCALE * 1250, aim.y + Math.cos(ELEVATION) * 1250);
    camera.lookAt(aim.x, 0, aim.y);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  function showLabels() {
    if (!state) return;
    const dropScreen = project(state.destination, 17 * markerScale);
    const labelWidth = dropLabel.offsetWidth;
    const side = dropScreen.x + labelWidth + 18 > width ? -1 : 1;
    const offset = side * (labelWidth / 2 + 12);
    relocate(dropLabel, dropScreen, offset, -5);
    const reserved = [{ x: dropScreen.x + offset, y: dropScreen.y, width: labelWidth, height: 24 }];
    for (const { element, point } of choiceMarkers) {
      const pixel = project(point);
      relocate(element, pixel);
      reserved.push({ ...pixel, width: 48, height: 36 });
    }
    reserved.push({ ...project(state.position), width: 58, height: 38 });
    let visible = 0;
    const limit = width < 600 ? 6 : 12;
    for (const { node, anchor, labelWidth } of streetLabels) {
      const pixel = project(anchor);
      const nearLabel = reserved.some((box) => Math.abs(box.x - pixel.x) < (box.width + labelWidth) * 0.5 + 13 && Math.abs(box.y - pixel.y) < (box.height + 16) * 0.5 + 13);
      const outside = pixel.x < labelWidth * 0.5 + 15 || pixel.x > width - labelWidth * 0.5 - 15 || pixel.y < 24 || pixel.y > height - 23;
      node.hidden = outside || nearLabel || visible >= limit;
      if (node.hidden) continue;
      relocate(node, pixel);
      reserved.push({ ...pixel, width: labelWidth, height: 16 });
      visible += 1;
    }
  }

  function render() {
    frame = 0;
    if (disposed) return;
    aimCamera();
    markerScale = Math.max(1.05, 0.76 * metersAcross / width);
    car.scale.setScalar(markerScale * 1.38);
    drop.scale.setScalar(markerScale);
    choiceMarkers.forEach(({ ring }) => ring.scale.setScalar(markerScale));
    windows.visible = metersAcross / width < 3.8;
    renderer.render(scene, camera);
    showLabels();
  }

  function requestRender() {
    if (!frame && !disposed) frame = requestAnimationFrame(render);
  }

  function recenter() {
    if (!state) return;
    fitOnResize = true;
    const frameBounds = new THREE.Box2();
    const points = [state.position, state.destination, ...state.trail, ...state.suggestion, ...state.choices.map(({ point }) => point)];
    for (const [x, z] of points) frameBounds.expandByPoint(new THREE.Vector2(x, z));
    frameBounds.getCenter(aim);
    const size = frameBounds.getSize(new THREE.Vector2());
    const aspect = width / height;
    metersAcross = Math.max(235, size.x + 122, (size.y * PITCH_SCALE + 126) * aspect);
    requestRender();
  }

  function resize() {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height, false);
    if (fitOnResize) recenter();
    requestRender();
  }

  function setChoices(choices) {
    for (const { element, ring } of choiceMarkers) {
      element.remove();
      scene.remove(ring);
      disposeNode(ring);
    }
    const optionPaths = batch();
    choiceMarkers = choices.map(({ point, path, name }, index) => {
      if (path) dashedRibbon(optionPaths, path, 1.4, 0.21, 3.9, 8.7);
      const ring = markerRing(6.25, 7.15, PALETTE.amber, 12, 0.8);
      ring.position.set(point[0], 0.35, point[1]);
      scene.add(ring);
      const element = makeMarkerOverlay(ui, String(index + 1), {
        display: 'grid', placeItems: 'center', width: '30px', height: '30px', padding: '0',
        border: '1px solid #ffe492', borderRadius: '50%', color: '#ffe492', background: '#292338',
        boxShadow: '0 0 0 3px #241c329e, 0 0 14px #ffd4567a', font: '800 13px/1 ui-monospace, monospace',
        pointerEvents: 'auto', cursor: 'pointer', touchAction: 'manipulation',
      }, 'button');
      element.className = 'helsinki-choice-marker';
      element.type = 'button';
      element.setAttribute('aria-label', name ? `Option ${index + 1}, ${name}` : `Option ${index + 1}`);
      element.addEventListener('click', () => onChoice(index));
      return { element, point, ring };
    });
    setRibbon(branches, optionPaths);
  }

  function update(next) {
    const previous = state;
    state = { trail: EMPTY, choices: EMPTY, suggestion: EMPTY, ...next };
    car.position.set(state.position[0], 0.22, state.position[1]);
    car.rotation.y = -state.heading;
    drop.position.set(state.destination[0], 0.27, state.destination[1]);
    if (previous?.address !== state.address) dropLabel.textContent = state.address || 'DROP';
    const trailKey = pathKey(state.trail);
    if (trailKey !== lastTrail) {
      lastTrail = trailKey;
      const shadow = batch();
      const fill = batch();
      ribbon(shadow, state.trail, 4.3, 0.31);
      ribbon(fill, state.trail, 2.3, 0.32);
      setRibbon(trailShadow, shadow);
      setRibbon(trail, fill);
    }
    const suggestionKey = pathKey(state.suggestion);
    if (suggestionKey !== lastSuggestion) {
      lastSuggestion = suggestionKey;
      const shadow = batch();
      const fill = batch();
      ribbon(shadow, state.suggestion, 5.2, 0.28);
      dashedRibbon(fill, state.suggestion, 2.85, 0.33, 6.7, 9.8);
      setRibbon(suggestionShadow, shadow);
      setRibbon(suggestion, fill);
    }
    const choicesKey = state.choices.map(choiceKey).join('|');
    if (choicesKey !== lastChoices) {
      lastChoices = choicesKey;
      setChoices(state.choices);
    }
    if (!previous || !samePoint(previous.destination, state.destination)) recenter();
    else if (state.moving && !pointers.size) {
      const pixel = project(state.position);
      const targetX = THREE.MathUtils.clamp(pixel.x, width * 0.19, width * 0.81);
      const targetY = THREE.MathUtils.clamp(pixel.y, height * 0.19, height * 0.81);
      aim.x += (pixel.x - targetX) * metersAcross / width;
      aim.y += (pixel.y - targetY) * metersAcross / (width * PITCH_SCALE);
    }
    requestRender();
  }

  function zoom(factor, clientX, clientY) {
    fitOnResize = false;
    const rect = canvas.getBoundingClientRect();
    const old = metersAcross;
    const ceiling = Math.max(900, citySize.x * 1.3, citySize.y * 1.3 * width / height);
    metersAcross = THREE.MathUtils.clamp(old * factor, 168, ceiling);
    const offsetX = clientX - rect.left - width / 2;
    const offsetY = clientY - rect.top - height / 2;
    aim.x += offsetX * (old - metersAcross) / width;
    aim.y += offsetY * (old - metersAcross) / (width * PITCH_SCALE);
    requestRender();
  }

  function pointerDown(event) {
    if (event.button !== 0 || pointers.size >= 2) return;
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = 'grabbing';
  }

  function pointerMove(event) {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    fitOnResize = false;
    const next = [event.clientX, event.clientY];
    pointers.set(event.pointerId, next);
    const scale = metersAcross / width;
    if (pointers.size === 2) {
      const [other] = [...pointers.entries()].filter(([id]) => id !== event.pointerId).map(([, point]) => point);
      const lastDistance = Math.hypot(previous[0] - other[0], previous[1] - other[1]);
      const currentDistance = Math.hypot(next[0] - other[0], next[1] - other[1]);
      if (lastDistance > 0 && currentDistance > 0) zoom(lastDistance / currentDistance, (next[0] + other[0]) / 2, (next[1] + other[1]) / 2);
    }
    aim.x -= (next[0] - previous[0]) * scale / pointers.size;
    aim.y -= (next[1] - previous[1]) * scale / (pointers.size * PITCH_SCALE);
    requestRender();
  }

  function pointerUp(event) {
    pointers.delete(event.pointerId);
    if (!pointers.size) canvas.style.cursor = 'grab';
  }

  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerup', pointerUp);
  canvas.addEventListener('pointercancel', pointerUp);
  canvas.addEventListener('lostpointercapture', pointerUp);
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const units = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
    zoom(Math.exp(event.deltaY * units * 0.0014), event.clientX, event.clientY);
  }, { passive: false });
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);
  resize();

  return {
    update,
    recenter,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      disposeNode(scene);
      renderer.dispose();
      canvas.remove();
      ui.remove();
    },
  };
}
