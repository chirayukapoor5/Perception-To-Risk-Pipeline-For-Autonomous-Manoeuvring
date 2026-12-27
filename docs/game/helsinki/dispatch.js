import { createView } from "./view.js";
import { network, distance, direction, interpolate } from "./network.js";

const $ = id => document.getElementById(id);
const metres = value => Math.round(value).toLocaleString("en") + " m";
const missions = ["Aleksanterinkatu 52", "Kaivokatu 2", "Bulevardi 10", "Unioninkatu 29", "Hallituskatu 1"];
let data, view, graph, destination, current, previous, choices, position, trail, heading;
let travelled, optimal, hint, usedHint, moving, frame;
let completed = {};
try { completed = JSON.parse(localStorage.getItem("dispatch-stars")) || {}; } catch {}

function updateView() {
  view.update({
    position, heading, destination:destination.point, address:destination.label, trail, moving,
    choices:moving ? [] : choices,
    suggestion:hint && !moving ? graph.guidance(current) : [],
  });
}

function start(address) {
  cancelAnimationFrame(frame);
  destination = address;
  graph = network(data, address);
  const names = missions.indexOf(address.label);
  $("level").textContent = names >= 0 ? `Run ${names + 1} / 5` : "Free play";
  $("address").value = address.label;
  $("address").setCustomValidity("");
  const id = data.addresses.indexOf(address);
  $("google").href = "./google.html?id=" + id;
  $("drive").href = "./drive.html?address=" + encodeURIComponent(address.label);
  $("drive").hidden = false;
  const params = new URLSearchParams({
    api:"1", map_action:"map", center:address.lat + "," + address.lon, zoom:"19", basemap:"satellite"
  });
  $("satellite").href = "https://www.google.com/maps/@?" + params;
  $("google").hidden = $("satellite").hidden = false;
  history.replaceState(null, "", "?address=" + encodeURIComponent(address.label));
  current = graph.start;
  position = graph.nodes.get(current);
  heading = 0;
  previous = null;
  trail = [position];
  travelled = 0;
  optimal = graph.costs.get(current);
  hint = usedHint = moving = false;
  showJunction();
}

function showJunction() {
  const arrived = current === graph.end;
  const left = graph.costs.get(current);
  $("travel").textContent = metres(travelled);
  $("left").textContent = metres(left);
  $("target").textContent = metres(optimal);
  $("options").replaceChildren();
  $("hint").hidden = arrived;
  $("hint").disabled = false;
  $("hint").textContent = hint ? "Hide route" : "Show shortest route";
  choices = [];
  if (arrived) {
    const stars = travelled <= optimal + 0.1 && !usedHint ? 3 : travelled <= optimal * 1.35 ? 2 : 1;
    completed[destination.label] = Math.max(completed[destination.label] || 0, stars);
    try { localStorage.setItem("dispatch-stars",JSON.stringify(completed)); } catch {}
    $("destination").textContent = "Delivered! " + "★".repeat(stars) + "☆".repeat(3-stars);
    const extra = Math.max(0, travelled - optimal);
    $("prompt").textContent = (extra < 0.1 ? "Shortest route." : metres(extra) + " extra.") +
      (usedHint ? " Try again without guidance for three stars." : "") +
      " Best score here · " + completed[destination.label] + "/3.";
    const next = document.createElement("button");
    next.id = "next";
    const index = missions.indexOf(destination.label);
    next.textContent = index === 4 ? "Play again from run 1" : index < 0 ? "Start five-run challenge" : "Next delivery →";
    next.onclick = () => start(findAddress(missions[(index+1)%missions.length]));
    $("options").append(next);
  } else {
    $("destination").textContent = "Choose your next street";
    $("prompt").textContent = hint ? "Follow the mint line. The hint limits this delivery to two stars." :
      "Tap a number to reach the red pin. Match the shortest distance without hints for three stars.";
    choices = [...graph.edges.get(current)].sort((a,b) => Number(a.to === previous) - Number(b.to === previous));
    choices.forEach((edge,i) => {
      const button = document.createElement("button");
      const badge = document.createElement("b");
      const label = document.createElement("span");
      const cost = document.createElement("small");
      badge.textContent = i + 1;
      label.textContent = edge.name;
      cost.textContent = edge.to === graph.end ? "Drop here" :
        (edge.to === previous ? "↶ " : "") + direction(edge.path) + " · " + metres(edge.metres);
      button.append(badge,label,cost);
      button.onclick = () => drive(i);
      if (hint && graph.next.get(current) === edge) button.className = "suggested";
      $("options").append(button);
    });
  }
  updateView();
  view.recenter();
}

function drive(index) {
  const edge = choices[index];
  if (!edge || moving) return;
  moving = true;
  $("hint").disabled = true;
  $("prompt").textContent = "Taking " + edge.name + "…";
  for (const button of $("options").children) button.disabled = true;
  const startTime = performance.now();
  const duration = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 :
    Math.min(1750, 360 + 6 * edge.metres);
  function animate(now) {
    const progress = Math.min(1, Math.max(0, (now-startTime)/duration));
    let offset = edge.metres * progress;
    for (let i=1; i<edge.path.length; i++) {
      const a = edge.path[i-1], b = edge.path[i];
      const size = distance(a,b);
      if (size > 0 && offset <= size) {
        position = interpolate(a,b,offset/size);
        heading = Math.atan2(b[0]-a[0], a[1]-b[1]);
        break;
      }
      offset -= size;
    }
    if (progress < 1) {
      updateView();
      frame = requestAnimationFrame(animate);
      return;
    }
    travelled += edge.metres;
    previous = current;
    current = edge.to;
    position = edge.point;
    trail.push(...edge.path.slice(1));
    moving = false;
    showJunction();
  }
  frame = requestAnimationFrame(animate);
}

function findAddress(name) {
  return data.addresses.find(a => a.label === name.trim()) ??
    data.addresses.find(a => a.label.toLowerCase() === name.trim().toLowerCase());
}

async function setup() {
  const response = await fetch("./district.json");
  if (!response.ok) throw new Error("Helsinki data unavailable");
  data = await response.json();
  try {
    view = createView($("city"),data,drive);
  } catch (error) {
    console.warn("Switching to street map",error);
    $("city").replaceChildren();
    const {createFlatView} = await import("./fallback.js");
    view = createFlatView($("city"),data,drive);
  }
  const input = $("address");
  const list = document.createDocumentFragment();
  for (const address of data.addresses) {
    const item = document.createElement("option");
    item.value = address.label;
    list.append(item);
  }
  $("addresses").append(list);
  $("coverage").textContent = data.addresses.length.toLocaleString("en") + " destinations · central Helsinki";
  $("search").onsubmit = event => {
    event.preventDefault();
    const selected = findAddress(input.value);
    if (selected) start(selected);
    else {
      input.setCustomValidity("Choose an address from the central Helsinki list.");
      input.reportValidity();
    }
  };
  input.oninput = () => {
    input.setCustomValidity("");
    const editing = input.value !== destination.label;
    $("drive").hidden = $("google").hidden = $("satellite").hidden = editing;
  };
  input.onfocus = () => input.select();
  $("center").onclick = () => view.recenter();
  $("restart").onclick = () => start(destination);
  $("shuffle").onclick = () => start(data.addresses[Math.floor(Math.random()*data.addresses.length)]);
  $("hint").onclick = () => {
    hint = !hint;
    usedHint = true;
    showJunction();
  };
  document.addEventListener("keydown", event => {
    if (event.target === input || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
    if (/^[1-9]$/.test(event.key)) drive(Number(event.key)-1);
  });
  const requested = new URLSearchParams(location.search).get("address") || "";
  start(findAddress(requested) ?? findAddress(missions[0]) ?? data.addresses[0]);
  input.disabled = $("go").disabled = false;
}

setup().catch(error => {
  console.error(error);
  $("destination").textContent = "Map unavailable";
  $("prompt").textContent = "Reload the page to try again.";
});
