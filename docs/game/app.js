import { createCity } from "./city.js";
import { createDrive, levels } from "./drive.js";

const $ = (id) => document.getElementById(id);
const canvas = $("minimap");
const context = canvas.getContext("2d");
const storageKey = "signal-run.progress.v1";
const tips = [
  "Press a direction once before the junction. The car will take that turn automatically.",
  "Red marks on the map show closed roads. Follow the updated line around them.",
  "Check the next turn while your GPS still has a signal.",
  "Watch for new red barriers, then use an open road to get back on route.",
  "Use the street grid and the drop-off marker to steer during GPS outages.",
];
const keyDirections = {
  ArrowUp: "straight", w: "straight", ArrowLeft: "left", a: "left",
  ArrowDown: "back", s: "back", ArrowRight: "right", d: "right",
};
const cueIcons = {
  "Go straight": "↑", "Turn left": "↰", "Turn right": "↱", "Make a U-turn": "↶",
  "Arrive at drop-off": "◆", "GPS signal lost": "×",
};
const levelButtons = [];
const turnButtons = [...document.querySelectorAll("[data-turn]")];
const dialog = $("dialogBackdrop");
const dialogPanel = dialog.querySelector(".dialog");
const gpsStatus = $("gpsStatus");
const soundButtons = [...document.querySelectorAll("[data-sound]")];
const timeFormatter = new Intl.NumberFormat(undefined, { minimumIntegerDigits: 2 });
const scoreFormatter = new Intl.NumberFormat();
let progress = loadProgress();
let selected = 0;
let drive = createDrive(selected);
let screen = "menu";
let dialogAction = null;
let city;
let previousFrame;
let audio;
let soundEnabled = false;

function createSound() {
  const Audio = window.AudioContext ?? window.webkitAudioContext;
  if (!Audio) return null;
  const context = new Audio();
  const volume = context.createGain();
  volume.gain.value = 0;
  volume.connect(context.destination);
  const motor = context.createOscillator();
  motor.type = "triangle";
  motor.frequency.value = 38;
  const motorVolume = context.createGain();
  motorVolume.gain.value = 0;
  motor.connect(motorVolume).connect(volume);
  motor.start();
  return { context, volume, motor, motorVolume };
}

function syncSound() {
  if (!audio) return;
  const { context, volume, motorVolume } = audio;
  const audible = soundEnabled && !document.hidden && screen !== "paused";
  volume.gain.setTargetAtTime(audible ? 0.6 : 0, context.currentTime, 0.012);
  if (screen !== "running" || !audible) motorVolume.gain.setTargetAtTime(0, context.currentTime, 0.015);
}

function soundEffect(delivery = false) {
  if (!soundEnabled || !audio || document.hidden || screen === "paused") return;
  const { context, volume } = audio;
  const now = context.currentTime;
  const oscillator = context.createOscillator();
  const envelope = context.createGain();
  const duration = delivery ? 0.32 : 0.045;
  oscillator.type = delivery ? "sine" : "triangle";
  oscillator.frequency.setValueAtTime(delivery ? 750 : 240, now);
  oscillator.frequency.exponentialRampToValueAtTime(delivery ? 470 : 90, now + duration);
  envelope.gain.setValueAtTime(0.001, now);
  envelope.gain.linearRampToValueAtTime(delivery ? 0.1 : 0.055, now + 0.007);
  envelope.gain.exponentialRampToValueAtTime(0.001, now + duration);
  oscillator.connect(envelope).connect(volume);
  oscillator.start(now);
  oscillator.stop(now + duration);
}

async function toggleSound() {
  try {
    soundEnabled = !soundEnabled;
    if (soundEnabled) {
      audio ??= createSound();
      if (!audio) throw new Error("Audio unavailable");
      await audio.context.resume();
    }
  } catch {
    soundEnabled = false;
  }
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
      return {
        unlocked: Math.max(0, Math.min(levels.length - 1, Number(saved.unlocked) || 0)),
        best: Array.isArray(saved.best) ? saved.best : [],
      };
    }
  } catch {
    // Saving is optional in private browsing and local file contexts.
  }
  return { unlocked: 0, best: [] };
}

function storeResult() {
  const { score, stars } = drive.state;
  const best = progress.best[selected] ?? { stars: 0, score: 0 };
  progress.best[selected] = {
    stars: Math.max(best.stars, stars),
    score: Math.max(best.score, score),
  };
  progress.unlocked = Math.max(progress.unlocked, Math.min(selected + 1, levels.length - 1));
  try {
    localStorage.setItem(storageKey, JSON.stringify(progress));
  } catch {
    // In-memory progression still works for the current session.
  }
}

function starsText(stars) {
  const count = Math.max(0, Math.min(3, Number(stars) || 0));
  return "★".repeat(count) + "☆".repeat(3 - count);
}

function pickLevel(index) {
  if (!levels[index] || index > progress.unlocked) return;
  selected = index;
  drive = createDrive(index);
  drawLevelPicker();
}

function drawLevelPicker() {
  for (const [index, button] of levelButtons.entries()) {
    const locked = index > progress.unlocked;
    const title = levels[index].name + (locked ? " (locked)" : "");
    button.disabled = locked;
    button.title = title;
    button.setAttribute("aria-label", title);
    button.setAttribute("aria-pressed", index === selected);
  }
  const best = progress.best[selected] ?? { stars: 0, score: 0 };
  $("levelStars").textContent = starsText(best.stars);
  $("levelStars").setAttribute("aria-label", `${best.stars} out of 3 stars`);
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
drawLevelPicker();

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

function start(index = selected) {
  pickLevel(index);
  $("hudLevel").textContent = `ROUTE ${timeFormatter.format(selected + 1)}`;
  $("hudName").textContent = levels[selected].name;
  setScreen("running");
  document.activeElement?.blur();
  updateHud(drive.state);
}

function showMenu() {
  pickLevel(selected);
  setScreen("menu");
  $("start").focus();
}

function showDialog(title, description, label, action, stars) {
  $("dialogRoute").textContent = `ROUTE ${timeFormatter.format(selected + 1)} · ${levels[selected].name.toUpperCase()}`;
  $("dialogTitle").textContent = title;
  $("dialogText").textContent = description;
  $("resultStars").hidden = stars === undefined;
  $("resultStars").textContent = stars === undefined ? "" : starsText(stars);
  $("resultStars").setAttribute("aria-label", `${stars ?? 0} out of 3 stars`);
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
  if (screen === "paused") {
    resume();
  } else if (screen === "running") {
    setScreen("paused");
    showDialog("Run paused", tips[selected], "Resume", resume);
  }
}

function showResult() {
  const { finished, score, stars, timeLeft } = drive.state;
  setScreen("result");
  if (finished === "won") {
    soundEffect(true);
    storeResult();
    const hasNext = selected + 1 < levels.length;
    const best = progress.best[selected].score;
    const summary = `${scoreFormatter.format(score)} points · ${Math.ceil(timeLeft)} seconds left · Best ${scoreFormatter.format(best)}.`;
    showDialog("Delivery complete", summary + (hasNext ? " " + tips[selected + 1] : ""), hasNext ? "Next route" : "Levels",
      hasNext ? () => start(selected + 1) : showMenu, stars);
  } else {
    showDialog("Time expired", tips[selected], "Retry", () => start(), 0);
  }
}

function chooseTurn(direction) {
  if (screen !== "running") return;
  if (drive.turn(direction)) soundEffect();
  updateHud(drive.state);
}

$("start").addEventListener("click", () => start());
$("pause").addEventListener("click", togglePause);
$("retry").addEventListener("click", () => start());
$("returnToLevels").addEventListener("click", showMenu);
$("dialogPrimary").addEventListener("click", () => dialogAction?.());
for (const button of turnButtons) {
  button.addEventListener("click", () => chooseTurn(button.dataset.turn));
}

window.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  if (key === "Tab" && !dialog.hidden) {
    const focusable = [...dialogPanel.querySelectorAll("button:not([hidden])")];
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  const targetIsControl = event.target instanceof Element && Boolean(event.target.closest("button, a, input, select, textarea, [contenteditable]"));
  if (screen === "menu" && key === " " && !targetIsControl) {
    event.preventDefault();
    start();
  } else if ((key === "p" || key === "Escape") && (screen === "running" || screen === "paused")) {
    event.preventDefault();
    togglePause();
  } else if (screen === "running" && Object.hasOwn(keyDirections, key)) {
    event.preventDefault();
    chooseTurn(keyDirections[key]);
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && screen === "running") togglePause();
  syncSound();
});

function setText(element, text) {
  if (element.textContent !== text) element.textContent = text;
}

function updateHud(state) {
  const time = Math.max(0, Math.ceil(state.timeLeft));
  setText($("timeLeft"), `${Math.floor(time / 60)}:${timeFormatter.format(time % 60)}`);
  $("clock").classList.toggle("urgent", time <= 10);
  $("navigation").classList.toggle("offline", !state.gps);
  gpsStatus.classList.toggle("offline", !state.gps);
  setText($("navInstruction"), state.instruction);
  setText($("navIcon"), cueIcons[state.instruction] ?? "↑");
  const queued = state.queued === "Back" ? "U-turn" : state.queued;
  const distance = `${Math.ceil(state.turnIn)} m`;
  setText($("navDistance"), queued ? `${queued} queued${state.gps ? ` · ${distance}` : ""}` : state.gps ? distance : "Use the street grid");
  setText($("notice"), state.notice);
  setText($("speed"), String(Math.round(state.speed * 3.6)));
  setText($("remaining"), state.gps ? `${Math.ceil(state.remaining)} m to drop` : "ROUTE HIDDEN");
  const signalText = state.gps ? " GPS" : " OFFLINE";
  if (gpsStatus.lastChild.nodeValue !== signalText) gpsStatus.lastChild.nodeValue = signalText;
  for (const button of turnButtons) {
    const active = state.queued.toLowerCase() === button.dataset.turn;
    button.classList.toggle("queued", active);
    if (button.getAttribute("aria-pressed") !== String(active)) button.setAttribute("aria-pressed", active);
  }
}

const mapSize = 360;
const inset = 28;
const mapRange = mapSize - 2 * inset;
const toMap = (value) => inset + value * mapRange / 240;
const fromMap = (value) => (value - inset) * 240 / mapRange;

function path(points) {
  context.beginPath();
  const first = points[0];
  context.moveTo(toMap(first.x), toMap(first.z));
  for (let index = 1; index < points.length; index++) {
    context.lineTo(toMap(points[index].x), toMap(points[index].z));
  }
}

function drawMap(state) {
  if (!context) return;
  context.clearRect(0, 0, mapSize, mapSize);
  const cell = mapRange / 6;
  for (let row = 0; row < 6; row++) {
    for (let column = 0; column < 6; column++) {
      context.fillStyle = (row + column) % 4 === 0 ? "#30243b" : "#201a2a";
      context.fillRect(inset + column * cell + 7, inset + row * cell + 7, cell - 14, cell - 14);
    }
  }
  context.beginPath();
  for (let line = 0; line < 7; line++) {
    const v = inset + line * cell;
    context.moveTo(inset, v);
    context.lineTo(mapSize - inset, v);
    context.moveTo(v, inset);
    context.lineTo(v, mapSize - inset);
  }
  context.lineWidth = 2;
  context.strokeStyle = "#67566e";
  context.stroke();

  if (state.gps && state.route.length > 1) {
    path(state.route);
    context.save();
    context.lineJoin = "round";
    context.lineCap = "round";
    context.strokeStyle = "#80f7e5";
    context.shadowColor = "#6bedd9";
    context.shadowBlur = 10;
    context.lineWidth = 4;
    context.stroke();
    context.restore();
  }
  if (state.junction && state.turnIn > 2 && state.remaining > state.turnIn) {
    context.beginPath();
    context.arc(toMap(state.junction.x), toMap(state.junction.z), 6, 0, Math.PI * 2);
    context.lineWidth = 2;
    context.strokeStyle = state.gps ? "#fff6e3" : "#b6a2ba";
    context.stroke();
  }
  for (const [a, b] of state.blocked) {
    const x = toMap((a.x + b.x) / 2);
    const y = toMap((a.z + b.z) / 2);
    context.save();
    context.translate(x, y);
    if (a.x === b.x) context.rotate(Math.PI / 2);
    context.fillStyle = "#120c19";
    context.fillRect(-13, -9, 26, 18);
    context.beginPath();
    context.moveTo(-8, -5);
    context.lineTo(8, 5);
    context.moveTo(8, -5);
    context.lineTo(-8, 5);
    context.strokeStyle = "#ff7797";
    context.lineWidth = 3;
    context.stroke();
    context.restore();
  }

  context.save();
  context.translate(toMap(state.goal.x), toMap(state.goal.z));
  context.rotate(Math.PI / 4);
  context.fillStyle = "#ffda4b";
  context.fillRect(-7, -7, 14, 14);
  context.fillStyle = "#32223a";
  context.fillRect(-3, -3, 6, 6);
  context.restore();

  const location = state.gps ? state.fix : state;
  context.save();
  context.translate(toMap(location.x), toMap(location.z));
  context.rotate(state.heading);
  context.beginPath();
  context.moveTo(0, -13);
  context.lineTo(9, 9);
  context.lineTo(0, 5);
  context.lineTo(-9, 9);
  context.closePath();
  context.strokeStyle = "#100d19";
  context.lineWidth = 4;
  context.stroke();
  context.fillStyle = "#fff6e3";
  context.fill();
  context.restore();

  context.fillStyle = "#c5b7cd";
  context.font = "700 12px monospace";
  context.fillText("N", 12, 17);
}

canvas.addEventListener("pointerdown", (event) => {
  if (screen !== "running" || event.button > 0) return;
  const bounds = canvas.getBoundingClientRect();
  const queued = drive.aim(fromMap((event.clientX - bounds.left) * mapSize / bounds.width),
    fromMap((event.clientY - bounds.top) * mapSize / bounds.height));
  if (queued) soundEffect();
  updateHud(drive.state);
});

try {
  city = createCity($("world"));
} catch (error) {
  console.warn("The 3D city is unavailable. Showing the driving map.", error);
  document.body.classList.add("no-webgl");
}

const worldState = { route: [] };
function frame(timestamp) {
  const dt = previousFrame === undefined ? 0 : Math.min((timestamp - previousFrame) / 1000, 0.1);
  previousFrame = timestamp;
  if (screen === "running") {
    drive.step(dt);
    if (audio && soundEnabled && !document.hidden) {
      const { context, motor, motorVolume } = audio;
      const speed = drive.state.speed;
      motor.frequency.setTargetAtTime(38 + speed * 4.5, context.currentTime, 0.12);
      motorVolume.gain.setTargetAtTime(speed > 0 ? 0.023 : 0, context.currentTime, 0.13);
    }
    updateHud(drive.state);
    if (drive.state.finished) showResult();
  }

  if (city) {
    Object.assign(worldState, drive.state);
    if (!worldState.gps || screen === "menu") worldState.route = [];
    city.render(worldState, dt);
  }
  if (screen !== "menu") drawMap(drive.state);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
