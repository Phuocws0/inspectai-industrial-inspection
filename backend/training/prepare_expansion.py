"""Build supplemental YOLO data from annotated industrial datasets.

Keep source-specific groups, labels, and manifests. Old holdouts are not changed.
Runs locally or as a data-preparation-only Kaggle script.
"""
import argparse
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from PIL import Image

ANOMALY_NAMES = ['missing_component', 'extra_component', 'wrong_component', 'incorrect_assembly',
                 'structural_damage', 'connector_damage', 'surface_contamination']
SURFACE_NAMES = ['surface_crack', 'surface_inclusion', 'surface_patch', 'surface_pitting',
                 'rolled_in_scale', 'surface_scratch']

MVTEC_MAP = {
    'cable': {'bent_wire': 'connector_damage', 'cut_inner_insulation': 'connector_damage',
              'cut_outer_insulation': 'connector_damage', 'poke_insulation': 'connector_damage',
              'missing_wire': 'missing_component', 'missing_cable': 'missing_component',
              'cable_swap': 'wrong_component'},
    'metal_nut': {'bent': 'structural_damage'},
    'transistor': {'bent_lead': 'connector_damage', 'cut_lead': 'connector_damage',
                   'damaged_case': 'structural_damage'},
}
GC10_MAPS = {
    'anomalies': {'punching_hole': 'structural_damage', 'crescent_gap': 'structural_damage',
                  'crease': 'structural_damage', 'waist_folding': 'structural_damage',
                  'oil_spot': 'surface_contamination', 'water_spot': 'surface_contamination'},
    'surface': {'inclusion': 'surface_inclusion', 'rolled_pit': 'surface_pitting'},
}


def box(label, x1, y1, x2, y2, width, height):
    x1, y1, x2, y2 = max(0, x1), max(0, y1), min(width, x2), min(height, y2)
    if not (width > 0 and height > 0 and x2 > x1 and y2 > y1):
        raise ValueError('Invalid bounding box')
    return label, (x1+x2)/(2*width), (y1+y2)/(2*height), (x2-x1)/width, (y2-y1)/height


def mvtec_records(root, category_maps=MVTEC_MAP):
    for category, mapping in category_maps.items():
        folder = root / category
        if not (folder / 'ground_truth').is_dir():
            raise ValueError(f'Missing MVTec category {category}')
        for partition in ('train', 'test'):
            for image in sorted((folder / partition).rglob('*.png')):
                kind = image.parent.name
                labels = []
                if kind != 'good':
                    if kind not in mapping:
                        continue  # mixed or unrelated anomaly: do not turn it into a negative
                    mask = folder / 'ground_truth' / kind / f'{image.stem}_mask.png'
                    with Image.open(image) as im:
                        size = im.size
                    with Image.open(mask) as im:
                        if im.size != size:
                            raise ValueError(f'Mask dimension mismatch {mask}')
                        pixels = np.asarray(im.convert('L'))
                    y, x = np.where(pixels > 0)
                    if len(x) == 0:
                        raise ValueError(f'Empty defect mask {mask}')
                    labels = [box(mapping[kind], int(x.min()), int(y.min()), int(x.max())+1,
                                  int(y.max())+1, *size)]
                identity = f'{category}/{partition}/{kind}/{image.name}'
                yield 'anomalies', image, labels, 'mvtec_ad', identity, identity


def gc10_records(root):
    images = defaultdict(list)
    for path in root.rglob('*'):
        if path.suffix.lower() in {'.jpg', '.jpeg', '.png'} and path.is_file():
            images[path.name].append(path)
    for annotation in sorted((root/'ann').glob('*.json')):
        data = json.loads(annotation.read_text())
        matches = images[annotation.name.removesuffix('.json')]
        if len(matches) != 1:
            print(f'Skip {annotation.name}: {len(matches)} matching images',flush=True)
            continue
        image = matches[0]
        with Image.open(image) as im:
            if im.size != (data['size']['width'], data['size']['height']):
                raise ValueError(f'GC10 dimensions disagree for {image.name}')
        objects = data['objects']
        if not objects:
            continue  # unlabeled GC10 images are not confirmed normal images
        # Source filenames contain a production/sequence identifier. Keep its
        # images in one split rather than randomly splitting adjacent frames.
        fields = image.stem.split('_')
        group = fields[2] if len(fields) >= 4 else image.stem
        for mode, mapping in GC10_MAPS.items():
            labels = []
            for obj in objects:
                title = obj['classTitle'].lower().replace(' ', '_')
                if obj['geometryType'] != 'rectangle' or title not in mapping:
                    break
                (x1,y1),(x2,y2) = obj['points']['exterior']
                labels.append(box(mapping[title], x1,y1,x2,y2,data['size']['width'],data['size']['height']))
            if len(labels) == len(objects):
                yield mode, image, labels, 'gc10_det', image.name, group


def group_split(source, group):
    number = int(hashlib.sha256(f'42:{source}:{group}'.encode()).hexdigest()[:8], 16) % 100
    return 'train' if number < 70 else 'val' if number < 85 else 'test'


def write_records(records, output):
    names = {'anomalies': ANOMALY_NAMES, 'surface': SURFACE_NAMES}
    manifest = {mode: defaultdict(lambda: defaultdict(lambda: {'images': 0, 'normal_images': 0, 'boxes': Counter()}))
                for mode in names}
    rows = []
    seen = defaultdict(set)
    for mode, image, labels, source, identity, group in records:
        split = group_split(source, group)
        digest = hashlib.sha256(image.read_bytes()).hexdigest()
        if digest in seen[mode]:
            continue
        seen[mode].add(digest)
        stem = f'{source}_{hashlib.sha256(identity.encode()).hexdigest()[:16]}'
        base = output / mode
        target = base/'images'/split/f'{stem}.jpg'
        label_path = base/'labels'/split/f'{stem}.txt'
        target.parent.mkdir(parents=True, exist_ok=True)
        label_path.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(image) as im:
            rgb = im.convert('RGB')
            rgb.thumbnail((1280,1280))
            rgb.save(target,quality=93)
        label_path.write_text(''.join(f'{names[mode].index(label)} {x:.6f} {y:.6f} {w:.6f} {h:.6f}\n'
                                      for label,x,y,w,h in labels))
        stat = manifest[mode][source][split]
        stat['images'] += 1
        stat['normal_images'] += int(not labels)
        stat['boxes'].update(label for label,*_ in labels)
        rows.append({'mode':mode,'source':source,'split':split,'group':group,'identity':identity,
                     'original_sha256':digest,'image':str(target.relative_to(output)), 'boxes':len(labels)})
    for mode, classes in names.items():
        base = output/mode
        for split in ('train','val','test'):
            (base/'images'/split).mkdir(parents=True,exist_ok=True)
            (base/'labels'/split).mkdir(parents=True,exist_ok=True)
        (base/'data.yaml').write_text(f'path: {base.resolve()}\ntrain: images/train\nval: images/val\ntest: images/test\nnames:\n'+
                                    ''.join(f'  {i}: {name}\n' for i,name in enumerate(classes)))
    (output/'expansion_manifest.json').write_text(json.dumps(manifest,indent=2))
    (output/'expansion_membership.json').write_text(json.dumps(rows,indent=2))
    (output/'sources.json').write_text(json.dumps({
        'mvtec_ad': {'source':'https://www.mvtec.com/research-teaching/datasets/mvtec-ad',
                    'mirror':'https://www.kaggle.com/datasets/ipythonx/mvtec-ad',
                    'license':'CC BY-NC-SA 4.0', 'changes':'Masks to bounding boxes, selected categories, resized images, new supervised splits'},
        'gc10_det': {'source':'https://github.com/lvxiaoming2019/GC10-DET-Metallic-Surface-Defect-Datasets',
                     'mirror':'https://www.kaggle.com/datasets/lirick/gc10-det',
                     'license':'Original authors permit research use with citation; Dataset Ninja documents CC BY 4.0',
                     'changes':'Selected rectangle annotations, remapped classes, resized images, grouped splits'},
    },indent=2))
    print(json.dumps(manifest,indent=2),flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source',type=Path,default=Path('/kaggle/input'))
    parser.add_argument('--output',type=Path,default=Path('/kaggle/working/expansion'))
    args = parser.parse_args()
    mvtec = next(p.parent for p in args.source.rglob('cable') if (p/'ground_truth').is_dir() and (p.parent/'metal_nut').is_dir())
    gc10 = next(p for p in args.source.rglob('GC10-DET') if (p/'ann').is_dir())
    args.output.mkdir(parents=True,exist_ok=True)
    from itertools import chain
    write_records(chain(mvtec_records(mvtec), gc10_records(gc10)),args.output)


if __name__ == '__main__':
    main()
