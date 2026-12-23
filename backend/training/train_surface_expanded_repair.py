"""High-resolution, source-aware surface experiment with training-only detail crops.

The existing NEU-DET, GC10 and 3CAD validation/test lists are frozen. Extra
metal scratch samples from MVTec AD have a separately recorded holdout.
"""
import hashlib
import json
import random
import shutil
import sys
import time
import zipfile
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image
import yaml


def label_path(image):
    parts = list(image.parts)
    index = len(parts) - 1 - parts[::-1].index('images')
    parts[index] = 'labels'
    return Path(*parts).with_suffix('.txt')


def load_boxes(image):
    return [tuple(map(float, line.split())) for line in label_path(image).read_text().splitlines() if line.strip()]


def clip_crop_boxes(labels, width, height, rect):
    """Return normalized crop boxes, or reject if a visible defect is mostly cut."""
    left, top, right, bottom = rect
    crop_width, crop_height = right - left, bottom - top
    output = []
    for category, cx, cy, bw, bh in labels:
        x1, y1 = (cx - bw / 2) * width, (cy - bh / 2) * height
        x2, y2 = (cx + bw / 2) * width, (cy + bh / 2) * height
        ax, ay, bx, by = max(x1, left), max(y1, top), min(x2, right), min(y2, bottom)
        if bx <= ax or by <= ay:
            continue
        coverage = (bx - ax) * (by - ay) / ((x2 - x1) * (y2 - y1))
        if coverage < .70:
            return None
        output.append((int(category), ((ax + bx) / 2 - left) / crop_width,
                       ((ay + by) / 2 - top) / crop_height,
                       (bx - ax) / crop_width, (by - ay) / crop_height))
    return output


def write_sample(root, stem, image, labels, split='train'):
    path = root / 'images' / split / f'{stem}.jpg'
    target = root / 'labels' / split / f'{stem}.txt'
    path.parent.mkdir(parents=True, exist_ok=True)
    target.parent.mkdir(parents=True, exist_ok=True)
    image.convert('RGB').save(path, quality=95)
    target.write_text(''.join(f'{int(c)} {x:.6f} {y:.6f} {w:.6f} {h:.6f}\n' for c, x, y, w, h in labels))
    return str(path.resolve())


def detail_crops(train_images, root):
    rng = random.Random(42)
    paths, counts = [], Counter()
    for image_path in train_images:
        image_path = Path(image_path)
        if '3cad_expansion' not in str(image_path) and 'metal_scratch' not in str(image_path):
            continue
        labels = load_boxes(image_path)
        with Image.open(image_path) as source:
            width, height = source.size
            if max(width, height) < 700:
                continue
            # Choose one crop at each of two scales for a small annotated defect.
            # True normals yield one background crop, preserving negative evidence.
            if labels:
                anchors = sorted(labels, key=lambda row: row[3] * row[4])
                anchors = [row for row in anchors if max(row[3] * width, row[4] * height) < 650][:2]
                requests = [(anchor, scale) for anchor, scale in zip(anchors or [], (512, 768))]
                if len(requests) == 1:
                    requests.append((requests[0][0], 768))
            else:
                requests = [(None, 512)]
            used = set()
            for index, (anchor, scale) in enumerate(requests):
                cw, ch = min(scale, width), min(scale, height)
                if cw == width and ch == height:
                    continue
                for attempt in range(4):
                    if anchor:
                        _, x, y, bw, bh = anchor
                        cx = x * width + (rng.uniform(-.20, .20) * cw if attempt < 3 else 0)
                        cy = y * height + (rng.uniform(-.20, .20) * ch if attempt < 3 else 0)
                    else:
                        cx, cy = rng.uniform(0, width), rng.uniform(0, height)
                    left = max(0, min(width - cw, round(cx - cw / 2)))
                    top = max(0, min(height - ch, round(cy - ch / 2)))
                    rect = (left, top, left + cw, top + ch)
                    boxes = clip_crop_boxes(labels, width, height, rect)
                    if boxes is None or (anchor and not boxes) or rect in used:
                        continue
                    if anchor:
                        _, ax, ay, aw, ah = anchor
                        # Verify that the intended annotation is fully inside the crop.
                        if not (left <= (ax-aw/2)*width and (ax+aw/2)*width <= rect[2] and
                                top <= (ay-ah/2)*height and (ay+ah/2)*height <= rect[3]):
                            continue
                    used.add(rect)
                    stem = f'{image_path.stem}_detail_{index}'
                    paths.append(write_sample(root, stem, source.crop(rect), boxes))
                    counts.update(SURFACE_NAMES[int(row[0])] for row in boxes)
                    if not boxes:
                        counts['normal_crops'] += 1
                    break
    return paths, dict(counts)


def prepare_metal_scratches(source, root, existing_hashes):
    """Add only explicit scratch masks from metal nut and screw products."""
    plans = {'metal_nut': ('scratch',), 'screw': ('scratch_head', 'scratch_neck')}
    train, val, rows = [], [], []
    for category, defect_types in plans.items():
        base = source / category
        for defect in (*defect_types, 'good'):
            # Official test anomaly samples have pixel masks. Good samples are
            # taken from the official test folder, with the same deterministic split.
            files = sorted((base / 'test' / defect).glob('*.png'))
            if not files:
                raise ValueError(f'Missing expected MVTec AD folder: {category}/{defect}')
            files.sort(key=lambda p: hashlib.sha256(f'inspectai-v2/{category}/{defect}/{p.name}'.encode()).hexdigest())
            holdout = max(1, round(len(files) * .2))
            for idx, file in enumerate(files):
                digest = hashlib.sha256(file.read_bytes()).hexdigest()
                if digest in existing_hashes:
                    continue
                split = 'val' if idx < holdout else 'train'
                with Image.open(file) as source_image:
                    image = source_image.convert('RGB')
                    width, height = image.size
                    labels = []
                    if defect != 'good':
                        mask_path = base / 'ground_truth' / defect / f'{file.stem}_mask.png'
                        with Image.open(mask_path) as mask:
                            if mask.size != image.size:
                                raise ValueError(f'MVTec mask size mismatch for {file.name}')
                            yy, xx = np.where(np.asarray(mask.convert('L')) > 0)
                            if not len(xx):
                                raise ValueError(f'Empty MVTec scratch mask: {file.name}')
                            x1,x2,y1,y2 = int(xx.min()),int(xx.max())+1,int(yy.min()),int(yy.max())+1
                            labels = [(5,(x1+x2)/(2*width),(y1+y2)/(2*height),(x2-x1)/width,(y2-y1)/height)]
                    image.thumbnail((1280,1280))
                    stem = f'metal_scratch_{category}_{defect}_{file.stem}'
                    if split == 'train':
                        target = write_sample(root, stem, image, labels)
                        train.append(target)
                    else:
                        # Use a distinct image/label directory outside the training list.
                        target = write_sample(root, stem, image, labels, split='val')
                        val.append(target)
                existing_hashes.add(digest)
                rows.append({'source': category, 'defect': defect, 'split': split, 'sha256': digest,
                             'path': target, 'boxes': len(labels)})
    return train, val, rows


def source_validation_score(combined, original, supplemental):
    """Reward the weakest verified class/domain, then overall performance."""
    supported = [row['ap50'] for result in (combined, original, supplemental)
                 for row in result['per_class'].values() if row['support_boxes'] >= 10]
    return (min(supported), sum(supported)/len(supported), combined['map50_95'])


SURFACE11S_SHA256 = '2042dc5c50d748125f997fa7990f757d0c45efe4d3ec0baa49f73d70c399110c'


def recover_surface11s(source_root, destination):
    """Kaggle can mount the uploaded ZIP or its already extracted files."""
    member = 'improvement/surface/best.pt'
    for archive in sorted(source_root.rglob('surface-recovery.zip')):
        with zipfile.ZipFile(archive) as bundle:
            if member in bundle.namelist():
                body = bundle.read(member)
                if hashlib.sha256(body).hexdigest() == SURFACE11S_SHA256:
                    destination.write_bytes(body)
                    return destination
    # Kaggle extracts dataset ZIPs by default; verify the exact intended weights.
    for candidate in sorted(source_root.rglob('best.pt')):
        if 'surface-recovery-artifacts' not in str(candidate) and 'improvement/surface' not in str(candidate):
            continue
        if hashlib.sha256(candidate.read_bytes()).hexdigest() == SURFACE11S_SHA256:
            shutil.copyfile(candidate, destination)
            return destination
    return None


def surface_repair_main():
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'ultralytics==8.3.228'], check=True)
    import torch
    from ultralytics import YOLO
    from ultralytics.nn.tasks import DetectionModel
    from ultralytics.utils.torch_utils import intersect_dicts
    if not torch.cuda.is_available():
        raise RuntimeError('Surface repair requires GPU')
    start_time = time.monotonic()
    output = OUTPUT_ROOT / 'surface'
    output.mkdir(parents=True, exist_ok=True)
    base = prepare_dataset(next(SOURCE_ROOT.rglob('NEU-DET')), OUTPUT_ROOT / 'base_surface')
    roots = discover_expansions(SURFACE_NAMES, 2, 'surface')
    validate_group_splits(roots)
    combined, original, supplemental, audit = build_merged_dataset(base, roots, output / 'dataset', SURFACE_NAMES, 'surface')
    assert audit['split_images'] == {'train': 2538, 'val': 653, 'test': 949}, audit['split_images']
    data = yaml.safe_load(combined.read_text())
    train_images = Path(data['train']).read_text().splitlines()
    # The original approved split remains the only source of test images.
    hashes = set()
    for root in [base.parent, *roots]:
        hashes.update(membership_hashes(root).values())
        for split in ('train','val','test'):
            hashes.update(hashlib.sha256(path.read_bytes()).hexdigest() for path in image_paths(root, split))
    mvtec = next(p.parent for p in SOURCE_ROOT.rglob('metal_nut') if (p/'ground_truth').is_dir() and (p.parent/'screw').is_dir())
    extra_root = OUTPUT_ROOT / 'metal_scratch'
    new_train, new_val, new_rows = prepare_metal_scratches(mvtec, extra_root, hashes)
    crops, crop_counts = detail_crops(train_images + new_train, OUTPUT_ROOT / 'detail_crops')
    # Preserve exposure to the two weak NEU classes, which receive no new
    # crop or MVTec samples. This is train-only repetition, not added unique data.
    repeated = [path for path in train_images if '/base_surface/' in path and
                any(int(row[0]) in (0, 4) for row in load_boxes(Path(path)))]
    all_train = train_images + new_train + crops + repeated
    train_list = output / 'dataset/train_repair.txt'
    train_list.write_text('\n'.join(all_train)+'\n')
    repaired_data = output / 'dataset/repair.yaml'
    repaired_data.write_text(yaml.safe_dump({**data, 'train': str(train_list)}, sort_keys=False))
    new_val_list = output / 'dataset/metal_scratch_val.txt'
    new_val_list.write_text('\n'.join(new_val)+'\n')
    new_val_yaml = output / 'dataset/metal_scratch_val.yaml'
    new_val_yaml.write_text(yaml.safe_dump({**data, 'val': str(new_val_list)}, sort_keys=False))
    audit.update({'additional_metal_scratch_train': len(new_train), 'additional_metal_scratch_val': len(new_val),
                  'additional_metal_scratch_membership': new_rows, 'detail_crop_count': len(crops),
                  'detail_crop_boxes': crop_counts, 'weak_neu_train_repeats': len(repeated), 'effective_train_images': len(all_train),
                  'original_validation_test_unchanged': True})
    (output / 'dataset/data_audit.json').write_text(json.dumps(audit,indent=2))
    print(json.dumps({k:v for k,v in audit.items() if k in ('split_images','additional_metal_scratch_train','additional_metal_scratch_val','detail_crop_count','detail_crop_boxes','weak_neu_train_repeats','effective_train_images')},indent=2),flush=True)
    previous = find_checkpoint(SURFACE_NAMES, 'inspectai-surface-exp1222-s1')
    start_path = OUTPUT_ROOT / 'surface11s-initial.pt'
    start = recover_surface11s(SOURCE_ROOT, start_path)
    if start is not None:
        model = YOLO(str(start))
        assert checkpoint_names(model) == SURFACE_NAMES
        target = DetectionModel(model.model.yaml, nc=len(SURFACE_NAMES), verbose=False).state_dict()
        assert len(intersect_dicts(model.model.state_dict(), target)) == len(target), 'Incomplete checkpoint initialization'
        initialization = 'verified recovered 6-class YOLO11s'
        start_digest = hashlib.sha256(start.read_bytes()).hexdigest()
    else:
        # The official YOLO11s checkpoint remains a valid warm start if the
        # private legacy artifact is absent. Its detection head is adapted to 6 classes.
        print('Recovery checkpoint absent; initializing from COCO YOLO11s', flush=True)
        model = YOLO('yolo11s.pt')
        assert model.model.yaml.get('scale') == 's' and len(checkpoint_names(model)) == 80
        start = Path(model.ckpt_path)
        start_digest = hashlib.sha256(start.read_bytes()).hexdigest()
        initialization = 'COCO pretrained YOLO11s, adapted to six labels'
    print(f'YOLO11s initialization: {initialization}', flush=True)
    support = audit['annotation_support']
    old_support = audit['original_annotation_support']
    extra_support = audit['supplemental_annotation_support']
    select_path = output / 'best_weakest.pt'
    best_score = -1.0
    train_size = 768
    experiment = {'mode':'surface','architecture':'YOLO11s','training_imgsz':train_size,'imgsz':train_size,
                  'start_sha256':start_digest,'initialization':initialization,'epochs_max':120,
                  'training_hours_max':3.5,'test_used_for_selection':False,
                  'selection_metric':'weakest supported class/domain AP50, then mean AP50 and combined AP50-95',
                  'training_recipe':'original expanded train plus MVTec metal scratch masks, detail crops and NEU crack/scale reweighting; frozen original holdouts'}
    (output/'experiment.json').write_text(json.dumps(experiment,indent=2))
    def save_best(trainer):
        nonlocal best_score
        payload = metric_payload(trainer.validator.metrics, SURFACE_NAMES, support['val'])
        score = payload['min_supported_class_ap50']
        if score is not None and score > best_score:
            best_score = score
            shutil.copyfile(trainer.last, select_path)
            print(f'Best minimum validation AP50 at epoch {trainer.epoch+1}: {score:.4f}',flush=True)
        if time.monotonic()-start_time >= 3.5*3600:
            trainer.stop = True
    model.add_callback('on_model_save',save_best)
    model.train(data=str(repaired_data), epochs=120, patience=35, time=None, imgsz=train_size, batch=12, device=0,
                project=str(output),name='run',exist_ok=True,seed=42,workers=4,cache=False,plots=False,
                optimizer='AdamW',lr0=.001,lrf=.04,warmup_epochs=3,warmup_bias_lr=.001,
                weight_decay=.0005,mosaic=.15,close_mosaic=12,scale=.15,translate=.03,
                fliplr=.5,flipud=.25,degrees=4.0,shear=0.0,hsv_h=0.0,hsv_s=.15,hsv_v=.20)
    run = output/'run'
    choices = []
    for path in [previous,run/'weights/best.pt',select_path,run/'weights/last.pt']:
        if not path.is_file():continue
        for size in ((416,768,1024) if path == previous else (768,1024)):
            vals = {key:evaluate(path,ds,'val',SURFACE_NAMES,sp,output,f'val_{len(choices)}_{key}',imgsz=size)
                    for key,ds,sp in [('combined',combined,support),('original',original,old_support),('supplemental',supplemental,extra_support)]}
            score = source_validation_score(vals['combined'],vals['original'],vals['supplemental'])
            choices.append({'path':str(path),'imgsz':size,'score':score,'validation':vals})
            print(json.dumps({'candidate':path.name,'size':size,'source_aware_score':score}),flush=True)
    selected = max(choices,key=lambda row:row['score'])
    best = output/'best.pt'
    shutil.copyfile(selected['path'],best)
    experiment['imgsz'] = selected['imgsz']
    experiment['selected_checkpoint'] = selected['path']
    tests = {key:evaluate(best,ds,'test',SURFACE_NAMES,sp,output,f'test_{key}',imgsz=selected['imgsz'])
             for key,ds,sp in [('combined',combined,support),('original',original,old_support),('supplemental',supplemental,extra_support)]}
    new_support = {'val':dict(Counter('surface_scratch' for row in new_rows if row['split']=='val' and row['boxes']))}
    new_val_result = evaluate(best,new_val_yaml,'val',SURFACE_NAMES,new_support,output,'metal_scratch_heldout',imgsz=selected['imgsz'])
    report = {'experiment':experiment,'selected_validation':selected['validation']['combined'],
              'selected_validation_by_source':selected['validation'],'candidate_validation_scores':choices,
              'test':tests,'new_metal_scratch_validation':new_val_result,
              'selected_checkpoint_sha256':hashlib.sha256(best.read_bytes()).hexdigest(),
              'goal_reached_on_combined_test':tests['combined']['all_classes_ap50_at_least_85'],
              'selection_split':'val','test_used_for_selection':False,'deployed':False}
    (output/'metrics.json').write_text(json.dumps(report,indent=2,allow_nan=False))
    shutil.copyfile(run/'results.csv',output/'results.csv')
    with zipfile.ZipFile(OUTPUT_ROOT/'results_bundle.zip','w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as archive:
        for name in ('best.pt','metrics.json','results.csv','dataset/data_audit.json'):
            archive.write(output/name,arcname=f'surface/{name}')
    for directory in (run,OUTPUT_ROOT/'base_surface',extra_root,OUTPUT_ROOT/'detail_crops',output/'dataset'):
        shutil.rmtree(directory,ignore_errors=True)
    for path in (select_path,start_path): path.unlink(missing_ok=True)
    print(json.dumps({'selected':selected['path'],'imgsz':selected['imgsz'],'test':tests},indent=2),flush=True)
