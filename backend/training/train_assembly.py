"""Kaggle training pipeline for component counting and visual assembly anomalies.

MVTec Screws uses the publisher's train/val/test splits and rotated annotations.
LOCO/MPDD anomaly masks are converted to bounding boxes for a supervised
experiment with new, disjoint splits; the official unsupervised scores are not
directly comparable to this experiment.
"""

import argparse
import hashlib
import json
import math
import random
import shutil
import subprocess
import sys
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from PIL import Image


FASTENER_NAMES = ["long_lag_screw", "lag_screw", "wood_screw", "short_wood_screw", "shiny_screw", "black_screw", "nut_type_7", "bolt", "large_nut", "nut_type_10", "nut_type_11", "machine_screw", "short_machine_screw"]
ANOMALY_NAMES = ["missing_component", "extra_component", "wrong_component", "incorrect_assembly", "structural_damage", "connector_damage", "surface_contamination"]


def validation_improves(candidate_score, baseline_score):
    """Convert NumPy/Torch scalars before JSON serialization."""
    return bool(float(candidate_score) > float(baseline_score))


def bounding_box(x1, y1, x2, y2, width, height):
    x1, y1, x2, y2 = max(0, x1), max(0, y1), min(width, x2), min(height, y2)
    if x2 <= x1 or y2 <= y1:
        raise ValueError("Empty box")
    return ((x1 + x2) / (2 * width), (y1 + y2) / (2 * height), (x2 - x1) / width, (y2 - y1) / height)


def prepare_fasteners(source):
    splits = {}
    for split in ("train", "val", "test"):
        data = json.loads((source / f"mvtec_screws_{split}.json").read_text())
        boxes = defaultdict(list)
        for ann in data["annotations"]:
            boxes[ann["image_id"]].append(ann)
        samples = []
        for info in data["images"]:
            labels = []
            for ann in boxes[info["id"]]:
                row, col, w, h, phi = ann["bbox"]
                x_extent = (abs(w * math.cos(phi)) + abs(h * math.sin(phi))) / 2
                y_extent = (abs(w * math.sin(phi)) + abs(h * math.cos(phi))) / 2
                box = bounding_box(col - x_extent, row - y_extent, col + x_extent, row + y_extent, info["width"], info["height"])
                labels.append((ann["category_id"] - 1, *box))
            samples.append((source / "images" / info["file_name"], labels, info["file_name"]))
        splits[split] = samples
    return splits


def anomaly_category(name, domain):
    if "missing" in name:
        return "missing_component"
    if "additional" in name or "extra" in name:
        return "extra_component"
    if any(key in name for key in ("not_plugged", "location", "flipped", "lever", "mismatch")):
        return "incorrect_assembly"
    if any(key in name for key in ("broken", "cut", "bend", "hole")):
        return "connector_damage" if domain == "splicing_connectors" else "structural_damage"
    if any(key in name for key in ("contamination", "rust", "scratch")):
        return "surface_contamination"
    return "wrong_component"


def mask_boxes(mask_path, names, domain):
    mask = np.asarray(Image.open(mask_path).convert("L"))
    labels = []
    for value in np.unique(mask):
        if not value:
            continue
        name = names.get(int(value))
        if name is None:
            raise ValueError(f"Unknown mask value {value} in {mask_path}")
        y, x = np.where(mask == value)
        if len(x):
            height, width = mask.shape
            label = ANOMALY_NAMES.index(anomaly_category(name, domain))
            labels.append((label, *bounding_box(x.min(), y.min(), x.max() + 1, y.max() + 1, width, height)))
    return labels


def prepare_anomalies(loco_root, mpdd_root):
    groups = defaultdict(list)
    for domain in ("screw_bag", "splicing_connectors"):
        root = loco_root / domain
        config = json.loads((root / "defects_config.json").read_text())
        names = {item["pixel_value"]: item["defect_name"] for item in config}
        for partition in ("train", "validation", "test"):
            for image in sorted((root / partition).rglob("*.png")):
                kind = image.parent.name
                labels = []
                if kind != "good":
                    masks = sorted((root / "ground_truth" / kind / image.stem).glob("*.png"))
                    if not masks:
                        raise ValueError(f"Missing anomaly mask: {image}")
                    for mask in masks:
                        labels.extend(mask_boxes(mask, names, domain))
                    if not labels:
                        raise ValueError(f"Empty anomaly labels: {image}")
                name = f"{domain}_{partition}_{kind}_{image.stem}.png"
                # Stratification by product and label set supports minority groups.
                key = (domain, tuple(sorted({label[0] for label in labels})))
                groups[key].append((image, labels, name))
    # MPDD adds actual metal-part deformations to the visual structural group.
    if mpdd_root is not None:
        for root in sorted(mpdd_root.iterdir()):
            if not root.is_dir():
                continue
            for partition in ("train", "test"):
                for image in sorted((root / partition).rglob("*.png")):
                    kind = image.parent.name
                    if kind != "good" and not any(key in kind for key in ("bend", "hole", "mismatch")):
                        continue
                    labels = []
                    if kind != "good":
                        path = root / "ground_truth" / kind / f"{image.stem}_mask.png"
                        if not path.is_file():
                            raise ValueError(f"Missing MPDD mask: {path}")
                        mask = np.asarray(Image.open(path).convert("L"))
                        y, x = np.where(mask > 0)
                        if not len(x):
                            raise ValueError(f"Empty MPDD mask: {path}")
                        height, width = mask.shape
                        label = ANOMALY_NAMES.index(anomaly_category(kind, root.name))
                        labels = [(label, *bounding_box(x.min(), y.min(), x.max() + 1, y.max() + 1, width, height))]
                    name = f"mpdd_{root.name}_{partition}_{kind}_{image.stem}.png"
                    groups[(root.name, tuple(sorted({label[0] for label in labels})))].append((image, labels, name))
    splits = {split: [] for split in ("train", "val", "test")}
    rng = random.Random(42)
    for key in sorted(groups):
        items = groups[key]
        rng.shuffle(items)
        holdout = max(1, round(len(items) * 0.15)) if len(items) >= 3 else 0
        splits["test"].extend(items[:holdout])
        splits["val"].extend(items[holdout:2 * holdout])
        splits["train"].extend(items[2 * holdout:])
    return splits


def write_dataset(output, splits, names):
    dataset = output / "dataset"
    manifest, hashes = {}, {}
    for split, samples in splits.items():
        images, labels = dataset / "images" / split, dataset / "labels" / split
        images.mkdir(parents=True, exist_ok=True)
        labels.mkdir(parents=True, exist_ok=True)
        counts = Counter()
        for image, boxes, name in samples:
            digest = hashlib.sha256(image.read_bytes()).hexdigest()
            if digest in hashes and hashes[digest] != split:
                raise ValueError(f"Duplicate between splits: {image}")
            hashes[digest] = split
            # Save moderate JPEGs; normalized boxes remain invariant to resizing.
            target = images / f"{Path(name).stem}.jpg"
            with Image.open(image) as im:
                rgb = im.convert("RGB")
                rgb.thumbnail((1280, 1280))
                rgb.save(target, quality=92)
            (labels / f"{target.stem}.txt").write_text("\n".join(f"{c} {x:.6f} {y:.6f} {w:.6f} {h:.6f}" for c, x, y, w, h in boxes) + ("\n" if boxes else ""))
            counts.update(names[box[0]] for box in boxes)
        manifest[split] = {"images": len(samples), "boxes": dict(counts)}
    yaml = dataset / "data.yaml"
    yaml.write_text(f"path: {dataset.resolve()}\ntrain: images/train\nval: images/val\ntest: images/test\nnames:\n" + "".join(f"  {index}: {name}\n" for index, name in enumerate(names)))
    (output / "dataset_manifest.json").write_text(json.dumps(manifest, indent=2))
    (output / "split_membership.json").write_text(json.dumps({
        split: [{"name": name, "sha256": hashlib.sha256(image.read_bytes()).hexdigest()}
                for image, _, name in samples]
        for split, samples in splits.items()
    }, indent=2))
    print(json.dumps(manifest, indent=2), flush=True)
    return yaml


def rebalance_training(splits, names, seed=42):
    """Repeat scarce positive training images; leave validation/test untouched."""
    rng = random.Random(seed)
    positives = [sample for sample in splits["train"] if sample[1]]
    negatives = [sample for sample in splits["train"] if not sample[1]]
    if not positives:
        raise ValueError("No positive training images")
    counts = Counter(label[0] for _, labels, _ in positives for label in labels)
    balanced = []
    for image, labels, name in positives:
        repeats = min(6, max(1, max(math.ceil(150 / counts[label[0]]) for label in labels)))
        balanced.append((image, labels, name))
        for index in range(1, repeats):
            balanced.append((image, labels, f"{Path(name).stem}__repeat_{index}.png"))
    rng.shuffle(negatives)
    kept_negatives = negatives[:len(positives)]
    balanced.extend(kept_negatives)
    return {**splits, "train": balanced}, {
        "method": "train-only positive repetition, capped at 6; cap negatives at unique positives",
        "original_train_images": len(splits["train"]),
        "unique_positive_images": len(positives),
        "original_negative_images": len(negatives),
        "kept_negative_images": len(kept_negatives),
        "effective_train_images": len(balanced),
        "original_train_boxes": {names[c]: count for c, count in counts.items()},
        "validation_and_test_changed": False,
    }


def metric_payload(result, names):
    return {"precision": float(result.box.mp), "recall": float(result.box.mr),
            "map50": float(result.box.map50), "map50_95": float(result.box.map),
            "class_map50_95": dict(zip(names, map(float, result.box.maps))), "speed_ms": {str(k): float(v) for k, v in result.speed.items()}}


def train(output, splits, names, epochs, imgsz, improved=False):
    output.mkdir(parents=True, exist_ok=True)
    data = write_dataset(output, splits, names)
    from ultralytics import YOLO
    model = YOLO("yolo11s.pt" if improved else "yolo11n.pt")
    options = {"optimizer": "AdamW", "lr0": 0.001, "lrf": 0.01, "mosaic": 0.25,
               "close_mosaic": 15, "scale": 0.2, "translate": 0.05,
               "fliplr": 0.0, "hsv_h": 0.0, "hsv_s": 0.15, "hsv_v": 0.15,
               "time": 1.5} if improved else {}
    model.train(data=str(data), epochs=epochs, imgsz=imgsz, batch=16, device=0, project=str(output), name="run", exist_ok=True, seed=42, workers=2, patience=25 if improved else 12, plots=True, **options)
    weights = Path(model.trainer.best)
    shutil.copyfile(weights, output / "best.pt")
    shutil.copyfile(weights.parent.parent / "results.csv", output / "results.csv")
    if improved:
        candidate = YOLO(str(output / "best.pt")).val(data=str(data), split="val", imgsz=imgsz, device=0, project=str(output), name="candidate_val", plots=True)
        comparison = {"candidate": metric_payload(candidate, names), "selection_split": "val", "deployed": False}
        baseline = next((p for p in Path("/kaggle/input").rglob("best.pt") if p.parent.name == "anomalies"), None)
        if baseline:
            previous = YOLO(str(baseline)).val(data=str(data), split="val", imgsz=640, device=0, project=str(output), name="baseline_val", plots=True)
            comparison["baseline"] = metric_payload(previous, names)
            comparison["candidate_improves_validation_map50_95"] = validation_improves(candidate.box.map, previous.box.map)
        (output / "validation_comparison.json").write_text(json.dumps(comparison, indent=2))
    test = YOLO(str(output / "best.pt")).val(data=str(data), split="test", imgsz=imgsz, device=0, project=str(output), name="test", plots=True)
    metrics = metric_payload(test, names)
    (output / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps(metrics, indent=2), flush=True)
    samples = output / "demo_images"
    samples.mkdir(exist_ok=True)
    demo = list((output / "dataset" / "images" / "test").glob("*.jpg"))
    for image in sorted(demo)[::max(1, len(demo) // 12)][:12]:
        shutil.copyfile(image, samples / image.name)
        shutil.copyfile(output / "dataset" / "labels" / "test" / f"{image.stem}.txt", samples / f"{image.stem}.txt")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--improve-anomalies", action="store_true")
    args = parser.parse_args()
    try:
        import ultralytics  # noqa: F401
    except ImportError:
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "ultralytics==8.3.228"], check=True)
    sources = Path("/kaggle/input")
    output = Path("/kaggle/working")
    loco = next(sources.rglob("screw_bag/defects_config.json")).parent.parent
    mpdd = next(sources.rglob("MPDD"), None)
    if args.improve_anomalies:
        if mpdd is None:
            raise ValueError("MPDD source is required for the improvement run")
        splits = prepare_anomalies(loco, mpdd)
        balanced, audit = rebalance_training(splits, ANOMALY_NAMES)
        target = output / "anomalies"
        target.mkdir(parents=True, exist_ok=True)
        (target / "balance_audit.json").write_text(json.dumps(audit, indent=2))
        print(json.dumps(audit, indent=2), flush=True)
        train(target, balanced, ANOMALY_NAMES, 120, 640, improved=True)
        return
    screws = next(sources.rglob("mvtec_screws_train.json")).parent
    train(output / "components", prepare_fasteners(screws), FASTENER_NAMES, 40, 640)
    train(output / "anomalies", prepare_anomalies(loco, mpdd), ANOMALY_NAMES, 50, 640)


if __name__ == "__main__":
    main()
