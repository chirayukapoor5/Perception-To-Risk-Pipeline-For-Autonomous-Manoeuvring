"""Review GPS outage runs and export geographic tracks for Mapbox."""
import argparse
import csv
import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent
DEMO = ROOT / "results" / "kitti-0005" / "route-review.geojson"
TRACKS = ("reference", "dead_reckoning", "ekf")
COLORS = {"reference": "#60758b", "dead_reckoning": "#b54708", "ekf": "#176b5b"}


def export_route(tracks_path, oxts_directory, metrics_path, error_budget):
    if not np.isfinite(error_budget) or error_budget <= 0:
        raise ValueError("The error budget must be positive and finite")
    first_packet = min((oxts_directory / "data").glob("*.txt"))
    latitude, longitude = map(float, first_packet.read_text().split()[:2])
    meters_per_degree = 6378137 * np.pi / 180
    longitude_scale = meters_per_degree * np.cos(np.radians(latitude))
    with tracks_path.open(newline="") as stream:
        samples = list(csv.DictReader(stream))
    if len(samples) < 2:
        raise ValueError("The benchmark must contain at least two samples")
    seconds = np.array([float(row["seconds"]) for row in samples])
    available = np.array([row["fix_available"].lower() == "true" for row in samples])
    xy = {
        label: np.array([(float(row[f"{prefix}_e"]), float(row[f"{prefix}_n"]))
                         for row in samples])
        for label, prefix in zip(TRACKS, ("reference", "dead", "ekf"))
    }

    def coordinates(positions):
        east, north = positions.T
        return np.column_stack((longitude + east / longitude_scale,
                                latitude + north / meters_per_degree)).tolist()

    features = []
    summary = json.loads(metrics_path.read_text())
    for label, positions in xy.items():
        errors = np.linalg.norm(positions - xy["reference"], axis=1)
        over_budget = errors > error_budget
        if label in summary:
            summary[label]["samples_over_budget"] = int(over_budget.sum())
        geographic = coordinates(positions)
        for i in range(1, len(samples)):
            features.append({
                "type": "Feature",
                "geometry": {"type": "LineString", "coordinates": geographic[i - 1:i + 1]},
                "properties": {
                    "track": label, "gps_outage": not bool(available[i]),
                    "over_budget": bool(over_budget[i]),
                    "error_m": round(float(errors[i]), 3), "seconds": float(seconds[i]),
                },
            })
    return {
        "type": "FeatureCollection", "features": features,
        "review": {"sample_count": len(samples), "error_budget_m": error_budget,
                   "outage_sample_count": int((~available).sum()), "metrics": summary},
    }


def dashboard():
    import pydeck as pdk
    import streamlit as st

    st.set_page_config(page_title="Positioning QA", layout="wide")
    st.title("Positioning QA")
    source = st.file_uploader("Route review GeoJSON", type=["geojson"])
    try:
        route = json.load(source) if source else json.loads(DEMO.read_text())
        review = route["review"]
        features = route["features"]
        location = features[0]["geometry"]["coordinates"][0]
    except (ValueError, KeyError, TypeError, IndexError, OSError):
        st.error("Choose a GeoJSON file exported by the positioning QA command.")
        return
    if source is None:
        st.caption("KITTI drive 0005 · simulated GPS outage from 5 to 10 seconds")
    columns = st.columns(3)
    columns[0].metric("Samples", review["sample_count"])
    columns[1].metric("Samples in GPS outage", review["outage_sample_count"])
    columns[2].metric("Position error budget", f"{review['error_budget_m']:g} m")
    st.dataframe(
        [{"Track": label, "RMSE (m)": round(values["rmse_m"], 2),
          "Final outage error (m)": round(values["last_outage_error_m"], 2),
          "Samples over budget": values["samples_over_budget"]}
         for label, values in review["metrics"].items()],
        hide_index=True,
    )
    selected = st.multiselect("Tracks", TRACKS, default=list(TRACKS))
    outage_only = st.checkbox("Show outage segments only")
    for feature in features:
        props = feature["properties"]
        color = "#c83535" if props["over_budget"] else COLORS[props["track"]]
        props["color"] = list(bytes.fromhex(color[1:]))
    visible = [feature for feature in features
               if feature["properties"]["track"] in selected
               and (not outage_only or feature["properties"]["gps_outage"])]
    layer = pdk.Layer("GeoJsonLayer", {"type": "FeatureCollection", "features": visible},
                      get_line_color="properties.color", line_width_min_pixels=3,
                      pickable=True, stroked=True)
    view = pdk.ViewState(longitude=location[0], latitude=location[1], zoom=16)
    st.pydeck_chart(pdk.Deck(layers=[layer], initial_view_state=view, tooltip={
        "text": "{track} · {seconds}s\nError: {error_m} m\nGPS outage: {gps_outage}"
    }))
    st.caption("Red segments exceed the configured position error budget. Errors are measured against the run reference.")
    for feature in features:
        feature["properties"].pop("color")
    st.download_button("Download Mapbox GeoJSON", json.dumps(route),
                       file_name="route-review.geojson", mime="application/geo+json")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tracks", type=Path)
    parser.add_argument("--oxts", type=Path)
    parser.add_argument("--metrics", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--error-budget", type=float, default=1.5)
    args = parser.parse_args()
    inputs = (args.tracks, args.oxts, args.metrics, args.output)
    if any(inputs):
        if not all(inputs):
            parser.error("Provide --tracks, --oxts, --metrics, and --output together")
        route = export_route(args.tracks, args.oxts, args.metrics, args.error_budget)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(route, separators=(",", ":"), allow_nan=False) + "\n")
    else:
        dashboard()


if __name__ == "__main__":
    main()
