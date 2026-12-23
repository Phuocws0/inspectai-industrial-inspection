"""Kaggle-side training and evaluation for the complete expanded InspectAI data."""

import argparse
import hashlib
import json
import math
import shutil
import subprocess
import sys
import time
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

import yaml


SOURCE_ROOT = Path('/kaggle/input')
OUTPUT_ROOT = Path('/kaggle/working')
ANOMALY_NAMES = ['missing_component', 'extra_component', 'wrong_component', 'incorrect_assembly',
                 'structural_damage', 'connector_damage', 'surface_contamination']
SURFACE_NAMES = ['surface_crack', 'surface_inclusion', 'surface_patch', 'surface_pitting',
                 'rolled_in_scale', 'surface_scratch']
FASTENER_NAMES = ['long_lag_screw', 'lag_screw', 'wood_screw', 'short_wood_screw', 'shiny_screw',
                  'black_screw', 'nut_type_7', 'bolt', 'large_nut', 'nut_type_10', 'nut_type_11',
                  'machine_screw', 'short_machine_screw']


def yaml_names(path):
    values = yaml.safe_load(path.read_text())['names']
    if isinstance(values, list):
        return values
    return [values[key] for key in sorted(values, key=lambda item: int(item))]


def image_paths(root, split):
    return sorted(path for path in (root / 'images' / split).rglob('*')
                  if path.is_file() and path.suffix.lower() in {'.jpg', '.jpeg', '.png', '.webp'})


def membership_hashes(root):
    lookup = {}
    base_membership = root.parent / 'split_membership.json'
    if base_membership.is_file():
        rows = json.loads(base_membership.read_text())
        if isinstance(rows, dict):
            for split, values in rows.items():
                for row in values:
                    lookup[(split, Path(row['name']).stem)] = row['sha256']
    own = root / 'membership.json'
    if own.is_file():
        rows = json.loads(own.read_text())
        for row in rows:
            lookup[(row['split'], Path(row['image']).stem)] = row['original_sha256']
    parent = root.parent / 'expansion_membership.json'
    if parent.is_file():
        for row in json.loads(parent.read_text()):
            if row['mode'] == root.name:
                lookup[(row['split'], Path(row['image']).stem)] = row['original_sha256']
    return lookup


def is_expansion_root(root):
    return (root / 'membership.json').is_file() or (root.parent / 'expansion_membership.json').is_file()


def discover_expansions(names, expected_count, mode):
    found = set()
    for metadata in SOURCE_ROOT.rglob('data.yaml'):
        root = metadata.parent
        if not is_expansion_root(root):
            continue
        if yaml_names(metadata) != names:
            continue
        if not all((root / 'images' / split).is_dir() and (root / 'labels' / split).is_dir()
                   for split in ('train', 'val', 'test')):
            raise ValueError(f'{mode}: incomplete expansion directories at {root}')
        found.add(root.resolve())
    roots = sorted(found)
    if len(roots) != expected_count:
        raise ValueError(f'{mode}: expected {expected_count} expanded sources, found {len(roots)}: '
                         f'{[str(root) for root in roots]}')
    print(f'{mode}: found all {len(roots)} expanded sources', flush=True)
    for root in roots:
        print(f'  {root}', flush=True)
    return roots


def validate_group_splits(roots):
    groups = {}
    for root in roots:
        rows = []
        own = root / 'membership.json'
        parent = root.parent / 'expansion_membership.json'
        if own.is_file():
            rows.extend(json.loads(own.read_text()))
        elif parent.is_file():
            rows.extend(row for row in json.loads(parent.read_text()) if row['mode'] == root.name)
        for row in rows:
            source = row.get('source', root.name)
            group = row.get('group')
            if group is None:
                continue
            key = (source, group)
            previous = groups.setdefault(key, row['split'])
            if previous != row['split']:
                raise ValueError(f'Group split conflict for {key}: {previous} vs {row["split"]}')
    print(f'group-split audit passed for {len(groups)} source groups', flush=True)


def box_signature(label):
    records = []
    if label.is_file():
        for line in label.read_text().splitlines():
            if not line.strip():
                continue
            values = [float(value) for value in line.split()]
            if len(values) != 5 or values[0] != int(values[0]):
                raise ValueError(f'Invalid label row in {label}')
            category, x, y, width, height = values
            if not (0 <= category < 64 and 0 <= x <= 1 and 0 <= y <= 1 and
                    0 < width <= 1 and 0 < height <= 1 and
                    x - width / 2 >= -1e-6 and x + width / 2 <= 1 + 1e-6 and
                    y - height / 2 >= -1e-6 and y + height / 2 <= 1 + 1e-6):
                raise ValueError(f'Out-of-bounds label row in {label}')
            records.append((int(category), *(round(value, 5) for value in values[1:])))
    return tuple(sorted(records))


def build_merged_dataset(base_yaml, supplements, output, names, mode):
    base = base_yaml.parent.resolve()
    roots = [base, *[root.resolve() for root in supplements]]
    for root in roots:
        if yaml_names(root / 'data.yaml') != names:
            raise ValueError(f'{mode}: class order mismatch at {root}')
    hashes = {}
    split_records = {split: [] for split in ('train', 'val', 'test')}
    original_records = {split: [] for split in ('train', 'val', 'test')}
    supplemental_records = {split: [] for split in ('train', 'val', 'test')}
    source_stats = {}
    duplicates = []
    for source_index, root in enumerate(roots):
        source_originals = membership_hashes(root)
        root_stats = {}
        for split in ('train', 'val', 'test'):
            rows = []
            boxes = Counter()
            for image in image_paths(root, split):
                label = root / 'labels' / split / image.relative_to(root / 'images' / split).with_suffix('.txt')
                if not label.is_file():
                    raise ValueError(f'Missing label file {label}')
                signature = box_signature(label)
                if signature and max(item[0] for item in signature) >= len(names):
                    raise ValueError(f'Class id outside mapping in {label}')
                image_hash = hashlib.sha256(image.read_bytes()).hexdigest()
                raw_hash = source_originals.get((split, image.stem))
                keys = {image_hash}
                if raw_hash:
                    keys.add(raw_hash)
                previous_rows = [hashes[key] for key in keys if key in hashes]
                previous = {row['path']: row for row in previous_rows}
                record = {'path': str(image.resolve()), 'split': split, 'label': signature,
                          'source': str(root), 'hashes': sorted(keys)}
                if previous:
                    if len(previous) != 1:
                        raise ValueError(f'{mode}: duplicate hashes resolve to different records at {image}')
                    old = next(iter(previous.values()))
                    if old['split'] != split:
                        raise ValueError(f'{mode}: duplicate crosses splits: {old["path"]} and {image}')
                    known_neu_duplicate = (mode == 'surface' and source_index == 0 and split == 'train'
                                           and {Path(old['path']).stem, image.stem} == {'patches_101', 'patches_105'})
                    if old['label'] != signature and not known_neu_duplicate:
                        raise ValueError(f'{mode}: duplicate image has conflicting labels: {old["path"]} and {image}')
                    duplicates.append({'split': split, 'kept': old['path'], 'dropped': str(image),
                                       'annotation_conflict': old['label'] != signature})
                    for key in keys:
                        hashes[key] = old
                    continue
                for key in keys:
                    hashes[key] = record
                boxes.update(item[0] for item in signature)
                rows.append(record)
            target = split_records[split]
            target.extend(rows)
            (original_records if source_index == 0 else supplemental_records)[split].extend(rows)
            root_stats[split] = {'images': len(rows), 'boxes': {names[index]: count for index, count in sorted(boxes.items())}}
        source_stats[str(root)] = root_stats

    if any(not split_records[split] for split in ('train', 'val', 'test')):
        raise ValueError(f'{mode}: at least one merged split is empty')
    train_boxes = Counter()
    for row in split_records['train']:
        train_boxes.update(item[0] for item in row['label'])
    rare_classes = {'extra_component', 'wrong_component'} if mode == 'anomalies' else set()
    multipliers = {}
    for index, name in enumerate(names):
        if name not in rare_classes or train_boxes[index] == 0:
            continue
        multipliers[index] = min(4, max(1, math.ceil(200 / train_boxes[index])))
    train_paths = []
    for row in split_records['train']:
        repeat = max([multipliers.get(item[0], 1) for item in row['label']] or [1])
        train_paths.extend([row['path']] * repeat)
    output.mkdir(parents=True, exist_ok=True)

    def write_list(name, rows, repeated=False):
        paths = []
        for row in rows:
            if repeated and row['split'] == 'train':
                count = max([multipliers.get(item[0], 1) for item in row['label']] or [1])
                paths.extend([row['path']] * count)
            else:
                paths.append(row['path'])
        target = output / f'{name}.txt'
        target.write_text('\n'.join(paths) + '\n')
        return str(target.resolve())

    lists = {name: {} for name in ('combined', 'original_holdout', 'supplemental_holdout')}
    lists['combined']['train'] = write_list('train_images', split_records['train'], repeated=True)
    lists['original_holdout']['train'] = write_list('original_train_images', original_records['train'])
    lists['supplemental_holdout']['train'] = write_list('supplemental_train_images', supplemental_records['train'])
    for split in ('val', 'test'):
        lists['combined'][split] = write_list(f'{split}_images', split_records[split])
        lists['original_holdout'][split] = write_list(f'original_{split}_images', original_records[split])
        lists['supplemental_holdout'][split] = write_list(f'supplemental_{split}_images', supplemental_records[split])
    mapping = {'names': {index: name for index, name in enumerate(names)}}
    for key in lists:
        (output / f'{key}.yaml').write_text(yaml.safe_dump({**mapping, **lists[key]}, sort_keys=False))
    def annotation_support(records):
        return {split: {name: sum(item[0] == index for row in records[split] for item in row['label'])
                        for index, name in enumerate(names)} for split in ('train', 'val', 'test')}

    support = annotation_support(split_records)
    original_support = annotation_support(original_records)
    supplemental_support = annotation_support(supplemental_records)
    missing_validation = [name for name in names if support['val'][name] == 0]
    if missing_validation:
        raise ValueError(f'{mode}: validation has no ground-truth boxes for {missing_validation}')
    missing_test = [name for name in names if support['test'][name] == 0]
    if missing_test:
        raise ValueError(f'{mode}: combined test has no ground-truth boxes for {missing_test}')
    audit = {'mode': mode, 'source_roots': [str(root) for root in roots], 'source_counts': source_stats,
             'deduplicated_same_split_images': duplicates, 'split_images': {split: len(rows)
                  for split, rows in split_records.items()}, 'annotation_support': support,
             'original_annotation_support': original_support,
             'supplemental_annotation_support': supplemental_support,
             'train_sampling': {names[index]: repeat for index, repeat in multipliers.items()},
             'train_list_rows_after_rare_class_repeat': len(train_paths),
             'holdouts_unchanged': True}
    (output / 'data_audit.json').write_text(json.dumps(audit, indent=2))
    print(json.dumps({'mode': mode, 'split_images': audit['split_images'], 'support': support,
                      'deduplicated': len(duplicates), 'train_repeat': audit['train_sampling']}, indent=2), flush=True)
    return output / 'combined.yaml', output / 'original_holdout.yaml', output / 'supplemental_holdout.yaml', audit


def checkpoint_names(model):
    if isinstance(model.names, dict):
        return [model.names[index] for index in sorted(model.names)]
    return list(model.names)


def find_checkpoint(names, source_hint):
    from ultralytics import YOLO
    candidates = sorted(SOURCE_ROOT.rglob('best.pt'))
    hinted = [path for path in candidates if source_hint in str(path).lower()]
    if hinted:
        candidates = hinted
    valid = []
    hashes = set()
    for path in candidates:
        try:
            model = YOLO(str(path))
            if checkpoint_names(model) != names:
                continue
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            if digest not in hashes:
                hashes.add(digest)
                valid.append(path)
        except Exception as error:
            print(f'Skipping unusable checkpoint {path.name}: {type(error).__name__}', flush=True)
    if len(valid) != 1:
        raise ValueError(f'Expected one checkpoint matching {source_hint!r} and {names}, got {valid}')
    print(f'{source_hint} checkpoint: {valid[0]}', flush=True)
    return valid[0]


def metric_payload(result, names, support):
    box = result.box
    ap50 = {int(index): float(score) for index, score in zip(box.ap_class_index, box.ap50)}
    ap95 = {int(index): float(score) for index, score in zip(box.ap_class_index, box.ap)}
    precision = {int(index): float(score) for index, score in zip(box.ap_class_index, box.p)}
    recall = {int(index): float(score) for index, score in zip(box.ap_class_index, box.r)}
    classes = {}
    for index, name in enumerate(names):
        count = int(support.get(name, 0))
        classes[name] = {'support_boxes': count,
                         'ap50': ap50.get(index, 0.0) if count else None,
                         'ap50_95': ap95.get(index, 0.0) if count else None,
                         'precision': precision.get(index, 0.0) if count else None,
                         'recall': recall.get(index, 0.0) if count else None}
    active = [row['ap50'] for row in classes.values() if row['ap50'] is not None]
    covered = len(active) == len(names)
    return {'precision': float(box.mp), 'recall': float(box.mr), 'map50': float(box.map50),
            'map50_95': float(box.map), 'per_class': classes,
            'all_labels_have_test_support': covered,
            'all_classes_ap50_at_least_85': covered and all(score >= .85 for score in active),
            'min_supported_class_ap50': min(active) if active else None,
            'speed_ms': {str(key): float(value) for key, value in result.speed.items()}}


def evaluate(model_path, data_yaml, split, names, support, output, run_name, device='0', imgsz=640):
    from ultralytics import YOLO
    model = YOLO(str(model_path))
    result = model.val(data=str(data_yaml), split=split, imgsz=imgsz, batch=8, device=device,
                       project=str(output), name=run_name, exist_ok=True, plots=False, verbose=False)
    payload = metric_payload(result, names, support[split])
    return payload


def candidate_score(metrics):
    values = [row['ap50'] for row in metrics['per_class'].values() if row['ap50'] is not None]
    below = sum(value < .85 for value in values)
    return (-below, min(values) if values else 0.0,
            sum(values) / len(values) if values else 0.0, metrics['map50_95'])


def train_mode(mode, start, data, original, supplemental, names, audit, output, epochs, batch, imgsz, hours):
    from ultralytics import YOLO
    folder = output / mode
    folder.mkdir(parents=True, exist_ok=True)
    support = audit['annotation_support']
    baseline = evaluate(start, data, 'val', names, audit['annotation_support'], folder, 'starting_val', imgsz=imgsz)
    model = YOLO(str(start))  # Fresh unfused checkpoint for training.
    from ultralytics.nn.tasks import DetectionModel
    from ultralytics.utils.torch_utils import intersect_dicts
    target = DetectionModel(model.model.yaml, nc=len(names), verbose=False).state_dict()
    if len(intersect_dicts(model.model.state_dict(), target)) != len(target):
        raise ValueError('Starting checkpoint cannot initialize the complete detection model')
    options = {'epochs': epochs, 'patience': 25, 'time': None, 'optimizer': 'AdamW',
               'lr0': .0008, 'lrf': .05, 'warmup_epochs': 2, 'warmup_bias_lr': .0008,
               'weight_decay': .0005, 'mosaic': .15, 'close_mosaic': min(10, epochs // 4),
               'scale': .12, 'translate': .025, 'fliplr': 0.0, 'flipud': 0.0,
               'degrees': 0.0, 'shear': 0.0, 'hsv_h': 0.0, 'hsv_s': .08, 'hsv_v': .08}
    experiment = {'mode': mode, 'start_checkpoint': str(start),
                  'start_sha256': hashlib.sha256(start.read_bytes()).hexdigest(),
                  'epochs_max': epochs, 'training_hours_max': hours, 'imgsz': imgsz, 'batch': batch,
                  'selection_metric': 'maximize count of classes AP50 >= 0.85, then minimum class AP50, mean AP50, mAP50-95 on combined validation',
                  'test_used_for_selection': False, 'training_options': options}
    (folder / 'experiment.json').write_text(json.dumps(experiment, indent=2))
    started = time.monotonic()
    best_score = None
    best_per_class = folder / 'best_per_class.pt'

    def track_epoch(trainer):
        nonlocal best_score
        if trainer.last.is_file():
            metrics = metric_payload(trainer.validator.metrics, names, support['val'])
            score = candidate_score(metrics)
            if best_score is None or score > best_score:
                best_score = score
                shutil.copyfile(trainer.last, best_per_class)
                (folder / 'best_per_class_val.json').write_text(json.dumps(metrics, indent=2))
                print(f'Per-class best at epoch {trainer.epoch + 1}: {score}', flush=True)
        if time.monotonic() - started >= hours * 3600:
            trainer.stop = True

    model.add_callback('on_model_save', track_epoch)
    model.train(data=str(data), imgsz=imgsz, batch=batch, device=0, project=str(folder), name='run',
                exist_ok=True, seed=42, workers=4, cache=False, plots=False, save_period=20, **options)
    run = folder / 'run'
    weights = run / 'weights'
    checkpoints = [weights / 'best.pt', weights / 'last.pt', best_per_class]
    seen = set()
    choices = []
    for checkpoint in checkpoints:
        if not checkpoint.is_file():
            continue
        digest = hashlib.sha256(checkpoint.read_bytes()).hexdigest()
        if digest in seen:
            continue
        seen.add(digest)
        metrics = evaluate(checkpoint, data, 'val', names, audit['annotation_support'], folder,
                           f'checkpoint_val_{checkpoint.stem}', imgsz=imgsz)
        choices.append({'path': str(checkpoint), 'sha256': digest, 'metrics': metrics,
                        'selection_score': candidate_score(metrics)})
        print(json.dumps({'mode': mode, 'candidate': checkpoint.stem,
                          'min_class_ap50': metrics['min_supported_class_ap50'],
                          'map50': metrics['map50'],
                          'classes_at_85': sum((row['ap50'] or 0) >= .85 for row in metrics['per_class'].values())},
                         indent=2), flush=True)
    if not choices:
        raise ValueError(f'{mode}: no trained checkpoint found')
    selected = max(choices, key=lambda choice: choice['selection_score'])
    selected_path = Path(selected['path'])
    final_weights = folder / 'best.pt'
    shutil.copyfile(selected_path, final_weights)
    selected_val = selected['metrics']
    test_metrics = {}
    supports = {'combined': audit['annotation_support'], 'original': audit['original_annotation_support'],
                'supplemental': audit['supplemental_annotation_support']}
    for label, yaml_path in [('combined', data), ('original', original), ('supplemental', supplemental)]:
        test_metrics[label] = evaluate(final_weights, yaml_path, 'test', names, supports[label],
                                       folder, f'test_{label}', imgsz=imgsz)
    result = {'experiment': experiment, 'starting_validation': baseline,
              'selected_validation': selected_val,
              'candidate_validation_scores': [{k: v for k, v in item.items() if k != 'path'}
                                              | {'checkpoint': Path(item['path']).name} for item in choices],
              'test': test_metrics, 'selected_checkpoint_sha256': hashlib.sha256(final_weights.read_bytes()).hexdigest(),
              'selection_split': 'val', 'test_used_for_selection': False,
              'goal_reached_on_combined_test': test_metrics['combined']['all_classes_ap50_at_least_85'],
              'deployed': False}
    (folder / 'metrics.json').write_text(json.dumps(result, indent=2, allow_nan=False))
    shutil.copyfile(run / 'results.csv', folder / 'results.csv')
    shutil.rmtree(run, ignore_errors=True)
    best_per_class.unlink(missing_ok=True)
    for name in ('starting_val', *(f'checkpoint_val_{Path(item["path"]).stem}' for item in choices),
                 'test_combined', 'test_original', 'test_supplemental'):
        shutil.rmtree(folder / name, ignore_errors=True)
    print(f'{mode} selected checkpoint AP50 goal on combined test: '
          f'{result["goal_reached_on_combined_test"]}', flush=True)
    return result


def expanded_main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=['anomalies', 'surface', 'components'], required=True)
    parser.add_argument('--epochs', type=int, default=80)
    parser.add_argument('--hours', type=float, default=5)
    parser.add_argument('--checkpoint-hint', default=None)
    args = parser.parse_args()
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'ultralytics==8.3.228'], check=True)
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError('Expanded training requires the Kaggle GPU')
    mode = args.mode
    output = OUTPUT_ROOT / mode
    output.mkdir(parents=True, exist_ok=True)
    base = OUTPUT_ROOT / f'base_{mode}'
    if mode == 'anomalies':
        names = ANOMALY_NAMES
        roots = discover_expansions(names, 6, mode)
        loco = next(SOURCE_ROOT.rglob('screw_bag/defects_config.json')).parent.parent
        mpdd = next(path for path in SOURCE_ROOT.rglob('MPDD') if path.is_dir())
        base_yaml = write_dataset(base, prepare_anomalies(loco, mpdd), names)
        hint = 'inspectai-anomalies-final-20261222-corrected'
        size, batch = 640, 8
        expected = {'train': 9077, 'val': 2623, 'test': 2424}
    elif mode == 'surface':
        names = SURFACE_NAMES
        roots = discover_expansions(names, 2, mode)
        base_yaml = prepare_dataset(next(SOURCE_ROOT.rglob('NEU-DET')), base)
        hint = 'inspectai-surface-yolo11-20261221'
        size, batch = 416, 24
        expected = {'train': 2538, 'val': 653, 'test': 949}
    else:
        names = FASTENER_NAMES
        screw_metadata = next(SOURCE_ROOT.rglob('mvtec_screws_train.json')).parent
        base_yaml = write_dataset(base, prepare_fasteners(screw_metadata), names)
        checkpoint = find_checkpoint(names, args.checkpoint_hint or 'inspectai-assembly-yolo11-20261221')
        raw = json.loads((base / 'dataset_manifest.json').read_text())
        support = {split: raw[split]['boxes'] for split in ('train', 'val', 'test')}
        result = evaluate(checkpoint, base_yaml, 'test', names, support, output, 'test')
        (output / 'metrics.json').write_text(json.dumps(result, indent=2, allow_nan=False))
        shutil.rmtree(base, ignore_errors=True)
        print(json.dumps(result, indent=2), flush=True)
        return
    validate_group_splits(roots)
    data, original, supplemental, audit = build_merged_dataset(base_yaml, roots, output / 'dataset', names, mode)
    if audit['split_images'] != expected:
        raise ValueError(f'Merged counts differ from approved manifests: {audit["split_images"]} vs {expected}')
    checkpoint = find_checkpoint(names, args.checkpoint_hint or hint)
    result = train_mode(mode, checkpoint, data, original, supplemental, names, audit,
                        OUTPUT_ROOT, args.epochs, batch, size, args.hours)
    # Evaluate the original component detector when its data is mounted with surface.
    component_metrics = None
    if mode == 'surface':
        screw_metadata = next(SOURCE_ROOT.rglob('mvtec_screws_train.json'), None)
        if screw_metadata is not None:
            component_base = OUTPUT_ROOT / 'base_components'
            component_yaml = write_dataset(component_base, prepare_fasteners(screw_metadata.parent), FASTENER_NAMES)
            component_checkpoint = find_checkpoint(FASTENER_NAMES, 'inspectai-assembly-yolo11-20261221')
            raw = json.loads((component_base / 'dataset_manifest.json').read_text())
            support = {split: raw[split]['boxes'] for split in ('train', 'val', 'test')}
            component_metrics = evaluate(component_checkpoint, component_yaml, 'test', FASTENER_NAMES,
                                         support, OUTPUT_ROOT / 'components', 'test')
            component_metrics['checkpoint_sha256'] = hashlib.sha256(component_checkpoint.read_bytes()).hexdigest()
            (OUTPUT_ROOT / 'components' / 'metrics.json').write_text(json.dumps(component_metrics, indent=2))
            shutil.rmtree(component_base, ignore_errors=True)
    bundle = OUTPUT_ROOT / 'results_bundle.zip'
    with zipfile.ZipFile(bundle, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
        for relative in ('best.pt', 'metrics.json', 'results.csv', 'dataset/data_audit.json'):
            archive.write(output / relative, arcname=f'{mode}/{relative}')
        if component_metrics is not None:
            archive.write(OUTPUT_ROOT / 'components' / 'metrics.json', arcname='components/metrics.json')
    shutil.rmtree(base, ignore_errors=True)
    shutil.rmtree(output / 'dataset', ignore_errors=True)
    print(json.dumps({'mode': mode, 'test': result['test'], 'bundle_bytes': bundle.stat().st_size},
                     indent=2, allow_nan=False), flush=True)
