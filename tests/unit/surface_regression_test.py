"""Offline tests for the surface comparison. No model or dataset downloads."""
import unittest
import numpy as np

from backend.training.audit_surface_regression import NAMES, fuse, report, score_rows, select_policy


class SurfaceAuditTests(unittest.TestCase):
    def test_fusion_requires_same_label_and_one_partner(self):
        a = np.array([[0, 0, 10, 10, .8, 4], [0, 1, 10, 10, .4, 4]])
        b = np.array([[1, 0, 10, 10, .8, 4], [0, 0, 10, 10, .6, 3]])
        outputs = fuse(a, b)
        self.assertEqual(outputs.shape, (3, 6))
        np.testing.assert_allclose(outputs[:, 4], [.8, .3, .2])
        self.assertAlmostEqual(outputs[0, 0], .5)
        self.assertEqual(fuse(a[:0], b[:0]).shape, (0, 6))

    def test_localization_background_duplicate_and_counts(self):
        gt = np.array([[0, 0, 10, 10, 4]])
        pred = np.array([[0, 0, 10, 10, .8, 4], [0, 0, 10, 10, .7, 4],
                         [0, 0, 3, 10, .6, 4], [0, 0, 10, 10, .5, 3]])
        rows = {'steel': (gt, pred), '3cad_empty': (gt[:0], np.array([[0, 0, 10, 10, .95, 4]]))}
        stats = report(score_rows(rows))
        self.assertEqual(stats['all']['scale']['counts_at_025'],
                         dict(hit=1, duplicate=1, localization=1, background=1))
        self.assertEqual(stats['neu']['pitting']['counts_at_025'], {'wrong_class': 1})
        self.assertIsNone(stats['3cad']['scale']['ap50'])
        self.assertLess(stats['all']['scale']['ap50'], stats['neu']['scale']['ap50'])

    def test_validation_guard_checks_each_supported_source(self):
        results = {m: {d: {n: dict(ap50=.5, boxes=20) for n in NAMES}
                       for d in ['all', 'neu', '3cad']} for m in ['pair', 's2', 'agreement']}
        results['pair']['all']['scale']['ap50'] = .6
        results['pair']['all']['scratch']['ap50'] = .6
        results['pair']['3cad']['scratch']['ap50'] = .46
        self.assertEqual(select_policy(results)['scale'], 'pair')
        self.assertEqual(select_policy(results)['scratch'], 's2')


if __name__ == '__main__':
    unittest.main()
