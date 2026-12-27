import { createMotor } from "./motor.js";
import { betweenDeliveries } from "./breaks.js";
import { DEFAULT_VEHICLE_ID, VEHICLE_LIST, formatArrivalClock, formatEta, getVehicle } from "../vehicles.js";

const $ = id => document.getElementById(id);
const missions = ["Aleksanterinkatu 52", "Kaivokatu 2", "Bulevardi 10", "Unioninkatu 29", "Hallituskatu 1"];
const controls = new Map([
  ["arrowup", "gas"], ["w", "gas"], ["arrowdown", "brake"], ["s", "brake"],
  ["arrowleft", "left"], ["a", "left"], ["arrowright", "right"], ["d", "right"],
]);
const directionIcons = {
  "Turn around": "↶", "Turn right": "↱", "Turn left": "↰",
  "Deliver ahead": "◆", "Delivered": "✓",
  "Direct air vector": "➤", "Vector to waypoint": "◈",
};
const scoreKey = "signal-run-helsinki-results";
const vehicleStorageKey = "signal-run-helsinki-vehicle";
const text = (id, value) => { if ($(id).textContent !== value) $(id).textContent = value; };
const keyFor = label => label.trim().toLocaleLowerCase("fi");
const metres = value => Math.max(0, Math.round(value)).toLocaleString("en") + " m";
const starsText = count => "★".repeat(count) + "☆".repeat(3 - count);
const elapsed = seconds => {
  const whole = Math.max(0, Math.ceil(seconds));
  return Math.floor(whole / 60) + ":" + String(whole % 60).padStart(2, "0");
};
const map = $("minimap");
const ctx = map.getContext("2d");
const speedMeter = document.querySelector(".speed-meter");
const dialog = $("dialog");
const buttons = [...document.querySelectorAll("[data-control]")];
const menuVehicleButtons = [];
const hudVehicleButtons = [];
const pressedKeys = new Set();
const pointers = new Map();
let data, chase, motor, selected, nearbyRoads, addresses;
let screen = "menu";
let nextPending = false;
let campaignComplete = false;
let lastFrame, lastHud = -Infinity;
let best = {};
let selectedVehicle = DEFAULT_VEHICLE_ID;
let mapZoomedOut = false;
let mapGoalMode = false;
let boostPressedByUi = false;
let driftPressedByUi = false;
let sandboxMode = false;
let mapTransform = null;
let audioCtx = null;

try {
  const saved = JSON.parse(localStorage.getItem(scoreKey));
  if (saved && typeof saved === "object") best = saved;
  $("assist").checked = localStorage.getItem("signal-run-helsinki-assist") === "on";
  const savedVeh = localStorage.getItem(vehicleStorageKey);
  if (savedVeh) selectedVehicle = getVehicle(savedVeh).id;
} catch {}

function saveVehicle(id) { try { localStorage.setItem(vehicleStorageKey, id); } catch {} }

function playHorn() {
  try {
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    audioCtx ??= new Audio();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const prof = getVehicle(motor?.state.vehicleId ?? selectedVehicle).audio;
    const now = audioCtx.currentTime;
    for (const freq of [prof.hornA, prof.hornB]) {
      const osc = audioCtx.createOscillator();
      const env = audioCtx.createGain();
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(freq, now);
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.035, now + 0.02);
      env.gain.setValueAtTime(0.035, now + 0.22);
      env.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
      osc.connect(env).connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.31);
    }
  } catch {}
}

function runLabel() {
  if (sandboxMode) return "Free Roam";
  const index = missions.indexOf(selected.label);
  return index < 0 ? "Free drive" : "Delivery " + (index + 1) + " / " + missions.length;
}

function drawScores() {
  const stars = best[selected.label]?.stars ?? 0;
  text("levelStars", starsText(stars));
  $("levelStars").setAttribute("aria-label", "Best result " + stars + " of 3 stars");
  $("levelStars").title = stars ? "Best score " + best[selected.label].score.toLocaleString("en") : "No deliveries completed";
}

function buildVehicleUI() {
  for (const v of VEHICLE_LIST) {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "vehicle-card";
    card.dataset.vehicle = v.id;
    card.style.setProperty("--veh-color", v.color);
    card.innerHTML = `
      <div class="vehicle-card-top">
        <span class="vehicle-card-name">${v.name}</span>
        <span class="vehicle-card-key">${v.key}</span>
      </div>
      <div class="vehicle-card-tag">${v.tag}</div>
      <div class="stat-bars">
        <div class="stat-row"><span>SPD</span><div class="stat-track"><i style="width:${v.stats.speed}%"></i></div></div>
        <div class="stat-row"><span>ACC</span><div class="stat-track"><i style="width:${v.stats.accel}%"></i></div></div>
        <div class="stat-row"><span>HND</span><div class="stat-track"><i style="width:${v.stats.handling}%"></i></div></div>
        <div class="stat-row"><span>PWR</span><div class="stat-track"><i style="width:${v.stats.energy}%"></i></div></div>
      </div>`;
    card.addEventListener("click", () => selectVehicle(v.id, true));
    $("vehicleOptions").append(card);
    menuVehicleButtons.push(card);

    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip-btn veh-chip";
    chip.dataset.vehicle = v.id;
    chip.style.setProperty("--veh-color", v.color);
    chip.title = `Switch to ${v.label} (${v.key})`;
    chip.textContent = `${v.key} ${v.name}`;
    chip.addEventListener("click", () => selectVehicle(v.id, false));
    $("hudVehicles").append(chip);
    hudVehicleButtons.push(chip);
  }
}

function syncVehicleUI() {
  const activeId = screen === "menu" ? selectedVehicle : (motor?.state.vehicleId ?? selectedVehicle);
  const veh = getVehicle(activeId);
  for (const btn of menuVehicleButtons) btn.setAttribute("aria-pressed", String(btn.dataset.vehicle === selectedVehicle));
  for (const btn of hudVehicleButtons) btn.setAttribute("aria-pressed", String(btn.dataset.vehicle === activeId));
  text("vehicleCompat", veh.droneCompat);
  $("droneToggle").setAttribute("aria-pressed", String(veh.kind === "air"));
}

function selectVehicle(id, fromMenu) {
  const veh = getVehicle(id);
  selectedVehicle = veh.id;
  saveVehicle(veh.id);
  if (motor) {
    motor.setVehicle(veh.id);
    if (!fromMenu && screen === "drive") {
      updateHud(motor.state);
      drawMap(motor.state, performance.now() / 1000);
    }
  }
  syncVehicleUI();
}

function select(address) {
  selected = address;
  motor = createMotor(data, address, { vehicleId: selectedVehicle, interactive: true, freeRoam: true, sandbox: sandboxMode });
  $("address").value = address.label;
  $("address").setCustomValidity("");
  const params = new URLSearchParams({ address: address.label });
  history.replaceState(null, "", "?" + params);
  $("puzzle").href = "./?" + params;
  $("google").href = "./google.html?id=" + data.addresses.indexOf(address);
  for (const button of $("levelOptions").children) {
    button.setAttribute("aria-pressed", String(missions[Number(button.dataset.level) - 1] === address.label));
  }
  drawScores();
  syncVehicleUI();
  text("menuStatus", "");
}

function findAddress(label) {
  const exact = addresses.get(label.trim());
  if (exact) return exact;
  const normalized = keyFor(label);
  return data.addresses.find(address => keyFor(address.label) === normalized);
}

function nearestAddressAt(x, z) {
  let bestAddr = selected, bestDist = Infinity;
  for (const addr of data.addresses) {
    const d = Math.hypot(addr.point[0] - x, addr.point[1] - z);
    if (d < bestDist) { bestDist = d; bestAddr = addr; }
  }
  return bestAddr;
}

function retargetDestinationLive(x, z) {
  const addr = nearestAddressAt(x, z);
  if (!addr || addr === selected) return false;
  const prevPos = [...motor.state.position];
  const prevHeading = motor.state.heading;
  const prevSpeed = motor.state.speed;
  const prevVehicle = motor.state.vehicleId;
  const prevAlt = motor.state.altitude;
  const prevTimeLeft = motor.state.timeLeft;
  const prevElapsed = motor.state.elapsed;

  selected = addr;
  motor = createMotor(data, addr, { vehicleId: prevVehicle, interactive: true, freeRoam: true, sandbox: sandboxMode });
  motor.state.position = prevPos;
  motor.state.heading = prevHeading;
  motor.state.speed = prevSpeed;
  motor.state.altitude = prevAlt;
  motor.state.elapsed = prevElapsed;
  motor.state.timeLeft = Math.max(prevTimeLeft, 15);
  motor.state.notice = `Destination → ${addr.label}`;
  motor.state.event = { type: "waypoint", seq: Date.now(), x: motor.state.goal[0], z: motor.state.goal[1] };
  motor.refreshAlternate(true);

  $("address").value = addr.label;
  text("hudLevel", runLabel());
  text("hudName", addr.label);
  const params = new URLSearchParams({ address: addr.label });
  history.replaceState(null, "", "?" + params);
  $("puzzle").href = "./?" + params;
  $("google").href = "./google.html?id=" + data.addresses.indexOf(addr);
  return true;
}

function selectInput() {
  const input = $("address");
  const address = findAddress(input.value);
  if (!address) {
    input.setCustomValidity("Choose an address from the Helsinki list.");
    input.reportValidity();
    return false;
  }
  if (selected !== address) select(address);
  input.value = address.label;
  return true;
}

function clearControls() {
  pressedKeys.clear();
  pointers.clear();
  boostPressedByUi = false;
  driftPressedByUi = false;
  motor?.setBoost(false);
  buttons.forEach(button => button.classList.remove("active"));
}

function show(screenName) {
  screen = screenName;
  document.body.dataset.screen = screen;
  const menuOpen = screen === "menu";
  $("menu").hidden = $("topbar").hidden = $("menuFooter").hidden = !menuOpen;
  $("hud").hidden = $("map").hidden = menuOpen;
}

function begin(isSandbox = false) {
  sandboxMode = isSandbox;
  clearControls();
  if (dialog.open) dialog.close();
  mapGoalMode = false;
  mapZoomedOut = false;
  syncMapButtons();
  motor = createMotor(data, selected, { vehicleId: selectedVehicle, interactive: true, freeRoam: true, sandbox: isSandbox });
  text("hudLevel", runLabel());
  text("hudName", selected.label);
  text("clockLabel", isSandbox ? "Elapsed" : "Time left");
  show("drive");
  lastFrame = undefined;
  syncVehicleUI();
  updateHud(motor.state);
  drawMap(motor.state, performance.now() / 1000);
}

function showDialog(title, description, mainAction, stars) {
  text("dialogRoute", runLabel() + " · " + selected.label);
  text("dialogTitle", title);
  text("dialogText", description);
  text("dialogPrimary", mainAction);
  const result = $("resultStars");
  result.hidden = stars === undefined;
  if (stars !== undefined) {
    result.textContent = starsText(stars);
    result.setAttribute("aria-label", stars + " of 3 stars");
  }
  if (!dialog.open) dialog.showModal();
  $("dialogPrimary").focus();
}

function pause() {
  if (screen !== "drive") return;
  clearControls();
  show("paused");
  showDialog("Paused", "Drive freely anywhere with WASD, Space to drift, Shift for nitro, V for Drone, C for camera, L for Night/Day.", "Resume");
}

function resume() {
  dialog.close();
  show("drive");
  lastFrame = undefined;
}

function finish(state) {
  clearControls();
  show("result");
  if (state.finished !== "won") {
    showDialog("Time’s up", metres(state.remaining) + " to the drop. Restart or try Free Roam.", "Try again");
    $("retry").hidden = true;
    return;
  }
  const previous = best[selected.label];
  if (!previous || state.stars > previous.stars || (state.stars === previous.stars && state.score > previous.score)) {
    best[selected.label] = { stars: state.stars, score: state.score };
    try { localStorage.setItem(scoreKey, JSON.stringify(best)); } catch {}
  }
  drawScores();
  const description = "Score " + state.score.toLocaleString("en") + " (stunt +" + (state.bonusScore || 0).toLocaleString("en") + ") · " + elapsed(state.elapsed);
  campaignComplete = missions.includes(selected.label) && (!previous || selected.label === missions.at(-1)) && missions.every(name => best[name]?.stars);
  if (campaignComplete) {
    const total = missions.reduce((sum, name) => sum + best[name].stars, 0);
    showDialog("Campaign complete", description + " · " + total + " / 15 stars", "Choose delivery", state.stars);
  } else {
    showDialog("Delivered", description, "Next delivery", state.stars);
  }
}

function menu() {
  dialog.close();
  clearControls();
  sandboxMode = false;
  $("retry").hidden = false;
  select(selected);
  show("menu");
  $("start").focus();
}

async function dialogAction() {
  if (screen === "paused") { resume(); return; }
  if (screen !== "result" || nextPending) return;
  $("retry").hidden = false;
  if (motor.state.finished === "lost") { begin(sandboxMode); return; }
  nextPending = true;
  const actions = document.querySelectorAll(".dialog-actions button");
  actions.forEach(button => { button.disabled = true; });
  try { await betweenDeliveries(); } catch {} finally {
    nextPending = false;
    actions.forEach(button => { button.disabled = false; });
  }
  if (campaignComplete) { menu(); return; }
  const index = (missions.indexOf(selected.label) + 1) % missions.length;
  select(findAddress(missions[index]));
  begin(false);
}

function currentControls() {
  const input = { gas: false, brake: false, left: false, right: false, handbrake: driftPressedByUi, boost: boostPressedByUi, assist: $("assist").checked };
  for (const key of pressedKeys) {
    const action = controls.get(key);
    if (action) input[action] = true;
    if (key === " ") input.handbrake = true;
    if (key === "shift") input.boost = true;
  }
  for (const control of pointers.values()) input[control] = true;
  buttons.forEach(button => button.classList.toggle("active", Boolean(input[button.dataset.control])));
  return input;
}

function syncMapButtons() {
  $("mapPinMode").textContent = mapGoalMode ? "GOAL" : "VIA";
  $("mapPinMode").setAttribute("aria-pressed", String(mapGoalMode));
  $("mapZoom").textContent = mapZoomedOut ? "IN" : "OUT";
  $("mapZoom").setAttribute("aria-pressed", String(mapZoomedOut));
}

function updateHud(state) {
  const speed = Math.round(Math.abs(state.speed) * 3.6);
  const veh = getVehicle(state.vehicleId);
  const maxKmh = Math.round(veh.freeRoam.boostSpeed * 3.6);
  text("speed", String(speed));
  text("gearBadge", state.gear || "N");
  speedMeter.style.setProperty("--speed", Math.min(1, speed / maxKmh));
  $("speedFx").classList.toggle("active", Boolean(state.boosting || speed > 128));
  text("street", state.street ?? "");

  const clockVal = state.sandbox ? state.elapsed : state.timeLeft;
  text("timeLeft", elapsed(clockVal));
  text("eta", formatEta(state.eta));
  text("etaClock", `ETA · ${formatArrivalClock(state.eta)}`);
  $("clock").classList.toggle("urgent", !state.sandbox && state.timeLeft < 15);
  $("navigation").classList.toggle("drone", Boolean(state.isDrone));
  text("navIcon", directionIcons[state.instruction] ?? "↑");
  text("navInstruction", state.instruction ?? "");
  const altHint = !state.isDrone && state.altEtaDelta ? ` · alt ${state.altEtaDelta > 0 ? "+" : ""}${state.altEtaDelta}s` : "";
  text("navDistance", state.isDrone ? `${metres(state.turnIn)} · ${state.rerouteHz} Hz air` : `${metres(state.turnIn)} · GPS guide${altHint}`);
  text("navStreet", state.nextStreet === state.street ? "" : (state.nextStreet ?? ""));
  text("remaining", `${metres(state.remaining)} · ${formatEta(state.eta)}`);
  text("notice", state.notice ?? "");
  text("hudVehicle", state.vehicleName ?? veh.name);
  text("hudRerouteHz", state.isDrone ? `AIR ${state.rerouteHz} Hz` : `GPS ${state.rerouteHz} Hz`);
  $("hudRerouteHz").classList.toggle("air", Boolean(state.isDrone));
  $("hudRerouteHz").classList.toggle("flash", Boolean(state.rerouteFlash));
  $("hudSurface").hidden = !state.offRoad && !state.drifting;
  text("hudSurface", state.drifting ? "DRIFT!" : "OFF-ROAD");

  $("wantedBar").hidden = !state.wantedStars;
  if (state.wantedStars > 0) text("wantedStars", "★".repeat(state.wantedStars) + "☆".repeat(3 - state.wantedStars));
  text("comboPopup", state.comboLabel ? `${state.comboLabel} +${state.comboPoints}` : "");

  $("energyFill").style.setProperty("--energy", String(state.energy ?? 1));
  $("boostBtn").setAttribute("aria-pressed", String(Boolean(state.boosting)));
  $("driftBtn").setAttribute("aria-pressed", String(Boolean(state.handbraking || state.drifting)));
  $("autoBtn").setAttribute("aria-pressed", String($("assist").checked));
  text("energyLabel", state.boosting ? "NITRO!" : state.isDrone ? "BATTERY" : "NITRO");
  $("clearVia").hidden = !state.waypoint;
  $("swapRoute").classList.toggle("active", Boolean(state.usingAlternate));
  text("swapRoute", state.isDrone ? "SHIFT AIR" : state.usingAlternate ? "MAIN GPS" : "ALT GPS");
  if (chase) {
    text("mapMode", state.isDrone ? "AIR LINK" : "GPS");
    $("mapMode").classList.toggle("air", Boolean(state.isDrone));
  }
  syncVehicleUI();
}

function boxFor(points) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, z] of points) {
    left = Math.min(left, x); top = Math.min(top, z);
    right = Math.max(right, x); bottom = Math.max(bottom, z);
  }
  return { points, left, top, right, bottom };
}

function line(points, project) {
  ctx.beginPath();
  ctx.moveTo(...project(points[0]));
  for (let i = 1; i < points.length; i++) ctx.lineTo(...project(points[i]));
}

function drawMap(state, nowSec = 0) {
  if (!ctx) return;
  const size = map.width;
  const cx = size / 2;
  const cy = mapZoomedOut ? size * 0.5 : size * 0.63;
  const span = mapZoomedOut ? 560 : 195;
  const scale = size / span;
  const radius = span * 0.85;
  const [x, z] = state.position;
  const sine = mapZoomedOut ? 0 : Math.sin(state.heading);
  const cosine = mapZoomedOut ? 1 : Math.cos(state.heading);

  const project = ([px, pz]) => {
    const dx = px - x; const dz = pz - z;
    return [cx + scale * (cosine * dx + sine * dz), cy + scale * (cosine * dz - sine * dx)];
  };
  const unproject = (mx, my) => {
    const rx = (mx - cx) / scale; const ry = (my - cy) / scale;
    return [x + cosine * rx - sine * ry, z + sine * rx + cosine * ry];
  };
  mapTransform = { unproject };

  const visible = box => box.left <= x + radius && box.right >= x - radius && box.top <= z + radius && box.bottom >= z - radius;
  ctx.fillStyle = "#12121f"; ctx.fillRect(0, 0, size, size);
  ctx.lineWidth = 1; ctx.strokeStyle = "#37344544";
  for (let i = 0; i < size; i += 30) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, size); ctx.moveTo(0, i); ctx.lineTo(size, i); ctx.stroke();
  }
  ctx.fillStyle = "#223438";
  for (const park of nearbyRoads.parks) { if (!visible(park)) continue; line(park.points, project); ctx.fill(); }
  const roads = nearbyRoads.roads.filter(visible);
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const [color, width] of [["#10101a", mapZoomedOut ? 5 : 9], ["#494555", mapZoomedOut ? 2.8 : 5]]) {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    for (const road of roads) { line(road.points, project); ctx.stroke(); }
  }

  if (state.alternateRoute?.length > 1) {
    line(state.alternateRoute, project);
    ctx.save();
    ctx.setLineDash([8, 8]); ctx.lineDashOffset = -nowSec * 18;
    ctx.lineWidth = mapZoomedOut ? 3.2 : 4.5; ctx.strokeStyle = "#9ca3afbb"; ctx.stroke();
    ctx.restore();
  }

  const veh = getVehicle(state.vehicleId);
  if (state.route.length > 1) {
    line(state.route, project);
    ctx.save();
    ctx.lineWidth = mapZoomedOut ? 7 : 12; ctx.strokeStyle = "#0e2240"; ctx.stroke();
    ctx.lineWidth = mapZoomedOut ? 4.5 : 6.5; ctx.strokeStyle = veh.routeColor; ctx.stroke();
    ctx.setLineDash([10, 14]); ctx.lineDashOffset = -nowSec * (state.isDrone ? 52 : 28);
    ctx.lineWidth = mapZoomedOut ? 1.8 : 2.3; ctx.strokeStyle = "#ffffffdd"; ctx.stroke();
    ctx.restore();
  }

  // Ambient traffic blips
  ctx.fillStyle = "#a2aab8bb";
  for (const car of state.traffic || []) {
    const [tx, ty] = project([car.x, car.z]);
    if (tx < 0 || tx > size || ty < 0 || ty > size) continue;
    ctx.beginPath(); ctx.arc(tx, ty, 3, 0, Math.PI * 2); ctx.fill();
  }

  // Flashing Police Interceptor blip
  if (state.police) {
    const [px, py] = project([state.police.x, state.police.z]);
    const flash = Math.sin(nowSec * 16) > 0;
    ctx.fillStyle = flash ? "#ff2b4a" : "#3b9eff";
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(Math.max(8, Math.min(size - 8, px)), Math.max(8, Math.min(size - 8, py)), 6, 0, Math.PI * 2);
    ctx.fill(); ctx.stroke();
  }

  if (state.waypoint) {
    const [wx, wy] = project(state.waypoint);
    ctx.save(); ctx.translate(wx, wy);
    ctx.fillStyle = "#c89bff"; ctx.strokeStyle = "#1a1126"; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  const [gx, gy] = project(state.goal);
  const dx = gx - cx; const dy = gy - cy; const pad = 12;
  const fraction = Math.min(1, dx > 0 ? (size - pad - cx) / dx : (cx - pad) / -dx, dy > 0 ? (size - pad - cy) / dy : (cy - pad) / -dy);
  ctx.save();
  ctx.translate(cx + fraction * dx, cy + fraction * dy); ctx.rotate(Math.PI / 4);
  ctx.fillStyle = "#ff907e"; ctx.strokeStyle = "#291b28"; ctx.lineWidth = 3;
  ctx.fillRect(-6, -6, 12, 12); ctx.strokeRect(-6, -6, 12, 12);
  ctx.restore();

  if (state.isDrone) {
    const p = (nowSec * 1.4) % 1;
    ctx.save();
    ctx.strokeStyle = `rgba(62, 243, 255, ${(1 - p) * 0.72})`; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(cx, cy, 10 + p * 24, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(cx, cy);
  if (mapZoomedOut) ctx.rotate(state.heading);
  ctx.beginPath(); ctx.moveTo(0, -14); ctx.lineTo(10, 10); ctx.lineTo(0, 6); ctx.lineTo(-10, 10); ctx.closePath();
  ctx.fillStyle = veh.color; ctx.strokeStyle = "#211a23"; ctx.lineWidth = 3; ctx.stroke(); ctx.fill();
  ctx.restore();

  if (mapZoomedOut) { ctx.fillStyle = "#d9d0de"; ctx.font = "700 12px monospace"; ctx.fillText("N", 12, 18); }
}

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(.12, (now - lastFrame) / 1000);
  lastFrame = now;
  if (screen === "drive") motor.step(dt, currentControls());
  const state = motor.state;
  if (chase) {
    try { chase.render(state, dt); }
    catch (error) { console.warn("Switching to map view", error); showFallback(); }
  }
  if (screen !== "menu" && now - lastHud >= 32) {
    updateHud(state);
    drawMap(state, now / 1000);
    lastHud = now;
  }
  if (screen === "drive" && state.finished) finish(state);
  requestAnimationFrame(frame);
}

function bindControls() {
  for (const button of buttons) {
    button.addEventListener("pointerdown", e => {
      if (e.button !== 0 || screen !== "drive") return;
      e.preventDefault(); button.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, button.dataset.control);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      button.addEventListener(type, e => pointers.delete(e.pointerId));
    }
    button.addEventListener("contextmenu", e => e.preventDefault());
  }

  document.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (event.target instanceof HTMLInputElement) return;
    if (screen === "paused" && !event.repeat && key === "p") { event.preventDefault(); resume(); return; }
    if ((screen === "menu" || screen === "drive") && !event.repeat && ["1", "2", "3", "4"].includes(key)) {
      const veh = VEHICLE_LIST[Number(key) - 1];
      if (veh) selectVehicle(veh.id, screen === "menu");
      return;
    }
    if (screen !== "drive") return;
    if (controls.has(key) || key === " " || key === "shift") {
      event.preventDefault(); pressedKeys.add(key);
      if (key === "shift" && !event.repeat) motor.setBoost(true);
    } else if (!event.repeat && key === "v") {
      motor.toggleDrone(); syncVehicleUI(); updateHud(motor.state);
    } else if (!event.repeat && key === "tab") {
      event.preventDefault(); motor.switchRoute(); updateHud(motor.state);
    } else if (!event.repeat && key === "c") {
      const mode = chase?.cycleCamera?.() ?? "chase";
      text("camBtn", mode === "close" ? "CLOSE" : mode === "overview" ? "MAP CAM" : "CAM");
    } else if (!event.repeat && key === "l") {
      const mode = chase?.cycleTimeOfDay?.() ?? "sunset";
      text("skyBtn", mode.toUpperCase());
    } else if (!event.repeat && key === "h") {
      playHorn();
    } else if (!event.repeat && key === "g") {
      $("assist").checked = !$("assist").checked;
      updateHud(motor.state);
    } else if (!event.repeat && key === "q") {
      motor.adjustAltitude(-1);
    } else if (!event.repeat && key === "e") {
      motor.adjustAltitude(1);
    } else if (!event.repeat && key === "x") {
      motor.clearWaypoint(); updateHud(motor.state);
    } else if (!event.repeat && (key === "p" || key === "escape")) {
      event.preventDefault(); pause();
    } else if (!event.repeat && key === "r") {
      motor.recover();
    }
  });

  document.addEventListener("keyup", event => {
    const key = event.key.toLowerCase();
    pressedKeys.delete(key);
    if (key === "shift") motor?.setBoost(false);
  });
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
  window.addEventListener("blur", clearControls);
  dialog.addEventListener("cancel", event => { event.preventDefault(); if (screen === "paused") resume(); });

  $("pause").onclick = pause;
  $("recover").onclick = () => motor.recover();
  $("droneToggle").onclick = () => { if (screen !== "drive") return; motor.toggleDrone(); syncVehicleUI(); updateHud(motor.state); };
  $("swapRoute").onclick = () => { if (screen !== "drive") return; motor.switchRoute(); updateHud(motor.state); };
  $("autoBtn").onclick = () => { $("assist").checked = !$("assist").checked; updateHud(motor.state); };
  $("clearVia").onclick = () => { if (screen !== "drive") return; motor.clearWaypoint(); updateHud(motor.state); };
  $("camBtn").onclick = () => {
    const mode = chase?.cycleCamera?.() ?? "chase";
    text("camBtn", mode === "close" ? "CLOSE" : mode === "overview" ? "MAP CAM" : "CAM");
  };
  $("skyBtn").onclick = () => {
    const mode = chase?.cycleTimeOfDay?.() ?? "sunset";
    text("skyBtn", mode.toUpperCase());
  };
  $("hornBtn").onclick = playHorn;
  $("mapZoom").onclick = () => { mapZoomedOut = !mapZoomedOut; syncMapButtons(); };
  $("mapPinMode").onclick = () => { mapGoalMode = !mapGoalMode; syncMapButtons(); };

  const boostBtn = $("boostBtn");
  boostBtn.addEventListener("pointerdown", e => { if (screen !== "drive" || e.button > 0) return; e.preventDefault(); boostPressedByUi = true; motor.setBoost(true); });
  for (const t of ["pointerup", "pointercancel", "pointerleave"]) boostBtn.addEventListener(t, () => { if (boostPressedByUi) { boostPressedByUi = false; motor?.setBoost(false); } });
  const driftBtn = $("driftBtn");
  driftBtn.addEventListener("pointerdown", e => { if (screen !== "drive" || e.button > 0) return; e.preventDefault(); driftPressedByUi = true; });
  for (const t of ["pointerup", "pointercancel", "pointerleave"]) driftBtn.addEventListener(t, () => { driftPressedByUi = false; });

  map.addEventListener("pointerdown", e => {
    if (screen !== "drive" || e.button > 0 || !mapTransform) return;
    const rect = map.getBoundingClientRect();
    const [wx, wz] = mapTransform.unproject((e.clientX - rect.left) * map.width / rect.width, (e.clientY - rect.top) * map.height / rect.height);
    if (e.shiftKey || mapGoalMode) retargetDestinationLive(wx, wz);
    else motor.setWaypoint(wx, wz);
    updateHud(motor.state); drawMap(motor.state, performance.now() / 1000);
  });
  map.addEventListener("contextmenu", e => {
    e.preventDefault();
    if (screen === "drive" && motor.clearWaypoint()) { updateHud(motor.state); drawMap(motor.state, performance.now() / 1000); }
  });
  $("world").addEventListener("pointerdown", e => {
    if (screen !== "drive" || e.button > 0 || !chase?.screenToWorld) return;
    const pt = chase.screenToWorld(e.clientX, e.clientY);
    if (!pt) return;
    if (e.shiftKey || mapGoalMode) retargetDestinationLive(pt[0], pt[1]);
    else motor.setWaypoint(pt[0], pt[1]);
    updateHud(motor.state);
  });

  $("dialogPrimary").onclick = dialogAction;
  $("retry").onclick = () => begin(sandboxMode);
  $("returnToLevels").onclick = menu;
}

function showFallback() {
  const renderer = chase; chase = null;
  try { renderer?.dispose(); } catch {}
  $("world").replaceChildren(); document.body.classList.add("no-webgl"); text("mapMode", "Map view");
}

async function setup() {
  const response = await fetch("./district.json");
  if (!response.ok) throw new Error("Helsinki data unavailable");
  data = await response.json();
  nearbyRoads = { roads: data.roads.map(road => boxFor(road.points)), parks: data.parks.map(boxFor) };
  addresses = new Map(data.addresses.map(address => [address.label, address]));
  for (const address of data.addresses) {
    const option = document.createElement("option"); option.value = address.label; $("addresses").append(option);
  }
  missions.forEach((name, index) => {
    const button = document.createElement("button");
    button.type = "button"; button.dataset.level = index + 1; button.textContent = "0" + (index + 1);
    button.title = "Delivery " + (index + 1) + " · " + name; button.setAttribute("aria-label", button.title);
    button.onclick = () => select(findAddress(name));
    $("levelOptions").append(button);
  });
  buildVehicleUI();
  const request = new URLSearchParams(location.search).get("address") ?? "";
  select(findAddress(request) ?? findAddress(missions[0]));
  text("coverage", data.addresses.length.toLocaleString("en") + " addresses");
  $("search").onsubmit = e => { e.preventDefault(); selectInput(); };
  $("address").oninput = () => $("address").setCustomValidity("");
  $("address").onfocus = () => $("address").select();
  $("shuffle").onclick = () => {
    const i = data.addresses.indexOf(selected);
    const step = 1 + Math.floor(Math.random() * (data.addresses.length - 1));
    select(data.addresses[(i + step) % data.addresses.length]);
  };
  $("assist").onchange = () => {
    try { localStorage.setItem("signal-run-helsinki-assist", $("assist").checked ? "on" : "off"); } catch {}
  };
  $("start").onclick = () => { if (selectInput()) begin(false); };
  $("freeRoamBtn").onclick = () => { if (selectInput()) begin(true); };
  bindControls();
  try {
    const { createChase } = await import("./chase.js");
    chase = createChase($("world"), data);
    $("world").querySelector("canvas")?.addEventListener("webglcontextlost", showFallback, { once: true });
  } catch (error) { console.warn("Switching to map view", error); showFallback(); }
  $("address").disabled = $("start").disabled = $("freeRoamBtn").disabled = $("go").disabled = $("shuffle").disabled = false;
  requestAnimationFrame(frame);
}

setup().catch(error => {
  console.error(error);
  text("menuStatus", "Helsinki could not load. Reload to try again.");
});
