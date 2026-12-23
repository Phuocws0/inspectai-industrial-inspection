"""PatchCore unsupervised anomaly detection for fixed industrial product lines.

Extracts multi-layer WideResNet50-2 neighborhood features (layer2 + layer3) from
normal-only training images, applies greedy k-center coreset subsampling with
random projection, scores test images via density-reweighted kNN distances,
calibrates thresholds strictly on normal validation/holdout images, and exports
compact float16 memory banks plus heatmap overlays.
"""

import hashlib
import json
import math
import os
import random
import shutil
import time
import zipfile
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


IMAGE_EXTS = {'.png', '.jpg', '.jpeg', '.bmp', '.webp'}
IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)


def list_images(folder):
    if not folder or not Path(folder).is_dir():
        return []
    return sorted(
        p for p in Path(folder).rglob('*')
        if p.is_file() and p.suffix.lower() in IMAGE_EXTS
    )


def load_mask(mask_path, target_size):
    """Read a binary ground-truth mask (supports PNG/JPG, 0 or >0)."""
    if mask_path is None or not Path(mask_path).is_file():
        return None
    with Image.open(mask_path) as im:
        arr = np.asarray(im.convert('L').resize((target_size, target_size), Image.NEAREST))
    return (arr > 127).astype(np.uint8)


def find_mask_for_image(gt_root, defect_name, img_path):
    """Match MVTec AD/LOCO and MPDD ground truth naming conventions."""
    if not gt_root or not Path(gt_root).is_dir():
        return None
    defect_dir = Path(gt_root) / defect_name
    if not defect_dir.is_dir():
        return None
    candidates = [
        defect_dir / f'{img_path.stem}_mask.png',
        defect_dir / f'{img_path.stem}.png',
        defect_dir / img_path.name,
    ]
    for c in candidates:
        if c.is_file():
            return c
    # MVTec LOCO stores multi-component masks under <stem>/*.png.
    subdir = defect_dir / img_path.stem
    if subdir.is_dir():
        parts = sorted(subdir.glob('*.png'))
        if parts:
            return parts
    return None


def combine_masks(mask_spec, target_size):
    if mask_spec is None:
        return np.zeros((target_size, target_size), dtype=np.uint8)
    if isinstance(mask_spec, list):
        combined = np.zeros((target_size, target_size), dtype=np.uint8)
        for p in mask_spec:
            m = load_mask(p, target_size)
            if m is not None:
                combined = np.maximum(combined, m)
        return combined
    m = load_mask(mask_spec, target_size)
    return m if m is not None else np.zeros((target_size, target_size), dtype=np.uint8)


def preprocess_image(path, img_size):
    with Image.open(path) as im:
        rgb = im.convert('RGB').resize((img_size, img_size), Image.BILINEAR)
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    arr = (arr - IMAGENET_MEAN) / IMAGENET_STD
    return np.transpose(arr, (2, 0, 1))


def compute_roc_auc(y_true, y_score):
    """Exact rank-based ROC-AUC without external sklearn requirement."""
    y_true = np.asarray(y_true, dtype=np.int64)
    y_score = np.asarray(y_score, dtype=np.float64)
    n_pos = int(np.sum(y_true == 1))
    n_neg = int(np.sum(y_true == 0))
    if n_pos == 0 or n_neg == 0:
        return None
    order = np.argsort(y_score, kind='mergesort')
    scores_sorted = y_score[order]
    labels_sorted = y_true[order]
    # Average ranks for ties.
    ranks = np.empty_like(scores_sorted, dtype=np.float64)
    i = 0
    n = len(scores_sorted)
    while i < n:
        j = i + 1
        while j < n and scores_sorted[j] == scores_sorted[i]:
            j += 1
        ranks[i:j] = 0.5 * (i + 1 + j)
        i = j
    pos_rank_sum = float(np.sum(ranks[labels_sorted == 1]))
    auc = (pos_rank_sum - n_pos * (n_pos + 1) / 2.0) / (n_pos * n_neg)
    return float(auc)


def compute_average_precision(y_true, y_score):
    y_true = np.asarray(y_true, dtype=np.int64)
    y_score = np.asarray(y_score, dtype=np.float64)
    n_pos = int(np.sum(y_true == 1))
    if n_pos == 0:
        return None
    order = np.argsort(-y_score, kind='mergesort')
    tp = np.cumsum(y_true[order] == 1).astype(np.float64)
    fp = np.cumsum(y_true[order] == 0).astype(np.float64)
    prec = tp / np.maximum(tp + fp, 1e-9)
    rec = tp / n_pos
    mrec = np.concatenate(([0.0], rec, [1.0]))
    mpre = np.concatenate(([1.0], prec, [0.0]))
    mpre = np.flip(np.maximum.accumulate(np.flip(mpre)))
    idx = np.where(mrec[1:] != mrec[:-1])[0]
    return float(np.sum((mrec[idx + 1] - mrec[idx]) * mpre[idx + 1]))


def best_f1_threshold(y_true, y_score):
    y_true = np.asarray(y_true, dtype=np.int64)
    y_score = np.asarray(y_score, dtype=np.float64)
    if len(y_true) == 0 or np.sum(y_true == 1) == 0:
        return 0.0, 0.0
    thresholds = np.unique(y_score)
    best_f1 = -1.0
    best_thr = float(thresholds[0])
    for thr in thresholds:
        pred = (y_score >= thr).astype(np.int64)
        tp = int(np.sum((pred == 1) & (y_true == 1)))
        fp = int(np.sum((pred == 1) & (y_true == 0)))
        fn = int(np.sum((pred == 0) & (y_true == 1)))
        f1 = (2.0 * tp) / max(2 * tp + fp + fn, 1)
        if f1 > best_f1:
            best_f1 = f1
            best_thr = float(thr)
    return best_f1, best_thr


def greedy_coreset_indices(features_proj, target_count, seed=42, device='cpu'):
    """Greedy k-center coreset selection (PatchCore Algorithm 1)."""
    import torch
    n = features_proj.shape[0]
    if target_count >= n:
        return np.arange(n, dtype=np.int64)
    rng = random.Random(seed)
    first = rng.randrange(n)
    x = torch.from_numpy(features_proj).to(device=device, dtype=torch.float32)
    selected = [first]
    min_dist = torch.cdist(x, x[first:first + 1]).squeeze(1)
    for _ in range(target_count - 1):
        idx = int(torch.argmax(min_dist).item())
        selected.append(idx)
        dist = torch.cdist(x, x[idx:idx + 1]).squeeze(1)
        min_dist = torch.minimum(min_dist, dist)
    return np.array(selected, dtype=np.int64)


def patchcore_reweight(patch_dists_topk):
    """Density-reweighted image anomaly score (Roth et al., PatchCore Eq. 7).

    patch_dists_topk: array (P, K) of sorted nearest-neighbor L2 distances.
    """
    max_idx = int(np.argmax(patch_dists_topk[:, 0]))
    d_star = float(patch_dists_topk[max_idx, 0])
    neighbors = patch_dists_topk[max_idx]
    if neighbors.shape[0] <= 1:
        return d_star
    # Numerically stable softmax weight ratio.
    shifted = neighbors - np.max(neighbors)
    exp_w = np.exp(shifted)
    w = 1.0 - (exp_w[0] / max(float(np.sum(exp_w)), 1e-12))
    return float(w * d_star)


def render_heatmap_overlay(image_path, anomaly_map, threshold, output_path):
    """Save side-by-side original + anomaly heatmap overlay for visual QA."""
    with Image.open(image_path) as im:
        rgb = np.asarray(im.convert('RGB'))
    h, w = rgb.shape[:2]
    amap = cv2.resize(anomaly_map.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
    vmax = max(threshold * 1.5, float(amap.max()), 1e-6)
    norm = np.clip(amap / vmax, 0.0, 1.0)
    heat = cv2.cvtColor(cv2.applyColorMap((norm * 255).astype(np.uint8), cv2.COLORMAP_JET), cv2.COLOR_BGR2RGB)
    overlay = cv2.addWeighted(rgb, 0.55, heat, 0.45, 0)
    # Draw binary contour above calibrated threshold.
    mask = (amap >= threshold).astype(np.uint8)
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    for cnt in contours:
        if cv2.contourArea(cnt) >= max(25.0, 0.0005 * h * w):
            x, y, bw, bh = cv2.boundingRect(cnt)
            cv2.rectangle(overlay, (x, y), (x + bw, y + bh), (255, 255, 0), 2)
    combined = np.concatenate([rgb, overlay], axis=1)
    Image.fromarray(combined).save(output_path, quality=90)


def extract_features(paths, backbone, device, img_size=256, batch_size=16):
    """Extract concatenated, locally-pooled WideResNet50-2 layer2+layer3 patches."""
    import torch
    import torch.nn.functional as F

    feats = {}
    h1 = backbone.layer2.register_forward_hook(lambda _m, _i, out: feats.__setitem__('l2', out))
    h2 = backbone.layer3.register_forward_hook(lambda _m, _i, out: feats.__setitem__('l3', out))
    all_patches = []
    grid_hw = None
    try:
        with torch.no_grad():
            for i in range(0, len(paths), batch_size):
                batch_paths = paths[i:i + batch_size]
                arr = np.stack([preprocess_image(p, img_size) for p in batch_paths], axis=0)
                x = torch.from_numpy(arr).to(device=device, dtype=torch.float32)
                _ = backbone(x)
                l2 = F.avg_pool2d(feats['l2'], kernel_size=3, stride=1, padding=1)
                l3 = F.avg_pool2d(feats['l3'], kernel_size=3, stride=1, padding=1)
                l3_up = F.interpolate(l3, size=l2.shape[-2:], mode='bilinear', align_corners=False)
                cat = torch.cat([l2, l3_up], dim=1)  # (B, 1536, H, W)
                b, c, h, w = cat.shape
                grid_hw = (h, w)
                patches = cat.permute(0, 2, 3, 1).reshape(b, h * w, c).cpu().numpy().astype(np.float32)
                all_patches.append(patches)
    finally:
        h1.remove()
        h2.remove()
    return np.concatenate(all_patches, axis=0), grid_hw  # (N, H*W, 1536)


def score_patches_against_bank(patches_n, bank_f32, k=9, device='cpu', chunk=512):
    """Exact L2 kNN scoring in chunks against memory bank."""
    import torch
    bank = torch.from_numpy(bank_f32).to(device=device, dtype=torch.float32)
    bank_norm_sq = (bank * bank).sum(dim=1, keepdim=True).T  # (1, M)
    n, p, c = patches_n.shape
    flat = patches_n.reshape(n * p, c)
    k_eff = min(k, bank.shape[0])
    topk_out = np.empty((n * p, k_eff), dtype=np.float32)
    with torch.no_grad():
        for i in range(0, flat.shape[0], chunk):
            q = torch.from_numpy(flat[i:i + chunk]).to(device=device, dtype=torch.float32)
            q_norm_sq = (q * q).sum(dim=1, keepdim=True)
            d_sq = torch.clamp(q_norm_sq + bank_norm_sq - 2.0 * (q @ bank.T), min=0.0)
            vals, _ = torch.topk(d_sq, k=k_eff, dim=1, largest=False)
            topk_out[i:i + chunk] = torch.sqrt(vals).cpu().numpy()
    return topk_out.reshape(n, p, k_eff)


def anomaly_maps_from_dists(dists_npk, grid_hw, img_size=256):
    n = dists_npk.shape[0]
    h, w = grid_hw
    maps = np.empty((n, img_size, img_size), dtype=np.float32)
    scores = np.empty(n, dtype=np.float32)
    for i in range(n):
        scores[i] = patchcore_reweight(dists_npk[i])
        coarse = dists_npk[i, :, 0].reshape(h, w)
        up = cv2.resize(coarse, (img_size, img_size), interpolation=cv2.INTER_LINEAR)
        maps[i] = cv2.GaussianBlur(up, (0, 0), sigmaX=4.0, sigmaY=4.0)
    return scores, maps


def discover_categories(source_root):
    """Discover all MVTec LOCO, MPDD, and MVTec AD product categories mounted."""
    targets = [
        # Electrical domain
        ('mvtec_loco', 'electrical', 'splicing_connectors'),
        ('mpdd', 'electrical', 'connector'),
        ('mvtec_ad', 'electrical', 'cable'),
        ('mvtec_ad', 'electrical', 'transistor'),
        # Structure domain
        ('mpdd', 'structure', 'metal_plate'),
        ('mpdd', 'structure', 'bracket_black'),
        ('mpdd', 'structure', 'bracket_brown'),
        ('mpdd', 'structure', 'bracket_white'),
        ('mpdd', 'structure', 'tubes'),
        ('mvtec_ad', 'structure', 'metal_nut'),
        ('mvtec_loco', 'structure', 'screw_bag'),
    ]
    found = []
    seen = set()
    for dataset_tag, domain, name in targets:
        candidates = sorted(p for p in Path(source_root).rglob(name) if p.is_dir() and (p / 'train' / 'good').is_dir() and (p / 'test').is_dir())
        for cat_dir in candidates:
            # Disambiguate screw_bag (LOCO) vs MVTec AD etc.
            has_loco_markers = (cat_dir / 'test' / 'logical_anomalies').is_dir() or (cat_dir / 'validation' / 'good').is_dir()
            if dataset_tag == 'mvtec_loco' and not has_loco_markers:
                continue
            if dataset_tag == 'mvtec_ad' and has_loco_markers:
                continue
            if dataset_tag == 'mpdd' and 'mpdd' not in str(cat_dir).lower() and 'metal-parts' not in str(cat_dir).lower():
                continue
            key = (dataset_tag, name)
            if key in seen:
                continue
            seen.add(key)
            found.append((dataset_tag, domain, name, cat_dir))
            break
    return found


def train_and_eval_category(dataset_tag, domain, name, cat_dir, backbone, device, out_dir, img_size=256, max_bank=4096, coreset_ratio=0.10, k=9):
    t0 = time.monotonic()
    train_good = list_images(cat_dir / 'train' / 'good')
    val_good = list_images(cat_dir / 'validation' / 'good')
    cal_source = 'official_validation_good'
    if not val_good:
        # Hold out 15% (at least 10, max 40) of train/good strictly for threshold calibration.
        rng = random.Random(42)
        shuffled = list(train_good)
        rng.shuffle(shuffled)
        n_cal = min(40, max(10, round(len(shuffled) * 0.15)))
        if len(shuffled) - n_cal >= 20:
            val_good = sorted(shuffled[:n_cal])
            train_good = sorted(shuffled[n_cal:])
            cal_source = 'train_good_holdout_15pct'
        else:
            cal_source = 'train_good_resubstitution'

    # Cap extremely large normal sets for bounded runtime while preserving diversity.
    if len(train_good) > 400:
        step = len(train_good) / 400.0
        train_good = [train_good[int(i * step)] for i in range(400)]

    test_root = cat_dir / 'test'
    gt_root = cat_dir / 'ground_truth'
    test_items = []  # (path, label, defect_type, mask_spec)
    defect_types = sorted(d.name for d in test_root.iterdir() if d.is_dir())
    for dtype in defect_types:
        imgs = list_images(test_root / dtype)
        is_anom = 0 if dtype == 'good' else 1
        for img in imgs:
            mask_spec = find_mask_for_image(gt_root, dtype, img) if is_anom else None
            test_items.append((img, is_anom, dtype, mask_spec))

    # Build memory bank ONLY from train_good.
    train_patches, grid_hw = extract_features(train_good, backbone, device, img_size=img_size, batch_size=16)
    flat = train_patches.reshape(-1, train_patches.shape[-1])
    total_train_patches = int(flat.shape[0])
    target_bank = min(max_bank, max(256, int(round(total_train_patches * coreset_ratio))))

    rng = np.random.default_rng(42)
    # Bound greedy k-center pool for predictable VRAM/runtime on large categories.
    if flat.shape[0] > 100_000:
        pool_idx = rng.choice(flat.shape[0], size=100_000, replace=False)
        flat = flat[pool_idx]
    proj = rng.standard_normal((flat.shape[1], 128), dtype=np.float32) / math.sqrt(128.0)
    flat_proj = flat @ proj
    sel_idx = greedy_coreset_indices(flat_proj, target_bank, seed=42, device=device)
    bank = flat[sel_idx].astype(np.float32)

    # Calibrate threshold strictly on normal calibration images (no test leakage).
    cal_images = val_good if val_good else train_good[:40]
    cal_patches, _ = extract_features(cal_images, backbone, device, img_size=img_size, batch_size=16)
    cal_dists = score_patches_against_bank(cal_patches, bank, k=k, device=device)
    cal_scores, _ = anomaly_maps_from_dists(cal_dists, grid_hw, img_size=img_size)
    cal_mean = float(np.mean(cal_scores))
    cal_std = float(np.std(cal_scores))
    threshold = float(max(np.quantile(cal_scores, 0.99), cal_mean + 3.0 * cal_std))

    # Score official test split once.
    test_paths = [item[0] for item in test_items]
    test_labels = np.array([item[1] for item in test_items], dtype=np.int64)
    test_patches, _ = extract_features(test_paths, backbone, device, img_size=img_size, batch_size=16)
    test_dists = score_patches_against_bank(test_patches, bank, k=k, device=device)
    test_scores, test_maps = anomaly_maps_from_dists(test_dists, grid_hw, img_size=img_size)

    img_auroc = compute_roc_auc(test_labels, test_scores)
    img_ap = compute_average_precision(test_labels, test_scores)
    oracle_f1, oracle_thr = best_f1_threshold(test_labels, test_scores)

    pred_anom = (test_scores >= threshold).astype(np.int64)
    tp = int(np.sum((pred_anom == 1) & (test_labels == 1)))
    fp = int(np.sum((pred_anom == 1) & (test_labels == 0)))
    tn = int(np.sum((pred_anom == 0) & (test_labels == 0)))
    fn = int(np.sum((pred_anom == 0) & (test_labels == 1)))
    cal_tpr = tp / max(tp + fn, 1)
    cal_fpr = fp / max(fp + tn, 1)

    # Pixel AUROC (subsampled stride for fast exact rank calculation).
    pix_y = []
    pix_s = []
    per_defect = {}
    for idx, (path, label, dtype, mask_spec) in enumerate(test_items):
        per_defect.setdefault(dtype, []).append(float(test_scores[idx]))
        if label == 1 and mask_spec is not None:
            m = combine_masks(mask_spec, img_size)
            if m.sum() > 0:
                pix_y.append(m[::4, ::4].ravel())
                pix_s.append(test_maps[idx, ::4, ::4].ravel())
    pix_auroc = compute_roc_auc(np.concatenate(pix_y), np.concatenate(pix_s)) if pix_y else None

    # Save compact float16 memory bank + sample heatmaps.
    cat_out = out_dir / f'{dataset_tag}_{name}'
    cat_out.mkdir(parents=True, exist_ok=True)
    bank_path = cat_out / 'memory_bank.npz'
    np.savez_compressed(
        bank_path,
        bank=bank.astype(np.float16),
        grid_hw=np.array(grid_hw, dtype=np.int32),
        img_size=np.array([img_size], dtype=np.int32),
        k=np.array([k], dtype=np.int32),
        threshold=np.array([threshold], dtype=np.float32),
        cal_mean=np.array([cal_mean], dtype=np.float32),
        cal_std=np.array([cal_std], dtype=np.float32),
        score_min=np.array([float(np.min(cal_scores))], dtype=np.float32),
        score_max=np.array([float(max(threshold * 1.5, np.max(cal_scores)))], dtype=np.float32),
    )

    overlay_dir = cat_out / 'overlays'
    overlay_dir.mkdir(exist_ok=True)
    # Save up to 2 normal + 2 anomaly overlays.
    for target_lbl, prefix in ((0, 'good'), (1, 'anom')):
        idxs = [i for i, item in enumerate(test_items) if item[1] == target_lbl]
        idxs.sort(key=lambda i: test_scores[i], reverse=bool(target_lbl))
        for j, i in enumerate(idxs[:2]):
            render_heatmap_overlay(test_items[i][0], test_maps[i], threshold, overlay_dir / f'{prefix}_{j}_{test_items[i][2]}.jpg')

    by_defect_auroc = {}
    good_scores = np.array(per_defect.get('good', []), dtype=np.float64)
    for dtype, vals in per_defect.items():
        if dtype == 'good' or len(good_scores) == 0:
            continue
        arr = np.array(vals, dtype=np.float64)
        y = np.concatenate([np.zeros(len(good_scores), dtype=np.int64), np.ones(len(arr), dtype=np.int64)])
        s = np.concatenate([good_scores, arr])
        by_defect_auroc[dtype] = {'count': int(len(arr)), 'image_auroc': compute_roc_auc(y, s)}

    metrics = {
        'dataset': dataset_tag,
        'domain': domain,
        'category': name,
        'backbone': 'wide_resnet50_2',
        'layers': ['layer2', 'layer3'],
        'img_size': img_size,
        'coreset_bank_size': int(bank.shape[0]),
        'total_train_patches': total_train_patches,
        'train_good_images': len(train_good),
        'calibration_images': len(cal_images),
        'calibration_source': cal_source,
        'test_images': len(test_items),
        'test_good_images': int(np.sum(test_labels == 0)),
        'test_anomaly_images': int(np.sum(test_labels == 1)),
        'k_neighbors': k,
        'threshold_calibrated': threshold,
        'image_auroc': img_auroc,
        'image_ap': img_ap,
        'pixel_auroc_sub4': pix_auroc,
        'calibrated_tp': tp,
        'calibrated_fp': fp,
        'calibrated_tn': tn,
        'calibrated_fn': fn,
        'calibrated_tpr': float(cal_tpr),
        'calibrated_fpr': float(cal_fpr),
        'test_oracle_f1_max': float(oracle_f1),
        'test_oracle_threshold': float(oracle_thr),
        'per_defect_auroc': by_defect_auroc,
        'memory_bank_sha256': hashlib.sha256(bank_path.read_bytes()).hexdigest(),
        'memory_bank_bytes': int(bank_path.stat().st_size),
        'elapsed_seconds': round(time.monotonic() - t0, 2),
    }
    (cat_out / 'metrics.json').write_text(json.dumps(metrics, indent=2, allow_nan=False))
    print(
        f'[{domain}/{dataset_tag}/{name}] '
        f'img_AUROC={img_auroc*100:.2f}% pix_AUROC={(pix_auroc or 0)*100:.2f}% '
        f'img_AP={img_ap*100:.2f}% cal_TPR={cal_tpr*100:.1f}% cal_FPR={cal_fpr*100:.1f}% '
        f'bank={bank.shape[0]} ({metrics["elapsed_seconds"]}s)',
        flush=True,
    )
    return metrics


def patchcore_main(source_root='/kaggle/input', output_root='/kaggle/working'):
    import torch
    from torchvision import models

    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    print(f'PatchCore running on device={device}', flush=True)
    out = Path(output_root) / 'patchcore'
    out.mkdir(parents=True, exist_ok=True)

    categories = discover_categories(source_root)
    if not categories:
        raise RuntimeError(f'No supported categories discovered under {source_root}')
    print('Discovered categories:', [(d, dom, n) for d, dom, n, _ in categories], flush=True)

    weights = models.Wide_ResNet50_2_Weights.IMAGENET1K_V1
    backbone = models.wide_resnet50_2(weights=weights).to(device).eval()

    results = []
    errors = []
    for dataset_tag, domain, name, cat_dir in categories:
        try:
            m = train_and_eval_category(dataset_tag, domain, name, cat_dir, backbone, device, out)
            results.append(m)
        except Exception as exc:
            msg = f'{dataset_tag}/{name}: {type(exc).__name__}: {exc}'
            print('ERROR', msg, flush=True)
            errors.append(msg)

    by_domain = {}
    for domain in ('electrical', 'structure'):
        rows = [r for r in results if r['domain'] == domain and r['image_auroc'] is not None]
        if rows:
            by_domain[domain] = {
                'categories': len(rows),
                'mean_image_auroc': float(np.mean([r['image_auroc'] for r in rows])),
                'mean_image_ap': float(np.mean([r['image_ap'] for r in rows if r['image_ap'] is not None])),
                'mean_pixel_auroc': float(np.mean([r['pixel_auroc_sub4'] for r in rows if r['pixel_auroc_sub4'] is not None]))
                if any(r['pixel_auroc_sub4'] is not None for r in rows) else None,
            }

    summary = {
        'method': 'PatchCore (WideResNet50-2 layer2+layer3, 256px, k=9 density-reweighted)',
        'device': device,
        'categories_completed': len(results),
        'errors': errors,
        'by_domain': by_domain,
        'categories': results,
        'deployed': False,
    }
    (out / 'summary.json').write_text(json.dumps(summary, indent=2, allow_nan=False))

    bundle_tmp = Path(output_root) / 'patchcore_bundle.zip.partial'
    with zipfile.ZipFile(bundle_tmp, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as z:
        z.write(out / 'summary.json', arcname='patchcore/summary.json')
        for r in results:
            key = f'{r["dataset"]}_{r["category"]}'
            cat_dir_out = out / key
            z.write(cat_dir_out / 'memory_bank.npz', arcname=f'patchcore/{key}/memory_bank.npz')
            z.write(cat_dir_out / 'metrics.json', arcname=f'patchcore/{key}/metrics.json')
            for ov in sorted((cat_dir_out / 'overlays').glob('*.jpg')):
                z.write(ov, arcname=f'patchcore/{key}/overlays/{ov.name}')
    bundle_tmp.replace(Path(output_root) / 'patchcore_bundle.zip')
    print(json.dumps(by_domain, indent=2), flush=True)


if __name__ == '__main__':
    patchcore_main()
