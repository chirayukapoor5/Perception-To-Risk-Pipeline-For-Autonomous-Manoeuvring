"""Run a 2D localization benchmark with synthetic or KITTI OXTS data."""
import argparse
import csv
import json
from pathlib import Path

import numpy as np


def load_oxts(directory):
    times_path = directory / "timestamps.txt"
    data = np.asarray([
        np.fromstring(path.read_text().splitlines()[0], sep=" ")
        for path in sorted((directory / "data").glob("*.txt"))
    ])
    timestamps = np.asarray(times_path.read_text().splitlines(), dtype="datetime64[ns]")
    if data.ndim != 2 or data.shape[1] < 20 or len(data) != len(timestamps):
        raise ValueError("Expected KITTI OXTS data/ packets and matching timestamps.txt")
    seconds = (timestamps - timestamps[0]) / np.timedelta64(1, "s")
    if len(seconds) < 2 or not np.all(np.diff(seconds) > 0) or not np.isfinite(data).all():
        raise ValueError("OXTS data must be finite and have strictly increasing timestamps")
    lat, lon = np.radians(data[:, :2]).T
    xy = 6378137 * np.column_stack(((lon - lon[0]) * np.cos(lat[0]), lat - lat[0]))
    return seconds, xy, data[:, 8], data[:, 19], data[0, 5]


def synthetic():
    times = np.arange(0, 60.1, 0.1)
    rng = np.random.default_rng(42)
    yaw_rate = 0.04 * np.sin(times / 8)
    heading = np.r_[0, np.cumsum(yaw_rate[:-1] * np.diff(times))]
    xy = np.vstack(([0, 0], np.cumsum(
        8 * np.diff(times)[:, None] * np.column_stack(
            (np.cos(heading[:-1]), np.sin(heading[:-1]))
        ), axis=0
    )))
    return times, xy, 8 + rng.normal(0.25, 0.1, len(times)), yaw_rate + 0.006, 0.0


def estimate(times, fixes, speed, yaw_rate, initial_heading, available):
    state = np.array([*fixes[0], initial_heading])
    dead = state.copy()
    covariance = np.diag([4.0, 4.0, 0.02])
    observation = np.eye(3)[:2]
    measurement_noise = np.eye(2) * 4
    fused_track, dead_track = [state[:2].copy()], [dead[:2].copy()]
    for i, dt in enumerate(np.diff(times), start=1):
        distance = speed[i - 1] * dt
        heading = state[2]
        jacobian = np.eye(3)
        jacobian[:2, 2] = distance * np.array([-np.sin(heading), np.cos(heading)])
        for pose in (state, dead):
            pose[:2] += distance * np.array([np.cos(pose[2]), np.sin(pose[2])])
            pose[2] += yaw_rate[i - 1] * dt
        covariance = jacobian @ covariance @ jacobian.T + np.diag([0.3, 0.3, 0.002]) * dt
        if available[i]:
            cross = covariance @ observation.T
            gain = np.linalg.solve(observation @ cross + measurement_noise, cross.T).T
            state += gain @ (fixes[i] - observation @ state)
            residual = np.eye(3) - gain @ observation
            covariance = residual @ covariance @ residual.T + gain @ measurement_noise @ gain.T
        fused_track.append(state[:2].copy())
        dead_track.append(dead[:2].copy())
    return np.asarray(dead_track), np.asarray(fused_track)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--oxts", type=Path)
    parser.add_argument("--outage", type=float, nargs=2, default=(20, 40))
    parser.add_argument("--output", type=Path, default=Path("localization-results"))
    args = parser.parse_args()
    times, reference, speed, rates, heading = load_oxts(args.oxts) if args.oxts else synthetic()
    start, end = args.outage
    if not 0 < start < end <= times[-1]:
        parser.error("Outage must start after initialization and end within the sequence")
    outage = (times >= start) & (times < end)
    if not outage.any():
        parser.error("The outage must contain at least one observation")
    fixes = reference.copy()
    if args.oxts is None:
        fixes += np.random.default_rng(43).normal(0, 2, reference.shape)
    fixes[outage] = np.nan
    tracks = estimate(times, fixes, speed, rates, heading, ~outage)
    errors = [np.linalg.norm(track - reference, axis=1) for track in tracks]
    last_missing = np.flatnonzero(outage)[-1]
    metrics = {
        label: {
            "rmse_m": float(np.sqrt(np.mean(error**2))),
            "last_outage_error_m": float(error[last_missing]),
            "first_recovery_error_m": float(error[last_missing + 1]),
        }
        for label, error in zip(("dead_reckoning", "ekf"), errors)
    }
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / "metrics.json").write_text(json.dumps(metrics, indent=2) + "\n")
    with (args.output / "tracks.csv").open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["seconds", "fix_available", "reference_e", "reference_n",
                         "dead_e", "dead_n", "ekf_e", "ekf_n"])
        writer.writerows(zip(times, ~outage, *reference.T, *tracks[0].T, *tracks[1].T))
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, axes = plt.subplots(1, 2, figsize=(11, 4), layout="constrained")
    axes[0].plot(*reference.T, label="Reference")
    for label, track, error in zip(metrics, tracks, errors):
        axes[0].plot(*track.T, label=label)
        axes[1].plot(times, error, label=label)
    axes[0].set(xlabel="East (m)", ylabel="North (m)", aspect="equal")
    axes[1].axvspan(start, end, alpha=0.15, label="GPS outage")
    axes[1].set(xlabel="Time (s)", ylabel="Position error (m)")
    for axis in axes:
        axis.legend()
    fig.savefig(args.output / "benchmark.png", dpi=150)
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
