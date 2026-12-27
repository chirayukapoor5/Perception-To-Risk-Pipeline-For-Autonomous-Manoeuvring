"use strict";

const tracks = {
  reference: { color: "#a9bacc", label: "Reference", offset: 0 },
  dead_reckoning: { color: "#ffb15e", label: "Dead reckoning", offset: 5 },
  ekf: { color: "#52d8b8", label: "Kalman filter", offset: -5 }
};

let currentMap;

function drawTimeline(groups, selected, index, budget, outageStart, fixesResume) {
  const canvas = document.querySelector("#error-chart");
  const context = canvas.getContext("2d");
  const left = 60;
  const right = canvas.width - 22;
  const top = 14;
  const bottom = canvas.height - 30;
  const samples = groups.reference;
  const start = samples[0].properties.seconds;
  const end = samples.at(-1).properties.seconds;
  const limit = Math.max(budget, ...Object.values(groups).flatMap(
    group => group.map(sample => sample.properties.error_m)
  )) * 1.12;
  const x = time => left + (time - start) / (end - start) * (right - left);
  const y = error => bottom - error / limit * (bottom - top);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#342d38";
  context.fillRect(x(outageStart), top, x(fixesResume) - x(outageStart), bottom - top);
  context.font = "16px system-ui";
  context.fillStyle = "#c4d2df";
  context.fillText(`Budget ${budget} m`, left + 6, Math.max(top + 16, y(budget) - 5));
  context.fillText(`${start.toFixed(1)} s`, left, bottom + 22);
  context.textAlign = "right";
  context.fillText(`${end.toFixed(1)} s`, right, bottom + 22);
  context.textAlign = "left";
  function line(color, points, dash = []) {
    context.strokeStyle = color;
    context.lineWidth = 2;
    context.setLineDash(dash);
    context.beginPath();
    points.forEach(([px, py], i) => i ? context.lineTo(px, py) : context.moveTo(px, py));
    context.stroke();
  }
  line("#ff9494", [[left, y(budget)], [right, y(budget)]], [8, 5]);
  for (const id of selected) {
    line(tracks[id].color, groups[id].map(({ properties }) =>
      [x(properties.seconds), y(properties.error_m)]));
  }
  const cursor = x(samples[index].properties.seconds);
  line("#ffffff", [[cursor, top], [cursor, bottom]]);
}

function renderReport(groups, budget, firstMissing, firstRecovered) {
  const rows = ["dead_reckoning", "ekf"].map(id => {
    const samples = groups[id].map(feature => feature.properties);
    const outage = samples.slice(firstMissing, firstRecovered);
    const peak = Math.max(...outage.map(sample => sample.error_m));
    const duration = outage.reduce((total, sample, index) => sample.error_m > budget
      ? total + samples[firstMissing + index + 1].seconds - sample.seconds
      : total, 0);
    const recovery = samples.slice(firstRecovered).find(sample => sample.error_m <= budget);
    const values = [tracks[id].label, `${peak.toFixed(2)} m`, `${duration.toFixed(2)} s`,
      recovery ? `${(recovery.seconds - samples[firstRecovered].seconds).toFixed(2)} s` : "Outside budget at drive end"];
    const row = document.createElement("tr");
    values.forEach((value, index) => {
      const cell = document.createElement(index ? "td" : "th");
      if (!index) cell.scope = "row";
      cell.textContent = value;
      row.append(cell);
    });
    return row;
  });
  document.querySelector("#report").replaceChildren(...rows);
}

async function initialize(publicToken) {
  const controls = document.querySelector("#filters");
  const status = document.querySelector("#status");
  const timeline = document.querySelector("#timeline");
  const budgetInput = document.querySelector("#budget");
  controls.disabled = true;
  timeline.disabled = true;
  status.textContent = "Loading route…";
  currentMap?.remove();
  currentMap = undefined;
  const response = await fetch("./route-review.geojson");
  if (!response.ok) throw new Error("Unable to load KITTI route.");
  const route = await response.json();
  const groups = Object.fromEntries(Object.keys(tracks).map(id => [
    id, route.features.filter(feature => feature.properties.track === id)
      .sort((a, b) => a.properties.seconds - b.properties.seconds)
  ]));
  const samples = groups.reference;
  const firstMissing = samples.findIndex(sample => sample.properties.gps_outage);
  const firstRecovered = samples.findIndex((sample, index) =>
    index > firstMissing && !sample.properties.gps_outage);
  const sampleIndex = new Map(samples.map(({ properties }, index) => [properties.seconds, index]));
  timeline.max = samples.length - 1;
  if (timeline.disabled && !timeline.dataset.initialized) {
    timeline.value = firstMissing;
    timeline.dataset.initialized = "true";
  }
  if (publicToken && !window.mapboxgl) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://api.mapbox.com/mapbox-gl-js/v3.35.0/mapbox-gl.js";
      script.onload = resolve;
      script.onerror = () => reject(new Error("Unable to load Mapbox GL JS."));
      document.head.append(script);
    });
  }
  const engine = publicToken ? window.mapboxgl : window.maplibregl;
  if (!engine) throw new Error("Unable to load the map renderer.");
  document.querySelector("#engine").textContent = publicToken ? "Mapbox GL JS" : "MapLibre preview · route only";
  document.querySelector("#preview").hidden = !publicToken;
  const bounds = new engine.LngLatBounds();
  for (const feature of route.features) {
    for (const coordinates of feature.geometry.coordinates) bounds.extend(coordinates);
  }

  const map = new engine.Map({
    container: "map",
    ...(publicToken ? { accessToken: publicToken } : {}),
    style: publicToken ? "mapbox://styles/mapbox/standard" : {
      version: 8,
      sources: {},
      layers: [{ id: "background", type: "background", paint: { "background-color": "#192838" } }]
    },
    bounds,
    fitBoundsOptions: { padding: 38 },
    attributionControl: Boolean(publicToken),
    collectResourceTiming: false
  });
  currentMap = map;
  map.addControl(new engine.NavigationControl({ showCompass: false }));
  const layerIds = Object.keys(tracks);
  const popup = new engine.Popup({ closeButton: true });

  map.on("error", ({ error }) => {
    status.textContent = error?.message || "The map could not display the route.";
  });

  map.on("load", () => {
    map.addSource("kitti", { type: "geojson", data: route });
    map.addSource("replay", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    for (const [id, track] of Object.entries(tracks)) {
      map.addLayer({
        id,
        type: "line",
        source: "kitti",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": ["case", ["get", "over_budget"], "#ff6767", track.color],
          "line-width": 4,
          "line-offset": track.offset
        }
      });
    }
    map.addLayer({
      id: "replay-markers", type: "circle", source: "replay",
      paint: {
        "circle-color": ["get", "color"],
        "circle-stroke-color": "#101923",
        "circle-stroke-width": 2,
        "circle-radius": ["match", ["get", "track"], "reference", 10, "dead_reckoning", 7, 4]
      }
    });
    let budget = budgetInput.valueAsNumber;
    const selectedTracks = () => new Set(
      Array.from(controls.querySelectorAll('input[name="track"]:checked'), input => input.value)
    );

    function updateCursor() {
      const index = Number(timeline.value);
      const reference = samples[index].properties;
      const selected = selectedTracks();
      const visible = [...selected].filter(id => !document.querySelector("#outage").checked
        || reference.gps_outage);
      const features = visible.map(id => ({
        type: "Feature",
        geometry: { type: "Point", coordinates: groups[id][index].geometry.coordinates.at(-1) },
        properties: { ...groups[id][index].properties, color: tracks[id].color }
      }));
      map.getSource("replay").setData({ type: "FeatureCollection", features });
      const reading = [
        `${reference.seconds.toFixed(2)} s`,
        reference.gps_outage ? "GPS outage" : "GPS available",
        ...[...selected].filter(id => id !== "reference").map(id =>
          `${tracks[id].label} ${groups[id][index].properties.error_m.toFixed(2)} m`)
      ];
      document.querySelector("#time-reading").textContent = reading.join(" · ");
      timeline.setAttribute("aria-valuetext", reading.join(", "));
      drawTimeline(groups, selected, index, budget,
        samples[firstMissing].properties.seconds, samples[firstRecovered].properties.seconds);
    }

    function updateBudget() {
      if (!budgetInput.validity.valid || !Number.isFinite(budgetInput.valueAsNumber)) return;
      budget = budgetInput.valueAsNumber;
      for (const [id, track] of Object.entries(tracks)) {
        map.setPaintProperty(id, "line-color", [
          "case", [">", ["get", "error_m"], budget], "#ff6767", track.color
        ]);
      }
      renderReport(groups, budget, firstMissing, firstRecovered);
      updateCursor();
    }

    function updateFilters() {
      const selected = selectedTracks();
      const outageOnly = document.querySelector("#outage").checked;
      for (const id of layerIds) {
        map.setLayoutProperty(id, "visibility", selected.has(id) ? "visible" : "none");
        const trackFilter = ["==", ["get", "track"], id];
        map.setFilter(id, outageOnly
          ? ["all", trackFilter, ["==", ["get", "gps_outage"], true]]
          : trackFilter);
      }
      popup.remove();
      const count = route.features.filter(({ properties }) =>
        selected.has(properties.track) && (!outageOnly || properties.gps_outage)
      ).length;
      status.textContent = `${count} segments · ${outageOnly ? "GPS outage only" : "Full drive"}`;
      updateCursor();
    }

    controls.onchange = updateFilters;
    timeline.oninput = updateCursor;
    budgetInput.oninput = updateBudget;
    budgetInput.onblur = () => { budgetInput.value = String(budget); };
    map.on("click", event => {
      const [hit] = map.queryRenderedFeatures(event.point, { layers: layerIds });
      if (!hit) return;
      const { track, seconds, error_m, gps_outage } = hit.properties;
      const index = sampleIndex.get(seconds);
      if (index !== undefined) {
        timeline.value = index;
        updateCursor();
      }
      popup.setLngLat(event.lngLat)
        .setText(`${tracks[track].label} · ${seconds.toFixed(2)} s · ${error_m.toFixed(2)} m error · ${gps_outage ? "GPS outage" : "GPS available"}`)
        .addTo(map);
    });
    controls.disabled = false;
    timeline.disabled = false;
    updateFilters();
    updateBudget();
    document.querySelector("#map").dispatchEvent(new CustomEvent("kitti-map-ready", {
      bubbles: true, detail: map
    }));
  });
}

function openMap(token) {
  initialize(token).catch(error => {
    document.querySelector("#status").textContent = error.message;
  });
}

document.querySelector("#provider").addEventListener("submit", event => {
  event.preventDefault();
  const field = document.querySelector("#token");
  const token = field.value.trim();
  field.value = "";
  openMap(token);
});
document.querySelector("#preview").addEventListener("click", () => openMap());
openMap();
