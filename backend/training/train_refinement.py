"""Warm-start refinement, combined with the matching dataset preparation script.

Only train is resampled. Validation/test retain the previous split and labels.
The serving checkpoints are never replaced by this experiment.
"""
import argparse
import hashlib
import json
import math
import random
import shutil
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path


def conservative_balance(splits, names):
    positives = [sample for sample in splits['train'] if sample[1]]
    negatives = [sample for sample in splits['train'] if not sample[1]]
    if not positives:
        raise ValueError('No positive training images')
    counts = Counter(label[0] for _, boxes, _ in positives for label in boxes)
    training = []
    for image, boxes, name in positives:
        repeats = min(3, max(math.ceil(90 / counts[label[0]]) for label in boxes))
        training.append((image, boxes, name))
        for index in range(1, repeats):
            training.append((image, boxes, f'{Path(name).stem}__refine_{index}.png'))
    random.Random(42).shuffle(negatives)
    kept_negatives = negatives[:2 * len(positives)]
    training.extend(kept_negatives)
    return {**splits, 'train': training}, {
        'method': 'train-only repetition capped at 3; up to two normal images per unique positive',
        'unique_positive_images': len(positives), 'original_negative_images': len(negatives),
        'kept_negative_images': len(kept_negatives), 'effective_train_images': len(training),
        'original_train_boxes': {names[index]: count for index, count in counts.items()},
        'validation_and_test_changed': False,
    }


def checkpoint_for_mode(sources, mode):
    if mode == 'anomalies':
        matches = list(sources.rglob('anomalies-candidate.pt'))
    elif mode == 'surface':
        matches = [p for p in sources.rglob('best.pt') if p.parent.name == 'surface']
    else:
        raise ValueError('Unknown refinement mode')
    if len(matches) != 1:
        raise ValueError(f'Expected one {mode} starting checkpoint, found {len(matches)}')
    return matches[0]


def evaluation_payload(result, names):
    return {'precision': float(result.box.mp), 'recall': float(result.box.mr),
            'map50': float(result.box.map50), 'map50_95': float(result.box.map),
            'class_map50_95': {name: float(result.box.maps[index]) for index, name in enumerate(names)},
            'class_recall': {names[int(index)]: float(value)
                             for index, value in zip(result.box.ap_class_index, result.box.r)},
            'speed_ms': {str(key): float(value) for key, value in result.speed.items()}}


def match_detections(predictions, truth, threshold):
    """Greedy confidence-ordered, same-class matching at IoU >= .5.

    Prediction rows: class, confidence, normalized xyxy. Truth: class, xyxy.
    """
    matched, tp, fp = set(), Counter(), Counter()
    for category, confidence, *box in sorted(predictions, key=lambda row: -row[1]):
        if confidence < threshold:
            continue
        best, best_iou = None, 0.0
        for index, (label, *target) in enumerate(truth):
            if index in matched or label != category:
                continue
            intersection = max(0, min(box[2], target[2]) - max(box[0], target[0])) * max(0, min(box[3], target[3]) - max(box[1], target[1]))
            union = max(0, box[2]-box[0])*max(0, box[3]-box[1]) + max(0, target[2]-target[0])*max(0, target[3]-target[1]) - intersection
            iou = intersection / union if union > 0 else 0
            if iou > best_iou:
                best, best_iou = index, iou
        if best is not None and best_iou >= .5:
            matched.add(best)
            tp[int(category)] += 1
        else:
            fp[int(category)] += 1
    fn = Counter(int(row[0]) for index, row in enumerate(truth) if index not in matched)
    return tp, fp, fn


def validation_error_audit(model, dataset, names, size, output, device=0):
    thresholds = (.1, .25, .5)
    totals = {str(t): {'tp': Counter(), 'fp': Counter(), 'fn': Counter(), 'normal_images': 0, 'normal_images_with_fp': 0, 'cases': []} for t in thresholds}
    images = sorted((dataset / 'images/val').glob('*.jpg'))
    # A directory source is streamed, avoiding keeping decoded images in RAM.
    results = model.predict(source=str(dataset / 'images/val'), stream=True, conf=.05, iou=.7,
                            imgsz=size, device=device, verbose=False, save=False)
    count = 0
    for result in results:
        count += 1
        stem = Path(result.path).stem
        truth = []
        for line in (dataset / 'labels/val' / f'{stem}.txt').read_text().splitlines():
            label, x, y, w, h = map(float, line.split())
            truth.append([int(label), x-w/2, y-h/2, x+w/2, y+h/2])
        boxes = result.boxes
        predictions = [[int(c), float(p), *map(float, xy)] for c, p, xy in
                       zip(boxes.cls.cpu().tolist(), boxes.conf.cpu().tolist(), boxes.xyxyn.cpu().tolist())]
        for threshold in thresholds:
            tp, fp, fn = match_detections(predictions, truth, threshold)
            entry = totals[str(threshold)]
            for key, values in [('tp', tp), ('fp', fp), ('fn', fn)]:
                entry[key].update(values)
            if not truth:
                entry['normal_images'] += 1
                entry['normal_images_with_fp'] += int(sum(fp.values()) > 0)
            if fp or fn:
                entry['cases'].append({'image': stem+'.jpg', 'false_positive': {names[k]: v for k,v in fp.items()},
                                       'missed': {names[k]: v for k,v in fn.items()}})
    if count != len(images):
        raise ValueError('Validation prediction count mismatch')
    report = {'split': 'val', 'iou': .5, 'images': count, 'thresholds': {},
              'note': 'Fixed-threshold object matching, distinct from auto-selected metric recall; no test threshold selection'}
    for threshold, entry in totals.items():
        classes = {}
        for index, name in enumerate(names):
            tp, fp, fn = (entry[key][index] for key in ['tp', 'fp', 'fn'])
            classes[name] = {'tp': tp, 'fp': fp, 'fn': fn, 'recall': tp/(tp+fn) if tp+fn else None,
                             'precision': tp/(tp+fp) if tp+fp else None}
        report['thresholds'][threshold] = {'classes': classes, 'normal_images': entry['normal_images'],
            'normal_images_with_fp': entry['normal_images_with_fp'], 'cases': entry['cases']}
    output.write_text(json.dumps(report, indent=2, allow_nan=False))


def validation_acceptance(candidate, baseline, targets):
    reasons = []
    if candidate['map50_95'] <= baseline['map50_95']:
        reasons.append('Validation mAP50-95 did not improve')
    for name in targets:
        if candidate['class_recall'].get(name, 0) < baseline['class_recall'].get(name, 0) - .03:
            reasons.append(f'{name}: validation recall fell by more than 3 percentage points')
        if candidate['class_map50_95'][name] < baseline['class_map50_95'][name] - .02:
            reasons.append(f'{name}: validation AP fell by more than 2 percentage points')
    return {'eligible_for_manual_review': not reasons, 'reasons': reasons, 'deployed': False}


def load_training_checkpoint(checkpoint, names):
    """Load a fresh, unfused module and fail before training on partial weights."""
    from ultralytics import YOLO
    from ultralytics.nn.tasks import DetectionModel
    from ultralytics.utils.torch_utils import intersect_dicts
    model = YOLO(str(checkpoint))
    if [model.names[index] for index in sorted(model.names)] != names:
        raise ValueError('Checkpoint class mapping does not match dataset')
    reference = DetectionModel(model.model.yaml, nc=len(names), verbose=False)
    target = reference.state_dict()
    compatible = intersect_dicts(model.model.state_dict(), target)
    if len(compatible) != len(target):
        raise ValueError(f'Incomplete training initialization: {len(compatible)}/{len(target)} compatible state items')
    print(f'Fresh training checkpoint: {len(compatible)}/{len(target)} compatible state items', flush=True)
    return model


class TrainingBudget:
    """Use callbacks instead of Ultralytics time mode, which overrides epochs."""
    def __init__(self, epochs, hours, clock=time.monotonic):
        self.epochs, self.seconds, self.clock = epochs, hours * 3600, clock
        self.started = None

    def start(self, trainer):
        self.started = self.clock()

    def batch_end(self, trainer):
        if self.started is not None and self.clock() - self.started >= self.seconds:
            trainer.stop = True

    def epoch_end(self, trainer):
        self.batch_end(trainer)
        if trainer.epoch + 1 >= self.epochs:
            trainer.stop = True


def refinement_main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', required=True, choices=['surface', 'anomalies'])
    parser.add_argument('--final-trial', action='store_true')
    parser.add_argument('--device', choices=['0', 'cpu'], default='0')
    args = parser.parse_args()
    # Pin the API used by the training and export steps, including in new images.
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'ultralytics==8.3.228'], check=True)
    import torch
    from ultralytics import YOLO
    if args.device != 'cpu' and not torch.cuda.is_available():
        raise RuntimeError('This training job requires the GPU enabled in Kaggle metadata')
    device = 'cpu' if args.device == 'cpu' else 0
    sources = Path('/kaggle/input')
    output = Path('/kaggle/working') / args.mode
    output.mkdir(parents=True, exist_ok=True)
    checkpoint = checkpoint_for_mode(sources, args.mode)
    if args.mode == 'anomalies':
        loco = next(sources.rglob('screw_bag/defects_config.json')).parent.parent
        mpdd = next(sources.rglob('MPDD'))
        original = prepare_anomalies(loco, mpdd)
        balanced, audit = rebalance_training(original, ANOMALY_NAMES) if args.final_trial else conservative_balance(original, ANOMALY_NAMES)
        data = write_dataset(output, balanced, ANOMALY_NAMES)
        (output / 'balance_audit.json').write_text(json.dumps(audit, indent=2))
        names, size, batch = ANOMALY_NAMES, 640 if args.final_trial else 768, 8
    else:
        data = prepare_dataset(next(sources.rglob('NEU-DET')), output)
        names, size, batch = list(CLASS_NAMES.values()), 320 if args.final_trial else 416, 24
    starting = YOLO(str(checkpoint))
    if [starting.names[index] for index in sorted(starting.names)] != names:
        raise ValueError('Starting checkpoint class mapping does not match the dataset')
    options = dict(epochs=30 if args.final_trial else 80, patience=8 if args.final_trial else 20,
                   time=None, optimizer='AdamW',
                   lr0=.00005 if args.final_trial else .0002, lrf=.1,
                   warmup_epochs=1 if args.final_trial else 3,
                   mosaic=0.0 if args.final_trial else .1, close_mosaic=0 if args.final_trial else 10,
                   scale=.05 if args.final_trial else .15, translate=.02 if args.final_trial else .03,
                   freeze=10 if args.final_trial else None, fliplr=0.0, flipud=0.0, hsv_h=0.0,
                   hsv_s=0.0 if args.final_trial or args.mode=='surface' else .1,
                   hsv_v=.05 if args.final_trial else .1)
    # Default warmup_bias_lr=.1 would dwarf this experiment's tiny fine-tune LR.
    options['warmup_bias_lr'] = options['lr0']
    hours = 1.0 if args.final_trial else 1.5
    experiment = {'mode': args.mode, 'starting_checkpoint_sha256': hashlib.sha256(checkpoint.read_bytes()).hexdigest(),
                  'epochs_max': options['epochs'], 'training_hours_max': hours, 'imgsz': size,
                  'final_trial': args.final_trial, 'training_options': options, 'device': args.device,
                  'selection_split': 'val', 'seed': 42, 'deployed': False,
                  'note': 'Warm-start experiment on existing data, not new independent defect samples'}
    (output / 'experiment.json').write_text(json.dumps(experiment, indent=2))
    print(json.dumps(experiment, indent=2), flush=True)
    # Export baseline errors first so they survive even if training later fails.
    if args.final_trial:
        validation_error_audit(starting, data.parent, names, size, output/'starting_errors_val.json', device=device)
    # predict() fuses Conv/BatchNorm in-place. Never train that inference object.
    del starting
    starting = load_training_checkpoint(checkpoint, names)
    budget = TrainingBudget(options['epochs'], hours)
    starting.add_callback('on_train_start', budget.start)
    starting.add_callback('on_train_batch_end', budget.batch_end)
    starting.add_callback('on_fit_epoch_end', budget.epoch_end)
    starting.train(data=str(data), imgsz=size, batch=batch, device=device,
                   project=str(output), name='run', exist_ok=True, seed=42, workers=2,
                   cache=False, plots=True, save_period=5 if args.final_trial else 10, **options)
    best = Path(starting.trainer.best)
    shutil.copyfile(best, output / 'best.pt')
    shutil.copyfile(best.parent.parent / 'results.csv', output / 'results.csv')
    candidate = YOLO(str(output / 'best.pt'))
    val = candidate.val(data=str(data), split='val', imgsz=size, device=device,
                        project=str(output), name='candidate_val', plots=True)
    previous = YOLO(str(checkpoint)).val(data=str(data), split='val', device=device,
                       imgsz=640 if args.mode == 'anomalies' else 320,
                       project=str(output), name='starting_val', plots=True)
    comparison = {'candidate': evaluation_payload(val, names), 'baseline': evaluation_payload(previous, names),
                  'baseline_description': 'Previous improved anomalies checkpoint' if args.mode == 'anomalies' else 'Serving surface baseline',
                  'selection_split': 'val', 'deployed': False,
                  'candidate_improves_validation_map50_95': bool(float(val.box.map) > float(previous.box.map))}
    (output / 'validation_comparison.json').write_text(json.dumps(comparison, indent=2, allow_nan=False))
    if args.final_trial:
        targets = ['structural_damage','connector_damage'] if args.mode == 'anomalies' else ['surface_crack','surface_scratch']
        decision = validation_acceptance(comparison['candidate'], comparison['baseline'], targets)
        (output/'validation_decision.json').write_text(json.dumps(decision, indent=2))
        validation_error_audit(candidate, data.parent, names, size, output/'candidate_errors_val.json', device=device)
    test = candidate.val(data=str(data), split='test', imgsz=size, device=device,
                         project=str(output), name='test', plots=True)
    metrics = evaluation_payload(test, names)
    (output / 'metrics.json').write_text(json.dumps(metrics, indent=2, allow_nan=False))
    print(json.dumps(metrics, indent=2, allow_nan=False), flush=True)


if __name__ == '__main__':
    refinement_main()
