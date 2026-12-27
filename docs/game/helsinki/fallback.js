const MIN_VIEW = 200;

function pathFrom(points, close = false) {
  const path = new Path2D();
  if (!points.length) return path;
  path.moveTo(...points[0]);
  for (const point of points.slice(1)) path.lineTo(...point);
  if (close) path.closePath();
  return path;
}

function element(parent, tag, styles) {
  const node = document.createElement(tag);
  Object.assign(node.style, styles);
  parent.append(node);
  return node;
}

function drawLine(context, path, color, width, dash = []) {
  context.strokeStyle = color;
  context.lineWidth = width;
  context.setLineDash(dash);
  context.stroke(path);
}

function disk(context, x, y, radius, fill, stroke, lineWidth = 1) {
  const path = new Path2D();
  path.arc(x, y, radius, 0, Math.PI * 2);
  if (fill) {
    context.fillStyle = fill;
    context.fill(path);
  }
  if (stroke) drawLine(context, path, stroke, lineWidth);
}

function pointBounds(points) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of points) {
    minX = Math.min(minX, x);
    minZ = Math.min(minZ, z);
    maxX = Math.max(maxX, x);
    maxZ = Math.max(maxZ, z);
  }
  return { minX, minZ, maxX, maxZ };
}

function streetLabels(roads) {
  const streets = new Map();
  for (const { name, points } of roads) {
    if (!name) continue;
    for (let index = 1; index < points.length; index += 1) {
      const [x, z] = points[index - 1];
      const [nextX, nextZ] = points[index];
      const span = Math.hypot(nextX - x, nextZ - z);
      if (span > (streets.get(name)?.span || 20)) streets.set(name, { name, span, point: [(x + nextX) / 2, (z + nextZ) / 2] });
    }
  }
  return [...streets.values()].sort((first, second) => second.span - first.span);
}

export function createFlatView(container, data, onChoice) {
  const canvas = element(container, 'canvas', {
    position: 'absolute', inset: '0', width: '100%', height: '100%', touchAction: 'none', cursor: 'grab',
  });
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('2d');
  const controls = element(container, 'div', { position: 'absolute', inset: '0', overflow: 'hidden', pointerEvents: 'none' });
  const geometry = [...data.roads, ...data.buildings, ...(data.parks || [])].flatMap((record) => record.points || record);
  const bounds = pointBounds(geometry.length ? geometry : [[0, 0], [1000, 1000]]);
  const mapWidth = Math.max(1, bounds.maxX - bounds.minX + 80);
  const mapHeight = Math.max(1, bounds.maxZ - bounds.minZ + 80);
  const mapMargin = [bounds.minX - 40, bounds.minZ - 40];
  const terrain = document.createElement('canvas');
  const resolution = Math.min(1.7, 2100 / Math.max(mapWidth, mapHeight));
  terrain.width = Math.ceil(mapWidth * resolution);
  terrain.height = Math.ceil(mapHeight * resolution);
  const base = terrain.getContext('2d');
  base.setTransform(resolution, 0, 0, resolution, -mapMargin[0] * resolution, -mapMargin[1] * resolution);
  base.fillStyle = '#242b45';
  base.fillRect(...mapMargin, mapWidth, mapHeight);
  base.fillStyle = '#253f49';
  for (const park of data.parks || []) base.fill(pathFrom(park.points || park, true));
  base.lineCap = 'round';
  base.lineJoin = 'round';
  const roadLines = data.roads.map(({ points }) => pathFrom(points));
  for (const path of roadLines) drawLine(base, path, '#67728f', 8);
  for (const path of roadLines) drawLine(base, path, '#313950', 6.4);
  const roofPaint = ['#566386', '#626286', '#566f89', '#69617e', '#687491'];
  data.buildings.forEach(({ points }, index) => {
    const path = pathFrom(points, true);
    base.fillStyle = roofPaint[index % roofPaint.length];
    base.fill(path);
    drawLine(base, path, '#8190ac', 0.6);
  });
  const streets = streetLabels(data.roads);
  const center = [(bounds.minX + bounds.maxX) / 2, (bounds.minZ + bounds.maxZ) / 2];
  const density = Math.min(window.devicePixelRatio || 1, 2);
  let metersAcross = mapWidth;
  let width = 1;
  let height = 1;
  let state;
  let frame = 0;
  let disposed = false;
  let lockToFit = true;
  let drag;
  let buttons = [];
  let lastChoices;

  function project([x, z]) {
    return [width / 2 + (x - center[0]) * width / metersAcross, height / 2 + (z - center[1]) * width / metersAcross];
  }

  function drawDrop(x, y) {
    disk(context, x, y, 14, '#ff789836', '#ff7898', 1.5);
    disk(context, x, y, 8, '#5e364e', '#ff9bb0', 1.1);
    const pin = new Path2D();
    pin.moveTo(x, y + 1);
    pin.lineTo(x - 5, y - 11);
    pin.arc(x, y - 12, 5, Math.PI, 0);
    pin.closePath();
    context.fillStyle = '#ff7898';
    context.fill(pin);
    disk(context, x, y - 12, 1.6, '#382438');
    context.textAlign = 'left';
    context.font = '700 10px ui-monospace, monospace';
    context.fillStyle = '#36223a';
    context.fillRect(x + 16, y - 11, 34, 20);
    context.fillStyle = '#ffc4d2';
    context.fillText('DROP', x + 21, y + 2);
  }

  function drawCar(x, y) {
    disk(context, x, y, 13, '#1c3948', '#79f6dc', 1.35);
    context.save();
    context.translate(x, y);
    context.rotate(state.heading || 0);
    context.fillStyle = '#ffcf58';
    context.fillRect(-4.6, -8.8, 9.2, 17.6);
    context.fillStyle = '#574944';
    context.fillRect(-3.5, -4.8, 7, 3.4);
    context.fillStyle = '#fff1aa';
    context.fillRect(-3.6, -7.5, 2.4, 1.8);
    context.fillRect(1.2, -7.5, 2.4, 1.8);
    context.restore();
  }

  function drawStreetLabels(avoid) {
    context.textAlign = 'center';
    context.font = '700 9px ui-monospace, monospace';
    for (const street of streets) {
      const [x, y] = project(street.point);
      const name = street.name.toLocaleUpperCase('fi');
      const labelWidth = context.measureText(name).width + 10;
      if (x < labelWidth || x > width - labelWidth || y < 25 || y > height - 23) continue;
      if (avoid.some(([otherX, otherY, span]) => Math.abs(x - otherX) < (span + labelWidth) / 2 + 12 && Math.abs(y - otherY) < 27)) continue;
      context.fillStyle = '#212a40';
      context.fillRect(x - labelWidth / 2, y - 8, labelWidth, 16);
      context.fillStyle = '#c9d3e2';
      context.fillText(name, x, y + 3);
      avoid.push([x, y, labelWidth]);
      if (avoid.length >= (width < 560 ? 8 : 13)) break;
    }
  }

  function render() {
    frame = 0;
    if (disposed) return;
    const scale = width / metersAcross;
    const [left, top] = project(mapMargin);
    context.setTransform(density, 0, 0, density, 0, 0);
    context.fillStyle = '#15192b';
    context.fillRect(0, 0, width, height);
    context.drawImage(terrain, left, top, mapWidth * scale, mapHeight * scale);
    if (!state) return;
    const trail = pathFrom(state.trail.map(project));
    const suggestion = pathFrom(state.suggestion.map(project));
    context.lineJoin = 'round';
    context.lineCap = 'round';
    drawLine(context, trail, '#152f42', 5);
    drawLine(context, trail, '#73dacf', 2.5);
    drawLine(context, suggestion, '#102f45', 5);
    drawLine(context, suggestion, '#81f9e3', 2, [6, 4]);
    const avoid = [];
    state.choices.forEach(({ point, path }, index) => {
      if (path) drawLine(context, pathFrom(path.map(project)), '#e3b951', 1.3, [3, 5]);
      const [x, y] = project(point);
      const button = buttons[index];
      button.style.left = `${Math.round(x)}px`;
      button.style.top = `${Math.round(y)}px`;
      button.hidden = x < 5 || x > width - 5 || y < 5 || y > height - 5;
      avoid.push([x, y, 31]);
    });
    const [dropX, dropY] = project(state.destination);
    const [carX, carY] = project(state.position);
    avoid.push([dropX + 16, dropY, 62], [carX, carY, 29]);
    drawStreetLabels(avoid);
    drawDrop(dropX, dropY);
    drawCar(carX, carY);
  }

  function scheduleRender() {
    if (!frame && !disposed) frame = requestAnimationFrame(render);
  }

  function recenter() {
    if (!state) return;
    lockToFit = true;
    const { minX, minZ, maxX, maxZ } = pointBounds([state.position, state.destination, ...state.trail, ...state.suggestion, ...state.choices.map(({ point }) => point)]);
    center[0] = (minX + maxX) / 2;
    center[1] = (minZ + maxZ) / 2;
    metersAcross = Math.max(MIN_VIEW, maxX - minX + 101, (maxZ - minZ + 101) * width / height);
    scheduleRender();
  }

  function resize() {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    canvas.width = Math.ceil(width * density);
    canvas.height = Math.ceil(height * density);
    if (lockToFit) recenter();
    scheduleRender();
  }

  function update(next) {
    const previousDestination = state?.destination;
    state = { trail: [], suggestion: [], choices: [], ...next };
    const choicesKey = state.choices.map(({ point, name }) => `${point.join(',')}:${name || ''}`).join('|');
    if (choicesKey !== lastChoices) {
      lastChoices = choicesKey;
      buttons.forEach((button) => button.remove());
      buttons = state.choices.map(({ name }, index) => {
        const button = element(controls, 'button', {
          position: 'absolute', transform: 'translate(-50%, -50%)', width: '30px', height: '30px', padding: '0',
          borderRadius: '50%', border: '1px solid #ffdc6b', background: '#372c36', color: '#ffde79',
          boxShadow: '0 0 0 2px #33283bbd', font: '700 13px ui-monospace, monospace', pointerEvents: 'auto', cursor: 'pointer',
        });
        button.type = 'button';
        button.textContent = String(index + 1);
        button.setAttribute('aria-label', name ? `Option ${index + 1}, ${name}` : `Option ${index + 1}`);
        button.addEventListener('click', () => onChoice(index));
        return button;
      });
    }
    if (!previousDestination || previousDestination[0] !== state.destination[0] || previousDestination[1] !== state.destination[1]) recenter();
    else if (state.moving && !drag) {
      const [x, y] = project(state.position);
      const scale = metersAcross / width;
      center[0] += (x - Math.min(width * 0.82, Math.max(x, width * 0.18))) * scale;
      center[1] += (y - Math.min(height * 0.82, Math.max(y, height * 0.18))) * scale;
    }
    scheduleRender();
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = 'grabbing';
  });
  canvas.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    lockToFit = false;
    const scale = metersAcross / width;
    center[0] -= (event.clientX - drag.x) * scale;
    center[1] -= (event.clientY - drag.y) * scale;
    drag.x = event.clientX;
    drag.y = event.clientY;
    scheduleRender();
  });
  canvas.addEventListener('lostpointercapture', () => {
    drag = undefined;
    canvas.style.cursor = 'grab';
  });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    lockToFit = false;
    const old = metersAcross;
    const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
    metersAcross = Math.max(MIN_VIEW * 0.7, Math.min(mapWidth * 1.5, old * Math.exp(event.deltaY * multiplier * 0.0014)));
    const rect = canvas.getBoundingClientRect();
    center[0] += (event.clientX - rect.left - width / 2) * (old - metersAcross) / width;
    center[1] += (event.clientY - rect.top - height / 2) * (old - metersAcross) / width;
    scheduleRender();
  }, { passive: false });
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  return {
    update,
    recenter,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.remove();
      controls.remove();
    },
  };
}
