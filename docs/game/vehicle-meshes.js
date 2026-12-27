import * as THREE from 'three';

const TAU = Math.PI * 2;

function material(color, settings = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...settings });
}

function flat(color, settings = {}) {
  return new THREE.MeshBasicMaterial({ color, ...settings });
}

function addMesh(parent, geometry, surface, x = 0, y = 0, z = 0) {
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}

function makeBatches(parent) {
  const entries = new Map();
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const dummy = new THREE.Object3D();

  function item(surface, x, y, z, width, height, depth, angle = 0, geometry = boxGeometry, tilt = 0, roll = 0) {
    if (!entries.has(surface)) entries.set(surface, new Map());
    const geometries = entries.get(surface);
    if (!geometries.has(geometry)) geometries.set(geometry, []);
    dummy.position.set(x, y, z);
    dummy.scale.set(width, height, depth);
    dummy.rotation.set(tilt, angle, roll);
    dummy.updateMatrix();
    geometries.get(geometry).push(dummy.matrix.clone());
  }

  function addAll() {
    for (const [surface, geometries] of entries) {
      for (const [geometry, matrices] of geometries) {
        const mesh = new THREE.InstancedMesh(geometry, surface, matrices.length);
        for (let i = 0; i < matrices.length; i++) mesh.setMatrixAt(i, matrices[i]);
        mesh.computeBoundingSphere();
        parent.add(mesh);
      }
    }
  }

  return { item, addAll, boxGeometry };
}

function loft(sections) {
  const vertices = [];
  const indices = [];
  for (const [z, wheelWidth, shoulder, base, top] of sections) {
    vertices.push(
      -wheelWidth * 0.88, base, z,
      wheelWidth * 0.88, base, z,
      wheelWidth, shoulder, z,
      wheelWidth * 0.83, top, z,
      -wheelWidth * 0.83, top, z,
      -wheelWidth, shoulder, z
    );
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

let cachedHeadlightTex = null;
function headlightTexture() {
  if (cachedHeadlightTex) return cachedHeadlightTex;
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createLinearGradient(0, 256, 0, 0);
  grad.addColorStop(0.0, 'rgba(255, 246, 210, 0.92)');
  grad.addColorStop(0.35, 'rgba(255, 244, 200, 0.45)');
  grad.addColorStop(1.0, 'rgba(255, 240, 190, 0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(50, 256);
  ctx.lineTo(78, 256);
  ctx.lineTo(124, 0);
  ctx.lineTo(4, 0);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedHeadlightTex = tex;
  return tex;
}

function makeHeadlightPools(parent, spreadX = 0.85, zFront = -2.3) {
  const beamGeo = new THREE.PlaneGeometry(5.6, 20);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    map: headlightTexture(),
    transparent: true,
    opacity: 0.14,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const poolL = addMesh(parent, beamGeo, beamMat, -spreadX, 0.065, zFront - 9.8);
  const poolR = addMesh(parent, beamGeo, beamMat, spreadX, 0.065, zFront - 9.8);
  return { beamMat, pools: [poolL, poolR] };
}

function buildWheels(shell, { sides, zPositions, y, radius, width, rimRadius, rubber, wheelMetal, trim, spokeCount = 5 }) {
  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 20);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(rimRadius, rimRadius, 0.045, 16);
  rimGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(rimRadius * 0.36, rimRadius * 0.36, 0.055, 12);
  hubGeo.rotateZ(Math.PI / 2);
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);

  const wheels = [];
  const frontPivots = [];
  const rearPositions = [];

  for (const side of sides) {
    for (const z of zPositions) {
      const pivot = new THREE.Group();
      pivot.position.set(side, y, z);
      shell.add(pivot);
      const wheel = new THREE.Group();
      pivot.add(wheel);
      const sign = Math.sign(side);
      addMesh(wheel, tireGeo, rubber);
      addMesh(wheel, rimGeo, wheelMetal, sign * (width * 0.505), 0, 0);
      addMesh(wheel, hubGeo, trim, sign * (width * 0.58), 0, 0);
      const spokes = makeBatches(wheel);
      for (let i = 0; i < spokeCount; i++) {
        const angle = TAU * i / spokeCount;
        spokes.item(
          trim,
          sign * (width * 0.59),
          Math.cos(angle) * (rimRadius * 0.65),
          Math.sin(angle) * (rimRadius * 0.65),
          0.025,
          rimRadius * 0.62,
          0.054,
          0,
          boxGeo,
          angle
        );
      }
      spokes.addAll();
      wheels.push(wheel);
      if (z < 0) frontPivots.push(pivot);
      else rearPositions.push([side, 0.08, z]);
    }
  }
  return { wheels, frontPivots, rearPositions };
}

function makeShadow(parent, scaleX, scaleZ) {
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x170d28, transparent: true, opacity: 0.38, depthWrite: false,
  });
  const groundShadow = addMesh(parent, new THREE.CircleGeometry(1, 24), shadowMat, 0.16, 0.052, 0.44);
  groundShadow.rotation.x = -Math.PI / 2;
  groundShadow.scale.set(scaleX, scaleZ, 1);
  return groundShadow;
}

function createCompactMesh() {
  const root = new THREE.Group();
  const shell = new THREE.Group();
  root.add(shell);

  const paint = material(0xffc521, { roughness: 0.26, metalness: 0.22, emissive: 0xc57908, emissiveIntensity: 0.32 });
  const paintLight = material(0xffe05a, { roughness: 0.31, metalness: 0.18, emissive: 0xcf900e, emissiveIntensity: 0.19 });
  const trim = material(0x161b2c, { roughness: 0.42, metalness: 0.18 });
  const glass = material(0x33466e, { roughness: 0.18, metalness: 0.6 });
  const rubber = material(0x161621);
  const wheelMetal = material(0xacaab8, { roughness: 0.25, metalness: 0.6 });
  const tailMat = flat(0xff284f);
  const tailHotMat = flat(0xffa4aa);
  const reverseMat = flat(0xffffff, { transparent: true, opacity: 0.0 });
  const headlight = flat(0xe4f9ff);
  const plate = flat(0xd7dcdd);
  const plateInk = flat(0x3e4563);
  const boostMat = flat(0x7af5ff, { transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const groundShadow = makeShadow(root, 1.7, 3.23);
  const headlights = makeHeadlightPools(root, 0.8, -2.2);

  const batches = makeBatches(shell);
  const box = batches.item;

  addMesh(shell, loft([
    [-2.27, 0.98, 0.57, 0.29, 0.69], [-1.77, 1.18, 0.72, 0.28, 0.86],
    [-0.95, 1.14, 0.76, 0.28, 0.92], [0.35, 1.16, 0.74, 0.28, 0.95],
    [1.32, 1.21, 0.77, 0.28, 0.99], [2.05, 1.13, 0.77, 0.29, 0.95],
    [2.19, 1.02, 0.66, 0.35, 0.87],
  ]), paint);
  addMesh(shell, loft([
    [-0.97, 0.93, 0.78, 0.76, 0.94], [-0.36, 0.83, 1.19, 0.82, 1.46],
    [0.62, 0.84, 1.21, 0.84, 1.46], [1.54, 0.97, 0.82, 0.8, 1.01],
  ]), glass);
  addMesh(shell, loft([
    [-0.4, 0.69, 1.438, 1.431, 1.471], [-0.27, 0.73, 1.453, 1.431, 1.49],
    [0.53, 0.73, 1.45, 1.431, 1.487], [0.69, 0.67, 1.412, 1.4, 1.429],
  ]), paintLight);

  box(trim, 0, 0.37, 2.12, 1.9, 0.23, 0.28);
  box(trim, 0, 0.67, 2.19, 2.01, 0.24, 0.07);
  box(plate, 0, 0.66, 2.232, 0.37, 0.13, 0.018);
  for (const x of [-0.1, -0.02, 0.057, 0.126]) box(plateInk, x, 0.66, 2.244, 0.031, 0.061, 0.008);
  box(trim, 0, 0.39, -2.212, 1.58, 0.22, 0.24);
  box(trim, 0, 0.51, -2.27, 1.04, 0.18, 0.09);
  box(trim, 0, 1.073, 1.99, 2.25, 0.085, 0.29);
  box(paintLight, 0, 1.12, 2.01, 2.28, 0.029, 0.27);

  const boostFlames = [];
  for (const side of [-1, 1]) {
    box(paintLight, side * 0.71, 0.99, 1.88, 0.105, 0.2, 0.13);
    box(paintLight, side * 1.07, 0.98, -0.56, 0.26, 0.135, 0.31);
    box(trim, side * 1.135, 0.42, 0.04, 0.11, 0.14, 1.49);
    box(trim, side * 1.099, 0.76, 0.42, 0.035, 0.048, 0.22);
    addMesh(shell, new THREE.BoxGeometry(0.53, 0.114, 0.042), tailMat, side * 0.733, 0.742, 2.237);
    addMesh(shell, new THREE.BoxGeometry(0.48, 0.04, 0.015), tailHotMat, side * 0.728, 0.759, 2.261);
    addMesh(shell, new THREE.BoxGeometry(0.16, 0.075, 0.03), reverseMat, side * 0.52, 0.65, 2.255);
    box(tailMat, side * 0.86, 0.69, 2.237, 0.29, 0.048, 0.04);
    box(headlight, side * 0.69, 0.637, -2.26, 0.41, 0.082, 0.045);
    box(wheelMetal, side * 0.75, 0.353, 2.262, 0.19, 0.126, 0.035);
    const flame = addMesh(shell, new THREE.ConeGeometry(0.14, 0.95, 8), boostMat, side * 0.75, 0.35, 2.75);
    flame.rotation.x = Math.PI / 2;
    boostFlames.push(flame);
  }
  batches.addAll();

  const wheelRig = buildWheels(shell, {
    sides: [-1.095, 1.095], zPositions: [-1.45, 1.39],
    y: 0.46, radius: 0.47, width: 0.28, rimRadius: 0.29,
    rubber, wheelMetal, trim, spokeCount: 5,
  });

  return {
    id: "compact",
    kind: "ground",
    root,
    shell,
    wheels: wheelRig.wheels,
    frontPivots: wheelRig.frontPivots,
    rearPositions: wheelRig.rearPositions,
    rotors: [],
    groundShadow,
    wheelRadius: 0.46,
    setEffects({ brake = 0, boost = 0, reverse = false, night = 0 }) {
      tailMat.color.setHex(brake > 0.15 ? 0xff4468 : 0xbb1d3b);
      tailHotMat.color.setHex(brake > 0.15 ? 0xffe4e6 : 0xff6e7a);
      reverseMat.opacity = reverse ? 0.95 : 0;
      headlights.beamMat.opacity = 0.04 + night * 0.22;
      boostMat.opacity = boost * 0.72;
      for (const flame of boostFlames) {
        flame.visible = boost > 0.05;
        flame.scale.set(0.8 + boost * 0.4, 0.55 + boost * 1.15, 0.8 + boost * 0.4);
      }
    },
  };
}

function createSuvMesh() {
  const root = new THREE.Group();
  const shell = new THREE.Group();
  root.add(shell);

  const paint = material(0x2ca088, { roughness: 0.36, metalness: 0.16, emissive: 0x0e493d, emissiveIntensity: 0.25 });
  const paintLight = material(0x61dbc0, { roughness: 0.32, metalness: 0.15, emissive: 0x166858, emissiveIntensity: 0.18 });
  const trim = material(0x1b202b, { roughness: 0.55, metalness: 0.12 });
  const skid = material(0x8893a4, { roughness: 0.35, metalness: 0.45 });
  const glass = material(0x283f52, { roughness: 0.16, metalness: 0.55 });
  const rubber = material(0x15151d);
  const wheelMetal = material(0xb5bcc7, { roughness: 0.3, metalness: 0.55 });
  const tailMat = flat(0xff2c4d);
  const reverseMat = flat(0xffffff, { transparent: true, opacity: 0.0 });
  const amber = flat(0xffbe55);
  const headlight = flat(0xe8fbff);
  const boostMat = flat(0x5dffdb, { transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const groundShadow = makeShadow(root, 1.98, 3.62);
  const headlights = makeHeadlightPools(root, 0.92, -2.5);

  const batches = makeBatches(shell);
  const box = batches.item;

  addMesh(shell, loft([
    [-2.48, 1.15, 0.88, 0.40, 1.14], [-2.0, 1.28, 0.92, 0.39, 1.20],
    [-1.02, 1.30, 0.95, 0.39, 1.24], [0.85, 1.31, 0.96, 0.39, 1.25],
    [2.18, 1.28, 0.94, 0.41, 1.22], [2.42, 1.16, 0.82, 0.46, 1.12],
  ]), paint);
  addMesh(shell, loft([
    [-1.08, 1.07, 1.18, 1.06, 1.25], [-0.52, 1.02, 1.56, 1.12, 1.92],
    [1.62, 1.04, 1.58, 1.12, 1.92], [2.10, 1.08, 1.24, 1.08, 1.28],
  ]), glass);
  addMesh(shell, loft([
    [-0.56, 0.93, 1.93, 1.88, 1.99], [1.66, 0.94, 1.93, 1.88, 1.99],
  ]), paintLight);

  box(trim, 0, 2.04, 0.56, 1.76, 0.08, 2.05);
  for (const side of [-0.84, 0.84]) box(skid, side, 2.07, 0.56, 0.07, 0.12, 2.15);
  for (const rz of [-0.3, 0.45, 1.2]) box(trim, 0, 2.11, rz, 1.74, 0.05, 0.08);
  box(amber, 0, 2.08, -0.45, 1.2, 0.07, 0.09);

  box(trim, 0, 0.56, 2.40, 2.28, 0.34, 0.32);
  box(skid, 0, 0.44, 2.48, 1.5, 0.18, 0.12);
  box(trim, 0, 0.56, -2.44, 2.15, 0.34, 0.28);
  box(skid, 0, 0.44, -2.52, 1.4, 0.18, 0.12);

  const spare = addMesh(shell, new THREE.CylinderGeometry(0.46, 0.46, 0.28, 18), rubber, 0, 1.12, 2.55);
  spare.rotation.x = Math.PI / 2;
  const spareRim = addMesh(shell, new THREE.CylinderGeometry(0.25, 0.25, 0.31, 14), paintLight, 0, 1.12, 2.56);
  spareRim.rotation.x = Math.PI / 2;

  const boostFlames = [];
  for (const side of [-1, 1]) {
    box(trim, side * 1.28, 0.52, 0.05, 0.16, 0.18, 2.05);
    box(paintLight, side * 1.20, 1.12, -0.58, 0.28, 0.18, 0.34);
    box(headlight, side * 0.80, 0.90, -2.52, 0.48, 0.17, 0.06);
    box(amber, side * 1.07, 0.90, -2.49, 0.12, 0.14, 0.06);
    box(tailMat, side * 0.96, 1.04, 2.44, 0.26, 0.38, 0.07);
    addMesh(shell, new THREE.BoxGeometry(0.20, 0.11, 0.05), reverseMat, side * 0.72, 0.88, 2.46);
    const flame = addMesh(shell, new THREE.ConeGeometry(0.18, 1.05, 8), boostMat, side * 0.68, 0.44, 2.95);
    flame.rotation.x = Math.PI / 2;
    boostFlames.push(flame);
  }
  batches.addAll();

  const wheelRig = buildWheels(shell, {
    sides: [-1.24, 1.24], zPositions: [-1.52, 1.54],
    y: 0.54, radius: 0.55, width: 0.36, rimRadius: 0.33,
    rubber, wheelMetal, trim, spokeCount: 6,
  });

  return {
    id: "suv",
    kind: "ground",
    root,
    shell,
    wheels: wheelRig.wheels,
    frontPivots: wheelRig.frontPivots,
    rearPositions: wheelRig.rearPositions,
    rotors: [],
    groundShadow,
    wheelRadius: 0.54,
    setEffects({ brake = 0, boost = 0, reverse = false, night = 0 }) {
      tailMat.color.setHex(brake > 0.15 ? 0xff5a6f : 0xc01d3b);
      reverseMat.opacity = reverse ? 0.95 : 0;
      headlights.beamMat.opacity = 0.05 + night * 0.26;
      boostMat.opacity = boost * 0.72;
      for (const flame of boostFlames) {
        flame.visible = boost > 0.05;
        flame.scale.set(0.9 + boost * 0.4, 0.55 + boost * 1.25, 0.9 + boost * 0.4);
      }
    },
  };
}

function createSportsMesh() {
  const root = new THREE.Group();
  const shell = new THREE.Group();
  root.add(shell);

  const paint = material(0xff2e58, { roughness: 0.20, metalness: 0.38, emissive: 0x8f0d2b, emissiveIntensity: 0.34 });
  const paintLight = material(0xff7d95, { roughness: 0.24, metalness: 0.3, emissive: 0x99203b, emissiveIntensity: 0.2 });
  const carbon = material(0x161822, { roughness: 0.38, metalness: 0.28 });
  const glass = material(0x212c46, { roughness: 0.12, metalness: 0.72 });
  const rubber = material(0x121218);
  const wheelMetal = material(0xf0b565, { roughness: 0.22, metalness: 0.72 });
  const tailMat = flat(0xff2454);
  const tailBarMat = flat(0xff9eb0);
  const reverseMat = flat(0xffffff, { transparent: true, opacity: 0.0 });
  const headlight = flat(0xfff4dd);
  const boostMat = flat(0xff8e47, { transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
  const groundShadow = makeShadow(root, 1.88, 3.45);
  const headlights = makeHeadlightPools(root, 0.88, -2.4);

  const batches = makeBatches(shell);
  const box = batches.item;

  addMesh(shell, loft([
    [-2.52, 0.92, 0.42, 0.20, 0.52], [-1.92, 1.26, 0.62, 0.20, 0.74],
    [-0.90, 1.24, 0.67, 0.20, 0.80], [0.55, 1.28, 0.69, 0.20, 0.84],
    [1.62, 1.32, 0.72, 0.22, 0.89], [2.32, 1.22, 0.64, 0.26, 0.80],
    [2.44, 1.12, 0.56, 0.30, 0.72],
  ]), paint);
  addMesh(shell, loft([
    [-1.08, 0.92, 0.74, 0.69, 0.81], [-0.28, 0.80, 1.09, 0.72, 1.22],
    [0.52, 0.81, 1.10, 0.72, 1.22], [1.62, 0.96, 0.72, 0.72, 0.86],
  ]), glass);
  addMesh(shell, loft([
    [-0.3, 0.68, 1.21, 1.19, 1.25], [0.56, 0.68, 1.21, 1.19, 1.25],
  ]), paintLight);

  box(paintLight, 0, 0.82, -1.55, 0.34, 0.03, 1.72, 0, undefined, 0.14);
  box(carbon, 0, 0.26, 2.38, 2.28, 0.22, 0.24);
  box(carbon, 0, 0.22, -2.44, 2.22, 0.12, 0.36);

  box(carbon, 0, 1.28, 2.18, 2.66, 0.065, 0.42);
  box(paintLight, 0, 1.31, 2.20, 2.68, 0.025, 0.12);
  for (const side of [-1, 1]) {
    box(carbon, side * 1.32, 1.24, 2.18, 0.06, 0.32, 0.50);
    box(carbon, side * 0.66, 1.02, 2.16, 0.08, 0.52, 0.28);
    box(carbon, side * 1.25, 0.30, 0.05, 0.14, 0.12, 1.82);
    box(headlight, side * 0.79, 0.53, -2.44, 0.48, 0.065, 0.08);
    box(paintLight, side * 1.14, 0.82, -0.45, 0.28, 0.10, 0.26);
  }
  addMesh(shell, new THREE.BoxGeometry(2.14, 0.10, 0.05), tailMat, 0, 0.66, 2.43);
  addMesh(shell, new THREE.BoxGeometry(2.04, 0.038, 0.02), tailBarMat, 0, 0.66, 2.46);
  addMesh(shell, new THREE.BoxGeometry(0.45, 0.055, 0.03), reverseMat, 0, 0.55, 2.45);

  const boostFlames = [];
  for (const x of [-0.42, 0.42]) {
    box(wheelMetal, x, 0.30, 2.46, 0.22, 0.14, 0.08);
    const flame = addMesh(shell, new THREE.ConeGeometry(0.16, 1.45, 8), boostMat, x, 0.30, 3.05);
    flame.rotation.x = Math.PI / 2;
    boostFlames.push(flame);
  }
  batches.addAll();

  const wheelRig = buildWheels(shell, {
    sides: [-1.18, 1.18], zPositions: [-1.52, 1.48],
    y: 0.44, radius: 0.45, width: 0.34, rimRadius: 0.30,
    rubber, wheelMetal, trim: carbon, spokeCount: 7,
  });

  return {
    id: "sports",
    kind: "ground",
    root,
    shell,
    wheels: wheelRig.wheels,
    frontPivots: wheelRig.frontPivots,
    rearPositions: wheelRig.rearPositions,
    rotors: [],
    groundShadow,
    wheelRadius: 0.44,
    setEffects({ brake = 0, boost = 0, reverse = false, night = 0 }) {
      tailMat.color.setHex(brake > 0.15 ? 0xff4c75 : 0xc61c42);
      tailBarMat.color.setHex(brake > 0.15 ? 0xfff0f2 : 0xff7b95);
      reverseMat.opacity = reverse ? 0.95 : 0;
      headlights.beamMat.opacity = 0.06 + night * 0.26;
      boostMat.opacity = boost * 0.92;
      for (const flame of boostFlames) {
        flame.visible = boost > 0.05;
        flame.scale.set(0.85 + boost * 0.5, 0.65 + boost * 1.55, 0.85 + boost * 0.5);
      }
    },
  };
}

function createDroneMesh() {
  const root = new THREE.Group();
  const shell = new THREE.Group();
  root.add(shell);

  const chassis = material(0x182235, { roughness: 0.28, metalness: 0.62, emissive: 0x091628, emissiveIntensity: 0.3 });
  const shellTop = material(0xdff8ff, { roughness: 0.22, metalness: 0.35, emissive: 0x1e607a, emissiveIntensity: 0.2 });
  const cyanMat = flat(0x4bf4ff);
  const cyanSoft = flat(0x3be6ff, { transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const strobeMat = flat(0xffb84d);
  const cargoMat = material(0xffcf3d, { roughness: 0.35, metalness: 0.2, emissive: 0x8a5b08, emissiveIntensity: 0.25 });
  const rotorMat = flat(0x9ffaff, { transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
  const ductMat = material(0x213047, { roughness: 0.3, metalness: 0.55 });
  const ringMat = flat(0x40f3ff, { transparent: true, opacity: 0.78, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const groundShadow = makeShadow(root, 2.0, 2.0);
  groundShadow.material.opacity = 0.28;

  addMesh(shell, new THREE.CylinderGeometry(0.95, 1.12, 0.46, 6), chassis, 0, 0.28, 0);
  addMesh(shell, new THREE.CylinderGeometry(0.68, 0.88, 0.28, 6), shellTop, 0, 0.56, -0.05);
  addMesh(shell, new THREE.BoxGeometry(0.9, 0.16, 0.45), cyanMat, 0, 0.32, -1.0);
  addMesh(shell, new THREE.BoxGeometry(0.55, 0.08, 0.14), strobeMat, 0, 0.42, 1.02);
  addMesh(shell, new THREE.CylinderGeometry(0.22, 0.28, 0.18, 12), chassis, 0, -0.02, 0);
  addMesh(shell, new THREE.BoxGeometry(0.96, 0.48, 1.06), cargoMat, 0, -0.34, 0);
  addMesh(shell, new THREE.BoxGeometry(0.98, 0.09, 0.18), cyanMat, 0, -0.34, -0.5);
  const scanCone = addMesh(shell, new THREE.ConeGeometry(1.15, 2.3, 18, 1, true), cyanSoft, 0, -1.65, -0.25);
  scanCone.material = cyanSoft.clone();
  scanCone.material.opacity = 0.12;

  const rotors = [];
  const thrustRings = [];
  const armOffsets = [
    [-1.42, -1.24], [1.42, -1.24],
    [-1.42, 1.24], [1.42, 1.24],
  ];
  const armGeo = new THREE.BoxGeometry(0.20, 0.14, 1.95);
  const ductGeo = new THREE.TorusGeometry(0.76, 0.075, 10, 24);
  ductGeo.rotateX(Math.PI / 2);
  const glowRingGeo = new THREE.RingGeometry(0.56, 0.72, 24);
  glowRingGeo.rotateX(-Math.PI / 2);
  const discGeo = new THREE.CircleGeometry(0.66, 20);
  discGeo.rotateX(-Math.PI / 2);
  const bladeGeo = new THREE.BoxGeometry(1.24, 0.03, 0.11);

  for (const [index, [ax, az]] of armOffsets.entries()) {
    const angle = Math.atan2(ax, az);
    const arm = addMesh(shell, armGeo, chassis, ax * 0.5, 0.25, az * 0.5);
    arm.rotation.y = angle;
    addMesh(shell, ductGeo, ductMat, ax, 0.34, az);
    const thrustRing = addMesh(shell, glowRingGeo, ringMat.clone(), ax, 0.24, az);
    thrustRings.push(thrustRing);
    addMesh(shell, discGeo, rotorMat, ax, 0.38, az);

    const spinner = new THREE.Group();
    spinner.position.set(ax, 0.41, az);
    addMesh(spinner, bladeGeo, shellTop);
    const cross = addMesh(spinner, bladeGeo, shellTop);
    cross.rotation.y = Math.PI / 2;
    spinner.userData.spinDir = index % 2 === 0 ? 1 : -1;
    shell.add(spinner);
    rotors.push(spinner);
  }

  return {
    id: "drone",
    kind: "air",
    root,
    shell,
    wheels: [],
    frontPivots: [],
    rearPositions: armOffsets.map(([x, z]) => [x, 0.2, z]),
    rotors,
    groundShadow,
    wheelRadius: 0.46,
    setEffects({ boost = 0, time = 0, speed = 0, night = 0 }) {
      const pulse = 0.55 + Math.sin(time * 9) * 0.25;
      strobeMat.color.setHex(Math.sin(time * 12) > 0.2 ? 0xffd27a : 0xff5a7a);
      scanCone.material.opacity = 0.08 + boost * 0.12 + pulse * 0.04 + night * 0.08;
      scanCone.scale.setScalar(0.95 + Math.min(0.45, Math.abs(speed) * 0.012));
      for (const ring of thrustRings) {
        ring.material.opacity = 0.45 + boost * 0.45 + Math.sin(time * 14) * 0.08;
        ring.scale.setScalar(0.95 + boost * 0.22);
      }
      rotorMat.opacity = 0.28 + Math.min(0.32, Math.abs(speed) * 0.01) + boost * 0.2;
    },
  };
}

export function createVehicleMesh(vehicleId) {
  switch (vehicleId) {
    case "suv":
      return createSuvMesh();
    case "sports":
      return createSportsMesh();
    case "drone":
      return createDroneMesh();
    case "compact":
    default:
      return createCompactMesh();
  }
}

// Lightweight stylized ambient NPC / Police Interceptor car meshes
const sharedTrafficBodyGeo = new THREE.BoxGeometry(1.9, 0.62, 4.1);
const sharedTrafficCabGeo = new THREE.BoxGeometry(1.62, 0.52, 2.1);
const sharedTrafficWheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.26, 10).rotateZ(Math.PI / 2);
const sharedWheelMat = flat(0x181822);
const sharedGlassMat = flat(0x28344c);
const sharedHeadMat = flat(0xfff5d8);
const sharedTailMat = flat(0xff2c55);
const sharedShadowGeo = new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2);
const sharedShadowMat = new THREE.MeshBasicMaterial({ color: 0x150d24, transparent: true, opacity: 0.32, depthWrite: false });

export function createTrafficCarMesh(colorHex = 0x7b8ea8, isPolice = false) {
  const root = new THREE.Group();
  const bodyMat = material(isPolice ? 0x141a2b : colorHex, { roughness: 0.38, metalness: 0.24 });
  const body = addMesh(root, sharedTrafficBodyGeo, bodyMat, 0, 0.58, 0);
  const cabMat = isPolice ? material(0xf0f4ff, { roughness: 0.3 }) : bodyMat;
  addMesh(root, sharedTrafficCabGeo, cabMat, 0, 1.08, 0.15);
  addMesh(root, new THREE.BoxGeometry(1.68, 0.34, 1.75), sharedGlassMat, 0, 1.06, 0.12);
  const sh = addMesh(root, sharedShadowGeo, sharedShadowMat, 0.12, 0.045, 0.25);
  sh.scale.set(1.45, 2.85, 1);

  for (const sx of [-0.92, 0.92]) {
    for (const sz of [-1.25, 1.25]) addMesh(root, sharedTrafficWheelGeo, sharedWheelMat, sx, 0.38, sz);
  }
  for (const sx of [-0.62, 0.62]) {
    addMesh(root, new THREE.BoxGeometry(0.38, 0.14, 0.06), sharedHeadMat, sx, 0.62, -2.06);
    addMesh(root, new THREE.BoxGeometry(0.42, 0.14, 0.06), sharedTailMat, sx, 0.62, 2.06);
  }

  let redLight = null;
  let blueLight = null;
  if (isPolice) {
    const redMat = flat(0xff2b4a);
    const blueMat = flat(0x3596ff);
    redLight = addMesh(root, new THREE.BoxGeometry(0.55, 0.18, 0.26), redMat, -0.34, 1.44, 0.05);
    blueLight = addMesh(root, new THREE.BoxGeometry(0.55, 0.18, 0.26), blueMat, 0.34, 1.44, 0.05);
  }

  return { root, body, redLight, blueLight, isPolice };
}
