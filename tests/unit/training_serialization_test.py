"""Regression for a completed Kaggle training job failing during JSON export."""
import json
import ast
import types
import unittest
import numpy as np
from backend.training.train_surface import validation_improves as surface
from backend.training.train_assembly import validation_improves as anomalies
from backend.training.recover_evaluation import validation_improves as recovery
from backend.training.launch_recovery import build_script
from backend.training.launch_refinement import build_script as build_refinement
from backend.training.train_refinement import conservative_balance, checkpoint_for_mode, evaluation_payload, match_detections, validation_acceptance, TrainingBudget, load_training_checkpoint
from pathlib import Path
from tempfile import TemporaryDirectory


class SerializationTests(unittest.TestCase):
    def test_real_checkpoint_reload_is_unfused_after_prediction(self):
        checkpoint = Path('backend/data/weights/surface/best.pt')
        if not checkpoint.is_file():
            self.skipTest('Local trained checkpoint unavailable')
        try:
            from ultralytics import YOLO
        except ImportError:
            self.skipTest('Ultralytics unavailable')
        audit = YOLO(str(checkpoint))
        names = [audit.names[i] for i in sorted(audit.names)]
        original_count = len(audit.model.state_dict())
        audit.predict(np.zeros((320, 320, 3), dtype=np.uint8), device='cpu', imgsz=320, verbose=False)
        # Kaggle's 8.3.228 fuses during predict. Newer versions may preserve
        # the training module, so explicitly reproduce fusion in that case.
        if len(audit.model.state_dict()) == original_count:
            audit.fuse()
        self.assertLess(len(audit.model.state_dict()), original_count)
        fresh = load_training_checkpoint(checkpoint, names)
        self.assertEqual(len(fresh.model.state_dict()), original_count)
        self.assertIsNone(fresh.predictor)
        with TemporaryDirectory() as folder:
            fused = Path(folder) / 'fused.pt'
            audit.save(str(fused))
            with self.assertRaisesRegex(ValueError, 'Incomplete training initialization'):
                load_training_checkpoint(fused, names)

    def test_training_budget_preserves_existing_stop_and_limits_epoch_and_time(self):
        now = [0.0]
        budget = TrainingBudget(30, 1, clock=lambda: now[0])
        trainer = types.SimpleNamespace(epoch=0, stop=False)
        budget.start(trainer)
        now[0] = 3599
        budget.batch_end(trainer)
        self.assertFalse(trainer.stop)
        now[0] = 3600
        budget.batch_end(trainer)
        self.assertTrue(trainer.stop)
        now[0] = 0
        trainer.stop = False
        trainer.epoch = 29
        budget.epoch_end(trainer)
        self.assertTrue(trainer.stop)
        trainer.epoch = 0
        budget.batch_end(trainer)
        self.assertTrue(trainer.stop)

    def test_error_audit_counts_duplicates_wrong_class_and_normal_false_positive(self):
        truth = [[0, .1, .1, .5, .5], [1, .6, .6, .9, .9]]
        predictions = [[0, .9, .1, .1, .5, .5], [0, .8, .1, .1, .5, .5],
                       [0, .7, .6, .6, .9, .9], [1, .2, .6, .6, .9, .9]]
        tp, fp, fn = match_detections(predictions, truth, .25)
        self.assertEqual(dict(tp), {0: 1})
        self.assertEqual(dict(fp), {0: 2})
        self.assertEqual(dict(fn), {1: 1})
        tp, fp, fn = match_detections(predictions, [], .25)
        self.assertFalse(tp)
        self.assertFalse(fn)
        self.assertEqual(sum(fp.values()), 3)
        self.assertEqual(sum(match_detections(predictions, truth, .1)[0].values()), 2)

    def test_final_gate_rejects_aggregate_gain_with_target_recall_loss(self):
        old = {'map50_95': .25, 'class_recall': {'damage': .4}, 'class_map50_95': {'damage': .2}}
        new = {'map50_95': .27, 'class_recall': {'damage': .3}, 'class_map50_95': {'damage': .21}}
        decision = validation_acceptance(new, old, ['damage'])
        self.assertFalse(decision['eligible_for_manual_review'])
        self.assertFalse(decision['deployed'])
        new['class_recall']['damage'] = .41
        self.assertTrue(validation_acceptance(new, old, ['damage'])['eligible_for_manual_review'])

    def test_refinement_resampling_cannot_change_holdout_data(self):
        positives = [(Path(f'positive_{i}.png'), [(i % 2, .5, .5, .1, .1)], f'positive_{i}.png') for i in range(4)]
        negatives = [(Path(f'normal_{i}.png'), [], f'normal_{i}.png') for i in range(12)]
        original = {'train': positives + negatives, 'val': [positives[0]], 'test': [negatives[0]]}
        balanced, audit = conservative_balance(original, ['structure', 'electrical'])
        self.assertIs(balanced['val'], original['val'])
        self.assertIs(balanced['test'], original['test'])
        self.assertEqual(len(original['train']), 16)
        self.assertEqual(audit['kept_negative_images'], 8)
        self.assertEqual(len({name for _, _, name in balanced['train']}), len(balanced['train']))
        self.assertEqual(len(balanced['train']), 20)

    def test_refinement_refuses_ambiguous_starting_checkpoint(self):
        with TemporaryDirectory() as temporary:
            sources = Path(temporary)
            with self.assertRaises(ValueError):
                checkpoint_for_mode(sources, 'anomalies')
            first = sources / 'anomalies-candidate.pt'
            first.touch()
            self.assertEqual(checkpoint_for_mode(sources, 'anomalies'), first)
            (sources / 'duplicate').mkdir()
            (sources / 'duplicate/anomalies-candidate.pt').touch()
            with self.assertRaises(ValueError):
                checkpoint_for_mode(sources, 'anomalies')

    def test_refinement_metrics_export_numpy_scalars(self):
        result = types.SimpleNamespace(box=types.SimpleNamespace(mp=np.float32(.5), mr=np.float64(.4),
            map50=np.float32(.3), map=np.float32(.2), maps=np.array([.2]),
            ap_class_index=np.array([0]), r=np.array([.4])), speed={'inference': np.float32(8)})
        exported = json.loads(json.dumps(evaluation_payload(result, ['damage']), allow_nan=False))
        self.assertEqual(exported['class_recall'], {'damage': .4})

    def test_standalone_recovery_selects_mode_before_calling_main_once(self):
        for build in (build_script, build_refinement):
          for mode in ('surface', 'anomalies'):
            with self.subTest(builder=build.__module__, mode=mode):
                source = build(mode)
                tree = ast.parse(source)
                entries = [node for node in tree.body if isinstance(node, ast.If)]
                self.assertEqual(len(entries), 1)
                calls = []
                argv = types.SimpleNamespace(argv=['recovery.py'])
                run = lambda: calls.append(list(argv.argv))
                namespace = {'__name__': '__main__', 'sys': argv, 'main': run, 'refinement_main': run}
                exec(compile(ast.Module(body=entries, type_ignores=[]), '<entry>', 'exec'), namespace)
                self.assertEqual(calls, [['recovery.py', '--mode', mode]])

    def test_numpy_validation_decision_is_a_native_json_boolean(self):
        for compare in (surface,anomalies,recovery):
            for first,second,expected in [(np.float32(.42),np.float64(.43),False),(np.float32(.5),np.float64(.4),True),(np.float64(.4),np.float64(.4),False)]:
                with self.subTest(compare=compare.__module__,expected=expected):
                    result=compare(first,second)
                    self.assertIs(type(result),bool)
                    self.assertIs(json.loads(json.dumps({'improved':result}))['improved'],expected)


if __name__=='__main__':unittest.main()
