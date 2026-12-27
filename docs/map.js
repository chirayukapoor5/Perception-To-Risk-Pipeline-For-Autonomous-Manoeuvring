"use strict";

const tracks = {
  reference: { color: "#a9bacc", label: "Reference", offset: 0 },
  dead_reckoning: { color: "#ffb15e", label: "Dead reckoning", offset: 5 },
  ekf: { color: "#52d8b8", label: "Kalman filter", offset: -5 }
};

let currentMap;

async function initialize(publicToken) {
  const controls = document.querySelector("#filters");
  const status = document.querySelector("#status");
  controls.disabled = true;
  status.textContent = "Loading route…";
  currentMap?.remove();
  currentMap = undefined;
  const response = await fetch("./route-review.geojson");
  if (!response.ok) throw new Error("Unable to load KITTI route.");
  const route = await response.json();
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

    function updateFilters() {
      const selected = new Set(
        Array.from(controls.querySelectorAll('input[name="track"]:checked'), input => input.value)
      );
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
    }

    controls.onchange = updateFilters;
    map.on("click", event => {
      const [hit] = map.queryRenderedFeatures(event.point, { layers: layerIds });
      if (!hit) return;
      const { track, seconds, error_m, gps_outage } = hit.properties;
      popup.setLngLat(event.lngLat)
        .setText(`${tracks[track].label} · ${seconds.toFixed(2)} s · ${error_m.toFixed(2)} m error · ${gps_outage ? "GPS outage" : "GPS available"}`)
        .addTo(map);
    });
    controls.disabled = false;
    updateFilters();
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
