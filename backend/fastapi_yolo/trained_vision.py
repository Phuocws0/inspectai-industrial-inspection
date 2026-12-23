"""Real model inference and configurable assembly checks for InspectAI."""

from __future__ import annotations

import base64
import binascii
import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Literal

import cv2
import numpy as np
from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, model_validator


router = APIRouter(prefix="/api/v1/trained", tags=["Trained inspection"])
WEIGHTS = Path(os.getenv("INSPECTAI_WEIGHTS_DIR", str(Path(__file__).resolve().parent.parent / "data" / "weights")))
DEVICE = os.getenv("INSPECTAI_DEVICE", "cpu")
SurfaceProfile = Literal["steel", "expanded"]
MODES = {
    "surface": ("surface", 320, "NEU-DET steel surface imagery"),
    "structure": ("anomalies", 640, "MPDD metal parts and MVTec LOCO fasteners/connectors"),
    "assembly": ("components", 640, "MVTec Screws fasteners, with count and position checks"),
    "electrical": ("anomalies", 640, "MVTec LOCO splicing connectors"),
}
MODEL_CLASSES = {
    "surface": {"surface_crack", "surface_inclusion", "surface_patch", "surface_pitting", "rolled_in_scale", "surface_scratch"},
    "anomalies": {"missing_component", "extra_component", "wrong_component", "incorrect_assembly", "structural_damage", "connector_damage", "surface_contamination"},
    "components": {"long_lag_screw", "lag_screw", "wood_screw", "short_wood_screw", "shiny_screw", "black_screw", "nut_type_7", "bolt", "large_nut", "nut_type_10", "nut_type_11", "machine_screw", "short_machine_screw"},
    "structure_specialist": {"structural_damage", "surface_contamination"},
    "electrical_specialist": {"connector_damage", "surface_contamination"},
}
MODEL_CLASSES["surface_expanded"] = MODEL_CLASSES["surface"].copy()
MODEL_CLASSES["surface_steel_s"] = MODEL_CLASSES["surface"].copy()
MODEL_CLASSES["surface_steel_m"] = MODEL_CLASSES["surface"].copy()
STEEL_WBF_DIR = WEIGHTS / "surface_steel_highres"
STEEL_CLASS_ORDER = ["surface_crack", "surface_inclusion", "surface_patch", "surface_pitting", "rolled_in_scale", "surface_scratch"]
STEEL_WBF_WEIGHTS = (0.8, 1.0, 1.0)
STEEL_WBF_IOU = 0.55
FASTENER_CLASS_ORDER = ["long_lag_screw", "lag_screw", "wood_screw", "short_wood_screw", "shiny_screw", "black_screw", "nut_type_7", "bolt", "large_nut", "nut_type_10", "nut_type_11", "machine_screw", "short_machine_screw"]
LABELS = {
    "surface_crack": "Crazing / network of surface cracks",
    "surface_inclusion": "Surface inclusion",
    "surface_patch": "Surface patch",
    "surface_pitting": "Pitted surface",
    "rolled_in_scale": "Rolled-in scale",
    "surface_scratch": "Surface scratch",
    "missing_component": "Missing component",
    "extra_component": "Extra component",
    "wrong_component": "Wrong component",
    "incorrect_assembly": "Incorrect assembly / position",
    "structural_damage": "Visible structural damage",
    "connector_damage": "Visible connector or cable damage",
    "surface_contamination": "Surface contamination",
}


class Region(BaseModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    width: float = Field(gt=0, le=1)
    height: float = Field(gt=0, le=1)

    @model_validator(mode="after")
    def validate_bounds(self):
        if self.x + self.width > 1.000001 or self.y + self.height > 1.000001:
            raise ValueError("Region must lie inside the image")
        return self


class ComponentRule(BaseModel):
    component: str
    count: int = Field(ge=0, le=100)
    region: Region | None = None


class ReferencePosition(BaseModel):
    component: str
    region: Region


class InspectionTemplate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    rules: list[ComponentRule] = Field(min_length=1, max_length=30)
    reject_unlisted: bool = False
    reference_positions: list[ReferencePosition] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def validate_rules(self):
        keys = set()
        for rule in self.rules:
            if rule.component not in MODEL_CLASSES["components"]:
                raise ValueError(f"Unsupported component: {rule.component}")
            key = (rule.component, rule.region.model_dump_json() if rule.region else None)
            if key in keys:
                raise ValueError(f"Duplicate rule for {rule.component}")
            keys.add(key)
        if self.reference_positions:
            from collections import Counter
            position_counts = Counter(slot.component for slot in self.reference_positions)
            expected_counts = {rule.component: rule.count for rule in self.rules if rule.region is None}
            for component, count in position_counts.items():
                if component not in MODEL_CLASSES["components"] or expected_counts.get(component) != count:
                    raise ValueError(f"Reference positions must match the global expected count for {component}")
        return self


class TrainedRequest(BaseModel):
    mode: Literal["surface", "structure", "assembly", "electrical"]
    image_uri: str = Field(min_length=1, max_length=20_000_000)
    surface_profile: SurfaceProfile = "steel"
    confidence_threshold: float = Field(default=0.35, ge=0.05, le=0.95)
    iou_threshold: float = Field(default=0.45, ge=0.05, le=0.95)
    template: InspectionTemplate | None = None


def decode_image(uri: str) -> np.ndarray:
    match = re.fullmatch(r"data:image/(?:jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)", uri, re.IGNORECASE)
    if not match:
        raise HTTPException(422, "Upload a JPEG, PNG or WebP image encoded as a data URI.")
    try:
        raw = base64.b64decode(re.sub(r"\s", "", match.group(1)), validate=True)
        image = cv2.imdecode(np.frombuffer(raw, dtype=np.uint8), cv2.IMREAD_COLOR)
    except (binascii.Error, ValueError, cv2.error) as error:
        raise HTTPException(422, "Image could not be decoded.") from error
    if image is None or image.size == 0 or min(image.shape[:2]) < 32:
        raise HTTPException(422, "Image could not be decoded or is too small.")
    if image.shape[0] * image.shape[1] > 36_000_000:
        raise HTTPException(422, "Image exceeds the 36 megapixel limit.")
    return image


class QualityRequest(BaseModel):
    image_uri: str = Field(min_length=1, max_length=20_000_000)


def image_quality(image: np.ndarray):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape
    # Compare at a common scale when possible to reduce resolution sensitivity.
    if max(h, w) > 768:
        gray = cv2.resize(gray, (round(w * 768 / max(h, w)), round(h * 768 / max(h, w))), interpolation=cv2.INTER_AREA)
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    brightness = float(gray.mean())
    highlights = float((gray >= 250).mean())
    warnings = []
    if min(h, w) < 240:
        warnings.append("low_resolution")
    if sharpness < 35:
        warnings.append("possible_blur")
    if brightness < 45:
        warnings.append("too_dark")
    if brightness > 220 or highlights > .25:
        warnings.append("possible_glare")
    return {"sharpness": round(sharpness, 2), "brightness": round(brightness, 2),
            "clippedHighlights": round(highlights, 4), "warnings": warnings}


@router.post("/quality")
def quality(request: QualityRequest):
    return image_quality(decode_image(request.image_uri))


def _box_iou_matrix(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    if len(a) == 0 or len(b) == 0:
        return np.zeros((len(a), len(b)), dtype=np.float32)
    ax1, ay1, ax2, ay2 = a[:, 0:1], a[:, 1:2], a[:, 2:3], a[:, 3:4]
    bx1, by1, bx2, by2 = b[:, 0:1].T, b[:, 1:2].T, b[:, 2:3].T, b[:, 3:4].T
    ix1, iy1 = np.maximum(ax1, bx1), np.maximum(ay1, by1)
    ix2, iy2 = np.minimum(ax2, bx2), np.minimum(ay2, by2)
    inter = np.maximum(0.0, ix2 - ix1) * np.maximum(0.0, iy2 - iy1)
    area_a = np.maximum(0.0, ax2 - ax1) * np.maximum(0.0, ay2 - ay1)
    area_b = np.maximum(0.0, bx2 - bx1) * np.maximum(0.0, by2 - by1)
    return inter / np.maximum(area_a + area_b - inter, 1e-9)


def wbf_fuse_boxes(model_boxes: list[np.ndarray], weights: tuple[float, ...] | list[float] | None = None, iou_thr: float = 0.55) -> np.ndarray:
    """Class-aware Weighted Boxes Fusion across N models for normalized [x1, y1, x2, y2, conf, cls]."""
    n_models = len(model_boxes)
    if n_models == 0:
        return np.zeros((0, 6), dtype=np.float32)
    w_list = [1.0] * n_models if weights is None else list(weights)
    w_sum = float(sum(w_list))
    if w_sum <= 0:
        raise ValueError("WBF weights must sum to > 0")

    all_classes = {int(c) for arr in model_boxes if len(arr) for c in arr[:, 5]}
    fused = []
    for cls_id in sorted(all_classes):
        candidates = []
        for m_idx, arr in enumerate(model_boxes):
            if len(arr) == 0:
                continue
            for row in arr[arr[:, 5].astype(int) == cls_id]:
                candidates.append((float(row[4]), m_idx, row[:4].astype(np.float64)))
        candidates.sort(key=lambda item: item[0], reverse=True)
        clusters = []
        cluster_boxes = []
        for conf, m_idx, box in candidates:
            best_idx = -1
            if cluster_boxes:
                ious = _box_iou_matrix(box[None, :], np.array(cluster_boxes, dtype=np.float64))[0]
                arg = int(np.argmax(ious))
                if ious[arg] >= iou_thr:
                    best_idx = arg
            weighted_conf = conf * w_list[m_idx]
            if best_idx < 0:
                clusters.append([(weighted_conf, m_idx, box)])
                cluster_boxes.append(box.copy())
            else:
                clusters[best_idx].append((weighted_conf, m_idx, box))
                ws = np.array([c[0] for c in clusters[best_idx]], dtype=np.float64)
                bs = np.array([c[2] for c in clusters[best_idx]], dtype=np.float64)
                cluster_boxes[best_idx] = (ws[:, None] * bs).sum(axis=0) / max(ws.sum(), 1e-9)
        for members, avg_box in zip(clusters, cluster_boxes):
            score = min(1.0, float(sum(c[0] for c in members) / w_sum))
            fused.append([float(avg_box[0]), float(avg_box[1]), float(avg_box[2]), float(avg_box[3]), score, float(cls_id)])
    if not fused:
        return np.zeros((0, 6), dtype=np.float32)
    out = np.array(fused, dtype=np.float32)
    return out[np.argsort(-out[:, 4])]


def steel_wbf_ready() -> bool:
    return (
        (WEIGHTS / "surface" / "best.pt").is_file()
        and (WEIGHTS / "surface_steel_highres" / "yolo11s_512_best.pt").is_file()
        and (WEIGHTS / "surface_steel_highres" / "yolo11m_512_best.pt").is_file()
    )


class ModelRegistry:
    def __init__(self):
        self.models = {}
        self.revisions = {}
        self.lock = threading.Lock()

    def _load_unlocked(self, name, weight):
        stat = weight.stat()
        revision = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
        if name not in self.models or self.revisions.get(name) != revision:
            from ultralytics import YOLO
            model = YOLO(str(weight))
            actual = set(model.names.values())
            if actual != MODEL_CLASSES[name]:
                raise ValueError(f"Checkpoint class names differ from the {name} dataset contract.")
            self.models[name] = model
            self.revisions[name] = revision
        return self.models[name]

    def predict(self, name, frame, size, confidence, iou):
        weight = WEIGHTS / name / "best.pt"
        if not weight.is_file():
            raise HTTPException(503, f"Trained {name} model weights are not installed.")
        with self.lock:
            try:
                model = self._load_unlocked(name, weight)
                results = model.predict(source=frame, imgsz=size, conf=confidence, iou=iou, device=DEVICE, verbose=False)
            except HTTPException:
                raise
            except Exception as error:
                raise HTTPException(503, f"Trained model inference failed: {error}") from error
            boxes = []
            for result in results:
                if result.boxes is None:
                    continue
                for box in result.boxes:
                    category = model.names[int(box.cls[0].item())]
                    x1, y1, x2, y2 = map(float, box.xyxyn[0].tolist())
                    x1, y1, x2, y2 = max(0.0, x1), max(0.0, y1), min(1.0, x2), min(1.0, y2)
                    if x2 <= x1 or y2 <= y1:
                        continue
                    boxes.append({"className": category, "confidence": round(float(box.conf[0].item()), 4),
                                  "bbox": {"x": x1, "y": y1, "width": x2 - x1, "height": y2 - y1}})
            return boxes

    def predict_steel_wbf(self, frame, confidence, iou):
        specs = [
            ("surface", WEIGHTS / "surface" / "best.pt", 320),
            ("surface_steel_s", WEIGHTS / "surface_steel_highres" / "yolo11s_512_best.pt", 512),
            ("surface_steel_m", WEIGHTS / "surface_steel_highres" / "yolo11m_512_best.pt", 512),
        ]
        for name, path, _ in specs:
            if not path.is_file():
                raise HTTPException(503, f"Steel WBF checkpoint {name} is not installed.")
        # Use a lower candidate floor before fusion so cross-model consensus boxes survive.
        cand_conf = min(0.05, float(confidence))
        cand_iou = max(0.55, float(iou))
        per_model = []
        with self.lock:
            try:
                for name, path, size in specs:
                    model = self._load_unlocked(name, path)
                    results = model.predict(source=frame, imgsz=size, conf=cand_conf, iou=cand_iou, device=DEVICE, verbose=False)
                    rows = []
                    for result in results:
                        if result.boxes is None:
                            continue
                        for box in result.boxes:
                            cat_name = model.names[int(box.cls[0].item())]
                            cls_idx = STEEL_CLASS_ORDER.index(cat_name)
                            x1, y1, x2, y2 = map(float, box.xyxyn[0].tolist())
                            x1, y1, x2, y2 = max(0.0, x1), max(0.0, y1), min(1.0, x2), min(1.0, y2)
                            if x2 <= x1 or y2 <= y1:
                                continue
                            rows.append([x1, y1, x2, y2, float(box.conf[0].item()), float(cls_idx)])
                    per_model.append(np.array(rows, dtype=np.float32) if rows else np.zeros((0, 6), dtype=np.float32))
            except HTTPException:
                raise
            except Exception as error:
                raise HTTPException(503, f"Steel WBF inference failed: {error}") from error
        fused = wbf_fuse_boxes(per_model, weights=STEEL_WBF_WEIGHTS, iou_thr=STEEL_WBF_IOU)
        boxes = []
        for row in fused:
            score = float(row[4])
            if score < float(confidence):
                continue
            x1, y1, x2, y2 = max(0.0, float(row[0])), max(0.0, float(row[1])), min(1.0, float(row[2])), min(1.0, float(row[3]))
            if x2 <= x1 or y2 <= y1:
                continue
            boxes.append({
                "className": STEEL_CLASS_ORDER[int(row[5])],
                "confidence": round(score, 4),
                "bbox": {"x": x1, "y": y1, "width": x2 - x1, "height": y2 - y1},
            })
        return boxes


registry = ModelRegistry()


def label_for(category):
    return LABELS.get(category, category.replace("_", " ").capitalize())


def matches_region(box, region):
    if region is None:
        return True
    cx = box["x"] + box["width"] / 2
    cy = box["y"] + box["height"] / 2
    return region.x <= cx <= region.x + region.width and region.y <= cy <= region.y + region.height


def unmatched_positions(slots, detections):
    """Maximum bipartite matching: each detected part can fill only one slot."""
    assigned = {}

    def assign(slot_index, visited):
        for detection_index, detection in enumerate(detections):
            if detection_index in visited or not matches_region(detection['bbox'], slots[slot_index].region):
                continue
            visited.add(detection_index)
            previous = assigned.get(detection_index)
            if previous is None or assign(previous, visited):
                assigned[detection_index] = slot_index
                return True
        return False

    for index in range(len(slots)):
        assign(index, set())
    matched = set(assigned.values())
    return {index for index in range(len(slots)) if index not in matched}


def evaluate_template(components, template):
    checks, findings = [], []
    for rule in template.rules:
        matching = [component for component in components if component["className"] == rule.component and matches_region(component["bbox"], rule.region)]
        actual = len(matching)
        check = {"component": rule.component, "expected": rule.count, "observed": actual,
                 "passed": actual == rule.count, "region": rule.region.model_dump() if rule.region else None}
        checks.append(check)
        if actual != rule.count:
            category = "missing_component" if actual < rule.count else "extra_component"
            findings.append({"className": category, "label": f"{label_for(rule.component)} — expected {rule.count}, observed {actual}",
                             "source": "template_rule", "confidence": None,
                             "bbox": check["region"], "severity": "major", "detail": "Detector count differs from the configured inspection rule."})
    if template.reject_unlisted:
        allowed = {rule.component for rule in template.rules}
        for component in components:
            if component["className"] not in allowed:
                findings.append({"className": "wrong_component", "label": f"Unexpected {label_for(component['className'])}",
                                 "source": "template_rule", "confidence": None, "bbox": component["bbox"],
                                 "severity": "major", "detail": "Component is not listed in this inspection template."})
    for category in sorted({slot.component for slot in template.reference_positions}):
        slots = [slot for slot in template.reference_positions if slot.component == category]
        detected = [item for item in components if item['className'] == category]
        # Count defects already describe missing/extra items. Position matching
        # is meaningful when the expected number of components is present.
        if len(detected) != len(slots):
            continue
        unmatched = unmatched_positions(slots, detected)
        for index, slot in enumerate(slots):
            region = slot.region.model_dump()
            passed = index not in unmatched
            checks.append({"component": category, "expected": 1, "observed": int(passed),
                           "passed": passed, "region": region})
            if passed:
                continue
            findings.append({"className": "incorrect_assembly", "label": f"{label_for(category)} outside expected position",
                             "source": "template_rule", "confidence": None, "bbox": region,
                             "severity": "major", "detail": "The required count is present, but a reference position is unoccupied. Compare photos taken from the same viewpoint."})
    return checks, findings


def model_configuration(mode, surface_profile: SurfaceProfile = "steel"):
    name, size, domain = MODES[mode]
    if mode == "surface" and surface_profile == "expanded":
        name, size, domain = "surface_expanded", 768, "Expanded metal surface imagery (NEU-DET, GC10, 3CAD)"
    if mode == "surface" and surface_profile == "steel" and steel_wbf_ready():
        wbf_metrics_path = WEIGHTS / "surface_steel_highres" / "metrics.json"
        wbf_raw = json.loads(wbf_metrics_path.read_text()) if wbf_metrics_path.is_file() else None
        metrics = None
        if wbf_raw and "unified_eval_test" in wbf_raw:
            wbf_test = wbf_raw["unified_eval_test"]["wbf_all_3"]
            base_test = wbf_raw["unified_eval_test"]["single_baseline_320"]
            s_test = wbf_raw.get("ultralytics_test", {}).get("yolo11s_512", {})
            metrics = {
                "precision": float(s_test.get("precision", 0.0)),
                "recall": float(s_test.get("recall", 0.0)),
                "map50": float(wbf_test["map50"]),
                "map50_95": float(wbf_test["map50_95"]),
                "evaluation_scope": (
                    f"NEU-DET test (360 imgs): WBF3 unified mAP50 {wbf_test['map50']*100:.1f}% "
                    f"vs baseline {base_test['map50']*100:.1f}% (P/R from yolo11s@512 Ultralytics eval)"
                ),
            }
        return (
            name,
            512,
            "NEU-DET steel surface imagery (WBF3 ensemble: n@320 + s@512 + m@512)",
            "InspectAI-YOLO11/surface_steel_wbf3",
            metrics,
        )
    specialist = f'{mode}_specialist'
    if mode in ('structure', 'electrical') and (WEIGHTS / specialist / 'best.pt').is_file() and (WEIGHTS / specialist / 'metrics.json').is_file():
        name = specialist
    metrics_path = WEIGHTS / name / "metrics.json"
    metrics = json.loads(metrics_path.read_text()) if metrics_path.is_file() else None
    version = f"InspectAI-YOLO11/{name}"
    if metrics:
        size = metrics.get("input_size", size)
        version = metrics.get("model_version", version)
        domain = metrics.get("domains", {}).get(mode, domain)
    return name, size, domain, version, metrics


@router.get("/models")
def model_status(surface_profile: SurfaceProfile = "steel"):
    models = []
    for mode in MODES:
        name, size, domain, version, metrics = model_configuration(mode, surface_profile)
        models.append({"mode": mode, "model": name, "ready": (WEIGHTS / name / "best.pt").is_file(),
                       "inputSize": size, "modelVersion": version, "domain": domain,
                       "classes": sorted(MODEL_CLASSES[name]), "metrics": metrics})
    return {"ok": True, "models": models}


def sample_model_name(mode, surface_profile):
    if mode == "surface" and surface_profile == "expanded":
        return "surface_expanded"
    if mode == "structure" and (WEIGHTS / "structure_specialist" / "demo_images").is_dir():
        return "structure_specialist"
    return MODES[mode][0]


@router.get("/samples/{mode}")
def samples(mode: Literal["surface", "structure", "assembly", "electrical"], surface_profile: SurfaceProfile = "steel"):
    name = sample_model_name(mode, surface_profile)
    folder = WEIGHTS / name / "demo_images"
    items = []
    for image in sorted(folder.glob("*.jpg")):
        if mode == "electrical" and not image.name.startswith("splicing_connectors"):
            continue
        if mode == "structure" and image.name.startswith("splicing_connectors"):
            continue
        item = {"name": image.name, "path": f"/api/v1/trained/samples/{mode}/{image.name}"}
        if mode == "surface" and surface_profile == "expanded":
            item["path"] += "?surface_profile=expanded"
        label_file = image.with_suffix(".txt")
        if mode == "assembly" and label_file.is_file():
            counts = {}
            positions = []
            for line in label_file.read_text().splitlines():
                category, cx, cy, bw, bh = map(float, line.split())
                component = FASTENER_CLASS_ORDER[int(category)]
                counts[component] = counts.get(component, 0) + 1
                # A tolerance envelope around the annotated component center.
                rx, ry = max(.025, bw * .35), max(.025, bh * .35)
                x, y = max(0., cx-rx), max(0., cy-ry)
                right, bottom = min(1., cx+rx), min(1., cy+ry)
                positions.append({"component": component, "region": {"x":x,"y":y,"width":right-x,"height":bottom-y}})
            item["referenceCounts"] = counts
            item["referencePositions"] = positions
        items.append(item)
    return {"samples": items}


@router.get("/samples/{mode}/{filename}")
def sample_image(mode: Literal["surface", "structure", "assembly", "electrical"], filename: str, surface_profile: SurfaceProfile = "steel"):
    if not re.fullmatch(r"[a-zA-Z0-9_.-]+\.jpg", filename):
        raise HTTPException(404, "Sample not found")
    path = WEIGHTS / sample_model_name(mode, surface_profile) / "demo_images" / filename
    if not path.is_file() and mode == "structure":
        path = WEIGHTS / MODES[mode][0] / "demo_images" / filename
    if not path.is_file():
        raise HTTPException(404, "Sample not found")
    return FileResponse(path, media_type="image/jpeg")


@router.post("/predict")
def trained_predict(request: TrainedRequest):
    start = time.perf_counter()
    if request.mode == "assembly" and request.template is None:
        raise HTTPException(422, "An assembly inspection template is required.")
    image = decode_image(request.image_uri)
    name, size, domain, version, _ = model_configuration(request.mode, request.surface_profile)
    if request.mode == "surface" and request.surface_profile == "steel" and version == "InspectAI-YOLO11/surface_steel_wbf3":
        predictions = registry.predict_steel_wbf(image, request.confidence_threshold, request.iou_threshold)
    else:
        predictions = registry.predict(name, image, size, request.confidence_threshold, request.iou_threshold)
    components, checks = [], []
    if request.mode == "assembly":
        components = predictions
        checks, findings = evaluate_template(components, request.template)
    else:
        findings = [{**box, "label": label_for(box["className"]), "source": "trained_model", "severity": "major",
                     "detail": "Visual finding requires inspector verification."} for box in predictions]
    return {"ok": True, "mode": request.mode, "modelVersion": version, "domain": domain,
            "imageWidth": image.shape[1], "imageHeight": image.shape[0],
            "inferenceMs": round((time.perf_counter() - start) * 1000),
            "findings": findings, "components": components, "checks": checks, "quality": image_quality(image),
            "recommendedStatus": "review" if findings else "no_findings"}
