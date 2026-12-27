import * as THREE from 'three';
import { createVehicleMesh } from './vehicle-meshes.js';
import { createEffects, createWaypointMarker, createCameraRig, createTrafficPool, applyLightingPreset, TIME_MODES, LIGHTING_PRESETS } from './effects.js';
import { getVehicle } from './vehicles.js';

const GRID = 40;
const ROAD = 12;
const LIMIT = 240;
const END = 263;
const BEGIN = -23;
const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);

const skyVertex = `varying vec3 vRay;
void main() { vRay = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`;
const skyFragment = `varying vec3 vRay;
float hash(vec2 p) { return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
float noise(vec2 p) {
  vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);
}
void main() {
  vec3 ray=normalize(vRay);
  float h=max(ray.y,0.);
  vec3 sunset=mix(vec3(1.,.51,.34),vec3(.76,.38,.53),smoothstep(.0,.32,h));
  sunset=mix(sunset,vec3(.25,.28,.56),smoothstep(.23,.89,h));
  vec3 sunDirection=normalize(vec3(.064,.112,-1.));
  float sun=length(ray-sunDirection);
  sunset+=vec3(.38,.24,.055)*exp(-sun*sun*12.);
  sunset+=vec3(.21,.105,.007)*exp(-sun*sun*98.);
  float az=atan(ray.x,-ray.z);
  vec2 p=vec2(az*9.5,h*58.);
  float n=noise(p)*.59+noise(p*2.15+11.)*.29+noise(p*4.1-9.)*.12;
  float layer=smoothstep(.43,.64,n)*smoothstep(.038,.1,h)*(1.-smoothstep(.31,.77,h));
  vec3 cloud=mix(vec3(.54,.28,.41),vec3(1.,.64,.53),smoothstep(.46,.79,n));
  sunset=mix(sunset,cloud,layer*.43);
  float disc=1.-smoothstep(.083,.084,sun);
  float strip=1.-smoothstep(.1,.42,fract((ray.y+.02)*192.));
  disc*=1.-strip*(1.-smoothstep(.055,.105,ray.y))*.27;
  vec3 sunColor=mix(vec3(1.,.46,.17),vec3(1.,.91,.54),smoothstep(.025,.19,ray.y));
  sunset=mix(sunset,sunColor,disc);
  gl_FragColor=vec4(clamp(sunset,0.,1.),1.);
}`;

function randomSource(seed) {
    return () => {
        seed = (1664525 * seed + 1013904223) >>> 0;
        return seed / 4294967296;
    };
}

function material(color, settings = {}) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...settings });
}

function flat(color, settings = {}) {
    return new THREE.MeshBasicMaterial({ color, ...settings });
}

function addMesh(parent, geometry, surface, x, y, z) {
    const mesh = new THREE.Mesh(geometry, surface);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
}

function asphaltTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const drawing = canvas.getContext('2d');
    const grain = drawing.createImageData(128, 128);
    const random = randomSource(183);
    for (let index = 0; index < grain.data.length; index += 4) {
        const tone = 226 + Math.floor(random() * 29) - (random() > 0.985 ? 45 : 0);
        grain.data.set([tone, tone, tone, 255], index);
    }
    drawing.putImageData(grain, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(78, 78);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
}

function shopSign(label, color) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const drawing = canvas.getContext('2d');
    drawing.fillStyle = '#211c34';
    drawing.fillRect(0, 0, 256, 64);
    drawing.strokeStyle = color;
    drawing.globalAlpha = 0.48;
    drawing.strokeRect(4, 4, 248, 56);
    drawing.globalAlpha = 1;
    drawing.font = 'bold 29px Arial, sans-serif';
    drawing.fillStyle = color;
    drawing.textAlign = 'center';
    drawing.textBaseline = 'middle';
    drawing.shadowBlur = 9;
    drawing.shadowColor = color;
    drawing.fillText(label, 128, 33, 225);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return flat(0xffffff, { map: texture });
}

function makeBatches(scene) {
    const entries = new Map();
    const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
    const dummy = new THREE.Object3D();

    function item(surface, x, y, z, width, height, depth, angle = 0, geometry = boxGeometry, tilt = 0) {
        if (!entries.has(surface)) entries.set(surface, new Map());
        const geometries = entries.get(surface);
        if (!geometries.has(geometry)) geometries.set(geometry, []);
        dummy.position.set(x, y, z);
        dummy.scale.set(width, height, depth);
        dummy.rotation.set(tilt, angle, 0);
        dummy.updateMatrix();
        geometries.get(geometry).push(dummy.matrix.clone());
    }

    function addAll() {
        for (const [surface, geometries] of entries) {
            for (const [geometry, matrices] of geometries) {
                const mesh = new THREE.InstancedMesh(geometry, surface, matrices.length);
                for (let index = 0; index < matrices.length; index += 1) mesh.setMatrixAt(index, matrices[index]);
                mesh.computeBoundingSphere();
                scene.add(mesh);
            }
        }
    }

    return { item, addAll };
}

function makeWorld(scene) {
    const random = randomSource(21);
    const { item, addAll } = makeBatches(scene);
    const ocean = material(0x383c62, { roughness: 0.38, metalness: 0.15 });
    const land = material(0x534967);
    const road = material(0x424055, { map: asphaltTexture() });
    const curb = material(0x7d7089);
    const pavement = material(0x574c68);
    const sidewalkLine = flat(0x74728f);
    const white = flat(0xaaa1a9);
    const yellow = flat(0xd69c64);
    const yellowFaded = flat(0x795b59);
    const blueMetal = material(0x2d394e);
    const darkMetal = material(0x20243d);
    const lights = flat(0xffdca1);
    const turquoise = flat(0x65f4e3);
    const pink = flat(0xfc77b2);
    const treeBark = material(0x635653);
    const leafMaterials = [material(0x305b50), material(0x41695b), material(0x697555)];
    const facade = [0x42435f, 0x564465, 0x63516f, 0x333e61, 0x6a556f, 0x434d70].map(color => material(color));
    const glass = [0x28354e, 0x3a456a, 0x8e687f, 0xf3b080, 0xeecc9f, 0x72aabb, 0xa184b0].map(color => flat(color));
    const railing = material(0x60627e);
    const pier = material(0x81677b);
    const steel = material(0x736587);
    const seam = flat(0x51445c);
    const doorGlass = flat(0x3d5367);
    const signPlane = new THREE.PlaneGeometry(1, 1);
    const shopSigns = [shopSign('A F T E R G L O W', '#ff84bc'), shopSign('T I D E  C A F É', '#86ffde'),
        shopSign('Q U A Y   1 2', '#ffd590'), shopSign('W A V E   S U P P L Y', '#97ecff')];

    addMesh(scene, new THREE.PlaneGeometry(1600, 1600), ocean, 120, -0.75, 120).rotation.x = -Math.PI / 2;
    item(land, 120, -0.68, 120, 292, 1.2, 292);
    item(road, 120, -0.14, 120, END - BEGIN, 0.28, END - BEGIN);

    for (let center = 0; center <= LIMIT; center += GRID) {
        for (let edge = -1; edge <= 1; edge += 2) {
            const border = center + edge * 5.61;
            item(sidewalkLine, border, 0.017, 120, 0.12, 0.018, END - BEGIN);
            item(sidewalkLine, 120, 0.018, border, END - BEGIN, 0.018, 0.12);
        }
        for (let position = -19; position <= END; position += 4) {
            const distanceFromIntersection = Math.abs(position - Math.round(position / GRID) * GRID);
            if (distanceFromIntersection < 7.5) continue;
            item(yellow, center - 0.2, 0.025, position, 0.095, 0.02, 2.45);
            item(yellowFaded, center + 0.2, 0.025, position, 0.07, 0.02, 2.45);
            item(yellow, position, 0.025, center - 0.2, 2.45, 0.02, 0.095);
            item(yellowFaded, position, 0.025, center + 0.2, 2.45, 0.02, 0.07);
        }
    }

    // The crosswalks, cobbled planting strips, roofs, and window bays share instanced meshes.
    for (let x = 0; x <= LIMIT; x += GRID) {
        for (let z = 0; z <= LIMIT; z += GRID) {
            for (const offset of [-6.4, 6.4]) {
                for (let line = -5; line <= 5; line += 1.25) {
                    item(white, x + line, 0.035, z + offset, 0.48, 0.015, 1.25);
                    item(white, x + offset, 0.034, z + line, 1.25, 0.015, 0.48);
                }
            }
        }
    }

    function tower(x, z, width, depth, height, index) {
        const surface = facade[index % facade.length];
        item(darkMetal, x, 0.84, z, width + 0.7, 1.3, depth + 0.7);
        item(surface, x, height * 0.5 + 0.2, z, width, height, depth);
        item(steel, x, height + 0.13, z, width + 0.55, 0.35, depth + 0.55);
        const floors = Math.floor((height - 1.8) / 2.5);
        const baysX = Math.max(2, Math.floor(width / 1.65));
        const baysZ = Math.max(2, Math.floor(depth / 1.65));
        for (let floor = 0; floor < floors; floor++) {
            const y = 2.15 + floor * 2.5;
            for (const side of [-1, 1]) {
                for (let bay = 0; bay < baysX; bay++) {
                    const tone = random();
                    const surface = glass[tone < 0.39 ? 0 : tone < 0.69 ? 1 : 2 + Math.floor(random() * 5)];
                    const px = x + (bay + 0.5 - baysX / 2) * (width - 0.5) / baysX;
                    item(surface, px, y, z + side * (depth / 2 + 0.074), width / baysX * 0.66, 1.28, 0.046);
                }
                for (let bay = 0; bay < baysZ; bay++) {
                    const tone = random();
                    const surface = glass[tone < 0.42 ? 0 : tone < 0.7 ? 1 : 2 + Math.floor(random() * 5)];
                    const pz = z + (bay + 0.5 - baysZ / 2) * (depth - 0.5) / baysZ;
                    item(surface, x + side * (width / 2 + 0.074), y, pz, 0.046, 1.27, depth / baysZ * 0.68);
                }
            }
            if (floor % 3 === 1) item(steel, x, y - 0.95, z, width + 0.22, 0.13, depth + 0.22);
        }
        if (height > 18) {
            item(surface, x + 0.8, height + 1.15, z - 0.7, width * 0.66, 2.3, depth * 0.66);
            item(darkMetal, x + 1, height + 2.38, z - 0.7, width * 0.65, 0.18, depth * 0.66);
            const trim = index % 3 === 0 ? turquoise : index % 3 === 1 ? pink : glass[4];
            item(trim, x, height + 0.37, z, width + 0.58, 0.095, depth + 0.58);
            if (index % 4 === 1) {
                item(railing, x + 2, height + 4.1, z, 0.14, 3.5, 0.14);
                item(pink, x + 2, height + 5.8, z, 0.24, 0.24, 0.24);
            }
        } else {
            item(steel, x + width * 0.18, height + 0.59, z - depth * 0.1, width * 0.28, 0.8, depth * 0.35);
            item(index % 2 ? turquoise : pink, x, 1.2, z + depth * 0.51, width * 0.47, 0.09, 0.12);
        }
    }

    function storefront(x, z, angle, index) {
        const sign = shopSigns[index % shopSigns.length];
        const accent = index % 2 ? turquoise : pink;
        const nx = Math.cos(angle);
        const nz = -Math.sin(angle);
        const fx = Math.sin(angle);
        const fz = Math.cos(angle);
        for (const side of [-1, 1]) {
            item(glass[4], x + nx * side * 1.97, 0.96, z + nz * side * 1.97, 1.9, 1.33, 0.12, angle);
            item(doorGlass, x + nx * side * 1.97 + fx * 0.071, 1.2, z + nz * side * 1.97 + fz * 0.071,
                1.68, 0.73, 0.025, angle);
            item(darkMetal, x + nx * side * 2.94 + fx * 0.07, 0.96, z + nz * side * 2.94 + fz * 0.07,
                0.12, 1.65, 0.2, angle);
        }
        item(doorGlass, x, 0.96, z, 1.38, 1.64, 0.12, angle);
        item(lights, x + fx * 0.082, 0.9, z + fz * 0.082, 0.37, 0.043, 0.04, angle);
        item(darkMetal, x, 1.88, z, 5.94, 0.69, 0.23, angle);
        item(sign, x + fx * 0.131, 1.89, z + fz * 0.131, 4.86, 0.58, 1, angle, signPlane);
        item(accent, x + fx * 0.14, 1.53, z + fz * 0.14, 5.98, 0.04, 0.032, angle);
        item(accent, x + fx * 0.14, 2.25, z + fz * 0.14, 5.98, 0.04, 0.032, angle);
    }

    const trunkShape = new THREE.CylinderGeometry(0.13, 0.23, 1, 7);
    const leafShape = new THREE.BufferGeometry();
    leafShape.setAttribute('position', new THREE.Float32BufferAttribute([
        0, 0, 0, -0.35, 0.36, 0.52, 0, 0.49, 0.62,
        0, 0, 0, 0, 0.49, 0.62, 0.35, 0.36, 0.52,
        -0.35, 0.36, 0.52, 0, 0.07, 1.67, 0, 0.49, 0.62,
        0, 0.49, 0.62, 0, 0.07, 1.67, 0.35, 0.36, 0.52,
        -0.33, 0.34, 0.53, -0.26, 0.15, 1.14, 0, 0.11, 1.59,
        0.33, 0.34, 0.53, 0, 0.11, 1.59, 0.26, 0.15, 1.14
    ], 3));
    leafShape.computeVertexNormals();
    leafMaterials.forEach(surface => { surface.side = THREE.DoubleSide; });
    const shadowShape = new THREE.CircleGeometry(1, 14);
    shadowShape.rotateX(-Math.PI / 2);
    const shadow = flat(0x211c38, { transparent: true, opacity: 0.21, depthWrite: false });

    function palm(x, z, height) {
        item(shadow, x + 1.3, 0.191, z + 2.2, 0.6, 1, 3.1, 0.51, shadowShape);
        item(treeBark, x, 0.2 + height / 2, z, 1, height, 1, 0, trunkShape, 0.05);
        for (let index = 0; index < 8; index++) {
            const angle = index * TAU / 8 + random() * 0.23;
            const scale = 0.95 + random() * 0.85;
            item(leafMaterials[index % 3], x, height + 0.24, z + 0.14, scale, scale, scale, angle,
                leafShape, -0.17 + random() * 0.27);
        }
    }

    function lamp(x, z, mirror) {
        item(blueMetal, x, 1.64, z, 0.15, 3.3, 0.15);
        item(blueMetal, x, 0.29, z, 0.29, 0.37, 0.29);
        item(blueMetal, x + mirror * 0.35, 3.25, z, 0.85, 0.11, 0.11);
        item(lights, x + mirror * 0.7, 3.205, z, 0.28, 0.07, 0.3);
    }

    for (let blockX = 0; blockX < 6; blockX++) {
        for (let blockZ = 0; blockZ < 6; blockZ++) {
            const x = GRID * (blockX + 0.5);
            const z = GRID * (blockZ + 0.5);
            const index = blockX * 6 + blockZ;
            item(curb, x, 0.073, z, GRID - ROAD - 0.6, 0.146, GRID - ROAD - 0.6);
            item(pavement, x, 0.104, z, GRID - ROAD - 1.3, 0.147, GRID - ROAD - 1.3);
            for (const side of [-1, 1]) {
                for (let slab = -10; slab <= 10; slab += 2.5) {
                    item(seam, x + side * 12.06, 0.181, z + slab, 2.64, 0.006, 0.04);
                    item(seam, x + slab, 0.181, z + side * 12.06, 0.04, 0.006, 2.64);
                }
                item(blueMetal, x + side * 14.37, 0.021, z + 6.7, 0.32, 0.034, 0.81);
                for (let grate = -0.3; grate < 0.31; grate += 0.1) {
                    item(steel, x + side * 14.37, 0.045, z + 6.7 + grate, 0.27, 0.012, 0.027);
                }
            }
            const closeToStart = blockZ === 5 && (blockX === 2 || blockX === 3);
            const height = closeToStart ? 11 + random() * 7 : 12 + random() * 29;
            const towers = index % 4 === 0 ? 2 : 1;
            if (towers === 2) {
                tower(x - 5, z - 4.4, 10.1, 11.6, height, index);
                tower(x + 5, z + 5, 10.9, 10.2, 7.3 + random() * 9.5, index + 3);
            } else {
                let width = 13 + random() * 6;
                let depth = 13 + random() * 6;
                if (blockZ > 2 && (blockX === 2 || blockX === 3)) {
                    width -= 2;
                    depth -= 1;
                }
                const buildingX = x + (random() - 0.5) * 2;
                const buildingZ = z + (random() - 0.5) * 2;
                tower(buildingX, buildingZ, width, depth, height, index);
                if (index % 2 || closeToStart) {
                    const side = blockX < 3 ? 1 : -1;
                    storefront(buildingX + side * (width / 2 + 0.48), buildingZ + depth * 0.2,
                        side * Math.PI / 2, index);
                    storefront(buildingX + width * 0.15, buildingZ + depth / 2 + 0.48, 0, index + 1);
                }
            }
            for (const side of [-1, 1]) {
                const px = x + side * 11.7;
                const pz = z - side * 10.8;
                palm(px, pz, 3.5 + random() * 2.4);
                item(pier, px, 0.22, pz, 1.42, 0.17, 1.42);
                lamp(x + side * 12.35, z + side * 10.75, side);
            }
        }
    }

    // Set back waterfront towers leave a broad opening for the sunset on the main boulevard.
    for (let index = 0; index < 12; index++) {
        const x = -37 + index * 29;
        if (x > 92 && x < 170) continue;
        const z = -41 - random() * 20;
        const width = 11 + random() * 9;
        item(pier, x, -0.42, z, width + 18, 1.02, 35);
        tower(x, z, width, 11 + random() * 9, 17 + random() * 36, index + 11);
    }

    for (const offset of [-14, 254]) {
        item(curb, offset, 0.08, 120, 2.8, 0.22, 280);
        item(pier, 120, 0.08, offset, 278, 0.22, 3);
        for (let coordinate = -9; coordinate <= 249; coordinate += 12) {
            if (Math.abs(coordinate / GRID - Math.round(coordinate / GRID)) > 0.15) {
                palm(offset, coordinate, 4.7 + random() * 1.4);
                palm(coordinate, offset, 4.4 + random() * 1.7);
            }
        }
    }

    // Low island silhouettes establish the horizon across the water.
    const hill = flat(0x665075, { fog: true });
    const islands = new THREE.BufferGeometry();
    const edges = [];
    for (let index = 0; index < 64; index++) {
        const x = -400 + index * 17;
        const z = -215 - Math.sin(index / 15) * 48;
        const elevation = Math.max(0.7, Math.sin(index * 0.28) * 11 + Math.sin(index * 0.51) * 5 + random() * 3);
        edges.push([x, elevation, z]);
    }
    const triangles = [];
    for (let index = 1; index < edges.length; index++) {
        const a = edges[index - 1];
        const b = edges[index];
        triangles.push(a[0], -0.3, a[2], b[0], -0.3, b[2], ...a,
            b[0], -0.3, b[2], ...b, ...a);
    }
    islands.setAttribute('position', new THREE.Float32BufferAttribute(triangles, 3));
    addMesh(scene, islands, hill, 0, 0, 0);

    addAll();
}

function loft(sections) {
    const vertices = [];
    const indices = [];
    for (const [z, wheelWidth, shoulder, base, top] of sections) {
        vertices.push(-wheelWidth * 0.88, base, z, wheelWidth * 0.88, base, z,
            wheelWidth, shoulder, z, wheelWidth * 0.83, top, z,
            -wheelWidth * 0.83, top, z, -wheelWidth, shoulder, z);
    }
    for (let section = 1; section < sections.length; section++) {
        for (let side = 0; side < 6; side++) {
            const a = (section - 1) * 6 + side;
            const b = (section - 1) * 6 + (side + 1) % 6;
            indices.push(a, b, b + 6, a, b + 6, a + 6);
        }
    }
    for (let side = 1; side < 5; side++) {
        const rear = (sections.length - 1) * 6;
        indices.push(0, side + 1, side, rear, rear + side, rear + side + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    const surface = geometry.toNonIndexed();
    surface.computeVertexNormals();
    geometry.dispose();
    return surface;
}

export function makeCar(scene) {
    const rig = createVehicleMesh('compact');
    scene.add(rig.root);
    return rig;
}

function makeNavigation(scene) {
    const cyan = flat(0x87fff2);
    const routeFill = flat(0x27e8e7, { transparent: true, opacity: 0.19, depthWrite: false });
    const routeGlow = flat(0x28cfcf, { transparent: true, opacity: 0.08, depthWrite: false, blending: THREE.AdditiveBlending });
    const routeEdge = flat(0x64fcdb, { transparent: true, opacity: 0.74, depthWrite: false });
    const routeDashMat = flat(0xffffff, { transparent: true, opacity: 0.85, depthWrite: false });
    const altDashMat = flat(0xc99cff, { transparent: true, opacity: 0.56, depthWrite: false });
    const altGlowMat = flat(0x9f6eff, { transparent: true, opacity: 0.14, depthWrite: false, blending: THREE.AdditiveBlending });
    const droneBeamMat = flat(0x4cf4ff, { transparent: true, opacity: 0.78, depthWrite: false, blending: THREE.AdditiveBlending });
    const droneCoreMat = flat(0xd4feff, { transparent: true, opacity: 0.95, depthWrite: false });
    const barrierBase = material(0x34304b);
    const barrierPaint = flat(0xf34b5b);
    const barrierWhite = flat(0xffceac);
    const barrierLight = flat(0xff6a69);
    const hub = flat(0x73fff4, { transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide });
    const box = new THREE.BoxGeometry(1, 1, 1);
    const arrow = new THREE.Shape();
    arrow.moveTo(-1.43, -0.65);
    arrow.lineTo(0, 0.22);
    arrow.lineTo(1.43, -0.65);
    arrow.lineTo(1.43, -0.15);
    arrow.lineTo(0, 0.75);
    arrow.lineTo(-1.43, -0.15);
    arrow.closePath();
    const arrowGeometry = new THREE.ShapeGeometry(arrow);
    arrowGeometry.rotateX(-Math.PI / 2);
    const dummy = new THREE.Object3D();

    function pool(shape, surface, max) {
        const mesh = new THREE.InstancedMesh(shape, surface, max);
        mesh.count = 0;
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        scene.add(mesh);
        return { mesh, max, count: 0 };
    }

    function put(bucket, x, y, z, w, h, d, angle, roll = 0, pitch = 0) {
        if (bucket.count >= bucket.max) return;
        dummy.position.set(x, y, z);
        dummy.scale.set(w, h, d);
        dummy.rotation.set(pitch, angle, roll, 'YXZ');
        dummy.updateMatrix();
        bucket.mesh.setMatrixAt(bucket.count++, dummy.matrix);
    }

    const bands = pool(box, routeFill, 160);
    const glows = pool(box, routeGlow, 160);
    const edges = pool(box, routeEdge, 320);
    const dashes = pool(box, routeDashMat, 360);
    const altGlows = pool(box, altGlowMat, 128);
    const altDashes = pool(box, altDashMat, 256);
    const droneBeams = pool(box, droneBeamMat, 120);
    const droneBeads = pool(box, droneCoreMat, 180);
    const arrows = pool(arrowGeometry, cyan, 768);
    const posts = pool(box, barrierBase, 128);
    const stripes = pool(box, barrierPaint, 256);
    const highlights = pool(box, barrierWhite, 256);
    const lamps = pool(box, barrierLight, 128);
    const pools = [bands, glows, edges, dashes, altGlows, altDashes, droneBeams, droneBeads, arrows, posts, stripes, highlights, lamps];
    posts.mesh.renderOrder = 2;
    arrows.mesh.renderOrder = 5;
    dashes.mesh.renderOrder = 4;
    droneBeams.mesh.renderOrder = 5;
    droneBeads.mesh.renderOrder = 6;

    const ring = new THREE.RingGeometry(3.12, 3.29, 52);
    ring.rotateX(-Math.PI / 2);
    const goal = new THREE.Group();
    scene.add(goal);
    addMesh(goal, ring, cyan, 0, 0.09, 0);
    const pulseRing = addMesh(goal, ring, hub, 0, 0.098, 0);
    const beaconGeometry = new THREE.CylinderGeometry(0.58, 1.35, 14, 16, 1, true);
    const beam = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        vertexShader: `varying vec2 vUV;
        void main() { vUV=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        fragmentShader: `varying vec2 vUV;
        void main() { gl_FragColor=vec4(.23,1.,.87, .3*pow(1.-vUV.y,1.55)); }`
    });
    addMesh(goal, beaconGeometry, beam, 0, 7.12, 0);
    const diamond = addMesh(goal, new THREE.OctahedronGeometry(0.65), cyan, 0, 3.05, 0);
    const updateWaypoint = createWaypointMarker(scene);

    function update(state, time) {
        for (const bucket of pools) bucket.count = 0;
        const isDrone = Boolean(state.isDrone);
        const route = state.route || [];
        const altRoute = state.alternateRoute || [];
        const veh = getVehicle(state.vehicleId);
        const tint = new THREE.Color(veh.routeColor);
        cyan.color.copy(tint);
        routeEdge.color.copy(tint);
        routeFill.color.copy(tint);
        routeGlow.color.copy(tint);

        // Alternate route (only draw dashes where it diverges from the primary route)
        function onPrimary(px, pz) {
            for (let j = 1; j < route.length; j++) {
                const a = j === 1 ? { x: state.x, z: state.z } : route[j - 1];
                const b = route[j];
                const sx = b.x - a.x;
                const sz = b.z - a.z;
                const sq = sx * sx + sz * sz;
                if (sq < 0.01) continue;
                const t = THREE.MathUtils.clamp(((px - a.x) * sx + (pz - a.z) * sz) / sq, 0, 1);
                if (Math.hypot(px - (a.x + sx * t), pz - (a.z + sz * t)) < 3.0) return true;
            }
            return false;
        }
        if (altRoute.length > 1) {
            let altPrev = altRoute[0];
            for (let i = 1; i < altRoute.length; i++) {
                const point = altRoute[i];
                const dx = point.x - altPrev.x;
                const dz = point.z - altPrev.z;
                const length = Math.hypot(dx, dz);
                if (length >= 0.05) {
                    const angle = Math.atan2(dx, -dz);
                    const mx = (point.x + altPrev.x) / 2;
                    const mz = (point.z + altPrev.z) / 2;
                    const ay = isDrone ? Math.max(4, state.altitude - 0.6) : 0.055;
                    if (!onPrimary(mx, mz)) {
                        put(altGlows, mx, ay - 0.008, mz, isDrone ? 0.65 : 2.1, isDrone ? 0.14 : 0.01, length, -angle);
                    }
                    const dashFirst = (time * 3.2) % 6.0;
                    for (let step = dashFirst; step <= length - 1.2; step += 6.0) {
                        const p = step / length;
                        const px = altPrev.x + dx * p;
                        const pz = altPrev.z + dz * p;
                        if (onPrimary(px, pz)) continue;
                        put(altDashes, px, ay + 0.012, pz, isDrone ? 0.25 : 0.62, isDrone ? 0.12 : 0.014, 2.3, -angle);
                    }
                }
                altPrev = point;
            }
        }

        // Primary route (animated bands + flowing chevrons + glowing dashed core line)
        let previous = { x: state.x, z: state.z };
        const flowSpeed = isDrone ? 14 : 6.4 + Math.min(8, Math.abs(state.speed || 0) * 0.45);
        for (const point of route) {
            const dx = point.x - previous.x;
            const dz = point.z - previous.z;
            const length = Math.hypot(dx, dz);
            if (length < 0.05) continue;
            const angle = Math.atan2(dx, -dz);
            const normalX = -dz / length;
            const normalZ = dx / length;
            const x = (point.x + previous.x) / 2;
            const z = (point.z + previous.z) / 2;
            put(glows, x, 0.05, z, 5.1, 0.012, length, -angle);
            put(bands, x, 0.059, z, 3.31, 0.014, length, -angle);
            for (const side of [-1, 1]) {
                put(edges, x + side * normalX * 1.62, 0.073, z + side * normalZ * 1.62, 0.075, 0.013, length, -angle);
            }
            const first = 1.1 + (time * (flowSpeed * 0.45)) % 5.2;
            for (let step = first; step <= length - 0.78; step += 5.2) {
                const progress = step / length;
                put(arrows, previous.x + dx * progress, 0.092, previous.z + dz * progress, 1, 1, 1, -angle);
            }
            const dashFirst = (time * flowSpeed) % 4.0;
            for (let step = dashFirst; step <= length - 0.8; step += 4.0) {
                const progress = step / length;
                put(dashes, previous.x + dx * progress, 0.086, previous.z + dz * progress, 0.22, 0.016, 1.4, -angle);
            }

            // Elevated drone vector beam linking drone straight along its air path
            if (isDrone) {
                const airY = Math.max(2.5, state.altitude || 9.5);
                put(droneBeams, x, airY, z, 0.28, 0.12, length, -angle);
                const beadFirst = (time * 16) % 7.5;
                for (let step = beadFirst; step <= length - 0.5; step += 7.5) {
                    const p = step / length;
                    put(droneBeads, previous.x + dx * p, airY + 0.05, previous.z + dz * p, 0.52, 0.22, 1.35, -angle);
                }
            }
            previous = point;
        }

        for (const [start, end] of state.blocked || []) {
            const x = (start.x + end.x) * 0.5;
            const z = (start.z + end.z) * 0.5;
            const angle = Math.atan2(end.x - start.x, start.z - end.z);
            const nx = Math.cos(angle);
            const nz = Math.sin(angle);
            for (const side of [-1, 1]) {
                put(posts, x + nx * 3.86 * side, 0.13, z + nz * 3.86 * side, 0.59, 0.25, 0.87, -angle);
                put(posts, x + nx * 3.86 * side, 0.77, z + nz * 3.86 * side, 0.21, 1.39, 0.31, -angle);
                put(lamps, x + nx * 3.86 * side, 1.51, z + nz * 3.86 * side, 0.25, 0.14, 0.28, -angle);
            }
            put(stripes, x, 0.82, z, 8.15, 0.48, 0.22, -angle);
            for (let index = -3; index <= 3; index++) {
                put(highlights, x + nx * index * 1.05, 0.82, z + nz * index * 1.05, 0.32, 0.51, 0.235, -angle, -0.52);
            }
        }

        for (const bucket of pools) {
            bucket.mesh.count = bucket.count;
            bucket.mesh.instanceMatrix.needsUpdate = bucket.count > 0;
        }
        barrierLight.color.setHex(Math.sin(time * 10) > 0.08 ? 0xffe6aa : 0xe94a65);
        goal.visible = Boolean(state.goal);
        if (state.goal) {
            goal.position.set(state.goal.x, 0, state.goal.z);
            const phase = (time * 0.6) % 1;
            pulseRing.scale.setScalar(1 + phase * 0.55);
            hub.opacity = (1 - phase) * 0.54;
            diamond.position.y = (isDrone ? Math.max(3.2, state.altitude || 9.5) : 3.05) + Math.sin(time * 2.4) * 0.34;
            diamond.rotation.y = time * 0.97;
        }
        updateWaypoint(state.waypoint, time, isDrone ? Math.max(2, (state.altitude || 9.5) - 2.4) : 0);
    }

    return update;
}

function protectCamera(camera, x, z) {
    const dx = camera.position.x - x;
    const dz = camera.position.z - z;
    const samples = 24;
    for (let index = 1; index <= samples; index++) {
        const progress = index / samples;
        const px = x + dx * progress;
        const pz = z + dz * progress;
        if (px < 0 || px > LIMIT || pz < 0 || pz > LIMIT) continue;
        const roadX = Math.abs(px - Math.round(px / GRID) * GRID);
        const roadZ = Math.abs(pz - Math.round(pz / GRID) * GRID);
        if (Math.min(roadX, roadZ) <= 7.4) continue;
        const clear = (index - 1) / samples;
        camera.position.x = x + dx * clear;
        camera.position.z = z + dz * clear;
        return;
    }
}

export function makeSky(scene, radius = 640) {
    const sky = addMesh(scene, new THREE.SphereGeometry(radius, 32, 20), new THREE.ShaderMaterial({
        vertexShader: skyVertex, fragmentShader: skyFragment, side: THREE.BackSide, depthWrite: false
    }), 0, 0, 0);
    sky.renderOrder = -10;
    return sky;
}

export function createCity(container) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    const nativeRatio = Math.min(window.devicePixelRatio || 1, 1.5);
    const lowestRatio = Math.min(nativeRatio, 0.6);
    let pixelRatio = nativeRatio;
    let frameTime = 1 / 60;
    let slowTime = 0;
    let fastTime = 0;
    let qualityCooldown = 0;
    renderer.setPixelRatio(pixelRatio);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    const canvas = renderer.domElement;
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, { display: 'block', width: '100%', height: '100%' });
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0xad788c, 0.0056);
    const camera = new THREE.PerspectiveCamera(54, 1, 0.1, 1100);
    const sky = makeSky(scene);

    const hemiLight = new THREE.HemisphereLight(0xffdac7, 0x594a88, 2.0);
    scene.add(hemiLight);
    const sunlight = new THREE.DirectionalLight(0xffb779, 2.25);
    sunlight.position.set(13, 31, -103);
    scene.add(sunlight);
    const bounce = new THREE.DirectionalLight(0xbcbfff, 0.6);
    bounce.position.set(30, 45, 75);
    scene.add(bounce);

    makeWorld(scene);
    const trafficPool = createTrafficPool(scene, 0.04);
    const vehicleCache = new Map();
    function getRig(id) {
        const key = id || 'compact';
        if (!vehicleCache.has(key)) {
            const rig = createVehicleMesh(key);
            rig.root.visible = false;
            scene.add(rig.root);
            vehicleCache.set(key, rig);
        }
        return vehicleCache.get(key);
    }
    let activeRig = getRig('compact');
    activeRig.root.visible = true;
    const effects = createEffects(scene);
    const cameraRig = createCameraRig();
    const updateNavigation = makeNavigation(scene);
    const raycaster = new THREE.Raycaster();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hitPoint = new THREE.Vector3();
    const pointer = new THREE.Vector2();
    const focus = new THREE.Vector3();
    const target = new THREE.Vector3();
    const cameraTarget = new THREE.Vector3();
    let lastHeading;
    let lastEventSeq = 0;
    let overview = false;
    let cameraMode = 'chase';
    let timeMode = 'sunset';
    let nightFactor = LIGHTING_PRESETS.sunset.nightFactor;
    let time = 0;
    let width = 0;
    let height = 0;

    function updateResolution(step) {
        if (!step || document.hidden) return;
        frameTime += (step - frameTime) * (1 - Math.exp(-4 * step));
        qualityCooldown = Math.max(0, qualityCooldown - step);
        slowTime = frameTime > 0.037 ? slowTime + step : 0;
        fastTime = frameTime < 0.024 ? fastTime + step : 0;
        if (qualityCooldown > 0) return;
        let next = pixelRatio;
        if (slowTime > 0.58) next = Math.max(lowestRatio, pixelRatio * 0.81);
        else if (fastTime > 3.8) next = Math.min(nativeRatio, pixelRatio * 1.13);
        if (next === pixelRatio) return;
        pixelRatio = next;
        renderer.setPixelRatio(pixelRatio);
        qualityCooldown = 0.85;
        slowTime = 0;
        fastTime = 0;
    }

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
        return { x: hitPoint.x, z: hitPoint.z };
    }

    function render(state, dt = 0) {
        const nextWidth = Math.max(1, container.clientWidth || window.innerWidth);
        const nextHeight = Math.max(1, container.clientHeight || window.innerHeight);
        if (width !== nextWidth || height !== nextHeight) {
            width = nextWidth;
            height = nextHeight;
            camera.aspect = width / height;
            camera.updateProjectionMatrix();
            renderer.setSize(width, height, false);
        }
        const step = Math.min(Math.max(dt, 0), 0.1);
        updateResolution(step);
        time += step;

        // Instant cached vehicle mesh switching
        const desiredVehicle = state.vehicleId || 'compact';
        if (activeRig.id !== desiredVehicle) {
            activeRig.root.visible = false;
            activeRig = getRig(desiredVehicle);
            activeRig.root.visible = true;
        }

        const heading = state.heading || 0;
        const velocity = state.speed || 0;
        const isDrone = Boolean(state.isDrone);
        const altitude = state.altitude || 0;
        const directionX = Math.sin(heading);
        const directionZ = -Math.cos(heading);
        const rightX = Math.cos(heading);
        const rightZ = Math.sin(heading);
        const lane = isDrone ? 0 : (state.laneOffset || 0);
        const vx = state.x + (state.visualOffsetX || 0) + rightX * lane;
        const vz = state.z + (state.visualOffsetZ || 0) + rightZ * lane;

        activeRig.root.position.set(vx, 0, vz);
        activeRig.root.rotation.y = -heading;
        const hoverBob = isDrone ? Math.sin(time * 4.4) * 0.24 : (Math.abs(velocity) > 0.03 ? Math.sin(time * 22) * 0.018 : 0);
        activeRig.shell.position.y = altitude + hoverBob;

        const turn = lastHeading === undefined ? 0 : Math.atan2(Math.sin(heading - lastHeading), Math.cos(heading - lastHeading));
        const targetRoll = state.bank !== undefined ? state.bank : THREE.MathUtils.clamp(turn * 1.4, -0.14, 0.14);
        const targetPitch = state.pitch !== undefined ? -state.pitch : 0;
        const ease = step > 0 ? 1 - Math.exp(-step * 11) : 1;
        activeRig.shell.rotation.z = THREE.MathUtils.lerp(activeRig.shell.rotation.z, -targetRoll, ease);
        activeRig.shell.rotation.x = THREE.MathUtils.lerp(activeRig.shell.rotation.x, targetPitch, ease);

        const shadowScale = isDrone ? Math.max(0.55, 1.0 - altitude * 0.025) : 1.0;
        activeRig.groundShadow.scale.set(
            (isDrone ? 2.1 : activeRig.id === 'suv' ? 1.98 : activeRig.id === 'sports' ? 1.88 : 1.7) * shadowScale,
            (isDrone ? 2.1 : activeRig.id === 'suv' ? 3.62 : activeRig.id === 'sports' ? 3.45 : 3.23) * shadowScale,
            1
        );
        if (activeRig.groundShadow.material) {
            activeRig.groundShadow.material.opacity = isDrone ? Math.max(0.14, 0.34 - altitude * 0.01) : 0.38;
        }

        for (const wheel of activeRig.wheels) wheel.rotation.x -= velocity * step / (activeRig.wheelRadius || 0.46);
        for (const pivot of activeRig.frontPivots) pivot.rotation.y = -(state.steerAngle || 0);
        for (const rotor of activeRig.rotors) {
            const spinDir = rotor.userData.spinDir || 1;
            rotor.rotation.y += step * (state.boosting ? 46 : 32) * spinDir;
        }
        activeRig.setEffects({
            brake: state.brakeAmount || 0,
            boost: state.boosting ? 1 : 0,
            reverse: Boolean(state.reversing),
            night: nightFactor,
            time,
            speed: velocity,
        });

        // Update living AI traffic + flashing red/blue Police Interceptor
        trafficPool.update(state.traffic || [], state.police || null, time);

        // Handle gameplay VFX events
        if (state.event && state.event.seq !== lastEventSeq) {
            lastEventSeq = state.event.seq;
            const ex = state.event.x ?? vx;
            const ez = state.event.z ?? vz;
            const hex = new THREE.Color(getVehicle(desiredVehicle).glow).getHex();
            if (state.event.type === 'reroute') {
                effects.pulseRing({ x: vx, y: altitude + 0.16, z: vz, from: 1.5, to: 8.5, life: 0.5, hex });
                effects.burst({ x: vx, y: altitude + 0.5, z: vz, count: 10, speed: 6, up: 2.5, hex, life: 0.4 });
                cameraRig.kick(0.18);
            } else if (state.event.type === 'impact') {
                effects.burst({ x: ex, y: 0.85, z: ez, count: 20, speed: 9.5, up: 5.0, hex: 0xffc861, life: 0.42, size: 0.22 });
                effects.pulseRing({ x: ex, y: 0.25, z: ez, from: 0.8, to: 6.2, life: 0.35, hex: 0xff704d });
                cameraRig.kick(0.55);
            } else if (state.event.type === 'waypoint') {
                effects.pulseRing({ x: ex, y: 0.2, z: ez, from: 1.6, to: 11, life: 0.65, hex: 0xc89bff });
                effects.burst({ x: ex, y: 0.8, z: ez, count: 14, speed: 7, up: 4.5, hex: 0xd9a8ff, life: 0.55 });
                cameraRig.kick(0.22);
            } else if (state.event.type === 'vehicle') {
                effects.pulseRing({ x: vx, y: altitude + 0.3, z: vz, from: 1.0, to: 9.5, life: 0.55, hex });
                effects.burst({ x: vx, y: altitude + 0.8, z: vz, count: 22, speed: 8.5, up: 4, hex, life: 0.5 });
                cameraRig.kick(0.38);
            } else if (state.event.type === 'boost') {
                effects.pulseRing({ x: vx, y: altitude + 0.18, z: vz, from: 1.2, to: 6.5, life: 0.36, hex });
                cameraRig.kick(0.3);
            } else if (state.event.type === 'delivered') {
                effects.pulseRing({ x: ex, y: 0.22, z: ez, from: 2.0, to: 18, life: 0.9, hex: 0xffda4b });
                effects.confetti({ x: ex, y: 2.4, z: ez, count: 40 });
                cameraRig.kick(0.5);
            }
        }

        effects.updateDroneTelemetry({
            active: isDrone, x: vx, z: vz, altitude: altitude + hoverBob, groundY: 0.06, time, boosting: state.boosting,
        });
        effects.emitVehicleTrails({
            dt: step, x: vx, z: vz, heading, speed: velocity, altitude: altitude + hoverBob,
            isDrone, boosting: state.boosting, drifting: state.drifting, brake: state.brakeAmount || 0,
            wheelOffsets: activeRig.rearPositions, groundY: 0.05,
            accentHex: new THREE.Color(getVehicle(desiredVehicle).glow).getHex(),
        });
        effects.update(step);

        // Dynamic camera polish (Chase / Close / Overview + drift whip + micro-shake)
        cameraRig.updateFov(camera, {
            aspect: width / height, speed: velocity, boosting: state.boosting, isDrone, overview, cameraMode, step,
        });
        const speedZoom = Math.min(Math.abs(velocity) * 0.095, 4.2) + (state.boosting ? 2.2 : 0);
        if (cameraMode === 'overview') {
            cameraTarget.set(vx - directionX * 36, 62, vz - directionZ * 36);
            target.set(vx + directionX * 26, 0, vz + directionZ * 26);
        } else if (isDrone) {
            const trailDist = (cameraMode === 'close' ? 11.5 : 16.5) + speedZoom;
            cameraTarget.set(vx - directionX * trailDist, altitude + (cameraMode === 'close' ? 5.2 : 9.4), vz - directionZ * trailDist);
            target.set(vx + directionX * 22, Math.max(0.5, altitude - 2.0), vz + directionZ * 22);
        } else if (cameraMode === 'close') {
            const trailDist = 7.2 + speedZoom * 0.35;
            cameraTarget.set(vx - directionX * trailDist, 2.75, vz - directionZ * trailDist);
            target.set(vx + directionX * 18, 1.05, vz + directionZ * 18);
        } else {
            const trailingDistance = 10.9 + speedZoom;
            cameraTarget.set(vx - directionX * trailingDistance, 4.55 + speedZoom * 0.16, vz - directionZ * trailingDistance);
            target.set(vx + directionX * 17.5, 1.25, vz + directionZ * 17.5);
        }

        if (lastHeading === undefined || camera.position.distanceTo(cameraTarget) > 65) {
            camera.position.copy(cameraTarget);
            focus.copy(target);
        } else {
            camera.position.lerp(cameraTarget, 1 - Math.exp(-step * (cameraMode === 'overview' ? 5.5 : 9.5)));
            focus.lerp(target, 1 - Math.exp(-step * (cameraMode === 'overview' ? 6.5 : 10.5)));
        }
        if (!isDrone && cameraMode !== 'overview') protectCamera(camera, vx, vz);
        cameraRig.applyShake(camera, step, time);
        lastHeading = heading;
        camera.up.copy(UP);
        camera.lookAt(focus);
        sky.position.copy(camera.position);
        updateNavigation({ ...state, x: vx, z: vz }, time);
        renderer.render(scene, camera);
    }

    function dispose() {
        const disposed = new Set();
        scene.traverse(object => {
            for (const resource of [object.geometry, object.material, ...(object.material?.map && !object.material.blending ? [object.material.map] : [])]) {
                if (!resource || disposed.has(resource)) continue;
                resource.dispose();
                disposed.add(resource);
            }
        });
        renderer.dispose();
        canvas.remove();
    }

    return { render, dispose, setOverview, cycleCamera, cycleTimeOfDay, screenToWorld };
}
