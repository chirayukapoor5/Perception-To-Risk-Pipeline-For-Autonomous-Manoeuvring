"""Local photo-location explorer for a user-supplied reference collection."""
import csv
from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import ExifTags, Image, ImageOps

ROOT = Path(__file__).resolve().parent


def embedded_location(image):
    try:
        gps = image.getexif().get_ifd(34853)
        fields = {ExifTags.GPSTAGS.get(key, key): value for key, value in gps.items()}
        coordinates = []
        for axis, directions in (("Latitude", ("N", "S")), ("Longitude", ("E", "W"))):
            degree, minute, second = map(float, fields["GPS" + axis])
            direction = fields["GPS" + axis + "Ref"]
            if isinstance(direction, bytes):
                direction = direction.decode().strip("\x00")
            limit = 90 if axis == "Latitude" else 180
            value = degree + minute / 60 + second / 3600
            if direction not in directions or not 0 <= value <= limit:
                return None
            coordinates.append(value if direction == directions[0] else -value)
        return tuple(coordinates)
    except (KeyError, TypeError, ValueError, ZeroDivisionError, OSError):
        return None


def descriptor(image):
    rgb = np.asarray(ImageOps.exif_transpose(image).convert("RGB").resize((96, 96)))
    bins = rgb // 64
    colors = bins[:, :, 0] * 16 + bins[:, :, 1] * 4 + bins[:, :, 2]
    cells = colors.reshape(3, 32, 3, 32).transpose(0, 2, 1, 3).reshape(9, -1)
    histogram = np.concatenate([np.bincount(cell, minlength=64) for cell in cells])
    vector = np.sqrt(histogram)
    return vector / np.linalg.norm(vector)


def library(manifest):
    with manifest.open(newline="", encoding="utf-8-sig") as stream:
        return list(csv.DictReader(stream))


def index(manifest, entries):
    vectors = []
    for row in entries:
        with Image.open(manifest.parent / row["file"]) as image:
            vectors.append(descriptor(image))
    return np.asarray(vectors)


def matches(image, entries, vectors, threshold=0.65):
    if not entries:
        return []
    scores = vectors @ descriptor(image)
    candidates = []
    seen = set()
    for i in np.argsort(-scores):
        label = entries[i]["label"]
        if scores[i] < threshold or len(candidates) == 3:
            break
        if label not in seen:
            candidates.append((entries[i], float(scores[i])))
            seen.add(label)
    return candidates


def distance_km(origin, target):
    lat1, lon1 = np.radians(origin)
    lat2, lon2 = np.radians(target)
    a = np.sin((lat2 - lat1) / 2)**2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2)**2
    return float(12742 * np.arcsin(np.sqrt(np.clip(a, 0, 1))))


def main():
    import streamlit as st

    st.set_page_config(page_title="Photo Location Explorer")
    st.title("Photo Location Explorer")
    st.caption("Practice with a labeled photo or inspect one of your own. "
               "Visual matches are limited to the reference collection.")
    manifest = ROOT / "photo_references" / "manifest.csv"
    entries = library(manifest) if manifest.exists() else []
    references = [row for row in entries if row["split"] == "reference"]
    practice = [row for row in entries if row["split"] == "practice"]
    mode = st.radio("Photo source", ["Upload", "Practice"] if practice else ["Upload"])
    answer = None
    if mode == "Practice":
        selection = st.selectbox("Practice photo", range(len(practice)),
                                 format_func=lambda i: f"Photo {i + 1}")
        row = practice[selection]
        image = Image.open(manifest.parent / row["file"])
        answer = float(row["latitude"]), float(row["longitude"])
        photo_key = f"practice-{selection}"
    else:
        uploaded = st.file_uploader("Photo", type=["jpg", "jpeg", "png", "webp"])
        if uploaded is None:
            return
        from hashlib import sha256
        payload = uploaded.getvalue()
        photo_key = sha256(payload).hexdigest()
        try:
            image = Image.open(BytesIO(payload))
            image.load()
        except (OSError, ValueError, Image.DecompressionBombError):
            st.error("This photo could not be opened.")
            return

    st.image(ImageOps.exif_transpose(image), width="stretch")
    with st.form(photo_key):
        latitude = st.number_input("Guess latitude", -90.0, 90.0, format="%.5f")
        longitude = st.number_input("Guess longitude", -180.0, 180.0, format="%.5f")
        reveal = st.form_submit_button("Reveal location evidence")
    if not reveal:
        return
    gps = embedded_location(image)
    if gps is not None:
        st.write(f"Embedded GPS · {gps[0]:.5f}, {gps[1]:.5f}")
    else:
        st.write("No embedded GPS coordinates found.")
    known = answer if answer is not None else gps
    points = [{"latitude": latitude, "longitude": longitude, "kind": "guess"}]
    if known is not None:
        st.write(f"Distance to recorded location · {distance_km((latitude, longitude), known):,.1f} km")
        points.append({"latitude": known[0], "longitude": known[1], "kind": "recorded"})
    if mode == "Practice":
        st.caption(f"{row['source']} · {row['license']}")
    st.subheader("Visual matches")
    candidates = matches(image, references, index(manifest, references))
    if not candidates:
        st.write("Unknown. Add a reference collection to enable matching when none is configured.")
    for row, score in candidates:
        st.write(f"{row['label']} · similarity {score:.2f}")
        st.image(str(manifest.parent / row["file"]), width=240)
        st.caption(f"{row['source']} · {row['license']}")
        points.append({"latitude": float(row["latitude"]), "longitude": float(row["longitude"]),
                       "kind": row["label"]})
    import pydeck as pdk
    layer = pdk.Layer("ScatterplotLayer", points, get_position="[longitude, latitude]",
                      get_fill_color=[31, 123, 230], radius_min_pixels=7, pickable=True)
    st.pydeck_chart(pdk.Deck(layers=[layer], initial_view_state=pdk.ViewState(
        latitude=latitude, longitude=longitude, zoom=1), tooltip={"text": "{kind}"}))


def evaluate(manifest):
    import json

    rows = library(manifest)
    references = [row for row in rows if row["split"] == "reference"]
    practice = [row for row in rows if row["split"] == "practice"]
    if not references or not practice:
        raise ValueError("Evaluation requires reference and practice photos")
    path_sets = [{(manifest.parent / row["file"]).resolve() for row in split}
                 for split in (references, practice)]
    if path_sets[0] & path_sets[1]:
        raise ValueError("Reference and practice splits must use separate files")
    vectors = index(manifest, references)
    hits = unknown = 0
    for row in practice:
        with Image.open(manifest.parent / row["file"]) as image:
            predictions = matches(image, references, vectors)
        hits += any(candidate["label"] == row["label"] for candidate, _ in predictions)
        unknown += not predictions
    print(json.dumps({"samples": len(practice), "top_three_accuracy": hits / len(practice),
                      "unknown_rate": unknown / len(practice)}, indent=2))


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--evaluate", type=Path)
    args = parser.parse_args()
    if args.evaluate:
        evaluate(args.evaluate)
    else:
        main()
