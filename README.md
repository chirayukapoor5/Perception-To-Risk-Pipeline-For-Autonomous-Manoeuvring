# KITTI Autonomous Perception & Risk Pipeline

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
