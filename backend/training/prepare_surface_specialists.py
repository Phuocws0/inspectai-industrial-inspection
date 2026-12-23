"""Prepare surface datasets with unchanged product holdouts and separate labels.

Source images are the previously verified NEU conversion and 3CAD expansion.
The two YAML variants are explicit so training can isolate an augmentation change.
No model is trained and no serving checkpoint is modified here.
"""
import argparse
import hashlib
import json
import os
import random
import shutil
from collections import Counter
from pathlib import Path

import numpy as np
import yaml
from PIL import Image

from backend.training.expanded_training_core import SURFACE_NAMES, box_signature
from backend.training.train_surface_expanded_repair import clip_crop_boxes, write_sample

ROOT = Path(__file__).resolve().parents[1] / 'data/training'
SPLITS = ('train', 'val', 'test')
ALUMINUM_CLASSES = ('surface_pitting', 'surface_scratch')


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_boxes(path):
    if not path.is_file():
        raise FileNotFoundError(path)
    box_signature(path)  # Validate original coordinates before copying them without rounding.
    boxes = [(int(row[0]), *row[1:]) for row in
             (tuple(map(float, line.split())) for line in path.read_text().splitlines() if line.strip())]
    if any(row[0] >= len(SURFACE_NAMES) for row in boxes):
        raise ValueError(f'Unexpected label in {path}')
    return boxes


def copy_sample(source, target, boxes, split):
    image = target / 'images' / split / source.name
    label = target / 'labels' / split / (source.stem + '.txt')
    image.parent.mkdir(parents=True, exist_ok=True)
    label.parent.mkdir(parents=True, exist_ok=True)
    if image.exists():
        if sha256(source) != sha256(image):
            raise ValueError(f'Existing image differs: {image}')
    else:
        try:
            os.link(source, image)
        except OSError:
            shutil.copyfile(source, image)
    label.write_text(''.join(f'{int(c)} {x:.6f} {y:.6f} {w:.6f} {h:.6f}\n' for c,x,y,w,h in boxes))
    return image


def write_yaml(root, names, name='data.yaml', train='images/train'):
    (root / name).write_text(yaml.safe_dump({
        'path': str(root.resolve()), 'train': str(train), 'val': 'images/val', 'test': 'images/test',
        'names': {i: label for i, label in enumerate(names)},
    }, sort_keys=False))


def write_variant(root, names, variant, augmented):
    train = root / f'train_{variant}.txt'
    files = sorted((root/'images/train').glob('*.jpg')) + sorted(augmented)
    train.write_text(''.join(str(p.resolve())+'\n' for p in files))
    write_yaml(root, names, f'data_{variant}.yaml', train.resolve())


def audit_rows(rows, names):
    hashes = {}
    splits = {}
    for split in SPLITS:
        records = [r for r in rows if r['split'] == split]
        for row in records:
            h = row['sha256']
            if h in hashes:
                raise ValueError(f'Duplicate image: {row["image"]} and {hashes[h]}')
            hashes[h] = row['image']
        counts = Counter(names[b[0]] for r in records for b in r['boxes'])
        splits[split] = {'images':len(records),
                         'target_negative_images':sum(not r['boxes'] for r in records),
                         'known_other_defect_images':sum(not r['boxes'] and bool(r.get('original_boxes')) for r in records),
                         'boxes':dict(counts)}
    return splits


def prepare_steel(source, root):
    rows = []
    removed_train_duplicate_boxes = []
    for split in SPLITS:
        for image in sorted((source/'images'/split).glob('*.jpg')):
            if split == 'train' and image.stem == 'patches_105':
                # The earlier merged dataset retained patches_101 for this conflicting duplicate.
                assert sha256(image) == sha256(image.with_name('patches_101.jpg'))
                continue
            boxes = read_boxes(source/'labels'/split/(image.stem+'.txt'))
            if split == 'train':
                unique = list(dict.fromkeys(boxes))
                if len(unique) != len(boxes):
                    removed_train_duplicate_boxes.append({'image': image.name, 'removed': len(boxes) - len(unique)})
                boxes = unique
            target = copy_sample(image, root, boxes, split)
            rows.append(dict(image=str(target.relative_to(root)), split=split, sha256=sha256(image), boxes=boxes))
    audit = audit_rows(rows, SURFACE_NAMES)
    if [audit[s]['images'] for s in SPLITS] != [1223, 216, 360]:
        raise ValueError(f'Unexpected steel split: {audit}')
    write_yaml(root, SURFACE_NAMES)
    rng = random.Random(42)
    augmented = []
    for row in rows:
        if row['split'] != 'train' or not any(b[0] in (0,4) for b in row['boxes']):
            continue
        image = root / row['image']
        with Image.open(image) as im:
            pixels = np.array(im.convert('RGB'), dtype=np.float32)/255
        # Mild gamma/contrast and exposure perturbations; no geometry change.
        gamma = rng.uniform(.9, 1.35)
        contrast = rng.uniform(.85, 1.15)
        brightness = rng.uniform(.65, .95)
        pixels = (np.power(pixels, gamma) - .5)*contrast + .5
        pixels = np.clip(pixels*brightness, 0, 1)
        result = Image.fromarray(np.round(pixels*255).astype(np.uint8))
        augmented.append(Path(write_sample(root, image.stem+'_photometric', result, row['boxes'], split='train_lighting')))
    write_variant(root, SURFACE_NAMES, 'lighting', augmented)
    return rows, {'splits':audit, 'removed_train_duplicate_boxes':removed_train_duplicate_boxes,
                  'augmentation': {'variant':'lighting', 'train_only':True,
                                    'images':len(augmented), 'parent_classes':['surface_crack','rolled_in_scale']}}


def prepare_aluminum(source, membership, root):
    rows=[]
    group_splits, excluded = {}, Counter()
    mapping = {SURFACE_NAMES.index(label): i for i,label in enumerate(ALUMINUM_CLASSES)}
    for rec in membership:
        if rec['mode'] != 'surface' or rec['source'] != '3cad':
            continue
        split, group = rec['split'], rec['group']
        if group_splits.setdefault(group,split) != split:
            raise ValueError(f'Product crosses holdouts: {group}')
        image = source / rec['image']
        label = source / rec['image'].replace('images/','labels/').replace('.jpg','.txt')
        original = read_boxes(label)
        if len(original) != rec['boxes']:
            raise ValueError(f'Annotation count changed: {image}')
        boxes=[]
        for c,*geom in original:
            if c in mapping:
                boxes.append((mapping[c],*geom))
            else:
                excluded[(split,SURFACE_NAMES[c])] += 1
        target=copy_sample(image,root,boxes,split)
        rows.append(dict(image=str(target.relative_to(root)),split=split,sha256=sha256(image),
                         original_sha256=rec['original_sha256'],group=group,identity=rec['identity'],
                         boxes=boxes,original_boxes=original))
    audit=audit_rows(rows,ALUMINUM_CLASSES)
    if [audit[s]['images'] for s in SPLITS] != [1204,394,546]:
        raise ValueError(f'Unexpected aluminum split: {audit}')
    if len({r['original_sha256'] for r in rows})!=len(rows):
        raise ValueError('Duplicate original 3CAD image')
    write_yaml(root,ALUMINUM_CLASSES)
    rng=random.Random(42)
    augmented=[]; crop_counts=Counter()
    for row in rows:
        if row['split']!='train' or not row['boxes']:
            continue
        path=root/row['image']
        with Image.open(path) as im:
            w,h=im.size
            anchor=min(row['boxes'],key=lambda b:b[3]*b[4])
            _,x,y,bw,bh=anchor
            seen=set()
            for size in (512,768):
                cw,ch=min(size,w),min(size,h)
                if cw==w and ch==h or bw*w>cw or bh*h>ch:continue
                for attempt in range(4):
                    jitter = .12 if attempt<3 else 0.
                    cx=x*w+rng.uniform(-jitter,jitter)*cw
                    cy=y*h+rng.uniform(-jitter,jitter)*ch
                    left=max(0,min(w-cw,round(cx-cw/2)));top=max(0,min(h-ch,round(cy-ch/2)))
                    rect=(left,top,left+cw,top+ch)
                    if rect in seen:continue
                    if not (left <= (x-bw/2)*w and (x+bw/2)*w <= rect[2]
                            and top <= (y-bh/2)*h and (y+bh/2)*h <= rect[3]):continue
                    boxes=clip_crop_boxes(row['boxes'],w,h,rect)
                    if not boxes:continue
                    seen.add(rect)
                    augmented.append(Path(write_sample(root,path.stem+f'_detail_{size}',im.crop(rect),
                                                       boxes,split='train_detail')))
                    crop_counts.update(ALUMINUM_CLASSES[b[0]] for b in boxes)
                    break
    write_variant(root,ALUMINUM_CLASSES,'detail',augmented)
    return rows, {'splits':audit,'group_splits':group_splits,
                  'out_of_scope_boxes':{f'{s}/{c}':n for (s,c),n in excluded.items()},
                  'augmentation':{'variant':'detail','train_only':True,'images':len(augmented),'boxes':dict(crop_counts)}}


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',type=Path,default=ROOT/'surface-specialists')
    args=parser.parse_args()
    membership=json.loads((ROOT/'expansion/results/3cad/expansion_membership.json').read_text())
    args.output.mkdir(parents=True,exist_ok=True)
    for name,builder in [('surface_steel',lambda target:prepare_steel(ROOT/'surface/dataset',target)),
                         ('surface_aluminum',lambda target:prepare_aluminum(ROOT/'surface-audit',membership,target))]:
        root=args.output/name
        root.mkdir(exist_ok=True)
        rows,audit=builder(root)
        (root/'membership.json').write_text(json.dumps(rows,indent=2))
        (root/'data_audit.json').write_text(json.dumps(audit,indent=2))
        print(name,json.dumps(audit,indent=2),flush=True)


if __name__=='__main__':
    main()
