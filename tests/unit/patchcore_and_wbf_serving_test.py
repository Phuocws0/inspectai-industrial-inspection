"""Unit and local-checkpoint integration checks for WBF3 steel and PatchCore serving."""

import base64
import unittest
from pathlib import Path

import numpy as np
from fastapi import HTTPException

from backend.fastapi_yolo.patchcore_vision import (
    PatchCorePredictRequest,
    localize_anomalies,
    patchcore_categories,
    patchcore_predict,
    patchcore_samples,
)
from backend.fastapi_yolo.product import heldout_fingerprints
from backend.fastapi_yolo.trained_vision import (
    TrainedRequest,
    WEIGHTS,
    steel_wbf_ready,
    trained_predict,
    wbf_fuse_boxes,
)


class ServingUpgradesTest(unittest.TestCase):
    def test_wbf_fuse_boxes_averages_overlapping_consensus_boxes(self):
        m1 = np.array([[0.10, 0.10, 0.30, 0.30, 0.90, 5.0]], dtype=np.float32)
        m2 = np.array([[0.12, 0.12, 0.32, 0.32, 0.80, 5.0]], dtype=np.float32)
        m3 = np.array([[0.11, 0.11, 0.31, 0.31, 0.85, 5.0]], dtype=np.float32)
        fused = wbf_fuse_boxes([m1, m2, m3], weights=(0.8, 1.0, 1.0), iou_thr=0.55)
        self.assertEqual(len(fused), 1)
        expected_score = (0.8 * 0.90 + 1.0 * 0.80 + 1.0 * 0.85) / 2.8
        self.assertAlmostEqual(float(fused[0, 4]), expected_score, places=4)
        self.assertEqual(int(fused[0, 5]), 5)

    def test_localize_anomalies_respects_threshold_and_fallback(self):
        amap = np.full((64, 64), 1.0, dtype=np.float32)
        is_anom, findings, rects = localize_anomalies(amap, 1.0, 2.0, 200, 200, "connector_damage")
        self.assertFalse(is_anom)
        self.assertEqual(findings, [])
        self.assertEqual(rects, [])

        # Even if only a tiny point peaks barely above threshold, fallback produces a valid bbox.
        amap[32, 32] = 2.05
        is_anom, findings, rects = localize_anomalies(amap, 2.05, 2.0, 200, 200, "connector_damage")
        self.assertTrue(is_anom)
        self.assertEqual(len(findings), 1)
        self.assertEqual(len(rects), 1)
        b = findings[0]["bbox"]
        self.assertGreater(b["width"], 0.0)
        self.assertLessEqual(b["x"] + b["width"], 1.0001)
        self.assertGreaterEqual(findings[0]["confidence"], 0.5)

    def test_patchcore_rejects_invalid_category_slug(self):
        with self.assertRaises(HTTPException) as caught:
            patchcore_samples("../escape")
        self.assertEqual(caught.exception.status_code, 404)

    def test_real_steel_wbf3_if_installed(self):
        sample = WEIGHTS / "surface" / "demo_images" / "scratches_241.jpg"
        if not sample.is_file() or not steel_wbf_ready():
            self.skipTest("Local steel WBF3 weights and sample required")
        uri = "data:image/jpeg;base64," + base64.b64encode(sample.read_bytes()).decode()
        result = trained_predict(TrainedRequest(mode="surface", surface_profile="steel", image_uri=uri, confidence_threshold=0.35))
        self.assertEqual(result["modelVersion"], "InspectAI-YOLO11/surface_steel_wbf3")
        self.assertTrue(any(f["className"] == "surface_scratch" for f in result["findings"]))

    def test_real_patchcore_good_vs_anomaly_and_heldout_fingerprint(self):
        cats = patchcore_categories(domain="electrical")["categories"]
        if not any(c["category"] == "mpdd_connector" for c in cats):
            self.skipTest("Local PatchCore mpdd_connector bank required")
        samples = patchcore_samples("mpdd_connector")["samples"]
        good_sample = next(s for s in samples if s["kind"] == "good")
        anom_sample = next(s for s in samples if s["kind"] == "anomaly")
        good_path = WEIGHTS / "patchcore" / "mpdd_connector" / "demo_images" / good_sample["name"]
        anom_path = WEIGHTS / "patchcore" / "mpdd_connector" / "demo_images" / anom_sample["name"]

        good_uri = "data:image/jpeg;base64," + base64.b64encode(good_path.read_bytes()).decode()
        anom_uri = "data:image/jpeg;base64," + base64.b64encode(anom_path.read_bytes()).decode()

        good_res = patchcore_predict(PatchCorePredictRequest(category="mpdd_connector", image_uri=good_uri))
        anom_res = patchcore_predict(PatchCorePredictRequest(category="mpdd_connector", image_uri=anom_uri))

        self.assertFalse(good_res["isAnomaly"])
        self.assertEqual(good_res["findings"], [])
        self.assertTrue(anom_res["isAnomaly"])
        self.assertGreater(len(anom_res["findings"]), 0)
        self.assertGreater(anom_res["anomalyScore"], good_res["anomalyScore"])
        self.assertTrue(anom_res["heatmapOverlayUri"].startswith("data:image/jpeg;base64,"))

        hashes, _ = heldout_fingerprints()
        import hashlib
        self.assertIn(hashlib.sha256(anom_path.read_bytes()).hexdigest(), hashes)


if __name__ == "__main__":
    unittest.main()
