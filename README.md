# KITTI Autonomous Perception & Risk Pipeline

## Signal Run · Helsinki

**[Drive in 3D](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/game/helsinki/drive.html)** ·
[Plan a delivery](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/game/helsinki/) ·
[Replay a KITTI GPS outage](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/)

Race through central Helsinki on five timed deliveries or search 1,083 addresses.
Press **Start delivery** and hold **W**, **↑** or **Gas**. Steering assist follows
the route until you steer. Turn it off to earn three stars. Use **A/D** to turn,
**S** to brake or reverse, **R** to recover and **P** to pause. Best scores stay
in your browser. The route puzzle and driving game share the selected destination.

[![Signal Run showing the turn onto Aleksanterinkatu and a live route map](docs/game/helsinki/driving.jpg)](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/game/helsinki/drive.html)

**Try a missed turn.** Steer right at the start. The
[driving engine](docs/game/helsinki/motor.js) searches nearby road segments
in a spatial grid and uses heading and the previous match to resolve junctions.
The map and guidance update from the new street. The
[Three.js renderer](docs/game/helsinki/chase.js) uses a collision-aware camera,
custom shaders and adaptive resolution. A 2D map keeps the game playable
without WebGL. This simulation uses OpenStreetMap geometry and simplified
two-way rules. The separate KITTI benchmark uses recorded sensor data.

### Navigation checks and performance

The [CI workflow](.github/workflows/navigation.yml) compiles the C++ address
matcher and checks its output against every published projection within 1 mm.
That tolerance measures reproducibility. Physical address accuracy depends on
the source map. The driving tests cover all 1,083 assisted deliveries and
exercise manual control, missed turns, recovery, timeout and scoring.

Caching street geometry and copying only the affected junction lists reduced
median route preparation time for all destinations from **369.2 ms to 247.3 ms**
on an i5-10300H with Node 26.13.0. The comparison used seven alternating passes
after warm-up and checked every junction distance and starting route against
commit `1117ad1`. The timing excludes rendering and network I/O.

```sh
# Run from the repository root with Node 24+ and a C++11 compiler.
g++ -std=c++11 -O3 tools/snap_addresses.cpp -o matcher
node tests/check_addresses.mjs ./matcher
node tests/motor.mjs
git show 1117ad1:docs/game/helsinki/network.js > baseline.mjs
node tools/benchmark_routes.mjs baseline.mjs
python -m http.server 8000 --directory docs
```

The optional [between-delivery placement](docs/game/helsinki/breaks.js)
is off by default. It loads no ad script in this configuration. After
[AdSense and H5 approval](https://developers.google.com/ad-placement/docs/signup)
and consent setup, configure the approved public publisher ID and use
[test mode](https://developers.google.com/ad-placement/docs/test) before live use.

## Helsinki Dispatch

[Play Helsinki Dispatch](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/game/helsinki/).
Pick a numbered street at each junction to deliver to a Helsinki address.
Solve five deliveries, search 1,083 destinations or choose a random drop.
The red pin marks the address. Delivery occurs at its projection onto the
named street. A shortest trip without hints earns three stars.

[![Helsinki Dispatch with a delivery to Aleksanterinkatu 52](docs/game/helsinki/preview.jpg)](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/game/helsinki/)

The [game map](docs/game/helsinki/view.js) renders 834 building footprints
in WebGL with Three.js. Roof details, lighting and vegetation are stylized.
Heights come from mapped heights, floor counts or estimates. The game treats
streets as two-way paths, including pedestrian streets. Its distance score
applies to the game network.

**Satellite** opens the destination in Google Maps. **Google Maps 3D** opens
a separate Google Maps JavaScript API viewer for that address. To load Google
imagery, enter a browser key for the Maps JavaScript API restricted to this
site. Imagery varies with coverage. The game itself runs without a key.
[Google Maps setup](https://developers.google.com/maps/documentation/javascript/get-api-key)

The [C++ matcher](tools/snap_addresses.cpp) groups street segments by name
and projects each address onto the closest matching segment. The
[route planner](docs/game/helsinki/network.js) splits the delivery segment
at that point and uses reverse Dijkstra search to compute distance to the
destination from every junction. All searches run locally in the browser.

### Map data and reproduction

[District data](docs/game/helsinki/district.json) © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
via [BBBike Helsinki](https://download.bbbike.org/osm/bbbike/Helsinki/).
The derived database is available under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
The build clips central Helsinki, converts geographic coordinates to local
metres, merges street segments and retains addresses within 55 m of a matching
street on the largest connected network. Future extracts may change coverage.

Run these commands from the repository root with Python 3.11+, a C++11
compiler and Node 22.12+. The first three commands are only needed to rebuild
the bundled map from a downloaded Helsinki.osm.pbf extract.

```sh
python -m pip install osmium
g++ -std=c++11 -O3 tools/snap_addresses.cpp -o snap_addresses
python tools/build_helsinki.py Helsinki.osm.pbf ./snap_addresses docs/game/helsinki/district.json
node tests/helsinki.mjs
python -m http.server 8765 --directory docs
```

On Windows, pass `./snap_addresses.exe` as the executable. Open
`http://localhost:8765/game/helsinki/` to play.

## Arcade and drive analysis

**[Play Signal Run](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/game/)** · [Explore Route Replay](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/)

Signal Run puts you behind the wheel of a courier car in a fictional coastal city.
Choose turns at intersections, find detours and remember your route when GPS
guidance cuts out. Route Replay lets you explore the related engineering question
on a recorded KITTI drive. How far does the estimated position drift when GPS
fixes disappear?

## Signal Run

[![Signal Run showing the first delivery route, the next junction and the street map](docs/game/signal-run.jpg)](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/game/)

The car drives forward automatically. Choose a direction **before the next
intersection** with the arrow keys, WASD, the steering buttons or a tap on the
map. Down or S requests a U-turn. Finish the delivery before the timer expires.
Shorter routes and time left earn stars and points.

Try missing a turn on First Drop to see the route change. Harbor Cut introduces
closed streets. On Fog Line, memorize the next turn before guidance disappears.
High Tide and Last Light introduce closures during the run.

### Inside the game

- [Navigation](docs/game/drive.js) uses A* with a Manhattan distance heuristic
  on 49 intersections. Each road is 40 m long. The search starts from the next
  junction so a new route respects the block the car is already driving on.
- A simulated GPS reading drifts around the car. A clamped vector projection
  finds the nearest point on each open street and the closest candidate becomes
  the displayed fix. During signal loss, the last fix is held and guidance
  disappears. The simulation keeps its own position for movement and scoring.
- [Rendering](docs/game/city.js) uses Three.js, WebGL, a custom GLSL sky and
  instanced city geometry. The renderer adjusts resolution using smoothed frame
  times. Heading changes follow the shortest angular distance across north.
  Browsers without WebGL can play on the 2D map.
- The game uses a fictional street network. The measured KITTI results below
  come from the separate Python localization benchmark.

To play locally, run `python -m http.server 8765 --directory docs` from the
repository root and open `http://localhost:8765/game/`. Run
`node tests/signal-run.mjs` with Node 22.12 or newer for the simulation checks.
The [Three.js license](docs/game/THREE-LICENSE.txt) accompanies the bundled
renderer.

## KITTI perception pipeline

A computer-vision prototype that turns KITTI driving footage into a multi-stage scene-understanding and risk-visualization pipeline. It combines object detection, multi-object tracking, monocular depth, motion prediction, time-to-collision (TTC) risk estimates, and bird’s-eye-view (BEV) visualizations.

**The goal:** explore how perception and prediction components can be connected into a debuggable autonomous-driving workflow—not to present a safety-certified self-driving system or a novel model.

## Project at a glance

- **Input:** KITTI raw driving sequence images and, for ego-motion experiments, OXTS GPS/IMU data.
- **Perception:** YOLOv8 object detections, SORT tracking, MiDaS monocular depth, and classical lane detection.
- **Prediction and risk:** track-based motion estimates, sampled trajectories, and Monte Carlo TTC/collision-risk estimates.
- **Visualization:** annotated camera frames, risk heatmaps, trajectory overlays, and BEV views; separate experiments also explore future-frame prediction.
- **Implementation:** Python, PyTorch, OpenCV, NumPy, Ultralytics YOLO, and Matplotlib.

## What I built

1. **Connected perception modules into a pipeline.** Detection and tracking provide object locations over time; depth and KITTI camera geometry support approximate 3D estimates; motion history feeds trajectory and risk visualization.
2. **Added uncertainty-aware risk experiments.** Monte Carlo sampling is used to explore how uncertain object motion affects TTC and collision-risk estimates, rather than relying only on one predicted path.
3. **Built visual debugging tools.** Camera-view overlays and BEV visualizations make detections, tracks, predicted motion, and risk regions easier to inspect together.
4. **Explored temporal prediction.** A ConvLSTM training/inference path and standalone future-frame prediction experiments investigate whether predicted scene frames can complement object-level estimates.
5. **Evaluated and iterated on real driving sequences.** The repository includes scripts and saved visual outputs for inspecting tracking, TTC, trajectory, and future-frame experiments.

These are project-level implementation contributions; model architectures and third-party components are credited below. No quantitative benchmark claims are made here because comparable metric results are not currently documented.

## Example outputs

The images below are repository examples, not benchmark comparisons:

| Detection and tracking | Predicted trajectories / risk |
|---|---|
| ![Detection and tracking example](detection_tracking_result.png) | ![Collision-risk zones example](future_collision_zones.png) |

| BEV planning visualization | Future-frame prediction example |
|---|---|
| ![BEV planner output](bev_planner_output.png) | ![Predicted future frame](predicted_next_frame.png) |

More saved visualizations are available in the repository, including `risk_heatmap_overlay.png`, `future_safe_path.png`, and `ttc_risk_graph.png`.

## Pipeline overview

```text
KITTI frames (+ optional OXTS)
          │
          ├── YOLOv8 detections ── SORT tracks ── motion history / trajectories
          ├── MiDaS depth ──────── camera geometry ── approximate 3D positions
          ├── lane detection
          └── ConvLSTM / future-frame experiments
                                  │
                     TTC and collision-risk estimates
                                  │
                 camera overlays, risk maps, and BEV views
```

This describes the project’s components; individual scripts are experiments and do not all share one identical execution path.

## Repository guide

| File or directory | Purpose |
|---|---|
| `kitti_yolo_video.py` | Integrated KITTI sequence loop combining detection, tracking, depth, motion, TTC risk, lane detection, and BEV/future-scene visualization. |
| `final_autonomous_dashboard.py` | Dashboard experiment with object detection, tracking, trajectory/risk panels, and ConvLSTM future-frame inference. |
| `kitti_ttc.py` | Detection/tracking and physics-inspired TTC risk-field video experiment; can save an annotated video. |
| `depth_module.py`, `camera_model.py`, `bbox_3d_estimator.py` | Monocular depth and camera-geometry utilities for approximate 3D object estimates. |
| `sort.py`, `trajectory_predictor.py`, `probabilistic_predictor.py` | Object tracking and motion/trajectory prediction utilities. |
| `ttc_montecarlo.py`, `collision_predictor.py` | TTC sampling and collision-risk utilities. |
| `lane_detector.py`, `bev_visualizer.py` | Lane detection and BEV visualization. |
| `train_convlstm.py`, `convlstm_predict_trained.py` | ConvLSTM training and inference code. |
| `evaluation_metrics.py`, `kitti_metrics.py` | Evaluation and plotting utilities. Check each script’s inputs and metric definitions before interpreting its output. |
| `demo/` | Smaller demonstrations of dashboard, detection/tracking, BEV, risk, and prediction components. |
| `config.py` | Shared KITTI input paths and model/output locations. |

## Run the project

### 1. Set up Python dependencies

Use Python 3.10 or newer as a starting point. Install a PyTorch build compatible with your operating system and hardware from the [official PyTorch instructions](https://pytorch.org/get-started/locally/), then install the project requirements:

```bash
git clone https://github.com/chirayukapoor5/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring.git
cd Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring
python -m venv .venv
# macOS/Linux
source .venv/bin/activate
# Windows PowerShell: .venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
```

CUDA acceleration is used by supported components when a compatible PyTorch/CUDA setup is available; CPU execution may be slower. MiDaS weights are fetched through `torch.hub` on first use and therefore require internet access. Some standalone experiments may have additional model or repository requirements.

### 2. Download KITTI data and configure paths

Download the KITTI raw data sequence `2011_09_26_drive_0005_sync` from the [KITTI raw data page](https://www.cvlibs.net/datasets/kitti/raw_data.php). Configure paths to its left-camera frames (`image_02/data`) and OXTS files (`oxts/data`).

macOS/Linux:

```bash
export KITTI_FRAMES_DIR="/path/to/2011_09_26_drive_0005_sync/2011_09_26/2011_09_26_drive_0005_sync/image_02/data"
export KITTI_OXTS_DIR="/path/to/2011_09_26_drive_0005_sync/2011_09_26/2011_09_26_drive_0005_sync/oxts/data"
```

Windows PowerShell:

```powershell
$env:KITTI_FRAMES_DIR="C:\path\to\image_02\data"
$env:KITTI_OXTS_DIR="C:\path\to\oxts\data"
```

Alternatively, place the sequence in the default location described in `config.py`. The `yolov8n.pt` and `convlstm_kitti.pth` checkpoints are included in the repository. Scripts may download other model weights on first use.

### 3. Run an example

```bash
# Integrated perception / risk / BEV experiment
python kitti_yolo_video.py

# ConvLSTM dashboard experiment
python final_autonomous_dashboard.py

# TTC risk-field video experiment
python kitti_ttc.py

# Smaller examples
python demo/detection_tracking_demo.py
python demo/bev_planner_demo.py
python demo/risk_heatmap_demo.py
```

These scripts open OpenCV windows; press **q** to quit. The full sequence scripts currently process up to 300 frames. `kitti_ttc.py` writes `kitti_physics_TTC_dual.mp4` in the working directory when video saving is enabled. Some demos may use their own configuration or expect specific input files, so check the script before running it.

## Future-frame prediction experiments

`simvp_inference_simple.py` and `diffusion_future_prediction.py` are optional standalone experiments. They depend on external research code that is **not included** in this repository:

- [SimVP](https://github.com/gaozhangyang/SimVP-Simpler-yet-Better-Video-Prediction)
- [OpenSTL](https://github.com/chengtan9907/OpenSTL)

The core perception scripts do not require these repositories. Review each experiment’s imports and model/data expectations before use.

## Scope and limitations

- This is a learning and integration prototype, **not** a production autonomous-driving system and not intended for vehicle control or safety-critical decisions.
- Monocular depth and image-space motion are approximate; results depend on camera assumptions, scene conditions, model predictions, and KITTI calibration/data.
- TTC and collision probabilities are experimental estimates, not calibrated safety probabilities.
- The saved images/videos are qualitative examples. This README does not claim measured accuracy, latency, or state-of-the-art performance.
- The scripts are modular experiments and may differ in configuration, dependencies, and maturity. Future-frame prediction experiments are especially exploratory.

## Credits and licenses

- **KITTI** — Geiger et al., Karlsruhe Institute of Technology / TTI Chicago. See the [KITTI website](https://www.cvlibs.net/datasets/kitti/).
- **YOLOv8** — [Ultralytics](https://github.com/ultralytics/ultralytics).
- **MiDaS** — Ranftl et al., Intel ISL; loaded through `torch.hub`.
- **SORT** — Bewley et al., “Simple Online and Realtime Tracking”; vendored in `sort.py`. See its license header (GPLv3).
- **SimVP / OpenSTL** — optional external baselines; not vendored here.

---

**Author:** [Chirayu Kapoor](https://github.com/chirayukapoor5) · [Repository](https://github.com/chirayukapoor5/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring)

## Localization benchmark and photo location explorer

Install the lightweight add-on dependencies from the repository root:

```sh
python -m pip install -r requirements-explorers.txt
python localization_benchmark.py --output outputs/localization-synthetic
python localization_benchmark.py --oxts /path/to/sequence/oxts --outage 10 20 --output outputs/localization-kitti
python -m streamlit run photo_geolocator.py --server.address localhost --browser.gatherUsageStats false
```

The seeded synthetic run compares speed/yaw-rate dead reckoning against an extended
Kalman filter (EKF) with noisy position fixes withheld from 20 to 40 seconds by
default. Each run writes a trajectory and error plot, per-frame tracks, and JSON
metrics for RMSE, the last outage sample, and the first recovery sample.

For KITTI, point `--oxts` at a drive's OXTS directory containing `timestamps.txt`
and `data/`. Choose an outage within the drive duration. Position is projected
to a local east/north tangent plane approximation. The initial heading, forward
velocity, vertical-axis angular rate and position come from processed OXTS
packets. OXTS position serves as the benchmark reference and as the source of
available fixes, so the real-data mode measures behavior under simulated fix
loss against a shared-source reference.

The photo explorer runs locally, shows EXIF GPS after you submit a coordinate
guess, and plots the guess and available evidence on a map. Visual retrieval
compares spatial RGB histograms against a local reference collection. It works
best for visually similar views represented in that collection. Scores measure
histogram similarity and the explorer returns Unknown below its threshold.
Map backgrounds may require network access.

The included [photo manifest](photo_references/manifest.csv) ships two licensed
reference photos and two separate practice photos of the Eiffel Tower and the
Colosseum. Select **Practice**, choose a photo, enter your guess, and select
**Reveal location evidence**. The answers use landmark coordinates.

To replace the collection, use `photo_references/manifest.example.csv` as a
template for `photo_references/manifest.csv` and list photos you own or can use
under license. Each row has a file path relative
to the manifest, a location label, latitude, longitude, source, license, and
split. Use `reference` for indexed photos and `practice` for distinct, held-out
photos with known coordinates. Practice mode reveals the recorded location and
scores your guess by distance. With an empty collection, the upload and EXIF
workflow still works.

Run the held-out retrieval evaluation after populating both splits:

```sh
python photo_geolocator.py --evaluate photo_references/manifest.csv
```

The evaluation reports the sample count, top-three location accuracy, and the
Unknown rate. Use different captures for each split so the evaluation measures
retrieval across photos.

On the two included practice photos, the visual matcher returned **Unknown**
twice. The set demonstrates the practice workflow and exposes the limits of
color histogram matching across different views.

### Real KITTI drive result

The [KITTI raw archive for drive 0005](https://s3.eu-central-1.amazonaws.com/avg-kitti/raw_data/2011_09_26_drive_0005/2011_09_26_drive_0005_sync.zip)
contains 154 synchronized OXTS samples spanning 15.8 seconds. This run withheld
position fixes from 5 to 10 seconds. All errors are in meters.

| Method | Full-drive RMSE | Last outage sample | First recovery sample |
| --- | ---: | ---: | ---: |
| Dead reckoning | 1.67 | 1.85 | 1.86 |
| EKF | 0.73 | 1.71 | 0.92 |

```sh
python localization_benchmark.py --oxts /path/to/2011_09_26_drive_0005_sync/oxts --outage 5 10 --output results/kitti-0005
```

[Benchmark plot](results/kitti-0005/benchmark.png) · [Raw metrics](results/kitti-0005/metrics.json)

### Positioning QA for Mapbox workflows

[Open Route Replay](https://chirayukapoor5.github.io/Perception-To-Risk-Pipeline-For-Autonomous-Manoeuvring/)
to scrub the synchronized map and position-error timeline for KITTI drive 0005.
Select a route segment to jump to its timestamp. Change the error budget to
update the red route segments and the report's time over budget and recovery
measurements. Recovery is measured from the first returning fix to the first
sample at or below budget. The report estimates duration from the time between
samples.

At the default 1.5 m budget, the EKF peaks at 1.73 m during the outage, spends
about 1.96 s above budget and is within budget at the first returning fix.
Dead reckoning peaks at 1.85 m, spends about 2.27 s above budget during the outage,
and does not return within budget before the drive ends.

The map opens in a token-free MapLibre route preview. Enter a Mapbox **public**
token to switch to Mapbox GL JS with the Standard basemap. The page passes the
token to Mapbox from your browser and does not save it. Both renderers use the same
route layers and filters. **GPS outage only** reduces the three displayed tracks
from 459 full-drive segments to 144 outage segments.

To preview the site locally, run `python -m http.server 8765 --directory docs`
and open `http://localhost:8765/`. GitHub Pages serves the static site from
`docs/`. When regenerating the bundled demo run, copy its GeoJSON export into
`docs/route-review.geojson` as well.

Review a localization run before using its track in a map. The dashboard compares
the OXTS reference, dead reckoning, and the EKF; highlights segments over the error
budget in red; and can isolate the GPS outage. It opens with drive 0005 and a 1.5 m
demo budget. Choose a budget appropriate for each new run.

```sh
python -m streamlit run positioning_qa.py --server.address localhost --browser.gatherUsageStats false
```

To review another run, export it using the same OXTS directory that produced the
benchmark. Upload the resulting GeoJSON to Positioning QA.

```sh
python positioning_qa.py --tracks results/kitti-0005/tracks.csv --metrics results/kitti-0005/metrics.json --oxts /path/to/2011_09_26_drive_0005_sync/oxts --output route-review.geojson --error-budget 1.5
```

For an existing Mapbox GL JS map, host the exported GeoJSON alongside your
application and add this source and layer after the style loads. Add separate
layers or filters for each `track`, `gps_outage`, or `over_budget` value as needed.
The local dashboard can run without a Mapbox token.

```js
map.addSource("positioning-qa", { type: "geojson", data: "./route-review.geojson" });
map.addLayer({
  id: "positioning-qa-ekf",
  type: "line",
  source: "positioning-qa",
  filter: ["==", ["get", "track"], "ekf"],
  paint: {
    "line-color": ["case", ["get", "over_budget"], "#c83535", "#176b5b"],
    "line-width": 4
  }
});
```

[Mapbox sources and layers guide](https://docs.mapbox.com/mapbox-gl-js/guides/styles/work-with-layers/)

In the seeded synthetic run, dead reckoning and the EKF had RMSE of 39.86 m and 3.04 m respectively. Their errors at the final outage sample were 39.60 m and 10.80 m. These results describe the synthetic scenario.
