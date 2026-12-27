import { createCity } from "./city.js";
import { createDrive, levels } from "./drive.js";
import { DEFAULT_VEHICLE_ID, VEHICLE_LIST, formatArrivalClock, formatEta, getVehicle } from "./vehicles.js";

const $ = (id) => document.getElementById(id);
const canvas = $("minimap");
const context = canvas.getContext("2d");
const storageKey = "signal-run.progress.v1";
const vehicleStorageKey = "signal-run.vehicle.v1";
const tips = [
  "Drive anywhere with WASD. Hold Space to handbrake drift, Shift for nitro, and follow or ignore the blue Google Maps route.",
  "Red barriers only advise ground traffic — drive around them on sidewalks, switch to Drone (V), or pick a custom map pin.",
  "Press L to switch Sunset / Neon Night / Day, C to cycle cameras, and H for the horn.",
  "Hit traffic or speed past 120 km/h to trigger Wanted Stars and a flashing Police Interceptor chase!",
  "Combine Apex Drift (3) corner slides to recharge Nitro, then launch the Drone (V) to lose the pursuit.",
];
const controlKeys = new Map([
  ["arrowup", "gas"], ["w", "gas"],
  ["arrowdown", "brake"], ["s", "brake"],
  ["arrowleft", "left"], ["a", "left"],
  ["arrowright", "right"], ["d", "right"],
]);
const cueIcons = {
  "Go straight": "↑", "Turn left": "↰", "Turn right": "↱", "Make a U-turn": "↶",
  "Arrive at drop-off": "◆", "GPS signal lost": "×",
  "Direct air vector": "➤", "Vector to waypoint": "◈", "Follow blue line or roam": "➤",
};
const levelButtons = [];
const menuVehicleButtons = [];
const hudVehicleButtons = [];
const controlButtons = [...document.querySelectorAll("[data-control]")];
const dialog = $("dialogBackdrop");
const dialogPanel = dialog.querySelector(".dialog");
const gpsStatus = $("gpsStatus");
const soundButtons = [...document.querySelectorAll("[data-sound]")];
const timeFormatter = new Intl.NumberFormat(undefined, { minimumIntegerDigits: 2 });
const scoreFormatter = new Intl.NumberFormat();
let progress = loadProgress();
let selected = 0;
let selectedVehicle = loadVehicle();
let drive = createDrive(selected, { vehicleId: selectedVehicle, freeRoam: true });
let screen = "menu";
let dialogAction = null;
let city;
let previousFrame;
let audio;
let soundEnabled = false;
let mapGoalMode = false;
let hoveredNode = null;
let lastEventSeq = 0;
let boostPressedByUi = false;
let driftPressedByUi = false;
let sandboxMode = false;
const pressedKeys = new Set();
const touchPointers = new Map();
let lastSirenAt = 0;

function loadVehicle() {
  try {
    const saved = localStorage.getItem(vehicleStorageKey);
    if (saved) return getVehicle(saved).id;
  } catch {}
  return DEFAULT_VEHICLE_ID;
}
function saveVehicle(id) { try { localStorage.setItem(vehicleStorageKey, id); } catch {} }

function createSound() {
  const Audio = window.AudioContext ?? window.webkitAudioContext;
  if (!Audio) return null;
  const ctx = new Audio();
  const volume = ctx.createGain();
  volume.gain.value = 0;
  volume.connect(ctx.destination);
  const motor = ctx.createOscillator();
  motor.type = "triangle";
  motor.frequency.value = 42;
  const motorVolume = ctx.createGain();
  motorVolume.gain.value = 0;
  motor.connect(motorVolume).connect(volume);
  motor.start();

  // Filtered noise channel for realistic handbrake drift tire screech
  const bufSize = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, bufSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
  const screech = ctx.createBufferSource();
  screech.buffer = buffer;
  screech.loop = true;
  const filter = ctx.createBiquadFilter();
  filter.type = "bandpass";
  filter.frequency.value = 1450;
  filter.Q.value = 4.5;
  const screechVol = ctx.createGain();
  screechVol.gain.value = 0;
  screech.connect(filter).connect(screechVol).connect(volume);
  screech.start();

  return { context: ctx, volume, motor, motorVolume, screechVol };
}

function syncSound() {
  if (!audio) return;
  const { context: ctx, volume, motorVolume, screechVol } = audio;
  const audible = soundEnabled && !document.hidden && screen !== "paused";
  volume.gain.setTargetAtTime(audible ? 0.65 : 0, ctx.currentTime, 0.012);
  if (screen !== "running" || !audible) {
    motorVolume.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
    screechVol.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
  }
}

function playHorn() {
  if (!soundEnabled || !audio || document.hidden || screen !== "running") return;
  const { context: ctx, volume } = audio;
  const prof = getVehicle(drive.state.vehicleId).audio;
  const now = ctx.currentTime;
  for (const freq of [prof.hornA, prof.hornB]) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(freq, now);
    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.045, now + 0.02);
    env.gain.setValueAtTime(0.045, now + 0.22);
    env.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
    osc.connect(env).connect(volume);
    osc.start(now);
    osc.stop(now + 0.31);
  }
}

function soundEffect(kind = "click") {
  if (!soundEnabled || !audio || document.hidden || screen === "paused") return;
  const { context: ctx, volume } = audio;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  let duration = 0.05, f0 = 240, f1 = 90, gain = 0.055;
  if (kind === "delivery") { osc.type = "sine"; duration = 0.36; f0 = 540; f1 = 880; gain = 0.1; }
  else if (kind === "reroute") { osc.type = "sine"; duration = 0.11; f0 = 420; f1 = 690; gain = 0.05; }
  else if (kind === "drone") { osc.type = "sawtooth"; duration = 0.18; f0 = 280; f1 = 820; gain = 0.045; }
  else if (kind === "boost") { osc.type = "sawtooth"; duration = 0.16; f0 = 130; f1 = 340; gain = 0.05; }
  else if (kind === "impact") { osc.type = "square"; duration = 0.14; f0 = 135; f1 = 42; gain = 0.09; }
  else if (kind === "siren") { osc.type = "sine"; duration = 0.26; f0 = 720; f1 = 960; gain = 0.028; }
  else { osc.type = "triangle"; }
  osc.frequency.setValueAtTime(f0, now);
  osc.frequency.exponentialRampToValueAtTime(f1, now + duration);
  env.gain.setValueAtTime(0.001, now);
  env.gain.linearRampToValueAtTime(gain, now + 0.007);
  env.gain.exponentialRampToValueAtTime(0.001, now + duration);
  osc.connect(env).connect(volume);
  osc.start(now);
  osc.stop(now + duration);
}

async function toggleSound() {
  try {
    soundEnabled = !soundEnabled;
    if (soundEnabled) {
      audio ??= createSound();
      if (!audio) throw new Error("Audio unavailable");
      await audio.context.resume();
    }
  } catch { soundEnabled = false; }
  for (const button of soundButtons) {
    button.setAttribute("aria-pressed", soundEnabled);
    button.textContent = soundEnabled ? "SFX ON" : "SFX OFF";
  }
  syncSound();
  if (soundEnabled) soundEffect();
}
for (const button of soundButtons) button.addEventListener("click", toggleSound);

function loadProgress() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && typeof saved === "object") {
      return { unlocked: Math.max(0, Math.min(levels.length - 1, Number(saved.unlocked) || 0)), best: Array.isArray(saved.best) ? saved.best : [] };
    }
  } catch {}
  return { unlocked: 0, best: [] };
}
function storeResult() {
  const { score, stars } = drive.state;
  const best = progress.best[selected] ?? { stars: 0, score: 0 };
  progress.best[selected] = { stars: Math.max(best.stars, stars), score: Math.max(best.score, score) };
  progress.unlocked = Math.max(progress.unlocked, Math.min(selected + 1, levels.length - 1));
  try { localStorage.setItem(storageKey, JSON.stringify(progress)); } catch {}
}
function starsText(stars) {
  const count = Math.max(0, Math.min(3, Number(stars) || 0));
  return "★".repeat(count) + "☆".repeat(3 - count);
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
  const activeId = screen === "menu" ? selectedVehicle : drive.state.vehicleId;
  const veh = getVehicle(activeId);
  for (const btn of menuVehicleButtons) btn.setAttribute("aria-pressed", String(btn.dataset.vehicle === selectedVehicle));
  for (const btn of hudVehicleButtons) btn.setAttribute("aria-pressed", String(btn.dataset.vehicle === activeId));
  setText($("vehicleCompat"), veh.droneCompat);
  $("droneToggle").setAttribute("aria-pressed", String(veh.kind === "air"));
}

function selectVehicle(id, fromMenu) {
  const veh = getVehicle(id);
  selectedVehicle = veh.id;
  saveVehicle(veh.id);
  if (fromMenu || screen === "menu") drive.setVehicle(veh.id);
  else if (screen === "running") {
    if (drive.setVehicle(veh.id)) soundEffect(veh.kind === "air" ? "drone" : "reroute");
    updateHud(drive.state);
  }
  syncVehicleUI();
}

function pickLevel(index) {
  if (!levels[index] || index > progress.unlocked) return;
  selected = index;
  drive = createDrive(index, { vehicleId: selectedVehicle, freeRoam: true, sandbox: sandboxMode });
  drawLevelPicker();
  syncVehicleUI();
}

function drawLevelPicker() {
  for (const [index, button] of levelButtons.entries()) {
    const locked = index > progress.unlocked;
    button.disabled = locked;
    button.title = levels[index].name + (locked ? " (locked)" : "");
    button.setAttribute("aria-label", button.title);
    button.setAttribute("aria-pressed", index === selected);
  }
  const best = progress.best[selected] ?? { stars: 0, score: 0 };
  $("levelStars").textContent = starsText(best.stars);
  $("levelStars").title = best.score ? `Best score: ${scoreFormatter.format(best.score)}` : "";
  $("levelBrief").textContent = `${levels[selected].name} · ${levels[selected].brief}`;
}

for (const [index] of levels.entries()) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "level-option";
  button.textContent = timeFormatter.format(index + 1);
  button.addEventListener("click", () => pickLevel(index));
  $("levelOptions").append(button);
  levelButtons.push(button);
}
buildVehicleUI();
drawLevelPicker();
syncVehicleUI();

function clearInput() {
  pressedKeys.clear();
  touchPointers.clear();
  boostPressedByUi = false;
  driftPressedByUi = false;
  drive.setBoost(false);
  controlButtons.forEach(b => b.classList.remove("active"));
}

function setScreen(next) {
  screen = next;
  document.body.dataset.screen = next;
  $("menu").hidden = next !== "menu";
  $("hud").hidden = next === "menu";
  $("map").hidden = next === "menu";
  dialog.hidden = next !== "paused" && next !== "result";
  $("hud").inert = !dialog.hidden;
  $("map").inert = !dialog.hidden;
  syncSound();
}

function start(index = selected, isSandbox = false) {
  sandboxMode = isSandbox;
  clearInput();
  pickLevel(index);
  mapGoalMode = false;
  syncMapPinButton();
  $("hudLevel").textContent = isSandbox ? "FREE ROAM" : `DROP ${timeFormatter.format(selected + 1)}`;
  $("hudName").textContent = isSandbox ? "Open City" : levels[selected].name;
  $("clockLabel").textContent = isSandbox ? "ELAPSED" : "TIME LEFT";
  setScreen("running");
  document.activeElement?.blur();
  syncVehicleUI();
  updateHud(drive.state);
}

function showMenu() {
  clearInput();
  sandboxMode = false;
  pickLevel(selected);
  setScreen("menu");
  $("start").focus();
}

function showDialog(title, description, label, action, stars) {
  $("dialogRoute").textContent = sandboxMode ? "FREE ROAM" : `DROP ${timeFormatter.format(selected + 1)} · ${levels[selected].name.toUpperCase()}`;
  $("dialogTitle").textContent = title;
  $("dialogText").textContent = description;
  $("resultStars").hidden = stars === undefined;
  $("resultStars").textContent = stars === undefined ? "" : starsText(stars);
  $("dialogPrimary").textContent = label;
  $("retry").hidden = label === "Retry";
  $("returnToLevels").hidden = label === "Levels";
  dialogAction = action;
  $("dialogPrimary").focus();
}

function resume() {
  setScreen("running");
  document.activeElement?.blur();
}

function togglePause() {
  if (screen === "paused") resume();
  else if (screen === "running") {
    clearInput();
    setScreen("paused");
    showDialog("Run paused", tips[selected], "Resume", resume);
  }
}

function showResult() {
  const { finished, score, stars, timeLeft, bonusScore } = drive.state;
  clearInput();
  setScreen("result");
  if (finished === "won") {
    soundEffect("delivery");
    storeResult();
    const hasNext = selected + 1 < levels.length;
    const summary = `${scoreFormatter.format(score)} pts (stunt bonus +${scoreFormatter.format(bonusScore || 0)}) · ${Math.ceil(timeLeft)}s left.`;
    showDialog("Delivery complete", summary + (hasNext ? " " + tips[selected + 1] : ""), hasNext ? "Next drop" : "Levels",
      hasNext ? () => start(selected + 1, false) : showMenu, stars);
  } else {
    showDialog("Time expired", tips[selected], "Retry", () => start(selected, false), 0);
  }
}

function syncMapPinButton() {
  const btn = $("mapPinMode");
  btn.textContent = mapGoalMode ? "GOAL" : "VIA";
  btn.setAttribute("aria-pressed", String(mapGoalMode));
}

function currentControls() {
  const input = { gas: false, brake: false, left: false, right: false, handbrake: driftPressedByUi, boost: boostPressedByUi };
  for (const k of pressedKeys) {
    const act = controlKeys.get(k);
    if (act) input[act] = true;
    if (k === " ") input.handbrake = true;
    if (k === "shift") input.boost = true;
  }
  for (const act of touchPointers.values()) input[act] = true;
  controlButtons.forEach(b => b.classList.toggle("active", Boolean(input[b.dataset.control])));
  return input;
}

$("start").addEventListener("click", () => start(selected, false));
$("freeRoamBtn").addEventListener("click", () => start(selected, true));
$("pause").addEventListener("click", togglePause);
$("retry").addEventListener("click", () => start(selected, sandboxMode));
$("returnToLevels").addEventListener("click", showMenu);
$("dialogPrimary").addEventListener("click", () => dialogAction?.());
$("droneToggle").addEventListener("click", () => {
  if (screen !== "running") return;
  if (drive.toggleDrone()) { soundEffect(drive.state.isDrone ? "drone" : "reroute"); syncVehicleUI(); updateHud(drive.state); }
});
$("swapRoute").addEventListener("click", () => {
  if (screen !== "running") return;
  if (drive.switchRoute()) soundEffect("reroute");
  updateHud(drive.state);
});
$("autoBtn").addEventListener("click", () => {
  if (screen !== "running") return;
  drive.setAutopilot(!drive.state.autopilot);
  updateHud(drive.state);
});
$("clearVia").addEventListener("click", () => {
  if (screen !== "running") return;
  if (drive.clearWaypoint()) soundEffect("reroute");
  updateHud(drive.state);
});
$("camBtn").addEventListener("click", () => {
  const mode = city?.cycleCamera?.() ?? "chase";
  setText($("camBtn"), mode === "close" ? "CLOSE" : mode === "overview" ? "MAP CAM" : "CAM");
});
$("skyBtn").addEventListener("click", () => {
  const mode = city?.cycleTimeOfDay?.() ?? "sunset";
  setText($("skyBtn"), mode.toUpperCase());
});
$("hornBtn").addEventListener("click", () => playHorn());
$("mapPinMode").addEventListener("click", () => { mapGoalMode = !mapGoalMode; syncMapPinButton(); });

const boostBtn = $("boostBtn");
boostBtn.addEventListener("pointerdown", (e) => {
  if (screen !== "running" || e.button > 0) return;
  e.preventDefault(); boostPressedByUi = true;
  if (drive.setBoost(true)) soundEffect("boost");
});
for (const t of ["pointerup", "pointercancel", "pointerleave"]) {
  boostBtn.addEventListener(t, () => { if (boostPressedByUi) { boostPressedByUi = false; drive.setBoost(false); } });
}
const driftBtn = $("driftBtn");
driftBtn.addEventListener("pointerdown", (e) => {
  if (screen !== "running" || e.button > 0) return;
  e.preventDefault(); driftPressedByUi = true;
});
for (const t of ["pointerup", "pointercancel", "pointerleave"]) {
  driftBtn.addEventListener(t, () => { driftPressedByUi = false; });
}

for (const button of controlButtons) {
  button.addEventListener("pointerdown", (e) => {
    if (screen !== "running" || e.button > 0) return;
    e.preventDefault();
    button.setPointerCapture(e.pointerId);
    touchPointers.set(e.pointerId, button.dataset.control);
  });
  for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) {
    button.addEventListener(t, (e) => touchPointers.delete(e.pointerId));
  }
  button.addEventListener("contextmenu", (e) => e.preventDefault());
}

window.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === "tab" && !dialog.hidden) {
    const focusable = [...dialogPanel.querySelectorAll("button:not([hidden])")];
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    return;
  }
  if ((key === "p" || key === "escape") && (screen === "running" || screen === "paused")) {
    event.preventDefault(); togglePause(); return;
  }
  if (screen === "menu" && key === " " && !(event.target instanceof Element && event.target.closest("button, a"))) {
    event.preventDefault(); start(selected, false); return;
  }
  if (["1", "2", "3", "4"].includes(key) && !event.repeat && (screen === "menu" || screen === "running")) {
    const veh = VEHICLE_LIST[Number(key) - 1];
    if (veh) selectVehicle(veh.id, screen === "menu");
    return;
  }
  if (screen !== "running") return;

  if (controlKeys.has(key) || key === " " || key === "shift") {
    event.preventDefault();
    pressedKeys.add(key);
    if (key === "shift" && !event.repeat && drive.setBoost(true)) soundEffect("boost");
    return;
  }
  if (event.repeat) return;
  if (key === "v") {
    if (drive.toggleDrone()) soundEffect(drive.state.isDrone ? "drone" : "reroute");
    syncVehicleUI(); updateHud(drive.state);
  } else if (key === "tab") {
    event.preventDefault();
    if (drive.switchRoute()) soundEffect("reroute");
    updateHud(drive.state);
  } else if (key === "c") {
    const mode = city?.cycleCamera?.() ?? "chase";
    setText($("camBtn"), mode === "close" ? "CLOSE" : mode === "overview" ? "MAP CAM" : "CAM");
  } else if (key === "l") {
    const mode = city?.cycleTimeOfDay?.() ?? "sunset";
    setText($("skyBtn"), mode.toUpperCase());
  } else if (key === "h") {
    playHorn();
  } else if (key === "g") {
    drive.setAutopilot(!drive.state.autopilot); updateHud(drive.state);
  } else if (key === "x") {
    if (drive.clearWaypoint()) soundEffect("reroute"); updateHud(drive.state);
  } else if (key === "q") {
    drive.shiftLane(-1);
  } else if (key === "e") {
    drive.shiftLane(1);
  }
});

window.addEventListener("keyup", (event) => {
  const key = event.key.toLowerCase();
  pressedKeys.delete(key);
  if (key === "shift") drive.setBoost(false);
});
window.addEventListener("blur", clearInput);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && screen === "running") togglePause();
  syncSound();
});

function setText(el, text) { if (el.textContent !== text) el.textContent = text; }

function updateHud(state) {
  const showClock = state.sandbox ? state.elapsed : Math.max(0, Math.ceil(state.timeLeft));
  const whole = Math.max(0, Math.ceil(showClock));
  setText($("timeLeft"), `${Math.floor(whole / 60)}:${timeFormatter.format(whole % 60)}`);
  setText($("eta"), formatEta(state.eta));
  setText($("etaClock"), `ETA · ${formatArrivalClock(state.eta)}`);
  $("clock").classList.toggle("urgent", !state.sandbox && whole <= 10);

  $("navigation").classList.toggle("offline", !state.gps && !state.isDrone);
  $("navigation").classList.toggle("drone", state.isDrone);
  gpsStatus.classList.toggle("offline", !state.gps && !state.isDrone);
  gpsStatus.classList.toggle("air", state.isDrone);
  setText($("navIcon"), cueIcons[state.instruction] ?? "↑");
  setText($("navInstruction"), state.instruction);
  const altHint = !state.isDrone && state.altEtaDelta !== 0
    ? ` · alt ${state.altEtaDelta > 0 ? "+" : ""}${state.altEtaDelta}s`
    : "";
  setText($("navDistance"), state.isDrone
    ? `${Math.ceil(state.turnIn)} m · ${state.rerouteHz} Hz air`
    : state.gps ? `${Math.ceil(state.turnIn)} m · GPS guide${altHint}` : "Free-roam (GPS offline)");

  setText($("notice"), state.notice);
  const kmh = Math.round(Math.abs(state.speed) * 3.6);
  setText($("speed"), String(kmh));
  setText($("gearBadge"), state.gear || "N");
  $("speedFx").classList.toggle("active", Boolean(state.boosting || kmh > 125));
  setText($("remaining"), (state.gps || state.isDrone) ? `${Math.ceil(state.remaining)} m · ${formatEta(state.eta)}` : "FREE ROAM");
  setText($("hudVehicle"), state.vehicleName);
  setText($("hudRerouteHz"), state.isDrone ? `AIR ${state.rerouteHz} Hz` : `GPS ${state.rerouteHz} Hz`);
  $("hudRerouteHz").classList.toggle("air", state.isDrone);
  $("hudRerouteHz").classList.toggle("flash", state.rerouteFlash);
  $("hudSurface").hidden = !state.offRoad && !state.drifting;
  setText($("hudSurface"), state.drifting ? "DRIFT!" : "OFF-ROAD");

  // Wanted Stars & Combo banner
  $("wantedBar").hidden = !state.wantedStars;
  if (state.wantedStars > 0) setText($("wantedStars"), "★".repeat(state.wantedStars) + "☆".repeat(3 - state.wantedStars));
  setText($("comboPopup"), state.comboLabel ? `${state.comboLabel} +${state.comboPoints}` : "");

  $("energyFill").style.setProperty("--energy", String(state.energy));
  $("boostBtn").setAttribute("aria-pressed", String(state.boosting));
  $("driftBtn").setAttribute("aria-pressed", String(state.handbraking || state.drifting));
  $("autoBtn").setAttribute("aria-pressed", String(state.autopilot));
  setText($("energyLabel"), state.boosting ? "NITRO!" : state.isDrone ? "BATTERY" : "NITRO");
  $("clearVia").hidden = !state.waypoint;
  $("swapRoute").classList.toggle("active", state.usingAlternate);
  setText($("swapRoute"), state.isDrone ? "SHIFT AIR" : state.usingAlternate ? "MAIN GPS" : "ALT GPS");
  if (state.customDestination) setText($("hudName"), "Custom Pin");

  const sigText = state.isDrone ? " AIR LINK" : state.gps ? " GPS" : " OFFLINE";
  if (gpsStatus.lastChild.nodeValue !== sigText) gpsStatus.lastChild.nodeValue = sigText;
  syncVehicleUI();
}

const mapSize = 360;
const inset = 28;
const mapRange = mapSize - 2 * inset;
const toMap = (v) => inset + v * mapRange / 240;
const fromMap = (v) => (v - inset) * 240 / mapRange;

function drawLine(points) {
  context.beginPath();
  context.moveTo(toMap(points[0].x), toMap(points[0].z));
  for (let i = 1; i < points.length; i++) context.lineTo(toMap(points[i].x), toMap(points[i].z));
}

function drawMap(state, nowSec) {
  if (!context) return;
  context.clearRect(0, 0, mapSize, mapSize);
  const cell = mapRange / 6;
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 6; c++) {
      context.fillStyle = (r + c) % 4 === 0 ? "#282236" : "#1c1828";
      context.fillRect(inset + c * cell + 7, inset + r * cell + 7, cell - 14, cell - 14);
    }
  }
  context.beginPath();
  for (let line = 0; line < 7; line++) {
    const v = inset + line * cell;
    context.moveTo(inset, v); context.lineTo(mapSize - inset, v);
    context.moveTo(v, inset); context.lineTo(v, mapSize - inset);
  }
  context.lineWidth = 2; context.strokeStyle = "#5c5068"; context.stroke();

  if ((state.gps || state.isDrone) && state.alternateRoute?.length > 1) {
    drawLine(state.alternateRoute);
    context.save();
    context.lineJoin = "round"; context.lineCap = "round";
    context.setLineDash([7, 7]); context.lineDashOffset = -nowSec * 16;
    context.strokeStyle = "#9ca3afb8"; context.lineWidth = 3; context.stroke();
    context.restore();
  }

  const vehColor = getVehicle(state.vehicleId).routeColor;
  if ((state.gps || state.isDrone) && state.route.length > 1) {
    drawLine(state.route);
    context.save();
    context.lineJoin = "round"; context.lineCap = "round";
    context.strokeStyle = "#0e2240"; context.lineWidth = 7; context.stroke();
    context.strokeStyle = vehColor; context.lineWidth = state.isDrone ? 3.5 : 4.5; context.stroke();
    context.setLineDash([10, 12]); context.lineDashOffset = -nowSec * (state.isDrone ? 48 : 26);
    context.strokeStyle = "#ffffffdd"; context.lineWidth = 1.6; context.stroke();
    context.restore();
  }

  // Ambient traffic blips on radar
  context.fillStyle = "#98a2b3aa";
  for (const car of state.traffic || []) {
    context.beginPath();
    context.arc(toMap(car.x), toMap(car.z), 3, 0, Math.PI * 2);
    context.fill();
  }

  // Flashing red/blue Police blip
  if (state.police) {
    const flash = Math.sin(nowSec * 16) > 0;
    context.fillStyle = flash ? "#ff2b4a" : "#3b9eff";
    context.strokeStyle = "#fff";
    context.lineWidth = 1.8;
    context.beginPath();
    context.arc(toMap(state.police.x), toMap(state.police.z), 6, 0, Math.PI * 2);
    context.fill(); context.stroke();
  }

  if (hoveredNode && screen === "running") {
    context.save();
    context.strokeStyle = mapGoalMode ? "#ffda4b" : "#3b9eff";
    context.lineWidth = 2; context.setLineDash([3, 3]);
    context.beginPath(); context.arc(toMap(hoveredNode.x), toMap(hoveredNode.z), 10, 0, Math.PI * 2); context.stroke();
    context.restore();
  }

  if (state.waypoint) {
    context.save();
    context.translate(toMap(state.waypoint.x), toMap(state.waypoint.z));
    context.fillStyle = "#c89bff"; context.strokeStyle = "#150e21"; context.lineWidth = 2.5;
    context.beginPath(); context.arc(0, 0, 7, 0, Math.PI * 2); context.fill(); context.stroke();
    context.restore();
  }

  context.save();
  context.translate(toMap(state.goal.x), toMap(state.goal.z));
  context.rotate(Math.PI / 4);
  context.fillStyle = "#ffda4b"; context.fillRect(-7, -7, 14, 14);
  context.fillStyle = "#32223a"; context.fillRect(-3, -3, 6, 6);
  context.restore();

  if (state.isDrone) {
    const p = (nowSec * 1.4) % 1;
    context.save();
    context.strokeStyle = `rgba(62, 243, 255, ${(1 - p) * 0.7})`;
    context.lineWidth = 2;
    context.beginPath(); context.arc(toMap(state.x), toMap(state.z), 8 + p * 18, 0, Math.PI * 2); context.stroke();
    context.restore();
  }

  context.save();
  context.translate(toMap(state.x), toMap(state.z));
  context.rotate(state.heading);
  context.beginPath();
  context.moveTo(0, -13); context.lineTo(9, 9); context.lineTo(0, 5); context.lineTo(-9, 9); context.closePath();
  context.strokeStyle = "#100d19"; context.lineWidth = 4; context.stroke();
  context.fillStyle = getVehicle(state.vehicleId).color; context.fill();
  context.restore();

  context.fillStyle = "#c5b7cd"; context.font = "700 12px monospace"; context.fillText("N", 12, 17);
}

canvas.addEventListener("pointermove", (e) => {
  if (screen !== "running") return;
  const b = canvas.getBoundingClientRect();
  hoveredNode = {
    x: Math.max(0, Math.min(240, Math.round(fromMap((e.clientX - b.left) * mapSize / b.width) / 40) * 40)),
    z: Math.max(0, Math.min(240, Math.round(fromMap((e.clientY - b.top) * mapSize / b.height) / 40) * 40)),
  };
});
canvas.addEventListener("pointerleave", () => { hoveredNode = null; });
canvas.addEventListener("pointerdown", (e) => {
  if (screen !== "running" || e.button > 0) return;
  const b = canvas.getBoundingClientRect();
  const wx = fromMap((e.clientX - b.left) * mapSize / b.width);
  const wz = fromMap((e.clientY - b.top) * mapSize / b.height);
  if ((e.shiftKey || mapGoalMode) ? drive.setDestination(wx, wz) : drive.setWaypoint(wx, wz)) soundEffect("reroute");
  updateHud(drive.state);
});
canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  if (screen === "running" && drive.clearWaypoint()) { soundEffect("reroute"); updateHud(drive.state); }
});

$("world").addEventListener("pointerdown", (e) => {
  if (screen !== "running" || e.button > 0 || !city?.screenToWorld) return;
  const pt = city.screenToWorld(e.clientX, e.clientY);
  if (!pt || pt.x < -14 || pt.x > 254 || pt.z < -14 || pt.z > 254) return;
  if ((e.shiftKey || mapGoalMode) ? drive.setDestination(pt.x, pt.z) : drive.setWaypoint(pt.x, pt.z)) {
    soundEffect("reroute"); updateHud(drive.state);
  }
});

try { city = createCity($("world")); }
catch (error) {
  console.warn("The 3D city is unavailable. Showing the driving map.", error);
  document.body.classList.add("no-webgl");
}

const worldState = { route: [], alternateRoute: [] };
function frame(timestamp) {
  const dt = previousFrame === undefined ? 0 : Math.min((timestamp - previousFrame) / 1000, 0.1);
  previousFrame = timestamp;
  if (screen === "running") {
    drive.step(dt, currentControls());
    if (drive.state.event && drive.state.event.seq !== lastEventSeq) {
      lastEventSeq = drive.state.event.seq;
      if (drive.state.event.type === "impact") soundEffect("impact");
      else if (drive.state.event.type === "reroute" && !drive.state.isDrone) soundEffect("reroute");
    }
    if (audio && soundEnabled && !document.hidden) {
      const { context: ctx, motor, motorVolume, screechVol } = audio;
      const veh = getVehicle(drive.state.vehicleId);
      const speed = Math.abs(drive.state.speed);
      const gearNum = Number(drive.state.gear) || 1;
      const pitchShift = drive.state.isDrone ? 1 : 0.72 + (speed / (veh.freeRoam.maxSpeed / gearNum)) * 0.18;
      motor.type = veh.audio.wave;
      motor.frequency.setTargetAtTime(veh.audio.baseFreq * pitchShift + speed * veh.audio.revMult * 0.45, ctx.currentTime, 0.08);
      motorVolume.gain.setTargetAtTime(speed > 0.4 ? (drive.state.boosting ? 0.042 : 0.025) : 0.006, ctx.currentTime, 0.1);
      screechVol.gain.setTargetAtTime(drive.state.drifting ? 0.048 : 0, ctx.currentTime, 0.05);
      if (drive.state.wantedStars > 0 && timestamp - lastSirenAt > 1400) {
        lastSirenAt = timestamp;
        soundEffect("siren");
      }
    }
    updateHud(drive.state);
    if (drive.state.finished) showResult();
  }

  if (city) {
    Object.assign(worldState, drive.state);
    if ((!worldState.gps && !worldState.isDrone) || screen === "menu") {
      worldState.route = []; worldState.alternateRoute = [];
    }
    city.render(worldState, dt);
  }
  if (screen !== "menu") drawMap(drive.state, (timestamp || 0) / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
