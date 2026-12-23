"""Offline S1/S2 error audit. No training, network calls or changes to serving weights.

Use Ultralytics 8.3.228 as in S2. Capture once with --capture, then rerun
without the flag for cached analysis. The supplemental data.yaml must point
to the original GC10 + 3CAD surface splits, with their unchanged filenames.
"""
import argparse
import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np
from ultralytics.utils.metrics import compute_ap

ROOT = Path(__file__).resolve().parents[1] / 'data/training'
NAMES = ('crack', 'inclusion', 'patch', 'pitting', 'scale', 'scratch')
SIZES = {'s1': 416, 's2': 768}
SOURCES = ('neu', 'gc10', '3cad')


def source(key):
    return '3cad' if key.startswith('3cad_') else 'gc10' if key.startswith('gc10_det_') else 'neu'


def lighting_check(folder):
    """Paired brightness perturbation on the 36 validation images with scale."""
    import cv2
    import yaml
    from ultralytics import YOLO
    from ultralytics.models.yolo.detect.val import DetectionValidator

    root = ROOT / 'surface/dataset'
    files = sorted((root / 'images/val').glob('rolled-in_scale_*.jpg'))
    if len(files) != 36:
        raise ValueError('Unexpected scale validation set')
    train = np.array([cv2.imread(str(p), 0).mean() for p in (root / 'images/train').glob('rolled-in_scale_*.jpg')])
    ratio = float(np.median(train[train < 100]) / np.median(train))
    image_list = folder / 'scale_val.txt'
    image_list.write_text(''.join(str(f) + '\n' for f in files))
    config = yaml.safe_load((root / 'data.yaml').read_text())
    config['val'] = str(image_list.resolve())
    data = folder / 'scale_val.yaml'
    data.write_text(yaml.safe_dump(config))

    class Lighting(DetectionValidator):
        def preprocess(self, batch):
            batch = super().preprocess(batch)
            for i, (_, (x, y)) in enumerate(batch['ratio_pad']):
                if (x, y) != (16, 16):
                    raise ValueError('Unexpected NEU letterbox')
                batch['img'][i, :, y:-y, x:-x] *= factor
            return batch

    results = {}
    for k, size in SIZES.items():
        model = YOLO(ROOT / f'expanded-training/exp1222-{k}/results/surface/best.pt')
        results[k] = {}
        for factor in (1., ratio):
            result = model.val(validator=Lighting, data=str(data), split='val', device='cpu', imgsz=size,
                               batch=8, workers=0, plots=False, verbose=False, project=str(folder),
                               name='lighting', exist_ok=True)
            results[k][str(factor)] = float(result.box.ap50[0])
    (folder / 'lighting.json').write_text(json.dumps(results, indent=2))


def capture(path, data, model_id, split):
    from ultralytics import YOLO
    from ultralytics.models.yolo.detect.val import DetectionValidator
    import torch

    rows = {}

    class Recorder(DetectionValidator):
        def update_metrics(self, preds, batch):
            for i, pred in enumerate(preds):
                b = self._prepare_batch(i, batch)
                rows[Path(b['im_file']).stem] = {
                    'ori_shape': b['ori_shape'], 'ratio_pad': b['ratio_pad'],
                    'truth': torch.cat([b['bboxes'], b['cls'][:, None]], dim=1).tolist(),
                    'pred': torch.cat([pred['bboxes'], pred['conf'][:, None], pred['cls'][:, None]], dim=1).tolist(),
                }
            super().update_metrics(preds, batch)

    checkpoint = ROOT / f'expanded-training/exp1222-{model_id}/results/surface/best.pt'
    result = YOLO(checkpoint).val(validator=Recorder, data=str(data), split=split, device='cpu',
                                  imgsz=SIZES[model_id], batch=8, workers=0, plots=False, verbose=False,
                                  project=str(path.parent), name='local', exist_ok=True)
    path.write_text(json.dumps(dict(images=rows, ap=result.box.ap50.tolist(),
                                    sha=hashlib.sha256(checkpoint.read_bytes()).hexdigest())))


def load(folder, model_id, split, record=False, original_only=False):
    rows = {}
    expected = json.loads((ROOT / f'expanded-training/exp1222-{model_id}/results/surface/metrics.json').read_text())
    for prefix, data in [('', ROOT / 'surface/dataset/data.yaml'), ('supp_', folder / 'surface/data.yaml')]:
        if prefix and original_only:
            break
        path = folder / f'{prefix}{model_id}_{split}.json'
        if record and not path.exists():
            capture(path, data, model_id, split)
        saved = json.loads(path.read_text())
        if saved['sha'] != expected['selected_checkpoint_sha256']:
            raise ValueError(f'Unexpected checkpoint in {path}')
        for key, row in saved['images'].items():
            if key in rows:
                raise ValueError(f'Duplicate image {key}')
            gt = np.asarray(row['truth'], dtype=float).reshape(-1, 5)
            pred = np.asarray(row['pred'], dtype=float).reshape(-1, 6)
            # Older square NEU cache used the validator's half-stride padding.
            (gy, gx), (px, py) = row.get('ratio_pad', ((SIZES[model_id]/200,)*2, (16, 16)))
            for boxes in (gt, pred):
                boxes[:, :4] = (boxes[:, :4] - [px, py, px, py]) / [gx, gy, gx, gy]
            rows[key] = gt, pred
    counts = Counter(source(k) for k in rows)
    wanted = (216, 43, 394) if split == 'val' else (360, 43, 546)
    if counts != dict(zip(SOURCES, wanted[:1] if original_only else wanted)):
        raise ValueError(f'Unexpected population: {counts}')
    return rows


def overlap(a, b):
    wh = np.minimum(a[:, None, 2:4], b[:, 2:4]) - np.maximum(a[:, None, :2], b[:, :2])
    inter = np.maximum(wh, 0).prod(2)
    area_a = (a[:, 2:4] - a[:, :2]).prod(1)
    area_b = (b[:, 2:4] - b[:, :2]).prod(1)
    return inter / np.maximum(area_a[:, None] + area_b - inter, 1e-9)


def fuse(a, b):
    """Fixed two-model experiment. Each box has at most one same-class partner."""
    iou = overlap(a, b)
    left, right = np.where((iou >= .5) & (a[:, None, 5] == b[:, 5]))
    used_a, used_b, pairs = set(), set(), []
    for idx in np.argsort(-iou[left, right]):
        i, j = left[idx], right[idx]
        if i in used_a or j in used_b:
            continue
        used_a.add(i)
        used_b.add(j)
        x, y = a[i], b[j]
        score = x[4] + y[4]
        pairs.append([*((x[:4]*x[4] + y[:4]*y[4]) / score), score / 2, x[5]])
    for boxes, used in ((a, used_a), (b, used_b)):
        pairs.extend([*x[:4], x[4]/2, x[5]] for i, x in enumerate(boxes) if i not in used)
    return np.asarray(sorted(pairs, key=lambda x: -x[4])[:300], dtype=float).reshape(-1, 6)


def agreement(a, b):
    """Rank S2 boxes using supporting S1 detections. Do not add new boxes."""
    pred = b.copy()
    same = a[:, None, 5] == b[:, 5]
    evidence = ((overlap(a, b) >= .5) * same * a[:, None, 4]).max(axis=0, initial=0.)
    pred[:, 4] *= .5 + .5 * evidence
    return pred[np.argsort(-pred[:, 4])]


def score_rows(rows):
    """Keep image-level matches so AP can be recomputed for any source mix."""
    output = {}
    for key, (gt, pred) in rows.items():
        iou = overlap(gt, pred)
        correct = (gt[:, None, 4] == pred[:, 5])
        match = np.zeros(len(pred), dtype=bool)
        # Mirror BaseValidator.match_predictions in 8.3.228 at IoU .50.
        idx = np.argwhere((iou >= .50) & correct)
        if len(idx):
            idx = idx[iou[idx[:, 0], idx[:, 1]].argsort()[::-1]]
            idx = idx[np.unique(idx[:, 1], return_index=True)[1]]
            idx = idx[np.unique(idx[:, 0], return_index=True)[1]]
            match[idx[:, 1]] = True
        same = (iou * correct).max(axis=0, initial=0)
        any_box = iou.max(axis=0, initial=0)
        # Fixed operating point for error counts only. AP uses every prediction.
        errors = np.select([match, same >= .5, any_box >= .5, same >= .1, any_box >= .1],
                           ['hit', 'duplicate', 'wrong_class', 'localization', 'mixed'], default='background')
        output[key] = (gt[:, 4], pred[:, 5], pred[:, 4], match, errors)
    return output


def ap(n, conf, match):
    if not n:
        return None
    if not len(match):
        return 0.
    hits = match[np.argsort(-conf)].cumsum()
    return float(compute_ap(hits / n, hits / np.arange(1, len(hits)+1))[0])


def report(scored):
    result = {}
    for domain in ('all', 'supplemental', *SOURCES):
        subset = [r for k, r in scored.items() if domain in ('all', source(k))
                  or (domain == 'supplemental' and source(k) != 'neu')]
        if not subset:
            continue
        truth, cls, conf, match, errors = [np.concatenate(col) for col in zip(*subset)]
        metrics = {}
        for i, name in enumerate(NAMES):
            n = int((truth == i).sum())
            mask = cls == i
            counts = Counter(errors[mask & (conf >= .25)].tolist())
            metrics[name] = dict(boxes=n, ap50=ap(n, conf[mask], match[mask]),
                                 counts_at_025=dict(counts), missed_at_025=n-counts['hit'])
        result[domain] = metrics
    return result


def select_policy(validation):
    """Lock a class rule on validation only. No source ID is needed at inference."""
    selected = {}
    for name in NAMES:
        supported = [src for src in SOURCES if src in validation['s2']
                     and validation['s2'][src][name]['boxes'] >= 10]
        selected[name] = 's2'
        best = validation['s2']['all'][name]['ap50']
        for option in ('pair', 'agreement'):
            score = validation[option]['all'][name]['ap50']
            if score - validation['s2']['all'][name]['ap50'] < .01 or score <= best:
                continue
            if all(validation[option][src][name]['ap50'] >= validation['s2'][src][name]['ap50'] - .02
                   for src in supported):
                best = score
                selected[name] = option
    return selected


def apply_policy(models, policy):
    output = {}
    for key, (gt, _) in models['s2'].items():
        pieces = []
        for i, label in enumerate(NAMES):
            boxes = models[policy[label]][key][1]
            pieces.append(boxes[boxes[:, 5] == i])
        pred = np.concatenate(pieces)
        output[key] = gt, pred[np.argsort(-pred[:, 4])[:300]]
    return output


def intervals(scored, rounds):
    """Paired image bootstrap within source. Does not model new product families."""
    rng = np.random.default_rng(42)
    keys = sorted(scored['s1'])
    groups = [np.array([i for i, k in enumerate(keys) if source(k) == src]) for src in SOURCES]
    draws = np.concatenate([rng.choice(g, (rounds, len(g))) for g in groups if len(g)], axis=1)
    # Each image keeps all its detections and labels together across models.
    counts = np.array([np.bincount(draw, minlength=len(keys)) for draw in draws])
    estimates = {}
    for i, name in enumerate(NAMES):
        scores = {}
        for model, rows in scored.items():
            targets = []
            dets = []
            for j, k in enumerate(keys):
                gt, cls, conf, match, _ = rows[k]
                targets.append((gt == i).sum())
                idx = np.flatnonzero(cls == i)
                dets.extend((j, conf[t], match[t]) for t in idx)
            if not dets:
                scores[model] = np.zeros(rounds)
                continue
            ids, confidence, matched = map(np.asarray, zip(*dets))
            order = np.argsort(-confidence)
            ids, matched = ids[order], matched[order]
            samples = []
            for weights, n in zip(counts, counts @ np.array(targets)):
                hits = np.repeat(matched, weights[ids]).cumsum()
                samples.append(compute_ap(hits / n, hits / np.arange(1, len(hits)+1))[0]
                               if n and len(hits) else 0.)
            scores[model] = np.array(samples)
        estimates[name] = {f'{a}_minus_{b}': np.percentile(scores[a]-scores[b], [2.5, 97.5]).tolist()
                           for a, b in [('s2', 's1'), ('pair', 's2'), ('policy', 's2')]}
    return estimates


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--folder', type=Path, default=ROOT/'surface-audit')
    parser.add_argument('--capture', action='store_true')
    parser.add_argument('--original-only', action='store_true')
    parser.add_argument('--lighting', action='store_true', help='Run only the NEU validation lighting check')
    parser.add_argument('--bootstrap', type=int, default=0, help='Paired test image resamples')
    args = parser.parse_args()
    args.folder.mkdir(exist_ok=True, parents=True)
    if args.capture or args.lighting:
        # This setup only computes metrics. A minimal CPU environment may not have plotting packages.
        from importlib.util import find_spec
        if find_spec('matplotlib') is None:
            from ultralytics.data import utils
            utils.check_font = lambda *args, **kwargs: None
    if args.lighting:
        return lighting_check(args.folder)
    summary = {}
    for split in ('val', 'test'):
        models = {k: load(args.folder, k, split, args.capture, args.original_only) for k in SIZES}
        merged, ranked = {}, {}
        if models['s1'].keys() != models['s2'].keys():
            raise ValueError('Image sets do not match')
        for name, (gt, a) in models['s1'].items():
            truth, b = models['s2'][name]
            if gt.shape != truth.shape or not np.allclose(gt, truth, atol=.005):
                raise ValueError(f'Different labels or padding for {name}')
            merged[name] = gt, fuse(a, b)
            ranked[name] = truth, agreement(a, b)
        models['pair'] = merged
        models['agreement'] = ranked
        summary[split] = {}
        scored = {name: score_rows(rows) for name, rows in models.items()}
        for name, scores in scored.items():
            stats = report(scores)
            summary[split][name] = stats
            print(split, name, [round(v['ap50']*100, 2) for v in stats['all'].values()])
        if split == 'val':
            summary['policy_from_val'] = select_policy(summary['val'])
        scored['policy'] = score_rows(apply_policy(models, summary['policy_from_val']))
        summary[split]['policy'] = report(scored['policy'])
        if split == 'test' and args.bootstrap > 0:
            summary['test_delta_95pct'] = intervals(scored, args.bootstrap)
            summary['bootstrap_rounds'] = args.bootstrap
    dest = 'neu_comparison.json' if args.original_only else 'comparison.json'
    (args.folder/dest).write_text(json.dumps(summary, indent=2, allow_nan=False))


if __name__ == '__main__':
    main()
