"""Regression checks for real inspection input validation and template rules."""

import base64
import unittest
from pathlib import Path

from fastapi import HTTPException

from backend.fastapi_yolo.trained_vision import (
    InspectionTemplate,
    TrainedRequest,
    WEIGHTS,
    decode_image,
    image_quality,
    evaluate_template,
    trained_predict,
    samples,
)


def component(name, x, y):
    return {"className": name, "confidence": 0.9, "bbox": {"x": x, "y": y, "width": 0.1, "height": 0.1}}


class TrainedInspectionTests(unittest.TestCase):
    def test_quality_flags_blur_dark_glare_and_small_image(self):
        import numpy as np
        import cv2
        flat = np.full((320, 320, 3), 120, dtype=np.uint8)
        self.assertIn('possible_blur', image_quality(flat)['warnings'])
        self.assertIn('too_dark', image_quality(np.zeros_like(flat))['warnings'])
        self.assertIn('possible_glare', image_quality(np.full_like(flat,255))['warnings'])
        self.assertIn('low_resolution',image_quality(flat[:100,:100])['warnings'])
        textured = np.random.default_rng(42).integers(50,210,(320,320,3),dtype=np.uint8)
        self.assertNotIn('possible_blur',image_quality(textured)['warnings'])
        self.assertIn('possible_blur',image_quality(cv2.GaussianBlur(flat,(21,21),0))['warnings'])

    def test_reference_layout_flags_displaced_part_without_count_error(self):
        template = InspectionTemplate.model_validate({
            "name": "Two bolts", "rules": [{"component": "bolt", "count": 2}],
            "reference_positions": [
                {"component": "bolt", "region": {"x": .05, "y": .05, "width": .20, "height": .20}},
                {"component": "bolt", "region": {"x": .65, "y": .05, "width": .20, "height": .20}},
            ],
        })
        correct = [component("bolt", .1, .1), component("bolt", .7, .1)]
        checks, findings = evaluate_template(correct, template)
        self.assertFalse(findings)
        self.assertEqual(len(checks), 3)
        self.assertTrue(all(check['passed'] for check in checks))
        checks, findings = evaluate_template([correct[0], component("bolt", .4, .6)], template)
        self.assertEqual([item['className'] for item in findings], ['incorrect_assembly'])
        self.assertTrue(checks[0]['passed'])
        _, findings = evaluate_template([correct[0]], template)
        self.assertEqual([item['className'] for item in findings], ['missing_component'])

    def test_overlapping_reference_regions_require_distinct_parts(self):
        template = InspectionTemplate.model_validate({
            "name": "Two bolts", "rules": [{"component": "bolt", "count": 2}],
            "reference_positions": [
                {"component": "bolt", "region": {"x": .05, "y": .05, "width": .30, "height": .30}},
                {"component": "bolt", "region": {"x": .15, "y": .05, "width": .30, "height": .30}},
            ],
        })
        _, findings = evaluate_template([component("bolt", .2, .1), component("bolt", .7, .7)], template)
        self.assertEqual([item['className'] for item in findings], ['incorrect_assembly'])

    def test_demo_reference_positions_match_annotated_counts(self):
        for sample in samples('assembly')['samples']:
            if 'referencePositions' not in sample:
                continue
            template = InspectionTemplate.model_validate({
                'name': sample['name'], 'rules': [{'component': category, 'count': count}
                                                  for category, count in sample['referenceCounts'].items()],
                'reference_positions': sample['referencePositions'],
            })
            self.assertEqual(len(template.reference_positions), sum(sample['referenceCounts'].values()))

    def test_template_missing_extra_position_and_wrong_component(self):
        template = InspectionTemplate.model_validate({
            "name": "Fixture",
            "rules": [
                {"component": "bolt", "count": 2, "region": {"x": 0, "y": 0, "width": 0.5, "height": 1}},
                {"component": "large_nut", "count": 1},
            ],
            "reject_unlisted": True,
        })
        items = [component("bolt", 0.1, 0.1), component("bolt", 0.7, 0.1), component("large_nut", 0.2, 0.2), component("large_nut", 0.3, 0.2), component("wood_screw", 0.1, 0.4)]
        checks, findings = evaluate_template(items, template)
        self.assertEqual([check["observed"] for check in checks], [1, 2])
        self.assertEqual({item["className"] for item in findings}, {"missing_component", "extra_component", "wrong_component"})
        self.assertTrue(all(item["confidence"] is None for item in findings))

    def test_invalid_image_is_rejected(self):
        with self.assertRaises(HTTPException) as caught:
            decode_image("not-an-image")
        self.assertEqual(caught.exception.status_code, 422)

    def test_assembly_requires_template(self):
        with self.assertRaises(HTTPException) as caught:
            trained_predict(TrainedRequest(mode="assembly", image_uri="not-an-image"))
        self.assertEqual(caught.exception.status_code, 422)

    def test_real_surface_checkpoint_if_installed(self):
        source = Path("backend/data/training/surface/dataset/images/test/scratches_241.jpg")
        if not source.is_file() or not (WEIGHTS / "surface" / "best.pt").is_file():
            self.skipTest("Real local checkpoint and test image required")
        uri = "data:image/jpeg;base64," + base64.b64encode(source.read_bytes()).decode()
        result = trained_predict(TrainedRequest(mode="surface", image_uri=uri, confidence_threshold=0.35))
        expected = "InspectAI-YOLO11/surface_steel_wbf3" if (WEIGHTS / "surface_steel_highres" / "yolo11s_512_best.pt").is_file() else "InspectAI-YOLO11/surface"
        self.assertEqual(result["modelVersion"], expected)
        self.assertTrue(any(finding["className"] == "surface_scratch" for finding in result["findings"]))
        self.assertTrue(all(finding["source"] == "trained_model" for finding in result["findings"]))


if __name__ == "__main__":
    unittest.main()
