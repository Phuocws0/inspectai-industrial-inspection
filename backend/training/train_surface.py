"""Train and evaluate an InspectAI surface detector from NEU-DET VOC labels.

Run as a standalone Kaggle script or locally with --source and --output.
The original validation partition is reserved as a held-out test set.
"""

import argparse
import csv
import hashlib
import json
import random
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from pathlib import Path


CLASS_NAMES = {
    "crazing": "surface_crack",
    "inclusion": "surface_inclusion",
    "patches": "surface_patch",
    "pitted_surface": "surface_pitting",
    "rolled-in_scale": "rolled_in_scale",
    "scratches": "surface_scratch",
}


def validation_improves(candidate_score, baseline_score):
    """Convert NumPy/Torch scalars before JSON serialization."""
    return bool(float(candidate_score) > float(baseline_score))


def read_partition(root, partition, annotations):
    folder = root / partition
    images = {image.stem: image for image in (folder / "images").rglob("*.jpg")}
    samples = []
    for stem, image in sorted(images.items()):
        annotation = annotations.get(stem)
        if annotation is None:
            raise ValueError(f"Missing annotation for {image}")
        xml = ET.parse(annotation).getroot()
        if Path(xml.findtext("filename")).stem != annotation.stem:
            raise ValueError(f"Annotation filename mismatch: {annotation}")
        width, height = (int(xml.findtext(f"size/{axis}")) for axis in ("width", "height"))
        labels = []
        for obj in xml.findall("object"):
            category = obj.findtext("name")
            if category not in CLASS_NAMES:
                raise ValueError(f"Unexpected category: {category}")
            x1, y1, x2, y2 = (float(obj.findtext(f"bndbox/{axis}")) for axis in ("xmin", "ymin", "xmax", "ymax"))
            x1, y1 = max(0, x1 - 1), max(0, y1 - 1)
            x2, y2 = min(width, x2), min(height, y2)
            if x2 <= x1 or y2 <= y1:
                raise ValueError(f"Invalid box in {annotation}")
            class_id = list(CLASS_NAMES).index(category)
            bbox = ((x1 + x2) / (2 * width), (y1 + y2) / (2 * height), (x2 - x1) / width, (y2 - y1) / height)
            labels.append((class_id, *bbox))
        if not labels:
            raise ValueError(f"Missing labels for {image}")
        samples.append((image, labels, image.parent.name))
    if len(samples) != len(images):
        raise ValueError(f"Unequal image and label counts in {folder}")
    return samples


def prepare_dataset(source, output, seed=42):
    # The public mirror misplaced crazing_240.xml in validation while its
    # matching image belongs to train. Pair by stem before preserving splits.
    files = list(source.glob("*/annotations/*.xml"))
    annotations = {annotation.stem: annotation for annotation in files}
    if len(annotations) != len(files):
        raise ValueError("Duplicate annotation stems")
    train_pool = read_partition(source, "train", annotations)
    test = read_partition(source, "validation", annotations)
    if len(train_pool) + len(test) != len(annotations):
        raise ValueError("Unpaired annotations")
    groups = defaultdict(list)
    for sample in train_pool:
        groups[sample[2]].append(sample)
    rng = random.Random(seed)
    train, val = [], []
    for category in sorted(groups):
        samples = groups[category]
        rng.shuffle(samples)
        n_val = max(1, round(len(samples) * 0.15))
        val.extend(samples[:n_val])
        train.extend(samples[n_val:])

    dataset = output / "dataset"
    manifest = {}
    hashes = {}
    for split, samples in (("train", train), ("val", val), ("test", test)):
        images = dataset / "images" / split
        labels = dataset / "labels" / split
        images.mkdir(parents=True, exist_ok=True)
        labels.mkdir(parents=True, exist_ok=True)
        counters = Counter()
        manifest[split] = {"images": len(samples), "boxes": {}}
        for image, boxes, _ in samples:
            digest = hashlib.sha256(image.read_bytes()).hexdigest()
            if digest in hashes and hashes[digest] != split:
                raise ValueError(f"Identical image in {split} and {hashes[digest]}: {image.name}")
            hashes[digest] = split
            shutil.copyfile(image, images / image.name)
            (labels / f"{image.stem}.txt").write_text(
                "\n".join(f"{c} {x:.6f} {y:.6f} {w:.6f} {h:.6f}" for c, x, y, w, h in boxes) + "\n"
            )
            counters.update(CLASS_NAMES[list(CLASS_NAMES)[box[0]]] for box in boxes)
        manifest[split]["boxes"] = dict(counters)
    yaml = dataset / "data.yaml"
    yaml.write_text(
        f"path: {dataset.resolve()}\ntrain: images/train\nval: images/val\ntest: images/test\nnames:\n"
        + "".join(f"  {index}: {name}\n" for index, name in enumerate(CLASS_NAMES.values()))
    )
    (output / "dataset_manifest.json").write_text(json.dumps(manifest, indent=2))
    print(json.dumps(manifest, indent=2), flush=True)
    return yaml


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, default=Path("/kaggle/input/neu-surface-defect-database/NEU-DET"))
    parser.add_argument("--output", type=Path, default=Path("/kaggle/working/surface"))
    parser.add_argument("--epochs", type=int, default=40)
    parser.add_argument("--improve", action="store_true", help="YOLO11s, conservative augmentation, 120 epochs maximum")
    parser.add_argument("--device", default="0")
    parser.add_argument("--prepare-only", action="store_true")
    args = parser.parse_args()
    if not args.source.exists() and Path("/kaggle/input").exists():
        args.source = next(Path("/kaggle/input").rglob("NEU-DET"))
    args.output.mkdir(parents=True, exist_ok=True)
    dataset_yaml = prepare_dataset(args.source, args.output)
    if args.prepare_only:
        return

    try:
        from ultralytics import YOLO
    except ImportError:
        subprocess.run([sys.executable, "-m", "pip", "install", "-q", "ultralytics==8.3.228"], check=True)
        from ultralytics import YOLO

    model = YOLO("yolo11s.pt" if args.improve else "yolo11n.pt")
    options = {"optimizer": "AdamW", "lr0": 0.001, "lrf": 0.01, "mosaic": 0.4,
               "close_mosaic": 15, "scale": 0.25, "hsv_h": 0.0, "hsv_s": 0.0,
               "time": 1.5} if args.improve else {}
    imgsz = 416 if args.improve else 320
    model.train(data=str(dataset_yaml), epochs=120 if args.improve else args.epochs, imgsz=imgsz,
                batch=24 if args.improve else 32, device=args.device,
                project=str(args.output), name="run", exist_ok=True, seed=42, workers=2,
                patience=25 if args.improve else 12, cache=False, plots=True, **options)
    best = Path(model.trainer.best)
    shutil.copyfile(best, args.output / "best.pt")
    shutil.copyfile(best.parent.parent / "results.csv", args.output / "results.csv")
    if args.improve:
        def payload(result):
            return {"map50": float(result.box.map50), "map50_95": float(result.box.map),
                    "precision": float(result.box.mp), "recall": float(result.box.mr),
                    "class_map50_95": dict(zip(CLASS_NAMES.values(), map(float, result.box.maps))),
                    "class_recall": {list(CLASS_NAMES.values())[int(c)]: float(r)
                                     for c, r in zip(result.box.ap_class_index, result.box.r)}}
        candidate = YOLO(str(args.output / "best.pt")).val(data=str(dataset_yaml), split="val", imgsz=imgsz,
                    device=args.device, project=str(args.output), name="candidate_val", plots=True)
        comparison = {"candidate": payload(candidate), "selection_split": "val", "deployed": False}
        baseline = next((p for p in Path("/kaggle/input").rglob("best.pt") if p.parent.name == "surface"), None)
        if baseline:
            previous = YOLO(str(baseline)).val(data=str(dataset_yaml), split="val", imgsz=320,
                    device=args.device, project=str(args.output), name="baseline_val", plots=True)
            comparison["baseline"] = payload(previous)
            comparison["candidate_improves_validation_map50_95"] = validation_improves(candidate.box.map, previous.box.map)
        (args.output / "validation_comparison.json").write_text(json.dumps(comparison, indent=2))
    tested = YOLO(str(args.output / "best.pt")).val(data=str(dataset_yaml), split="test", imgsz=imgsz,
                                                    device=args.device, project=str(args.output), name="test", plots=True)
    metrics = {"precision": float(tested.box.mp), "recall": float(tested.box.mr),
               "map50": float(tested.box.map50), "map50_95": float(tested.box.map),
               "class_map50_95": dict(zip(CLASS_NAMES.values(), map(float, tested.box.maps))),
               "class_recall": {list(CLASS_NAMES.values())[int(c)]: float(r)
                                for c, r in zip(tested.box.ap_class_index, tested.box.r)},
               "speed_ms": {str(k): float(v) for k, v in tested.speed.items()}}
    (args.output / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(json.dumps(metrics, indent=2), flush=True)
    # Small, real held-out demo samples also allow independent API verification.
    sample_dir = args.output / "demo_images"
    sample_dir.mkdir(exist_ok=True)
    for category in CLASS_NAMES:
        sample = next((args.output / "dataset" / "images" / "test").glob(f"{category}_*.jpg"), None)
        if sample:
            shutil.copyfile(sample, sample_dir / sample.name)


if __name__ == "__main__":
    main()
