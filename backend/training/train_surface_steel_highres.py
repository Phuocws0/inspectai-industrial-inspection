"""High-resolution YOLO11s/m GPU benchmark on pure NEU-DET steel defects.

Evaluates the verified YOLO11n@320 baseline, trains YOLO11s@512 and YOLO11m@512
on the exact same split (with the known train-only duplicate patches_105 removed),
evaluates Weighted Boxes Fusion (WBF) strictly on validation before choosing, and
reports final test metrics without using test for selection.
"""

import csv
import hashlib
import json
import math
import shutil
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import numpy as np


STEEL_START_SHA256 = '05306edcde36d5455787e2e85e1d795454eea501258688e92f00b780499fbe51'
NEU_NAMES = [
    'surface_crack',
    'surface_inclusion',
    'surface_patch',
    'surface_pitting',
    'rolled_in_scale',
    'surface_scratch',
]


def _box_iou_matrix(a, b):
    if len(a) == 0 or len(b) == 0:
        return np.zeros((len(a), len(b)), dtype=np.float32)
    ax1, ay1, ax2, ay2 = a[:, 0:1], a[:, 1:2], a[:, 2:3], a[:, 3:4]
    bx1, by1, bx2, by2 = b[:, 0:1].T, b[:, 1:2].T, b[:, 2:3].T, b[:, 3:4].T
    ix1, iy1 = np.maximum(ax1, bx1), np.maximum(ay1, by1)
    ix2, iy2 = np.minimum(ax2, bx2), np.minimum(ay2, by2)
    inter = np.maximum(0.0, ix2 - ix1) * np.maximum(0.0, iy2 - iy1)
    area_a = np.maximum(0.0, ax2 - ax1) * np.maximum(0.0, ay2 - ay1)
    area_b = np.maximum(0.0, bx2 - bx1) * np.maximum(0.0, by2 - by1)
    return inter / np.maximum(area_a + area_b - inter, 1e-9)


def wbf_fuse_boxes(model_boxes, weights=None, iou_thr=0.55):
    """Class-aware Weighted Boxes Fusion across N models for a single image.

    model_boxes: list of arrays with shape (K, 6) = [x1, y1, x2, y2, conf, cls].
    """
    n_models = len(model_boxes)
    if n_models == 0:
        return np.zeros((0, 6), dtype=np.float32)
    if weights is None:
        weights = [1.0] * n_models
    w_sum = float(sum(weights))
    if w_sum <= 0:
        raise ValueError('WBF weights must sum to > 0')

    all_classes = set()
    for arr in model_boxes:
        if len(arr):
            all_classes.update(int(c) for c in arr[:, 5])

    fused = []
    for cls_id in sorted(all_classes):
        candidates = []
        for m_idx, arr in enumerate(model_boxes):
            if len(arr) == 0:
                continue
            cls_rows = arr[arr[:, 5].astype(int) == cls_id]
            for row in cls_rows:
                candidates.append((float(row[4]), m_idx, row[:4].astype(np.float64)))
        candidates.sort(key=lambda item: item[0], reverse=True)

        clusters = []
        cluster_boxes = []
        for conf, m_idx, box in candidates:
            best_idx = -1
            best_iou = iou_thr
            if cluster_boxes:
                ious = _box_iou_matrix(box[None, :], np.array(cluster_boxes, dtype=np.float64))[0]
                arg = int(np.argmax(ious))
                if ious[arg] >= best_iou:
                    best_iou = float(ious[arg])
                    best_idx = arg
            weighted_conf = conf * weights[m_idx]
            if best_idx < 0:
                clusters.append([(weighted_conf, m_idx, box)])
                cluster_boxes.append(box.copy())
            else:
                clusters[best_idx].append((weighted_conf, m_idx, box))
                ws = np.array([c[0] for c in clusters[best_idx]], dtype=np.float64)
                bs = np.array([c[2] for c in clusters[best_idx]], dtype=np.float64)
                cluster_boxes[best_idx] = (ws[:, None] * bs).sum(axis=0) / max(ws.sum(), 1e-9)

        for members, avg_box in zip(clusters, cluster_boxes):
            score = sum(c[0] for c in members) / w_sum
            score = min(1.0, float(score))
            fused.append([float(avg_box[0]), float(avg_box[1]), float(avg_box[2]), float(avg_box[3]), score, float(cls_id)])

    if not fused:
        return np.zeros((0, 6), dtype=np.float32)
    out = np.array(fused, dtype=np.float32)
    return out[np.argsort(-out[:, 4])]


def compute_ap50(gt_by_image, pred_by_image, num_classes):
    """VOC all-point interpolated AP50 and AP50-95 (10 IoU thresholds)."""
    thresholds = np.linspace(0.5, 0.95, 10)
    per_class = {}
    for cls_id in range(num_classes):
        n_gt = sum(int(np.sum(gt[:, 4] == cls_id)) for gt in gt_by_image.values() if len(gt))
        preds = []
        for img_id, pred in pred_by_image.items():
            if len(pred) == 0:
                continue
            rows = pred[pred[:, 5].astype(int) == cls_id]
            for row in rows:
                preds.append((float(row[4]), img_id, row[:4]))
        preds.sort(key=lambda item: item[0], reverse=True)
        if n_gt == 0:
            per_class[NEU_NAMES[cls_id]] = {'support_boxes': 0, 'ap50': None, 'ap50_95': None}
            continue
        aps = []
        for thr in thresholds:
            matched = {}
            tp = np.zeros(len(preds), dtype=np.float64)
            fp = np.zeros(len(preds), dtype=np.float64)
            for idx, (_, img_id, box) in enumerate(preds):
                gt = gt_by_image.get(img_id)
                if gt is None or len(gt) == 0:
                    fp[idx] = 1.0
                    continue
                cls_mask = gt[:, 4].astype(int) == cls_id
                cls_gt = gt[cls_mask, :4]
                if len(cls_gt) == 0:
                    fp[idx] = 1.0
                    continue
                ious = _box_iou_matrix(box[None, :], cls_gt)[0]
                best = int(np.argmax(ious))
                key = (img_id, cls_id)
                used = matched.setdefault(key, set())
                if ious[best] >= thr and best not in used:
                    tp[idx] = 1.0
                    used.add(best)
                else:
                    fp[idx] = 1.0
            if len(preds) == 0:
                aps.append(0.0)
                continue
            cum_tp = np.cumsum(tp)
            cum_fp = np.cumsum(fp)
            rec = cum_tp / n_gt
            prec = cum_tp / np.maximum(cum_tp + cum_fp, 1e-9)
            mrec = np.concatenate(([0.0], rec, [1.0]))
            mpre = np.concatenate(([1.0], prec, [0.0]))
            mpre = np.flip(np.maximum.accumulate(np.flip(mpre)))
            i = np.where(mrec[1:] != mrec[:-1])[0]
            aps.append(float(np.sum((mrec[i + 1] - mrec[i]) * mpre[i + 1])))
        per_class[NEU_NAMES[cls_id]] = {
            'support_boxes': n_gt,
            'ap50': float(aps[0]),
            'ap50_95': float(np.mean(aps)),
        }
    valid50 = [v['ap50'] for v in per_class.values() if v['ap50'] is not None]
    valid95 = [v['ap50_95'] for v in per_class.values() if v['ap50_95'] is not None]
    return {
        'map50': float(np.mean(valid50)) if valid50 else 0.0,
        'map50_95': float(np.mean(valid95)) if valid95 else 0.0,
        'min_class_ap50': float(min(valid50)) if valid50 else 0.0,
        'per_class': per_class,
    }


def load_gt_boxes(image_paths, dataset_root, split):
    from PIL import Image
    gt = {}
    for path in image_paths:
        p = Path(path)
        lbl = dataset_root / 'labels' / split / f'{p.stem}.txt'
        if not lbl.is_file():
            gt[p.name] = np.zeros((0, 5), dtype=np.float32)
            continue
        with Image.open(p) as im:
            w, h = im.size
        rows = []
        for line in lbl.read_text().splitlines():
            if not line.strip():
                continue
            cls_id, cx, cy, bw, bh = map(float, line.split())
            x1 = (cx - bw / 2) * w
            y1 = (cy - bh / 2) * h
            x2 = (cx + bw / 2) * w
            y2 = (cy + bh / 2) * h
            rows.append([x1, y1, x2, y2, cls_id])
        gt[p.name] = np.array(rows, dtype=np.float32) if rows else np.zeros((0, 5), dtype=np.float32)
    return gt


def predict_split(model_path, image_paths, imgsz, device='0', conf=0.001, iou=0.6):
    from ultralytics import YOLO
    model = YOLO(str(model_path))
    preds = {}
    chunk = 32
    for start in range(0, len(image_paths), chunk):
        batch = [str(p) for p in image_paths[start:start + chunk]]
        results = model.predict(source=batch, imgsz=imgsz, conf=conf, iou=iou, max_det=100, device=device, verbose=False)
        for path, res in zip(batch, results):
            name = Path(path).name
            if res.boxes is None or len(res.boxes) == 0:
                preds[name] = np.zeros((0, 6), dtype=np.float32)
                continue
            xyxy = res.boxes.xyxy.cpu().numpy()
            scores = res.boxes.conf.cpu().numpy()[:, None]
            clss = res.boxes.cls.cpu().numpy()[:, None]
            preds[name] = np.concatenate([xyxy, scores, clss], axis=1).astype(np.float32)
    return preds


def deduplicate_train_split(dataset_root):
    """Drop the known byte-identical NEU-DET train duplicate (patches_105.jpg)."""
    dup_img = dataset_root / 'images' / 'train' / 'patches_105.jpg'
    keep_img = dataset_root / 'images' / 'train' / 'patches_101.jpg'
    dropped = []
    if dup_img.is_file() and keep_img.is_file():
        h_dup = hashlib.sha256(dup_img.read_bytes()).hexdigest()
        h_keep = hashlib.sha256(keep_img.read_bytes()).hexdigest()
        if h_dup == h_keep:
            dup_lbl = dataset_root / 'labels' / 'train' / 'patches_105.txt'
            dup_img.unlink()
            dup_lbl.unlink(missing_ok=True)
            dropped.append('patches_105.jpg')
    return dropped


def steel_highres_main():
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'ultralytics==8.3.228'], check=True)
    import torch
    from ultralytics import YOLO
    from ultralytics.nn.tasks import DetectionModel
    from ultralytics.utils.torch_utils import intersect_dicts

    if not torch.cuda.is_available():
        raise RuntimeError('Steel high-res benchmark requires Kaggle GPU')

    out = OUTPUT_ROOT / 'surface_steel_highres'
    out.mkdir(parents=True, exist_ok=True)
    neu = next(p for p in SOURCE_ROOT.rglob('NEU-DET') if p.is_dir())
    data_yaml = prepare_dataset(neu, OUTPUT_ROOT / 'base_steel', seed=42)
    dataset_root = data_yaml.parent
    dropped = deduplicate_train_split(dataset_root)

    split_paths = {
        sp: sorted((dataset_root / 'images' / sp).glob('*.jpg'))
        for sp in ('train', 'val', 'test')
    }
    print({sp: len(v) for sp, v in split_paths.items()}, 'dropped:', dropped, flush=True)
    if len(split_paths['val']) != 216 or len(split_paths['test']) != 360:
        raise ValueError(f'Unexpected NEU-DET holdout counts: { {k: len(v) for k, v in split_paths.items()} }')

    raw_manifest = json.loads((OUTPUT_ROOT / 'base_steel' / 'dataset_manifest.json').read_text())
    support = {sp: raw_manifest[sp]['boxes'] for sp in ('train', 'val', 'test')}
    gt_val = load_gt_boxes(split_paths['val'], dataset_root, 'val')
    gt_test = load_gt_boxes(split_paths['test'], dataset_root, 'test')

    baseline_candidates = sorted(
        p for p in SOURCE_ROOT.rglob('best.pt')
        if hashlib.sha256(p.read_bytes()).hexdigest() == STEEL_START_SHA256
    )
    if not baseline_candidates:
        raise ValueError('Verified NEU-DET baseline checkpoint not found')
    baseline_path = baseline_candidates[0]

    def score_key(metrics):
        return (metrics['map50_95'], metrics['map50'], metrics['min_supported_class_ap50'])

    def eval_ultralytics(weights, split, imgsz, run_name):
        return evaluate(weights, data_yaml, split, NEU_NAMES, support, out, run_name, device='0', imgsz=imgsz)

    val_metrics = {'baseline_320': eval_ultralytics(baseline_path, 'val', 320, 'val_baseline_320')}
    test_metrics = {'baseline_320': eval_ultralytics(baseline_path, 'test', 320, 'test_baseline_320')}
    arm_paths = {'baseline_320': (baseline_path, 320)}

    configs = [
        ('yolo11s_512', 'yolo11s.pt', 512, 16, 0.0010, 100, 25, 25),
        ('yolo11m_512', 'yolo11m.pt', 512, 12, 0.0008, 100, 25, 30),
    ]
    arm_meta = {}
    for arm_name, weights_name, imgsz, batch, lr0, epochs, patience, max_minutes in configs:
        model = YOLO(weights_name)
        best_path = out / f'{arm_name}_best.pt'
        best_score = None
        best_epoch = 0
        t0 = time.monotonic()

        def on_save(trainer):
            nonlocal best_score, best_epoch
            if trainer.last.is_file():
                m = metric_payload(trainer.validator.metrics, NEU_NAMES, support['val'])
                s = score_key(m)
                if best_score is None or s > best_score:
                    best_score = s
                    best_epoch = int(trainer.epoch) + 1
                    shutil.copyfile(trainer.last, best_path)
            if time.monotonic() - t0 >= max_minutes * 60:
                trainer.stop = True

        model.add_callback('on_model_save', on_save)
        model.train(
            data=str(data_yaml),
            imgsz=imgsz,
            batch=batch,
            epochs=epochs,
            patience=patience,
            time=None,
            device=0,
            seed=42,
            workers=4,
            cache=False,
            plots=False,
            exist_ok=True,
            project=str(out),
            name=arm_name,
            optimizer='AdamW',
            lr0=lr0,
            lrf=0.02,
            cos_lr=True,
            warmup_epochs=3,
            warmup_bias_lr=lr0,
            weight_decay=0.0005,
            mosaic=0.5,
            close_mosaic=15,
            mixup=0.05,
            scale=0.15,
            translate=0.05,
            degrees=0.0,
            fliplr=0.5,
            flipud=0.5,
            hsv_h=0.0,
            hsv_s=0.0,
            hsv_v=0.15,
        )
        run_dir = out / arm_name
        shutil.copyfile(run_dir / 'results.csv', out / f'{arm_name}_results.csv')
        epochs_done = len(list(csv.DictReader((out / f'{arm_name}_results.csv').open())))
        # Guard: verify saved best checkpoint loads unfused cleanly.
        if not best_path.is_file():
            shutil.copyfile(run_dir / 'weights' / 'best.pt', best_path)
        check_model = YOLO(str(best_path))
        ref_state = DetectionModel(check_model.model.yaml, nc=len(NEU_NAMES), verbose=False).state_dict()
        loaded = intersect_dicts(check_model.model.state_dict(), ref_state)
        if len(loaded) != len(ref_state):
            raise ValueError(f'{arm_name}: incomplete checkpoint ({len(loaded)}/{len(ref_state)})')
        del check_model, ref_state, loaded

        shutil.rmtree(run_dir, ignore_errors=True)
        val_metrics[arm_name] = eval_ultralytics(best_path, 'val', imgsz, f'val_{arm_name}')
        test_metrics[arm_name] = eval_ultralytics(best_path, 'test', imgsz, f'test_{arm_name}')
        arm_paths[arm_name] = (best_path, imgsz)
        arm_meta[arm_name] = {
            'architecture': weights_name,
            'imgsz': imgsz,
            'epochs_completed': epochs_done,
            'best_epoch': best_epoch,
            'train_seconds': round(time.monotonic() - t0, 2),
            'sha256': hashlib.sha256(best_path.read_bytes()).hexdigest(),
        }
        print(arm_name, 'val:', round(val_metrics[arm_name]['map50'] * 100, 2),
              'test:', round(test_metrics[arm_name]['map50'] * 100, 2), flush=True)

    # Evaluate WBF ensembles on validation (consistent metric across singles & ensembles).
    val_preds = {
        name: predict_split(path, split_paths['val'], sz)
        for name, (path, sz) in arm_paths.items()
    }
    test_preds = {
        name: predict_split(path, split_paths['test'], sz)
        for name, (path, sz) in arm_paths.items()
    }

    wbf_val = {}
    wbf_test = {}
    for label, members, weights in [
        ('single_baseline_320', ['baseline_320'], [1.0]),
        ('single_yolo11s_512', ['yolo11s_512'], [1.0]),
        ('single_yolo11m_512', ['yolo11m_512'], [1.0]),
        ('wbf_s_m', ['yolo11s_512', 'yolo11m_512'], [1.0, 1.0]),
        ('wbf_all_3', ['baseline_320', 'yolo11s_512', 'yolo11m_512'], [0.8, 1.0, 1.0]),
    ]:
        vp = {
            p.name: wbf_fuse_boxes([val_preds[m][p.name] for m in members], weights=weights, iou_thr=0.55)
            for p in split_paths['val']
        }
        tp = {
            p.name: wbf_fuse_boxes([test_preds[m][p.name] for m in members], weights=weights, iou_thr=0.55)
            for p in split_paths['test']
        }
        wbf_val[label] = compute_ap50(gt_val, vp, len(NEU_NAMES))
        wbf_test[label] = compute_ap50(gt_test, tp, len(NEU_NAMES))

    # Select best single checkpoint strictly by validation metrics.
    selected_single = max(val_metrics, key=lambda key: score_key(val_metrics[key]))
    selected_wbf = max(wbf_val, key=lambda key: (wbf_val[key]['map50_95'], wbf_val[key]['map50'], wbf_val[key]['min_class_ap50']))
    best_out = out / 'best.pt'
    shutil.copyfile(arm_paths[selected_single][0], best_out)

    report = {
        'mode': 'surface_steel_highres',
        'dropped_train_duplicates': dropped,
        'split_counts': {sp: len(v) for sp, v in split_paths.items()},
        'selection_split': 'val',
        'test_used_for_selection': False,
        'arms': arm_meta,
        'ultralytics_val': val_metrics,
        'ultralytics_test': test_metrics,
        'unified_eval_val': wbf_val,
        'unified_eval_test': wbf_test,
        'selected_single': selected_single,
        'selected_single_imgsz': arm_paths[selected_single][1],
        'selected_single_sha256': hashlib.sha256(best_out.read_bytes()).hexdigest(),
        'selected_strategy_on_val': selected_wbf,
        'deployed': False,
    }
    (out / 'metrics.json').write_text(json.dumps(report, indent=2, allow_nan=False))

    bundle_tmp = OUTPUT_ROOT / 'results_bundle.zip.partial'
    with zipfile.ZipFile(bundle_tmp, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
        archive.write(out / 'best.pt', arcname='surface_steel_highres/best.pt')
        archive.write(out / 'metrics.json', arcname='surface_steel_highres/metrics.json')
        for arm_name in arm_meta:
            archive.write(arm_paths[arm_name][0], arcname=f'surface_steel_highres/{arm_name}_best.pt')
            archive.write(out / f'{arm_name}_results.csv', arcname=f'surface_steel_highres/{arm_name}_results.csv')
    bundle_tmp.replace(OUTPUT_ROOT / 'results_bundle.zip')

    for folder in (OUTPUT_ROOT / 'base_steel',):
        shutil.rmtree(folder, ignore_errors=True)
    for name in ('val_baseline_320', 'test_baseline_320', 'val_yolo11s_512', 'test_yolo11s_512', 'val_yolo11m_512', 'test_yolo11m_512'):
        shutil.rmtree(out / name, ignore_errors=True)
    print(json.dumps({
        'selected_single': selected_single,
        'selected_single_test': test_metrics[selected_single],
        'selected_strategy_on_val': selected_wbf,
        'selected_strategy_test': wbf_test[selected_wbf],
    }, indent=2), flush=True)
