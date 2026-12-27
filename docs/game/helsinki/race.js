import { createMotor } from "./motor.js";
import { betweenDeliveries } from "./breaks.js";

const $ = id => document.getElementById(id);
const missions = ["Aleksanterinkatu 52", "Kaivokatu 2", "Bulevardi 10", "Unioninkatu 29", "Hallituskatu 1"];
const controls = new Map([
  ["arrowup", "gas"], ["w", "gas"], ["arrowdown", "brake"], ["s", "brake"],
  ["arrowleft", "left"], ["a", "left"], ["arrowright", "right"], ["d", "right"],
]);
const directionIcons = {
  "Turn around": "↶", "Turn right": "↱", "Turn left": "↰",
  "Deliver ahead": "◆", "Delivered": "✓",
};
const scoreKey = "signal-run-helsinki-results";
const text = (id, value) => {
  if ($(id).textContent !== value) $(id).textContent = value;
};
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
const pressedKeys = new Set();
const pointers = new Map();
let data, chase, motor, selected, nearbyRoads, addresses;
let screen = "menu";
let nextPending = false;
let campaignComplete = false;
let lastFrame, lastHud = -Infinity;
let best = {};

try {
  const saved = JSON.parse(localStorage.getItem(scoreKey));
  if (saved && typeof saved === "object") best = saved;
  $("assist").checked = localStorage.getItem("signal-run-helsinki-assist") !== "off";
} catch {}

function runLabel() {
  const index = missions.indexOf(selected.label);
  return index < 0 ? "Free drive" : "Delivery " + (index + 1) + " / " + missions.length;
}

function drawScores() {
  const stars = best[selected.label]?.stars ?? 0;
  text("levelStars", starsText(stars));
  $("levelStars").setAttribute("aria-label", "Best result " + stars + " of 3 stars");
  $("levelStars").title = stars ? "Best score " + best[selected.label].score.toLocaleString("en") : "No deliveries completed";
}

function select(address) {
  selected = address;
  motor = createMotor(data, address);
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
  text("menuStatus", "");
}

function findAddress(label) {
  const exact = addresses.get(label.trim());
  if (exact) return exact;
  const normalized = keyFor(label);
  return data.addresses.find(address => keyFor(address.label) === normalized);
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
  buttons.forEach(button => button.classList.remove("active"));
}

function show(screenName) {
  screen = screenName;
  document.body.dataset.screen = screen;
  const menuOpen = screen === "menu";
  $("menu").hidden = $("topbar").hidden = $("menuFooter").hidden = !menuOpen;
  $("hud").hidden = $("map").hidden = menuOpen;
}

function begin() {
  clearControls();
  if (dialog.open) dialog.close();
  motor = createMotor(data, selected);
  text("hudLevel", runLabel());
  text("hudName", selected.label);
  show("drive");
  lastFrame = undefined;
  updateHud(motor.state);
  drawMap(motor.state);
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
  showDialog("Paused", "Resume when you’re ready to drive.", "Resume");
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
    showDialog("Time’s up", metres(state.remaining) + " to the drop. Restart to try the delivery again.", "Try again");
    $("retry").hidden = true;
    return;
  }
  const previous = best[selected.label];
  if (!previous || state.stars > previous.stars || (state.stars === previous.stars && state.score > previous.score)) {
    best[selected.label] = { stars: state.stars, score: state.score };
    try { localStorage.setItem(scoreKey, JSON.stringify(best)); } catch {}
  }
  drawScores();
  const description = "Score " + state.score.toLocaleString("en") + " · " + elapsed(state.elapsed) +
    " · Best " + best[selected.label].score.toLocaleString("en");
  campaignComplete = missions.includes(selected.label) && (!previous || selected.label === missions.at(-1)) &&
    missions.every(name => best[name]?.stars);
  if (campaignComplete) {
    const total = missions.reduce((sum, name) => sum + best[name].stars, 0);
    showDialog("Campaign complete", description + " · " + total + " / 15 campaign stars", "Choose delivery", state.stars);
  } else {
    showDialog("Delivered", description, "Next delivery", state.stars);
  }
}

function menu() {
  dialog.close();
  clearControls();
  $("retry").hidden = false;
  select(selected);
  show("menu");
  $("start").focus();
}

async function dialogAction() {
  if (screen === "paused") {
    resume();
    return;
  }
  if (screen !== "result" || nextPending) return;
  $("retry").hidden = false;
  if (motor.state.finished === "lost") {
    begin();
    return;
  }
  nextPending = true;
  const actions = document.querySelectorAll(".dialog-actions button");
  actions.forEach(button => { button.disabled = true; });
  try {
    await betweenDeliveries();
  } catch (error) {
    console.warn("Delivery break unavailable", error);
  } finally {
    nextPending = false;
    actions.forEach(button => { button.disabled = false; });
  }
  if (campaignComplete) {
    menu();
    return;
  }
  const index = (missions.indexOf(selected.label) + 1) % missions.length;
  select(findAddress(missions[index]));
  begin();
}

function currentControls() {
  const input = { gas: false, brake: false, left: false, right: false, assist: $("assist").checked };
  for (const key of pressedKeys) input[controls.get(key)] = true;
  for (const control of pointers.values()) input[control] = true;
  buttons.forEach(button => button.classList.toggle("active", input[button.dataset.control]));
  return input;
}

function updateHud(state) {
  const speed = Math.round(Math.abs(state.speed) * 3.6);
  text("speed", String(speed));
  speedMeter.style.setProperty("--speed", Math.min(1, speed / 72));
  text("street", state.street ?? "");
  text("timeLeft", elapsed(state.timeLeft));
  $("clock").classList.toggle("urgent", state.timeLeft < 15);
  text("navIcon", directionIcons[state.instruction] ?? "↑");
  text("navInstruction", state.instruction ?? "");
  text("navDistance", metres(state.turnIn));
  text("navStreet", state.nextStreet === state.street ? "" : (state.nextStreet ?? ""));
  text("remaining", metres(state.remaining));
  text("notice", state.notice ?? "");
}

function boxFor(points) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, z] of points) {
    left = Math.min(left, x);
    top = Math.min(top, z);
    right = Math.max(right, x);
    bottom = Math.max(bottom, z);
  }
  return { points, left, top, right, bottom };
}

function line(points, project) {
  ctx.beginPath();
  const first = project(points[0]);
  ctx.moveTo(...first);
  for (let i = 1; i < points.length; i++) ctx.lineTo(...project(points[i]));
}

function drawMap(state) {
  if (!ctx) return;
  const size = map.width;
  const cx = size / 2;
  const cy = size * .63;
  const scale = size / 185;
  const radius = 150;
  const [x, z] = state.position;
  const sine = Math.sin(state.heading);
  const cosine = Math.cos(state.heading);
  const project = ([px, pz]) => {
    const dx = px - x;
    const dz = pz - z;
    return [cx + scale * (cosine * dx + sine * dz), cy + scale * (cosine * dz - sine * dx)];
  };
  const visible = box => box.left <= x + radius && box.right >= x - radius &&
    box.top <= z + radius && box.bottom >= z - radius;
  ctx.fillStyle = "#141420";
  ctx.fillRect(0, 0, size, size);
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#37344555";
  for (let i = 0; i < size; i += 30) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, size);
    ctx.moveTo(0, i);
    ctx.lineTo(size, i);
    ctx.stroke();
  }
  ctx.fillStyle = "#252f35";
  for (const park of nearbyRoads.parks) {
    if (!visible(park)) continue;
    line(park.points, project);
    ctx.fill();
  }
  const roads = nearbyRoads.roads.filter(visible);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [color, width] of [["#11111b", 9], ["#4c4855", 5]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    for (const road of roads) {
      line(road.points, project);
      ctx.stroke();
    }
  }
  if (state.route.length > 1) {
    line(state.route, project);
    ctx.lineWidth = 13;
    ctx.strokeStyle = "#0e1b24";
    ctx.stroke();
    ctx.lineWidth = 7;
    ctx.strokeStyle = "#8ff1d9";
    ctx.stroke();
  }
  const [gx, gy] = project(state.goal);
  const dx = gx - cx;
  const dy = gy - cy;
  const padding = 12;
  const fraction = Math.min(1, dx > 0 ? (size - padding - cx) / dx : (cx - padding) / -dx,
    dy > 0 ? (size - padding - cy) / dy : (cy - padding) / -dy);
  ctx.save();
  ctx.translate(cx + fraction * dx, cy + fraction * dy);
  ctx.rotate(Math.PI / 4);
  ctx.fillStyle = "#ff907e";
  ctx.strokeStyle = "#291b28";
  ctx.lineWidth = 3;
  ctx.fillRect(-6, -6, 12, 12);
  ctx.strokeRect(-6, -6, 12, 12);
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(cx, cy - 15);
  ctx.lineTo(cx + 10, cy + 10);
  ctx.lineTo(cx, cy + 6);
  ctx.lineTo(cx - 10, cy + 10);
  ctx.closePath();
  ctx.fillStyle = "#ffda4b";
  ctx.strokeStyle = "#211a23";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fill();
}

function frame(now) {
  const dt = lastFrame === undefined ? 0 : Math.min(.12, (now - lastFrame) / 1000);
  lastFrame = now;
  if (screen === "drive") motor.step(dt, currentControls());
  const state = motor.state;
  if (chase) {
    try {
      chase.render(state, dt);
    } catch (error) {
      console.warn("Switching to map view", error);
      showFallback();
    }
  }
  if (screen !== "menu" && now - lastHud >= 32) {
    updateHud(state);
    drawMap(state);
    lastHud = now;
  }
  if (screen === "drive" && state.finished) finish(state);
  requestAnimationFrame(frame);
}

function bindControls() {
  for (const button of buttons) {
    button.addEventListener("pointerdown", event => {
      if (event.button !== 0 || screen !== "drive") return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      pointers.set(event.pointerId, button.dataset.control);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
      button.addEventListener(type, event => pointers.delete(event.pointerId));
    }
    button.addEventListener("contextmenu", event => event.preventDefault());
  }
  document.addEventListener("keydown", event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    if (screen === "paused" && !event.repeat && key === "p") {
      event.preventDefault();
      resume();
      return;
    }
    if (screen !== "drive" || event.target instanceof HTMLInputElement) return;
    if (controls.has(key)) {
      event.preventDefault();
      pressedKeys.add(key);
    }
    if (!event.repeat && (key === "p" || key === "escape")) {
      event.preventDefault();
      pause();
    }
    if (!event.repeat && key === "r") motor.recover();
  });
  document.addEventListener("keyup", event => pressedKeys.delete(event.key.toLowerCase()));
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
  window.addEventListener("blur", clearControls);
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    if (screen === "paused") resume();
  });
  $("pause").onclick = pause;
  $("recover").onclick = () => motor.recover();
  $("dialogPrimary").onclick = dialogAction;
  $("retry").onclick = begin;
  $("returnToLevels").onclick = menu;
}

function showFallback() {
  const renderer = chase;
  chase = null;
  try { renderer?.dispose(); } catch {}
  $("world").replaceChildren();
  document.body.classList.add("no-webgl");
  text("mapMode", "Map view");
}

async function setup() {
  const response = await fetch("./district.json");
  if (!response.ok) throw new Error("Helsinki data unavailable");
  data = await response.json();
  nearbyRoads = {
    roads: data.roads.map(road => boxFor(road.points)),
    parks: data.parks.map(boxFor),
  };
  addresses = new Map(data.addresses.map(address => [address.label, address]));
  for (const address of data.addresses) {
    const option = document.createElement("option");
    option.value = address.label;
    $("addresses").append(option);
  }
  missions.forEach((name, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.level = index + 1;
    button.textContent = "0" + (index + 1);
    button.title = "Delivery " + (index + 1) + " · " + name;
    button.setAttribute("aria-label", button.title);
    button.onclick = () => select(findAddress(name));
    $("levelOptions").append(button);
  });
  const request = new URLSearchParams(location.search).get("address") ?? "";
  select(findAddress(request) ?? findAddress(missions[0]));
  text("coverage", data.addresses.length.toLocaleString("en") + " addresses");
  $("search").onsubmit = event => {
    event.preventDefault();
    selectInput();
  };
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
  $("start").onclick = () => { if (selectInput()) begin(); };
  bindControls();
  try {
    const { createChase } = await import("./chase.js");
    chase = createChase($("world"), data);
    $("world").querySelector("canvas")?.addEventListener("webglcontextlost", showFallback, { once: true });
  } catch (error) {
    console.warn("Switching to map view", error);
    showFallback();
  }
  $("address").disabled = $("start").disabled = $("go").disabled = $("shuffle").disabled = false;
  requestAnimationFrame(frame);
}

setup().catch(error => {
  console.error(error);
  text("menuStatus", "Helsinki could not load. Reload to try again.");
});
