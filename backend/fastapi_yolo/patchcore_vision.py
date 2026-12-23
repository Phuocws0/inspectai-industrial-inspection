"""PatchCore unsupervised anomaly detection serving module for InspectAI.

Loads compact float16 memory banks exported by `backend/training/train_patchcore.py`
alongside a lazily-initialized WideResNet50-2 backbone (layer2 + layer3) to score
fixed industrial product lines and return localized heatmap overlays and regions.
"""

from __future__ import annotations

import base64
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
from PIL import Image
from pydantic import BaseModel, Field

try:
    from .trained_vision import DEVICE, WEIGHTS, decode_image, image_quality
except ImportError:
    from trained_vision import DEVICE, WEIGHTS, decode_image, image_quality


router = APIRouter(prefix="/api/v1/trained/patchcore", tags=["PatchCore anomaly inspection"])

PATCHCORE_DIR = Path(os.getenv("INSPECTAI_PATCHCORE_DIR", str(WEIGHTS / "patchcore")))
IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

CATEGORY_INFO: dict[str, dict[str, str]] = {
    "mpdd_connector": {"label": "Connector (MPDD)", "domain": "electrical", "defectClass": "connector_damage"},
    "mvtec_ad_transistor": {"label": "Transistor (MVTec AD)", "domain": "electrical", "defectClass": "connector_damage"},
    "mvtec_ad_cable": {"label": "Cable (MVTec AD)", "domain": "electrical", "defectClass": "connector_damage"},
    "mvtec_loco_splicing_connectors": {"label": "Splicing connector (MVTec LOCO)", "domain": "electrical", "defectClass": "connector_damage"},
    "mpdd_metal_plate": {"label": "Metal plate (MPDD)", "domain": "structure", "defectClass": "structural_damage"},
    "mvtec_ad_metal_nut": {"label": "Metal nut (MVTec AD)", "domain": "structure", "defectClass": "structural_damage"},
    "mpdd_bracket_brown": {"label": "Bracket brown (MPDD)", "domain": "structure", "defectClass": "structural_damage"},
    "mpdd_bracket_white": {"label": "Bracket white (MPDD)", "domain": "structure", "defectClass": "structural_damage"},
    "mpdd_tubes": {"label": "Tubes (MPDD)", "domain": "structure", "defectClass": "structural_damage"},
    "mpdd_bracket_black": {"label": "Bracket black (MPDD)", "domain": "structure", "defectClass": "structural_damage"},
    "mvtec_loco_screw_bag": {"label": "Screw bag (MVTec LOCO)", "domain": "structure", "defectClass": "structural_damage"},
}


class PatchCorePredictRequest(BaseModel):
    category: str = Field(min_length=1, max_length=100, pattern=r"^[a-z0-9_]+$")
    image_uri: str = Field(min_length=1, max_length=20_000_000)
    threshold: float | None = Field(default=None, ge=0.05, le=100.0)
    threshold_multiplier: float = Field(default=1.0, ge=0.5, le=2.0)


def _patchcore_reweight(patch_dists_topk: np.ndarray) -> float:
    max_idx = int(np.argmax(patch_dists_topk[:, 0]))
    d_star = float(patch_dists_topk[max_idx, 0])
    neighbors = patch_dists_topk[max_idx]
    if neighbors.shape[0] <= 1:
        return d_star
    shifted = neighbors - np.max(neighbors)
    exp_w = np.exp(shifted)
    weight = 1.0 - (exp_w[0] / max(float(np.sum(exp_w)), 1e-12))
    return float(weight * d_star)


def _preprocess_bgr(image_bgr: np.ndarray, img_size: int) -> np.ndarray:
    rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    resized = Image.fromarray(rgb).resize((img_size, img_size), Image.BILINEAR)
    arr = np.asarray(resized, dtype=np.float32) / 255.0
    arr = (arr - IMAGENET_MEAN) / IMAGENET_STD
    return np.transpose(arr, (2, 0, 1))


def _clamp_bbox(x: int, y: int, bw: int, bh: int, width: int, height: int) -> dict[str, float]:
    nx = max(0.0, min(0.99, float(x) / max(1, width)))
    ny = max(0.0, min(0.99, float(y) / max(1, height)))
    nw = max(0.01, min(1.0 - nx, float(bw) / max(1, width)))
    nh = max(0.01, min(1.0 - ny, float(bh) / max(1, height)))
    return {
        "x": round(nx, 6),
        "y": round(ny, 6),
        "width": round(nw, 6),
        "height": round(nh, 6),
    }


def localize_anomalies(
    anomaly_map: np.ndarray,
    image_score: float,
    threshold: float,
    width: int,
    height: int,
    defect_class: str,
) -> tuple[bool, list[dict], list[tuple[int, int, int, int]]]:
    """Convert an anomaly heatmap into normalized findings and pixel rectangles."""
    is_anomaly = float(image_score) >= float(threshold)
    if not is_anomaly:
        return False, [], []

    amap = cv2.resize(anomaly_map.astype(np.float32), (width, height), interpolation=cv2.INTER_LINEAR)
    mask = (amap >= float(threshold)).astype(np.uint8)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    min_area = max(25.0, 0.0005 * width * height)

    regions: list[tuple[float, tuple[int, int, int, int]]] = []
    for cnt in contours:
        if cv2.contourArea(cnt) < min_area:
            continue
        x, y, bw, bh = cv2.boundingRect(cnt)
        peak = float(amap[y : y + bh, x : x + bw].max())
        regions.append((peak, (x, y, bw, bh)))

    if not regions:
        peak_val = float(amap.max())
        fallback_thr = max(float(threshold) * 0.85, peak_val * 0.80)
        fallback_mask = (amap >= fallback_thr).astype(np.uint8)
        fb_contours, _ = cv2.findContours(fallback_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if fb_contours:
            largest = max(fb_contours, key=cv2.contourArea)
            x, y, bw, bh = cv2.boundingRect(largest)
            regions.append((float(amap[y : y + bh, x : x + bw].max()), (x, y, bw, bh)))
        else:
            py, px = np.unravel_index(int(np.argmax(amap)), amap.shape)
            side = max(16, round(min(width, height) * 0.12))
            x = max(0, min(width - side, int(px) - side // 2))
            y = max(0, min(height - side, int(py) - side // 2))
            regions.append((peak_val, (x, y, min(side, width - x), min(side, height - y))))

    regions.sort(key=lambda item: item[0], reverse=True)
    regions = regions[:10]

    label = (
        "Anomalous connector / electrical region"
        if defect_class == "connector_damage"
        else "Anomalous structural / surface region"
    )
    findings = []
    rects = []
    denom = max(float(threshold), 1e-6)
    for peak, (x, y, bw, bh) in regions:
        confidence = min(0.99, max(0.50, 0.50 + 0.45 * (peak / denom - 1.0)))
        rects.append((x, y, bw, bh))
        findings.append({
            "className": defect_class,
            "label": label,
            "source": "trained_model",
            "confidence": round(float(confidence), 4),
            "bbox": _clamp_bbox(x, y, bw, bh, width, height),
            "severity": "major",
            "detail": (
                f"PatchCore score {image_score:.3f} >= threshold {threshold:.3f} "
                f"(region peak {peak:.3f}). Compare visually against normal line parts."
            ),
        })
    return True, findings, rects


def encode_heatmap_overlay(
    image_bgr: np.ndarray,
    anomaly_map: np.ndarray,
    threshold: float,
    rects: list[tuple[int, int, int, int]],
    max_side: int = 960,
) -> str:
    h, w = image_bgr.shape[:2]
    amap = cv2.resize(anomaly_map.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
    vmax = max(float(threshold) * 1.5, float(amap.max()), 1e-6)
    norm = np.clip(amap / vmax, 0.0, 1.0)
    heat_bgr = cv2.applyColorMap((norm * 255).astype(np.uint8), cv2.COLORMAP_JET)
    overlay = cv2.addWeighted(image_bgr, 0.55, heat_bgr, 0.45, 0)
    for x, y, bw, bh in rects:
        cv2.rectangle(overlay, (x, y), (x + bw, y + bh), (0, 255, 255), 2)
    if max(h, w) > max_side:
        scale = max_side / float(max(h, w))
        overlay = cv2.resize(overlay, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)
    ok, encoded = cv2.imencode(".jpg", overlay, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
    if not ok:
        raise RuntimeError("Failed to encode heatmap overlay")
    return "data:image/jpeg;base64," + base64.b64encode(encoded.tobytes()).decode("ascii")


def _root_dir() -> Path:
    return Path(os.getenv("INSPECTAI_PATCHCORE_DIR", str(WEIGHTS / "patchcore")))


class PatchCoreRegistry:
    def __init__(self) -> None:
        self.backbone = None
        self.banks: dict[str, dict] = {}
        self.revisions: dict[str, tuple[int, int, int]] = {}
        self.lock = threading.Lock()

    def _ensure_backbone(self):
        if self.backbone is not None:
            return self.backbone
        import torch
        from torchvision import models

        weights = models.Wide_ResNet50_2_Weights.IMAGENET1K_V1
        self.backbone = models.wide_resnet50_2(weights=weights).to(DEVICE).eval()
        return self.backbone

    def _load_bank(self, category: str) -> dict:
        bank_path = _root_dir() / category / "memory_bank.npz"
        if not bank_path.is_file():
            raise HTTPException(503, f"PatchCore memory bank for '{category}' is not installed.")
        stat = bank_path.stat()
        revision = (stat.st_ino, stat.st_mtime_ns, stat.st_size)
        if category in self.banks and self.revisions.get(category) == revision:
            return self.banks[category]

        import torch

        with np.load(bank_path, allow_pickle=False) as data:
            bank_np = data["bank"].astype(np.float32)
            grid_hw = (int(data["grid_hw"][0]), int(data["grid_hw"][1]))
            img_size = int(data["img_size"][0])
            k_neighbors = int(data["k"][0])
            threshold = float(data["threshold"][0])
            cal_mean = float(data["cal_mean"][0])
            cal_std = float(data["cal_std"][0])
        bank_t = torch.from_numpy(bank_np).to(device=DEVICE, dtype=torch.float32)
        bank_norm_sq = (bank_t * bank_t).sum(dim=1, keepdim=True).T
        entry = {
            "bank": bank_t,
            "bank_norm_sq": bank_norm_sq,
            "grid_hw": grid_hw,
            "img_size": img_size,
            "k": k_neighbors,
            "threshold": threshold,
            "cal_mean": cal_mean,
            "cal_std": cal_std,
        }
        self.banks[category] = entry
        self.revisions[category] = revision
        return entry

    def score_image(self, category: str, image_bgr: np.ndarray) -> tuple[float, np.ndarray, float]:
        import torch
        import torch.nn.functional as F

        with self.lock:
            try:
                entry = self._load_bank(category)
                backbone = self._ensure_backbone()
                feats: dict[str, torch.Tensor] = {}
                h1 = backbone.layer2.register_forward_hook(lambda _m, _i, out: feats.__setitem__("l2", out))
                h2 = backbone.layer3.register_forward_hook(lambda _m, _i, out: feats.__setitem__("l3", out))
                try:
                    arr = _preprocess_bgr(image_bgr, entry["img_size"])[None, ...]
                    x = torch.from_numpy(arr).to(device=DEVICE, dtype=torch.float32)
                    with torch.no_grad():
                        _ = backbone(x)
                        l2 = F.avg_pool2d(feats["l2"], kernel_size=3, stride=1, padding=1)
                        l3 = F.avg_pool2d(feats["l3"], kernel_size=3, stride=1, padding=1)
                        l3_up = F.interpolate(l3, size=l2.shape[-2:], mode="bilinear", align_corners=False)
                        cat = torch.cat([l2, l3_up], dim=1)
                        _, channels, gh, gw = cat.shape
                        queries = cat.permute(0, 2, 3, 1).reshape(gh * gw, channels)
                        q_norm_sq = (queries * queries).sum(dim=1, keepdim=True)
                        d_sq = torch.clamp(q_norm_sq + entry["bank_norm_sq"] - 2.0 * (queries @ entry["bank"].T), min=0.0)
                        k_eff = min(entry["k"], entry["bank"].shape[0])
                        vals, _ = torch.topk(d_sq, k=k_eff, dim=1, largest=False)
                        dists = torch.sqrt(vals).cpu().numpy()
                finally:
                    h1.remove()
                    h2.remove()
            except HTTPException:
                raise
            except Exception as error:
                raise HTTPException(503, f"PatchCore inference failed: {error}") from error

        image_score = _patchcore_reweight(dists)
        coarse = dists[:, 0].reshape(entry["grid_hw"])
        up = cv2.resize(coarse, (entry["img_size"], entry["img_size"]), interpolation=cv2.INTER_LINEAR)
        anomaly_map = cv2.GaussianBlur(up, (0, 0), sigmaX=4.0, sigmaY=4.0)
        return float(image_score), anomaly_map, float(entry["threshold"])


patchcore_registry = PatchCoreRegistry()


def _category_metadata(cat_key: str) -> dict | None:
    cat_dir = _root_dir() / cat_key
    bank_path = cat_dir / "memory_bank.npz"
    metrics_path = cat_dir / "metrics.json"
    if not bank_path.is_file() or not metrics_path.is_file():
        return None
    metrics = json.loads(metrics_path.read_text())
    info = CATEGORY_INFO.get(cat_key, {})
    domain = metrics.get("domain") or info.get("domain", "structure")
    sample_count = len(list((cat_dir / "demo_images").glob("*.jpg"))) if (cat_dir / "demo_images").is_dir() else 0
    return {
        "category": cat_key,
        "label": info.get("label", cat_key.replace("_", " ").title()),
        "dataset": metrics.get("dataset", ""),
        "domain": domain,
        "defectClass": info.get("defectClass", "connector_damage" if domain == "electrical" else "structural_damage"),
        "ready": True,
        "thresholdCalibrated": float(metrics["threshold_calibrated"]),
        "imageAuroc": metrics.get("image_auroc"),
        "imageAp": metrics.get("image_ap"),
        "pixelAuroc": metrics.get("pixel_auroc_sub4"),
        "calibratedTpr": metrics.get("calibrated_tpr"),
        "calibratedFpr": metrics.get("calibrated_fpr"),
        "oracleF1": metrics.get("test_oracle_f1_max"),
        "bankSize": metrics.get("coreset_bank_size"),
        "samplesCount": sample_count,
    }


@router.get("/categories")
def patchcore_categories(domain: Literal["electrical", "structure"] | None = None):
    root = _root_dir()
    items = []
    if root.is_dir():
        for entry in sorted(root.iterdir()):
            if not entry.is_dir() or not re.fullmatch(r"[a-z0-9_]+", entry.name):
                continue
            meta = _category_metadata(entry.name)
            if meta is None:
                continue
            if domain and meta["domain"] != domain:
                continue
            items.append(meta)
    items.sort(key=lambda item: (item["domain"], -(item["imageAuroc"] or 0.0), item["category"]))
    return {"ok": True, "categories": items}


@router.get("/samples/{category}")
def patchcore_samples(category: str):
    if not re.fullmatch(r"[a-z0-9_]+", category):
        raise HTTPException(404, "Category not found")
    folder = _root_dir() / category / "demo_images"
    if not folder.is_dir():
        return {"samples": []}
    items = []
    for image in sorted(folder.glob("*.jpg")):
        kind = "good" if image.name.startswith("good_") else "anomaly"
        items.append({
            "name": image.name,
            "path": f"/api/v1/trained/patchcore/samples/{category}/{image.name}",
            "kind": kind,
        })
    return {"samples": items}


@router.get("/samples/{category}/{filename}")
def patchcore_sample_image(category: str, filename: str):
    if not re.fullmatch(r"[a-z0-9_]+", category) or not re.fullmatch(r"[a-zA-Z0-9_.-]+\.jpg", filename):
        raise HTTPException(404, "Sample not found")
    path = _root_dir() / category / "demo_images" / filename
    if not path.is_file():
        raise HTTPException(404, "Sample not found")
    return FileResponse(path, media_type="image/jpeg")


@router.post("/predict")
def patchcore_predict(request: PatchCorePredictRequest):
    meta = _category_metadata(request.category)
    if meta is None:
        raise HTTPException(404, f"PatchCore category '{request.category}' is not installed.")
    start = time.perf_counter()
    image = decode_image(request.image_uri)
    score, anomaly_map, base_threshold = patchcore_registry.score_image(request.category, image)
    effective_threshold = (
        float(request.threshold)
        if request.threshold is not None
        else float(base_threshold) * float(request.threshold_multiplier)
    )
    h, w = image.shape[:2]
    is_anomaly, findings, rects = localize_anomalies(
        anomaly_map, score, effective_threshold, w, h, meta["defectClass"]
    )
    heatmap_uri = encode_heatmap_overlay(image, anomaly_map, effective_threshold, rects)
    return {
        "ok": True,
        "mode": meta["domain"],
        "category": request.category,
        "label": meta["label"],
        "domain": meta["domain"],
        "modelVersion": f"InspectAI-PatchCore/{request.category}",
        "imageWidth": w,
        "imageHeight": h,
        "inferenceMs": round((time.perf_counter() - start) * 1000),
        "anomalyScore": round(float(score), 4),
        "threshold": round(float(effective_threshold), 4),
        "thresholdCalibrated": round(float(base_threshold), 4),
        "thresholdMultiplier": round(float(request.threshold_multiplier), 3),
        "isAnomaly": is_anomaly,
        "heatmapOverlayUri": heatmap_uri,
        "findings": findings,
        "components": [],
        "checks": [],
        "quality": image_quality(image),
        "recommendedStatus": "review" if findings else "no_findings",
    }
