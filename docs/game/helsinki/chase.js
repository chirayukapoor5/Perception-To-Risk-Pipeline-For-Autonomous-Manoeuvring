import * as THREE from 'three';
import { makeSky } from '../city.js';
import { createVehicleMesh } from '../vehicle-meshes.js';
import { createEffects, createWaypointMarker, createCameraRig, createTrafficPool, applyLightingPreset, TIME_MODES, LIGHTING_PRESETS } from '../effects.js';
import { getVehicle } from '../vehicles.js';
import { pointHash, outline, quad, batch, geometry, fillPolygon, ribbon, pointInPolygon } from './view.js';

const CELL = 140;
const ROAD_WIDTH = 11.35;
const MINT = 0x85ffe2;
const SHOP_NAMES = ['KAHVILA', 'KUKKA', 'LEIPOMO', 'KIRJAT', 'BISTRO', 'ATELJEE', 'RAVINTOLA', 'KAUPPA'];
const SHOP_COLORS = ['#ffc078', '#fec8a4', '#98e4d7', '#ffe8a6', '#f4a8a2', '#b6d2fb', '#ffbc99', '#d2e7af'];
const WALLS = [0x625364, 0x71585a, 0x82706b, 0x53566b, 0x766071, 0x535b64, 0x7d685f, 0x6a6073].map(hex => new THREE.Color(hex));
const DARK_GLASS = [0x292843, 0x30374d, 0x393348, 0x324359].map(hex => new THREE.Color(hex));
const LIT_GLASS = [0xe8a261, 0xffc885, 0xd98055, 0xecbb81, 0x91b3c2].map(hex => new THREE.Color(hex));
const black = new THREE.Color(0x282639);
const trim = new THREE.Color(0x97818b);
const shopColor = new THREE.Color(0x805b53);
const reflection = new THREE.Color(0x77534c);
const key = (x, z) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
const clamp = THREE.MathUtils.clamp;
const mix = THREE.MathUtils.lerp;

function flat(color, options = {}) {
  return new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, ...options });
}

function addBatch(scene, data, surface) {
  if (!data.xyz.length) return;
  const shape = geometry(data);
  if (data.uv) shape.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
  const mesh = new THREE.Mesh(shape, surface);
  scene.add(mesh);
  return mesh;
}

function paneSurface() {
  const surface = flat(0xffffff, { vertexColors: true });
  surface.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vPane;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPane = uv;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vPane;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec2 edge = abs(vPane - .5);
        float frame = smoothstep(.405,.445,max(edge.x,edge.y));
        float bars = 1.0 - smoothstep(.015,.028,min(edge.x,abs(vPane.y-.62)));
        float shade = .8 + .24 * vPane.y;
        vec3 panel = mix(diffuseColor.rgb*shade, diffuseColor.rgb*.24 + vec3(.014,.014,.025),bars);
        diffuseColor.rgb = mix(panel, vec3(.16,.122,.125),frame);`);
  };
  return surface;
}

function patchSurface(surface, mode) {
  surface.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSurface;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = (modelMatrix * vec4(position,1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vSurface;
      float grain(vec2 q) { return fract(sin(dot(q,vec2(12.9898,78.233)))*43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 p = ${mode === 'wall' ? 'vec2(vSurface.x + vSurface.z, vSurface.y)' : 'vSurface.xz'};
      float fine = grain(floor(p * 22.0));
      float broad = grain(floor(p * 1.5));
      diffuseColor.rgb *= 0.96 + fine * 0.07 + broad * 0.025;
      ${mode === 'paving' ? 'vec2 tile = abs(fract(p * vec2(.93,1.4) + vec2(floor(p.y * 1.4) * .5,0.)) - .5); diffuseColor.rgb *= 1.0 - smoothstep(.47,.499,max(tile.x,tile.y))*.17;' : ''}
      ${mode === 'wall' ? 'diffuseColor.rgb *= mix(.74, 1.07, smoothstep(0.0,12.0,vSurface.y));' : ''}`);
  };
  surface.customProgramCacheKey = () => mode;
  return surface;
}

function disc(destination, x, z, radius, y, color, sides = 10) {
  const edge = [];
  for (let index = 0; index < sides; index++) {
    const theta = index / sides * Math.PI * 2;
    edge.push([x + Math.cos(theta) * radius, z + Math.sin(theta) * radius]);
  }
  fillPolygon(destination, edge, y, color);
}

function roadDistance(x, z, segments, minimum) {
  const threshold = minimum * minimum;
  return segments.some(({ ax, az, dx, dz, square }) => {
    const ratio = clamp(((x - ax) * dx + (z - az) * dz) / square, 0, 1);
    return (x - ax - dx * ratio) ** 2 + (z - az - dz * ratio) ** 2 < threshold;
  });
}

function forSteps(points, interval, first, callback) {
  let total = 0;
  let next = first;
  for (let index = 1; index < points.length; index++) {
    const [x, z] = points[index - 1];
    const dx = points[index][0] - x;
    const dz = points[index][1] - z;
    const length = Math.hypot(dx, dz);
    if (length < 0.001) continue;
    while (next < total + length) {
      const along = next - total;
      callback(x + dx * along / length, z + dz * along / length, dx / length, dz / length, length - along, next);
      next += interval;
    }
    total += length;
  }
}

function buildStreets(scene, data, blocked) {
  const roads = batch();
  const paving = batch();
  const kerbs = batch();
  const paint = batch();
  const channels = batch();
  const parks = batch();
  const pools = batch();
  const streetNodes = new Map();
  const roadSegments = [];
  const trees = [];
  const lamps = [];
  const marked = new THREE.Color(0xafa4aa);
  const channel = new THREE.Color(0x555163);

  for (const { a, b, points } of data.roads) {
    for (const [index, id] of [[0, a], [points.length - 1, b]]) {
      const old = streetNodes.get(id);
      if (old) old.degree++;
      else streetNodes.set(id, { point: points[index], degree: 1 });
    }
    for (let index = 1; index < points.length; index++) {
      const [ax, az] = points[index - 1];
      const dx = points[index][0] - ax;
      const dz = points[index][1] - az;
      const square = dx * dx + dz * dz;
      if (square > 0) roadSegments.push({ ax, az, dx, dz, square });
    }
  }

  for (const road of data.roads) {
    const { points, name } = road;
    if (points.length < 2) continue;
    const width = ROAD_WIDTH + (/esplanadi|Mannerheimintie|Bulevardi/.test(name) ? 0.65 : 0);
    ribbon(paving, points, width + 5.2, 0.018);
    ribbon(kerbs, points, width + 0.48, 0.034);
    ribbon(roads, points, width, 0.049);
    const start = points[0];
    const end = points.at(-1);
    forSteps(points, 10.1, 5.05, (x, z, ux, uz, left) => {
      if (Math.min(Math.hypot(x - start[0], z - start[1]), Math.hypot(x - end[0], z - end[1])) > 7 && left >= 1.6) {
        ribbon(paint, [[x - ux * 1.52, z - uz * 1.52], [x + ux * 1.52, z + uz * 1.52]], 0.125, 0.059, marked);
      }
    });
    forSteps(points, 12, 8, (x, z, ux, uz, left) => {
      if (left < 2.5) return;
      for (const side of [-1, 1]) {
        const offset = (width / 2 - 0.55) * side;
        const gx = x - uz * offset;
        const gz = z + ux * offset;
        ribbon(channels, [[gx - ux * 0.24, gz - uz * 0.24], [gx + ux * 0.24, gz + uz * 0.24]], 0.26, 0.056, channel);
      }
    });
    forSteps(points, 28.5, 11.1, (x, z, ux, uz, _left, along) => {
      if (Math.hypot(x - end[0], z - end[1]) < 8) return;
      const side = Math.floor(along / 28.5) % 2 === 0 ? 1 : -1;
      const offset = (width / 2 + 1.04) * side;
      const px = x - uz * offset;
      const pz = z + ux * offset;
      if (roadDistance(px, pz, roadSegments, width / 2 + 0.25) || blocked(px, pz)) return;
      lamps.push([px, pz, uz * side, -ux * side]);
      if (pointHash(px, pz, 41) > 0.54) {
        const tx = px + ux * 7 - uz * side * 0.35;
        const tz = pz + uz * 7 + ux * side * 0.35;
        if (!blocked(tx, tz) && !roadDistance(tx, tz, roadSegments, width / 2 + 0.85)) trees.push([tx, tz, 0.73]);
      }
    });
  }

  for (const { point: [x, z], degree } of streetNodes.values()) {
    disc(paving, x, z, ROAD_WIDTH / 2 + 2.59, 0.018);
    disc(kerbs, x, z, ROAD_WIDTH / 2 + 0.23, 0.034);
    disc(roads, x, z, ROAD_WIDTH / 2, 0.049);
    if (degree < 3) continue;
    const adjoining = data.roads.filter(road => road.points[0]?.[0] === x && road.points[0]?.[1] === z || road.points.at(-1)?.[0] === x && road.points.at(-1)?.[1] === z);
    for (const { points } of adjoining) {
      const toward = points[0][0] === x && points[0][1] === z ? points : points.slice().reverse();
      forSteps(toward, 1e5, 6.7, (cx, cz, ux, uz) => {
        for (let stripe = -3; stripe <= 3; stripe++) {
          const px = cx - uz * stripe * 0.92;
          const pz = cz + ux * stripe * 0.92;
          ribbon(paint, [[px - ux * 0.69, pz - uz * 0.69], [px + ux * 0.69, pz + uz * 0.69]], 0.36, 0.062, marked);
        }
      });
    }
  }
  for (const park of data.parks || []) {
    const ring = outline(park.points || park);
    if (ring.length < 3) continue;
    fillPolygon(parks, ring, 0.008, new THREE.Color(0x3c504c).multiplyScalar(0.88 + pointHash(...ring[0]) * 0.3));
    const box = new THREE.Box2().setFromPoints(ring.map(([x, z]) => new THREE.Vector2(x, z)));
    for (let x = box.min.x + 4; x < box.max.x; x += 12) {
      for (let z = box.min.y + 4; z < box.max.y; z += 13) {
        const px = x + pointHash(x, z, 21) * 7;
        const pz = z + pointHash(x, z, 24) * 7;
        if (pointInPolygon(px, pz, ring) && !roadDistance(px, pz, roadSegments, 7.4) && !blocked(px, pz)) trees.push([px, pz, 1]);
      }
    }
  }
  addBatch(scene, parks, patchSurface(flat(0xffffff, { vertexColors: true }), 'asphalt'));
  addBatch(scene, paving, patchSurface(flat(0x736671), 'paving'));
  addBatch(scene, kerbs, flat(0x9b8691));
  addBatch(scene, roads, patchSurface(flat(0x474350), 'asphalt'));
  addBatch(scene, channels, flat(0xffffff, { vertexColors: true }));
  addBatch(scene, paint, flat(0xffffff, { vertexColors: true }));

  const poles = [];
  const arms = [];
  const bulbs = [];
  const shadowTrees = batch();
  const trunks = [];
  const crowns = [];
  for (const [x, z, nx, nz] of lamps) {
    const angle = Math.atan2(nx, nz);
    poles.push([x, 2.83, z, 0.10, 5.62, 0.10, angle]);
    poles.push([x, 0.27, z, 0.22, 0.54, 0.22, angle]);
    arms.push([x + nx * 0.78, 5.6, z + nz * 0.78, 0.10, 0.12, 1.65, angle]);
    arms.push([x + nx * 1.61, 5.54, z + nz * 1.61, 0.45, 0.22, 0.68, angle]);
    bulbs.push([x + nx * 1.61, 5.43, z + nz * 1.61, 0.37, 0.055, 0.5, angle]);
    disc(pools, x + nx * 2.3, z + nz * 2.3, 3.8, 0.054, reflection, 14);
  }
  for (const [x, z, scale] of trees) {
    const size = scale * (2.12 + pointHash(x, z, 8) * 1.08);
    const tint = pointHash(x, z, 9);
    trunks.push([x, size * 0.82, z, 0.19 * scale, size * 1.65, 0.19 * scale, 0]);
    crowns.push([x, size * 1.68, z, size, size * 1.26, size, tint * 6.28, new THREE.Color(tint > 0.6 ? 0x7c7450 : 0x4b635b)]);
    crowns.push([x + 0.78 * scale, size * 1.49, z - 0.86 * scale, size * 0.65, size * 0.82, size * 0.78, tint * 8, new THREE.Color(0x536152)]);
    disc(shadowTrees, x, z, size * 0.95, 0.02, black, 8);
  }
  addBatch(scene, shadowTrees, flat(0xffffff, { vertexColors: true, transparent: true, opacity: 0.24, depthWrite: false }));
  addBatch(scene, pools, flat(0xffffff, { vertexColors: true, transparent: true, opacity: 0.19, depthWrite: false, blending: THREE.AdditiveBlending }));
  instances(scene, new THREE.CylinderGeometry(0.67, 1, 1, 6), flat(0x312c3b), poles);
  instances(scene, new THREE.BoxGeometry(), flat(0x3d3442), arms);
  instances(scene, new THREE.BoxGeometry(), flat(0xffdf9a), bulbs);
  lightHalos(scene, lamps);
  tileInstances(scene, new THREE.CylinderGeometry(0.62, 1.1, 1, 6), flat(0x59464c), trunks);
  tileInstances(scene, new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), crowns);
}

function instances(scene, shape, surface, items) {
  if (!items.length) {
    shape.dispose();
    surface.dispose();
    return;
  }
  const mesh = new THREE.InstancedMesh(shape, surface, items.length);
  const dummy = new THREE.Object3D();
  items.forEach(([x, y, z, w, h, d, angle, color], index) => {
    dummy.position.set(x, y, z);
    dummy.rotation.y = angle;
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    if (color) mesh.setColorAt(index, color);
  });
  mesh.computeBoundingSphere();
  scene.add(mesh);
}

function tileInstances(scene, shape, surface, items) {
  if (!items.length) {
    shape.dispose();
    surface.dispose();
    return;
  }
  const tiles = new Map();
  for (const item of items) {
    const tile = key(item[0], item[2]);
    if (!tiles.has(tile)) tiles.set(tile, []);
    tiles.get(tile).push(item);
  }
  for (const contents of tiles.values()) instances(scene, shape, surface, contents);
}

function lightHalos(scene, lamps) {
  if (!lamps.length) return;
  const halo = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 vUV;
      void main() {
        vUV = uv;
        vec4 pt = modelViewMatrix * instanceMatrix * vec4(0.,0.,0.,1.);
        gl_Position = projectionMatrix * (pt + vec4(position.xy,0.,0.));
      }`,
    fragmentShader: `varying vec2 vUV;
      void main() {
        float r = length(vUV-.5)*2.;
        gl_FragColor=vec4(1.,.51,.19, clamp(.30*exp(-5.4*r)+.19*pow(max(0.,1.-r),5.),0.,1.) * (1.-smoothstep(.75,1.,r)));
      }`,
  });
  instances(scene, new THREE.PlaneGeometry(3.2, 3.2), halo, lamps.map(([x, z, nx, nz]) => [x + nx * 1.61, 5.45, z + nz * 1.61, 1, 1, 1, 0]));
}

function signageTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  SHOP_NAMES.forEach((name, index) => {
    const y = index * 64;
    const color = SHOP_COLORS[index];
    ctx.fillStyle = '#2c2437';
    ctx.fillRect(0, y, 256, 64);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.55;
    ctx.strokeRect(4, y + 5, 248, 54);
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = index === 1 || index === 3 ? 'bold 28px Georgia' : 'bold 27px system-ui';
    ctx.fillStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillText(name, 128, y + 31, 220);
    ctx.shadowBlur = 0;
  });
  const result = new THREE.CanvasTexture(canvas);
  result.colorSpace = THREE.SRGBColorSpace;
  result.anisotropy = 4;
  return result;
}

function buildDistrict(scene, buildings) {
  const walls = patchSurface(flat(0xffffff, { vertexColors: true }), 'wall');
  const glass = paneSurface();
  const signUV = [];
  const signs = batch();
  const sections = new Map();
  const cells = new Map();
  const bounds = new THREE.Box2();
  for (const building of buildings) {
    const ring = outline(building.points);
    if (ring.length < 3) continue;
    const [x, z] = ring[0];
    const id = key(x, z);
    if (!sections.has(id)) sections.set(id, { solid: batch(), windows: { ...batch(), uv: [] } });
    const { solid, windows } = sections.get(id);
    const extents = new THREE.Box2().setFromPoints(ring.map(([x, z]) => new THREE.Vector2(x, z)));
    bounds.union(extents);
    const height = clamp(Number(building.height) || 15, 3, 104);
    const entry = { ring, extents, height };
    for (let u = Math.floor(extents.min.x / CELL); u <= Math.floor(extents.max.x / CELL); u++) {
      for (let v = Math.floor(extents.min.y / CELL); v <= Math.floor(extents.max.y / CELL); v++) {
        const id = `${u},${v}`;
        if (!cells.has(id)) cells.set(id, []);
        cells.get(id).push(entry);
      }
    }
    const tone = pointHash(x, z, 9);
    const color = WALLS[Math.floor(tone * WALLS.length)];
    const winding = Math.sign(THREE.ShapeUtils.area(ring.map(([x, z]) => new THREE.Vector2(x, z)))) || 1;
    fillPolygon(solid, ring, height, color.clone().multiplyScalar(0.82));
    for (let index = 0; index < ring.length; index++) {
      const [sx, sz] = ring[index];
      const [ex, ez] = ring[(index + 1) % ring.length];
      const length = Math.hypot(ex - sx, ez - sz);
      if (length < 0.12) continue;
      const dx = (ex - sx) / length;
      const dz = (ez - sz) / length;
      const nx = winding * dz;
      const nz = -winding * dx;
      const shade = 0.89 + (-nx * 0.07 - nz * 0.19);
      const wallColor = color.clone().multiplyScalar(shade);
      const accent = color.clone().lerp(trim, 0.27).multiplyScalar(shade * 1.14);
      const base = wallColor.clone().multiplyScalar(0.6);
      const p = (t, y, n) => [sx + dx * t + nx * n, y, sz + dz * t + nz * n];
      const wall = (target, a, b, lo, hi, n, shade) => quad(target, p(a, lo, n), p(b, lo, n), p(b, hi, n), p(a, hi, n), shade);
      wall(solid, 0, length, 0, height, 0, wallColor);
      wall(solid, 0, length, 0, Math.min(height - 0.32, 0.78), 0.045, base);
      wall(solid, 0, length, height - 0.28, height, 0.11, accent);
      if (length < 3.15 || height < 4.65) continue;
      const cols = Math.max(1, Math.min(24, Math.round(length / (3.0 + tone * 0.65))));
      const rows = Math.min(17, Math.floor((height - 1.1) / 3.04));
      const spacing = length / cols;
      const storefront = length >= 8.5 && pointHash(sx, sz, 34) > 0.41;
      wall(solid, 0, length, 3.05, 3.2, 0.074, accent);
      for (let row = storefront ? 1 : 0; row < rows; row++) {
        const y = 1.0 + row * 3.04;
        if (y + 1.81 >= height) continue;
        if (row > 0 && tone > 0.58) wall(solid, 0, length, y - 0.14, y - 0.065, 0.07, accent);
        for (let column = 0; column < cols; column++) {
          const hash = pointHash(sx + column * 6.1, sz + row * 5.3, 2);
          if (hash < 0.15) continue;
          const center = spacing * (column + 0.5);
          const half = Math.min(spacing * 0.29, 0.52 + tone * 0.25);
          const top = y + 1.38 + tone * 0.3;
          const window = hash > 0.70 ? LIT_GLASS[Math.floor(hash * 31) % LIT_GLASS.length] : DARK_GLASS[Math.floor(hash * 29) % DARK_GLASS.length];
          wall(windows, center - half - 0.12, center + half + 0.12, y - 0.09, top + 0.1, 0.088, window);
          windows.uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
        }
      }
      if (!storefront) continue;
      wall(solid, 0.3, length - 0.3, 0.16, 3, 0.10, base);
      for (let column = 0; column < cols; column++) {
        const center = spacing * (column + 0.5);
        const half = Math.min(1.38, spacing * 0.42);
        const hue = pointHash(sx, sz + column * 6, 55);
        const window = LIT_GLASS[Math.floor(hue * LIT_GLASS.length)].clone().multiplyScalar(0.66 + hue * 0.25);
        wall(windows, center - half, center + half, 0.37, 2.38, 0.124, window);
        windows.uv.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
        wall(solid, center - half, center + half, 0.39, 0.71, 0.137, shopColor);
        if (hue > 0.51) {
          const awning = hue > 0.72 ? new THREE.Color(0x825364) : new THREE.Color(0x436a6e);
          quad(solid, p(center - half, 2.84, 0.12), p(center + half, 2.84, 0.12), p(center + half, 2.58, 0.78), p(center - half, 2.58, 0.78), awning);
          wall(solid, center - half, center + half, 2.47, 2.58, 0.781, awning);
        } else if (index % 2 === 0 || column === 0) {
          const shop = Math.floor(hue * 39 + tone * 27) % SHOP_NAMES.length;
          const u = winding > 0 ? [1, 0] : [0, 1];
          const low = 1 - (shop + 0.97) / SHOP_NAMES.length;
          const high = 1 - (shop + 0.03) / SHOP_NAMES.length;
          wall(signs, center - half, center + half, 2.48, 3.01, 0.156);
          signUV.push(u[0], low, u[1], low, u[1], high, u[0], low, u[1], high, u[0], high);
        }
      }
    }
  }

  for (const { solid, windows } of sections.values()) {
    addBatch(scene, solid, walls);
    addBatch(scene, windows, glass);
  }
  if (signs.xyz.length) {
    const sign = addBatch(scene, signs, flat(0xffffff, { map: signageTexture() }));
    sign.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(signUV, 2));
  }
  function blocked(x, z, height = 0.3) {
    return (cells.get(key(x, z)) || []).some(({ ring, height: roof, extents }) =>
      height < roof + 0.2 && x >= extents.min.x && z >= extents.min.y &&
      x <= extents.max.x && z <= extents.max.y && pointInPolygon(x, z, ring));
  }
  return { blocked, bounds };
}

function navigation(scene) {
  function pool(shape, surface, capacity, order) {
    const mesh = new THREE.InstancedMesh(shape, surface, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.renderOrder = order;
    scene.add(mesh);
    return mesh;
  }
  const chevron = new THREE.Shape();
  chevron.moveTo(-0.74, -0.46);
  chevron.lineTo(0, -0.02);
  chevron.lineTo(0.74, -0.46);
  chevron.lineTo(0.74, -0.13);
  chevron.lineTo(0, 0.37);
  chevron.lineTo(-0.74, -0.13);
  chevron.closePath();
  const arrowShape = new THREE.ShapeGeometry(chevron);
  arrowShape.rotateX(-Math.PI / 2);
  const groundShape = new THREE.BoxGeometry(1, 0.008, 1);
  const stripeMat = flat(MINT, { transparent: true, opacity: 0.68, depthWrite: false });
  const bandMat = flat(0x4df2cf, { transparent: true, opacity: 0.18, depthWrite: false, blending: THREE.AdditiveBlending });
  const arrowMat = flat(0xafffee);
  const dashMat = flat(0xffffff, { transparent: true, opacity: 0.85, depthWrite: false });
  const altGlowMat = flat(0xa374ff, { transparent: true, opacity: 0.14, depthWrite: false, blending: THREE.AdditiveBlending });
  const altDashMat = flat(0xc99cff, { transparent: true, opacity: 0.65, depthWrite: false });
  const droneBeamMat = flat(0x40f3ff, { transparent: true, opacity: 0.72, depthWrite: false, blending: THREE.AdditiveBlending });
  const droneBeadMat = flat(0xdcfdff, { transparent: true, opacity: 0.95, depthWrite: false });
  const stripes = pool(groundShape, stripeMat, 280, 1);
  const bands = pool(groundShape, bandMat, 140, 0);
  const dashes = pool(groundShape, dashMat, 260, 2);
  const altGlows = pool(groundShape, altGlowMat, 140, 0);
  const altDashes = pool(groundShape, altDashMat, 260, 1);
  const droneBeams = pool(new THREE.BoxGeometry(1, 0.14, 1), droneBeamMat, 96, 4);
  const droneBeads = pool(new THREE.BoxGeometry(1, 0.24, 1), droneBeadMat, 140, 5);
  const arrows = pool(arrowShape, arrowMat, 80, 3);
  const dummy = new THREE.Object3D();
  const goal = new THREE.Group();
  scene.add(goal);

  function put(mesh, x, y, z, width, length, angle) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, angle, 0);
    dummy.scale.set(width, 1, length);
    dummy.updateMatrix();
    mesh.setMatrixAt(mesh.count++, dummy.matrix);
  }

  function marker(shape, surface, y, horizontal = false) {
    const mesh = new THREE.Mesh(shape, surface);
    mesh.position.y = y;
    if (horizontal) mesh.rotation.x = -Math.PI / 2;
    goal.add(mesh);
    return mesh;
  }
  const core = flat(0xffb697);
  const halo = flat(0xff8b79, { transparent: true, opacity: 0.48, depthWrite: false, blending: THREE.AdditiveBlending });
  marker(new THREE.RingGeometry(2.13, 2.26, 44), core, 0.09, true);
  marker(new THREE.RingGeometry(1.75, 2.51, 44), halo, 0.086, true);
  const pulse = marker(new THREE.RingGeometry(2.15, 2.24, 44), halo.clone(), 0.091, true);
  marker(new THREE.CircleGeometry(2.14, 44), flat(0xff806c, { transparent: true, opacity: 0.21, depthWrite: false }), 0.085, true);
  marker(new THREE.CylinderGeometry(0.9, 2, 14, 24, 1, true), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 vUV;
      void main() { vUV=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: `varying vec2 vUV;
      void main() {
        float fade = pow(1.-vUV.y,1.7);
        float ray = .42+.58*pow(abs(sin(vUV.x*100.53)),7.);
        gl_FragColor=vec4(1.,.51,.34, .31*fade*ray);
      }`,
  }), 7.09);
  const pin = marker(new THREE.OctahedronGeometry(0.63), core, 3.2);
  const edge = new THREE.LineSegments(new THREE.EdgesGeometry(pin.geometry), new THREE.LineBasicMaterial({ color: 0xffe6cc }));
  pin.add(edge);
  const updateWaypoint = createWaypointMarker(scene);

  return (state, time) => {
    bands.count = stripes.count = dashes.count = altGlows.count = altDashes.count = droneBeams.count = droneBeads.count = arrows.count = 0;
    const isDrone = Boolean(state.isDrone);
    const veh = getVehicle(state.vehicleId);
    const tint = new THREE.Color(veh.routeColor);
    stripeMat.color.copy(tint);
    bandMat.color.copy(tint);
    arrowMat.color.copy(tint).lerp(new THREE.Color(0xffffff), 0.3);

    // Alternate street/air route preview ribbon (skip segments overlapping primary route)
    const route = state.route || [];
    function onPrimary(px, pz) {
      for (let j = 1; j < route.length; j++) {
        const a = j === 1 ? state.position : route[j - 1];
        const b = route[j];
        const sx = b[0] - a[0];
        const sz = b[1] - a[1];
        const sq = sx * sx + sz * sz;
        if (sq < 0.01) continue;
        const t = clamp(((px - a[0]) * sx + (pz - a[1]) * sz) / sq, 0, 1);
        if (Math.hypot(px - (a[0] + sx * t), pz - (a[1] + sz * t)) < 2.6) return true;
      }
      return false;
    }
    const altRoute = state.alternateRoute || [];
    if (altRoute.length > 1) {
      let altLast = altRoute[0];
      let altTraveled = 0;
      let nextDash = (time * 3.5) % 6.2;
      for (let i = 1; i < altRoute.length; i++) {
        const pt = altRoute[i];
        const dx = pt[0] - altLast[0];
        const dz = pt[1] - altLast[1];
        const len = Math.hypot(dx, dz);
        if (len >= 0.08) {
          const ux = dx / len;
          const uz = dz / len;
          const ang = Math.atan2(-dx, -dz);
          const draw = Math.min(len, 220 - altTraveled);
          const mx = altLast[0] + ux * draw * 0.5;
          const mz = altLast[1] + uz * draw * 0.5;
          const ay = isDrone ? Math.max(4, (state.altitude || 19) - 1.2) : 0.068;
          if (!onPrimary(mx, mz)) {
            put(altGlows, mx, ay - 0.004, mz, isDrone ? 0.55 : 1.3, draw, ang);
          }
          while (nextDash < altTraveled + draw) {
            const off = nextDash - altTraveled;
            if (off > 0.3 && draw - off > 0.3) {
              const px = altLast[0] + ux * off;
              const pz = altLast[1] + uz * off;
              if (!onPrimary(px, pz)) {
                put(altDashes, px, ay + 0.008, pz, isDrone ? 0.25 : 0.48, 2.3, ang);
              }
            }
            nextDash += 6.2;
          }
          altTraveled += draw;
          if (altTraveled >= 220) break;
        }
        altLast = pt;
      }
    }
    let last = state.position;
    let traveled = 0;
    const flowSpeed = isDrone ? 16 : 6.0 + Math.min(10, Math.abs(state.speed || 0) * 0.35);
    let nextArrow = 4.0 + (time * flowSpeed * 0.45) % 5.3;
    let nextDash = (time * flowSpeed) % 4.0;
    let nextBead = (time * 18) % 9.0;
    const maxDraw = isDrone ? 340 : 210;
    for (const point of route) {
      const dx = point[0] - last[0];
      const dz = point[1] - last[1];
      const length = Math.hypot(dx, dz);
      if (length < 0.06) continue;
      const ux = dx / length;
      const uz = dz / length;
      const angle = Math.atan2(-dx, -dz);
      const draw = Math.min(length, maxDraw - traveled);
      const x = last[0] + ux * draw / 2;
      const z = last[1] + uz * draw / 2;
      const y = 0.076;
      put(bands, x, y, z, 1.5, draw + 0.06, angle);
      put(stripes, x - uz * 0.75, y + 0.006, z + ux * 0.75, 0.048, draw + 0.08, angle);
      put(stripes, x + uz * 0.75, y + 0.006, z - ux * 0.75, 0.048, draw + 0.08, angle);
      while (nextArrow < traveled + draw) {
        const offset = nextArrow - traveled;
        if (offset > 0.2 && length - offset > 0.2) put(arrows, last[0] + ux * offset, y + 0.016, last[1] + uz * offset, 1, 1, angle);
        nextArrow += 5.3;
      }
      while (nextDash < traveled + draw) {
        const offset = nextDash - traveled;
        if (offset > 0.2 && length - offset > 0.2) put(dashes, last[0] + ux * offset, y + 0.012, last[1] + uz * offset, 0.16, 1.4, angle);
        nextDash += 4.0;
      }
      if (isDrone) {
        const airY = Math.max(4, state.altitude || 19);
        put(droneBeams, x, airY, z, 0.34, draw + 0.08, angle);
        while (nextBead < traveled + draw) {
          const offset = nextBead - traveled;
          if (offset > 0.3 && length - offset > 0.3) put(droneBeads, last[0] + ux * offset, airY + 0.06, last[1] + uz * offset, 0.58, 1.6, angle);
          nextBead += 9.0;
        }
      }
      last = point;
      traveled += length;
      if (traveled >= maxDraw) break;
    }
    for (const mesh of [bands, stripes, dashes, altGlows, altDashes, droneBeams, droneBeads, arrows]) {
      mesh.instanceMatrix.needsUpdate = mesh.count > 0;
    }
    goal.visible = Boolean(state.goal);
    if (state.goal) {
      goal.position.set(state.goal[0], 0, state.goal[1]);
      const phase = (time * 0.74) % 1;
      pulse.scale.setScalar(1 + phase * 0.64);
      pulse.material.opacity = (1 - phase) * 0.77;
      pin.position.y = (isDrone ? Math.max(4.5, state.altitude || 19) : 3.2) + Math.sin(time * 2.9) * 0.25;
      pin.rotation.y = time * 0.84;
    }
    updateWaypoint(state.waypoint, time, isDrone ? Math.max(3, (state.altitude || 19) - 2.5) : 0);
  };
}

function clearTrail(blocked, x, z, tx, tz, height) {
  const dx = tx - x;
  const dz = tz - z;
  const distance = Math.hypot(dx, dz);
  if (distance < 0.001) return 1;
  const nx = dz / distance * 0.53;
  const nz = -dx / distance * 0.53;
  const segments = Math.ceil(distance / 0.39);
  for (let index = 2; index <= segments; index++) {
    const fraction = index / segments;
    const cx = x + dx * fraction;
    const cz = z + dz * fraction;
    const y = mix(0.96, height, fraction);
    if (blocked(cx, cz, y) || blocked(cx + nx, cz + nz, y) || blocked(cx - nx, cz - nz, y)) {
      return Math.max(0.18, (index - 2) / segments);
    }
  }
  return 1;
}

export function createChase(container, data) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  const nativeRatio = Math.min(window.devicePixelRatio || 1, 1.5);
  const lowRatio = Math.min(nativeRatio, 0.65);
  let pixelRatio = nativeRatio;
  renderer.setPixelRatio(pixelRatio);
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, { display: 'block', position: 'absolute', inset: '0', width: '100%', height: '100%', touchAction: 'none' });
  container.append(canvas);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x9a7585, 0.0043);
  const camera = new THREE.PerspectiveCamera(54, 1, 0.1, 440);
  const sky = makeSky(scene, 425);
  sky.renderOrder = 10;
  const hemiLight = new THREE.HemisphereLight(0xffe2ce, 0x6a587c, 2.1);
  scene.add(hemiLight);
  const sunlight = new THREE.DirectionalLight(0xffb780, 2.25);
  sunlight.position.set(13, 31, -103);
  scene.add(sunlight);
  const bounce = new THREE.DirectionalLight(0xc5cfff, 0.65);
  bounce.position.set(44, 28, 62);
  scene.add(bounce);

  const city = buildDistrict(scene, data.buildings);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(3400, 3400), patchSurface(flat(0x56525f), 'paving'));
  const center = city.bounds.getCenter(new THREE.Vector2());
  ground.position.set(center.x, -0.025, center.y);
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  buildStreets(scene, data, city.blocked);
  const trafficPool = createTrafficPool(scene, 0.055);
  const vehicleCache = new Map();
  function getRig(id) {
    const keyId = id || 'compact';
    if (!vehicleCache.has(keyId)) {
      const rig = createVehicleMesh(keyId);
      rig.root.visible = false;
      scene.add(rig.root);
      vehicleCache.set(keyId, rig);
    }
    return vehicleCache.get(keyId);
  }
  let activeRig = getRig('compact');
  activeRig.root.visible = true;
  const effects = createEffects(scene);
  const cameraRig = createCameraRig();
  const updateRoute = navigation(scene);
  const raycaster = new THREE.Raycaster();
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitPoint = new THREE.Vector3();
  const pointer = new THREE.Vector2();

  const desired = new THREE.Vector3();
  const focus = new THREE.Vector3();
  let width = 0;
  let height = 0;
  let angle;
  let lastHeading;
  let lastEventSeq = 0;
  let overview = false;
  let cameraMode = 'chase';
  let timeMode = 'sunset';
  let nightFactor = LIGHTING_PRESETS.sunset.nightFactor;
  let arm = 1;
  let time = 0;
  let frameTime = 1 / 60;
  let slow = 0;
  let fast = 0;

  function setOverview(on) {
    overview = Boolean(on);
    cameraMode = overview ? 'overview' : 'chase';
  }

  function cycleCamera() {
    const modes = ['chase', 'close', 'overview'];
    cameraMode = modes[(modes.indexOf(cameraMode) + 1) % modes.length];
    overview = cameraMode === 'overview';
    return cameraMode;
  }

  function cycleTimeOfDay() {
    timeMode = TIME_MODES[(TIME_MODES.indexOf(timeMode) + 1) % TIME_MODES.length];
    const preset = applyLightingPreset(timeMode, { scene, hemi: hemiLight, sun: sunlight, bounce, sky });
    nightFactor = preset.nightFactor;
    return timeMode;
  }

  function screenToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    if (!raycaster.ray.intersectPlane(groundPlane, hitPoint)) return null;
    return [hitPoint.x, hitPoint.z];
  }

  function render(state, dt = 0) {
    const nextWidth = Math.max(1, container.clientWidth || window.innerWidth);
    const nextHeight = Math.max(1, container.clientHeight || window.innerHeight);
    if (nextWidth !== width || nextHeight !== height) {
      width = nextWidth;
      height = nextHeight;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height, false);
    }

    const step = clamp(dt, 0, 0.12);
    if (step && !document.hidden) {
      frameTime = mix(frameTime, step, 1 - Math.exp(-step * 4));
      slow = frameTime > 0.035 ? slow + step : 0;
      fast = frameTime < 0.022 ? fast + step : 0;
      if (slow > 0.7 || fast > 4.2) {
        const next = slow > 0.7 ? Math.max(lowRatio, pixelRatio * 0.82) : Math.min(nativeRatio, pixelRatio * 1.17);
        if (next !== pixelRatio) renderer.setPixelRatio(next);
        pixelRatio = next;
        slow = fast = 0;
      }
    }

    time = Number.isFinite(state.elapsed) ? state.elapsed : time + step;

    const desiredVehicle = state.vehicleId || 'compact';
    if (activeRig.id !== desiredVehicle) {
      activeRig.root.visible = false;
      activeRig = getRig(desiredVehicle);
      activeRig.root.visible = true;
    }

    const x = state.position[0] + (state.visualOffsetX || 0);
    const z = state.position[1] + (state.visualOffsetZ || 0);
    const heading = state.heading || 0;
    const speed = state.speed || 0;
    const isDrone = Boolean(state.isDrone);
    const altitude = state.altitude || 0;
    const snap = angle === undefined || Math.hypot(camera.position.x - x, camera.position.z - z) > 85;
    const rotation = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
    const smoothing = snap ? 1 : 1 - Math.exp(-step * 9.5);
    angle = snap ? heading : angle + rotation(angle, heading) * smoothing;

    activeRig.root.position.set(x, 0.055, z);
    activeRig.root.rotation.y = -heading;
    const hoverBob = isDrone ? Math.sin(time * 4.5) * 0.28 : (Math.abs(speed) > 0.25 ? Math.sin(time * 28) * 0.011 : 0);
    activeRig.shell.position.y = altitude + hoverBob;

    const targetRoll = state.bank !== undefined ? state.bank : clamp(rotation(lastHeading ?? heading, heading) * 1.5, -0.14, 0.14);
    const targetPitch = state.pitch !== undefined ? -state.pitch : 0;
    activeRig.shell.rotation.z = mix(activeRig.shell.rotation.z, -targetRoll, smoothing);
    activeRig.shell.rotation.x = mix(activeRig.shell.rotation.x, targetPitch, smoothing);

    const shadowScale = isDrone ? Math.max(0.5, 1.0 - altitude * 0.018) : 1.0;
    activeRig.groundShadow.scale.set(
      (isDrone ? 2.1 : activeRig.id === 'suv' ? 1.98 : activeRig.id === 'sports' ? 1.88 : 1.7) * shadowScale,
      (isDrone ? 2.1 : activeRig.id === 'suv' ? 3.62 : activeRig.id === 'sports' ? 3.45 : 3.23) * shadowScale,
      1
    );
    if (activeRig.groundShadow.material) {
      activeRig.groundShadow.material.opacity = isDrone ? Math.max(0.14, 0.34 - altitude * 0.008) : 0.38;
    }

    lastHeading = heading;
    for (const wheel of activeRig.wheels) wheel.rotation.x -= speed * step / (activeRig.wheelRadius || 0.46);
    for (const pivot of activeRig.frontPivots) pivot.rotation.y = -(state.steerAngle || 0);
    for (const rotor of activeRig.rotors) {
      rotor.rotation.y += step * (state.boosting ? 46 : 33) * (rotor.userData.spinDir || 1);
    }
    activeRig.setEffects({
      brake: state.brakeAmount || 0,
      boost: state.boosting ? 1 : 0,
      reverse: Boolean(state.reversing),
      night: nightFactor,
      time,
      speed,
    });

    // Living AI Helsinki traffic + flashing Police Interceptor
    trafficPool.update(state.traffic || [], state.police || null, time);

    if (state.event && state.event.seq !== lastEventSeq) {
      lastEventSeq = state.event.seq;
      const ex = state.event.x ?? x;
      const ez = state.event.z ?? z;
      const hex = new THREE.Color(getVehicle(desiredVehicle).glow).getHex();
      if (state.event.type === 'reroute') {
        effects.pulseRing({ x, y: altitude + 0.16, z, from: 1.5, to: 9.0, life: 0.5, hex });
        effects.burst({ x, y: altitude + 0.5, z, count: 10, speed: 6, up: 2.5, hex, life: 0.4 });
        cameraRig.kick(0.18);
      } else if (state.event.type === 'impact') {
        effects.burst({ x: ex, y: 0.9, z: ez, count: 20, speed: 9.5, up: 5.0, hex: 0xffc861, life: 0.42, size: 0.22 });
        effects.pulseRing({ x: ex, y: 0.25, z: ez, from: 0.8, to: 6.2, life: 0.35, hex: 0xff704d });
        cameraRig.kick(0.55);
      } else if (state.event.type === 'waypoint') {
        effects.pulseRing({ x: ex, y: 0.2, z: ez, from: 1.6, to: 12, life: 0.65, hex: 0xc89bff });
        effects.burst({ x: ex, y: 0.8, z: ez, count: 16, speed: 7, up: 4.5, hex: 0xd9a8ff, life: 0.55 });
        cameraRig.kick(0.24);
      } else if (state.event.type === 'vehicle') {
        effects.pulseRing({ x, y: altitude + 0.3, z, from: 1.0, to: 10, life: 0.55, hex });
        effects.burst({ x, y: altitude + 0.8, z, count: 22, speed: 8.5, up: 4, hex, life: 0.5 });
        cameraRig.kick(0.38);
      } else if (state.event.type === 'boost') {
        effects.pulseRing({ x, y: altitude + 0.18, z, from: 1.2, to: 6.5, life: 0.36, hex });
        cameraRig.kick(0.3);
      } else if (state.event.type === 'delivered') {
        effects.pulseRing({ x: ex, y: 0.22, z: ez, from: 2.0, to: 18, life: 0.9, hex: 0xffda4b });
        effects.confetti({ x: ex, y: 2.4, z: ez, count: 40 });
        cameraRig.kick(0.5);
      }
    }

    effects.updateDroneTelemetry({
      active: isDrone, x, z, altitude: altitude + hoverBob, groundY: 0.08, time, boosting: state.boosting,
    });
    effects.emitVehicleTrails({
      dt: step, x, z, heading, speed, altitude: altitude + hoverBob,
      isDrone, boosting: state.boosting, drifting: state.drifting, brake: state.brakeAmount || 0,
      wheelOffsets: activeRig.rearPositions, groundY: 0.07,
      accentHex: new THREE.Color(getVehicle(desiredVehicle).glow).getHex(),
    });
    effects.update(step);

    cameraRig.updateFov(camera, {
      aspect: width / height, speed, boosting: state.boosting, isDrone, overview, cameraMode, step,
    });
    const dx = Math.sin(angle);
    const dz = -Math.cos(angle);
    if (cameraMode === 'overview') {
      desired.set(x - dx * 48, 86, z - dz * 48);
      camera.position.lerp(desired, snap ? 1 : 1 - Math.exp(-step * 5.2));
      focus.set(x + dx * 28, 0, z + dz * 28);
    } else if (isDrone) {
      const distance = (cameraMode === 'close' ? 11.5 : 16.5) + Math.min(Math.abs(speed) * 0.14, 5.5) + (state.boosting ? 2.5 : 0);
      const top = altitude + (cameraMode === 'close' ? 5.2 : 9.8) + Math.min(3.5, Math.abs(speed) * 0.06);
      desired.set(x - dx * distance, top, z - dz * distance);
      camera.position.lerp(desired, snap ? 1 : 1 - Math.exp(-step * 7.5));
      focus.set(x + dx * 22, Math.max(1, altitude - 2.4), z + dz * 22);
    } else if (cameraMode === 'close') {
      const distance = 6.9 + Math.min(Math.abs(speed) * 0.04, 1.5);
      const top = 2.65;
      desired.set(x - dx * distance, top, z - dz * distance);
      const clearance = clearTrail(city.blocked, x, z, desired.x, desired.z, top);
      arm = clearance < arm || snap ? clearance : mix(arm, clearance, smoothing * 0.6);
      camera.position.set(x - dx * distance * arm, mix(1.9, top, arm), z - dz * distance * arm);
      focus.set(x + dx * 16, 1.0, z + dz * 16);
    } else {
      const distance = 10.1 + Math.min(Math.abs(speed) * 0.088, 3.8) + (state.boosting ? 2.2 : 0);
      const top = 4.40 + Math.min(0.95, Math.abs(speed) * 0.025);
      desired.set(x - dx * distance, top, z - dz * distance);
      const clearance = clearTrail(city.blocked, x, z, desired.x, desired.z, top);
      arm = clearance < arm || snap ? clearance : mix(arm, clearance, smoothing * 0.6);
      camera.position.set(x - dx * distance * arm, mix(2.35, top, arm), z - dz * distance * arm);
      const lookAhead = mix(2.6, 14.5, arm);
      focus.set(x + dx * lookAhead, mix(0.25, 1.15, arm), z + dz * lookAhead);
    }
    cameraRig.applyShake(camera, step, time);
    camera.lookAt(focus);
    sky.position.copy(camera.position);
    updateRoute({ ...state, position: [x, z] }, time);
    renderer.render(scene, camera);
  }

  function dispose() {
    const resources = new Set();
    scene.traverse(object => {
      for (const resource of [object.geometry, object.material?.map, object.material]) {
        if (!resource || resources.has(resource)) continue;
        resources.add(resource);
        resource.dispose();
      }
      if (object.isInstancedMesh) object.dispose();
    });
    renderer.dispose();
    canvas.remove();
  }
  return { render, dispose, setOverview, cycleCamera, cycleTimeOfDay, screenToWorld };
}
