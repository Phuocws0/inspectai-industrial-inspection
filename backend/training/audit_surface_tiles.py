"""CPU-only pilot of overlapping inference tiles on the 3CAD validation set.

The pilot includes every pitting validation image and a deterministic sample
of scratch and good images. It compares whole-frame and overlapping-tile
inference using identical images and prediction parameters. No test selection.
"""
import argparse
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

from backend.training.audit_surface_regression import ROOT, overlap, report, score_rows, load


def windows(length, size, overlap_pixels):
    if length <= size:
        return [0]
    starts = list(range(0, length - size + 1, size - overlap_pixels))
    if starts[-1] != length - size:
        starts.append(length - size)
    return starts


def nms(rows, threshold=.5):
    if not len(rows):
        return np.empty((0, 6))
    order = np.argsort(-rows[:, 4])
    keep = []
    while len(order):
        first = order[0]
        keep.append(first)
        if len(keep) == 300:
            break
        rest = order[1:]
        if not len(rest):
            break
        common = rows[rest, 5] == rows[first, 5]
        iou = overlap(rows[first:first+1], rows[rest])[0]
        order = rest[~(common & (iou >= threshold))]
    return rows[keep]


def predictions(model, images):
    results = model.predict(images, imgsz=768, conf=.001, iou=.7, max_det=300,
                            device='cpu', verbose=False)
    return [r.boxes.data.cpu().numpy().astype(float) for r in results]


def choose(images):
    groups = {'pitting': [], 'scratch': [], 'normal': []}
    for name, (gt, _) in images.items():
        if not name.startswith('3cad_'):
            continue
        if 3 in gt[:, 4]:
            group = 'pitting'
        elif 5 in gt[:, 4]:
            group = 'scratch'
        else:
            group = 'normal'
        groups[group].append(name)

    def stable(names):
        return sorted(names, key=lambda name: hashlib.sha256(('tile-pilot/42/' + name).encode()).hexdigest())

    selected = {group: stable(names) if group == 'pitting' else stable(names)[:32]
                for group, names in groups.items()}
    return selected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--full-validation', action='store_true')
    parser.add_argument('--folder', type=Path, default=ROOT/'surface-audit')
    args = parser.parse_args()
    folder = args.folder
    import torch
    torch.set_num_threads(4)
    dataset = load(folder, 's2', 'val')
    groups = choose(dataset)
    keys = sorted(k for k in dataset if k.startswith('3cad_')) if args.full_validation else sorted(sum(groups.values(), []))
    checkpoint = ROOT/'expanded-training/exp1222-s2/results/surface/best.pt'
    metadata = {'checkpoint_sha256': hashlib.sha256(checkpoint.read_bytes()).hexdigest(),
                'tile_size': 640, 'tile_overlap': 160, 'imgsz': 768, 'confidence': .001, 'iou': .7}
    cache_file = folder / 'tile_validation_predictions.json'
    if cache_file.exists():
        saved = json.loads(cache_file.read_text())
        if saved.get('metadata') != metadata:
            raise ValueError('Cached predictions use different checkpoint or tile settings')
        cache = saved['predictions']
    else:
        cache = {}
    model = YOLO(checkpoint) if any(k not in cache for k in keys) else None
    for i, name in enumerate(keys):
        if name in cache:
            continue
        frame = cv2.imread(str(folder/'surface/images/val'/f'{name}.jpg'))
        if frame is None:
            raise ValueError(f'Image unreadable: {name}')
        h, w = frame.shape[:2]
        whole = predictions(model, [frame])[0]
        tile_rects = [(x, y, min(w, x+640), min(h, y+640))
                      for y in windows(h, 640, 160) for x in windows(w, 640, 160)]
        tiles = [frame[y:y2, x:x2] for x, y, x2, y2 in tile_rects]
        detections = []
        for tile, (x, y, _, _), rows in zip(tiles, tile_rects, predictions(model, tiles)):
            rows[:, :4] += [x, y, x, y]
            detections.append(rows)
        tiled = nms(np.concatenate(detections))
        combined = nms(np.concatenate((whole, tiled)))
        cache[name] = {'whole': whole.tolist(), 'tiled': tiled.tolist(),
                       'combined': combined.tolist(),
                       'num_tiles': len(tiles)}
        if (i + 1) % 10 == 0 or i + 1 == len(keys):
            temp = cache_file.with_suffix('.tmp')
            temp.write_text(json.dumps({'metadata': metadata, 'predictions': cache}))
            temp.replace(cache_file)
            print(f'{i+1}/{len(keys)} validation images', flush=True)
    summary = {'population': 'all_3cad_validation' if args.full_validation else 'stratified_3cad_validation_pilot',
               'selected': {k: v for k, v in groups.items()}, 'images': len(keys),
               'total_tiles': sum(cache[k]['num_tiles'] for k in keys), 'metrics': {}}
    for method in ('whole', 'tiled', 'combined'):
        rows = {k: (dataset[k][0], np.array(cache[k][method]).reshape(-1, 6)) for k in keys}
        value = report(score_rows(rows))['3cad']
        summary['metrics'][method] = value
        print(method, {key: {'ap50': row['ap50'], 'boxes': row['boxes']}
                       for key, row in value.items() if row['boxes']}, flush=True)
    dest = folder/('tile_full_validation.json' if args.full_validation else 'tile_validation_pilot.json')
    dest.write_text(json.dumps(summary, indent=2, allow_nan=False))


if __name__ == '__main__':
    main()
