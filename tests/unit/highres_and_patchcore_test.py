"""Unit tests for the steel high-res WBF pipeline and PatchCore anomaly scorer."""

import ast
import hashlib
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

from backend.training import launch_patchcore, launch_surface_steel_highres
from backend.training.train_patchcore import (
    anomaly_maps_from_dists,
    best_f1_threshold,
    combine_masks,
    compute_average_precision,
    compute_roc_auc,
    find_mask_for_image,
    greedy_coreset_indices,
    patchcore_reweight,
    render_heatmap_overlay,
    score_patches_against_bank,
)
from backend.training.train_surface_steel_highres import (
    compute_ap50,
    deduplicate_train_split,
    wbf_fuse_boxes,
)


class SteelHighResAndPatchCoreTests(unittest.TestCase):
    def test_wbf_fuses_same_class_and_separates_different_classes(self):
        m1 = np.array([[10, 10, 50, 50, 0.8, 0], [0, 0, 10, 10, 0.6, 2]], dtype=np.float32)
        m2 = np.array([[12, 10, 52, 50, 0.6, 0], [10, 10, 50, 50, 0.9, 1]], dtype=np.float32)
        fused = wbf_fuse_boxes([m1, m2], weights=[1.0, 1.0], iou_thr=0.55)
        self.assertEqual(len(fused), 3)
        cls0 = fused[fused[:, 5] == 0][0]
        self.assertAlmostEqual(float(cls0[4]), 0.7, places=4)
        self.assertTrue(10.0 < float(cls0[0]) < 12.0)
        self.assertEqual(len(wbf_fuse_boxes([np.zeros((0, 6)), np.zeros((0, 6))])), 0)

    def test_compute_ap50_perfect_and_fp(self):
        gt = {'a.jpg': np.array([[0, 0, 20, 20, 0]], dtype=np.float32)}
        perfect = {'a.jpg': np.array([[0, 0, 20, 20, 0.9, 0]], dtype=np.float32)}
        res = compute_ap50(gt, perfect, 6)
        self.assertAlmostEqual(res['per_class']['surface_crack']['ap50'], 1.0)
        self.assertIsNone(res['per_class']['surface_patch']['ap50'])

        fp_first = {'a.jpg': np.array([[50, 50, 70, 70, 0.95, 0], [0, 0, 20, 20, 0.5, 0]], dtype=np.float32)}
        res_fp = compute_ap50(gt, fp_first, 6)
        self.assertAlmostEqual(res_fp['per_class']['surface_crack']['ap50'], 0.5)

    def test_deduplicate_train_split_removes_byte_identical_patches_105(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for sub in ('images/train', 'labels/train'):
                (root / sub).mkdir(parents=True)
            body = b'same-image-bytes'
            (root / 'images/train/patches_101.jpg').write_bytes(body)
            (root / 'images/train/patches_105.jpg').write_bytes(body)
            (root / 'labels/train/patches_101.txt').write_text('2 0.5 0.5 0.2 0.2\n')
            (root / 'labels/train/patches_105.txt').write_text('2 0.5 0.5 0.2 0.2\n')
            dropped = deduplicate_train_split(root)
            self.assertEqual(dropped, ['patches_105.jpg'])
            self.assertTrue((root / 'images/train/patches_101.jpg').is_file())
            self.assertFalse((root / 'images/train/patches_105.jpg').is_file())
            self.assertFalse((root / 'labels/train/patches_105.txt').is_file())

    def test_roc_auc_ap_and_f1(self):
        y = np.array([0, 0, 1, 1])
        self.assertAlmostEqual(compute_roc_auc(y, np.array([0.1, 0.2, 0.8, 0.9])), 1.0)
        self.assertAlmostEqual(compute_roc_auc(y, np.array([0.9, 0.8, 0.2, 0.1])), 0.0)
        self.assertAlmostEqual(compute_roc_auc(y, np.array([0.5, 0.5, 0.5, 0.5])), 0.5)
        self.assertIsNone(compute_roc_auc(np.array([0, 0]), np.array([0.1, 0.2])))
        self.assertAlmostEqual(compute_average_precision(y, np.array([0.1, 0.2, 0.8, 0.9])), 1.0)
        f1, thr = best_f1_threshold(y, np.array([0.1, 0.2, 0.8, 0.9]))
        self.assertAlmostEqual(f1, 1.0)
        self.assertAlmostEqual(thr, 0.8)

    def test_coreset_scoring_and_overlay(self):
        import torch
        rng = np.random.default_rng(7)
        proj = rng.standard_normal((120, 16), dtype=np.float32)
        sel = greedy_coreset_indices(proj, 20, seed=42, device='cpu')
        self.assertEqual(len(sel), 20)
        self.assertEqual(len(set(sel.tolist())), 20)

        bank = rng.standard_normal((30, 8), dtype=np.float32)
        queries = rng.standard_normal((2, 16, 8), dtype=np.float32)
        dists = score_patches_against_bank(queries, bank, k=5, device='cpu', chunk=7)
        ref = torch.cdist(torch.from_numpy(queries.reshape(-1, 8)), torch.from_numpy(bank))
        ref_top5, _ = torch.topk(ref, k=5, dim=1, largest=False)
        np.testing.assert_allclose(dists.reshape(-1, 5), ref_top5.numpy(), rtol=1e-4, atol=1e-4)

        scores, maps = anomaly_maps_from_dists(dists, (4, 4), img_size=64)
        self.assertEqual(scores.shape, (2,))
        self.assertEqual(maps.shape, (2, 64, 64))
        self.assertAlmostEqual(float(scores[0]), patchcore_reweight(dists[0]), places=5)

        with tempfile.TemporaryDirectory() as tmp:
            img_path = Path(tmp) / 'sample.png'
            out_path = Path(tmp) / 'overlay.jpg'
            Image.new('RGB', (64, 64), (128, 128, 128)).save(img_path)
            render_heatmap_overlay(img_path, maps[0], float(scores[0]) * 0.5, out_path)
            self.assertTrue(out_path.is_file() and out_path.stat().st_size > 200)

    def test_mask_discovery_handles_mvtec_and_loco_layouts(self):
        with tempfile.TemporaryDirectory() as tmp:
            gt = Path(tmp) / 'ground_truth'
            (gt / 'scratch').mkdir(parents=True)
            (gt / 'structural_anomalies' / '001').mkdir(parents=True)
            m1 = np.zeros((32, 32), dtype=np.uint8)
            m1[4:10, 4:10] = 255
            Image.fromarray(m1).save(gt / 'scratch' / '000_mask.png')
            m2 = np.zeros((32, 32), dtype=np.uint8)
            m2[20:26, 20:26] = 255
            Image.fromarray(m1).save(gt / 'structural_anomalies' / '001' / '000.png')
            Image.fromarray(m2).save(gt / 'structural_anomalies' / '001' / '001.png')

            s1 = find_mask_for_image(gt, 'scratch', Path('000.png'))
            self.assertTrue(s1 is not None and s1.name == '000_mask.png')
            self.assertEqual(int(combine_masks(s1, 32).sum()), 36)

            s2 = find_mask_for_image(gt, 'structural_anomalies', Path('001.png'))
            self.assertIsInstance(s2, list)
            self.assertEqual(int(combine_masks(s2, 32).sum()), 72)

    def test_generated_kaggle_scripts_have_single_main_guard(self):
        for builder, script_name in (
            (launch_surface_steel_highres.build, 'train_steel_highres.py'),
            (launch_patchcore.build, 'train_patchcore.py'),
        ):
            folder = builder()
            code = (folder / script_name).read_text()
            tree = ast.parse(code)
            mains = [
                n for n in tree.body
                if isinstance(n, ast.If)
                and isinstance(n.test, ast.Compare)
                and isinstance(n.test.left, ast.Name)
                and n.test.left.id == '__name__'
            ]
            self.assertEqual(len(mains), 1, f'{script_name} must have exactly one __main__ guard')
            self.assertGreater(len(hashlib.sha256(code.encode()).hexdigest()), 0)


if __name__ == '__main__':
    unittest.main()
