"""Build a local follow-up for the aluminum specialist using audited train data."""
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path
import zipfile

from PIL import Image

from backend.training.prepare_surface_specialists import ALUMINUM_CLASSES, ROOT, copy_sample, write_yaml
from backend.training.train_surface_expanded_repair import clip_crop_boxes, load_boxes, write_sample

BASE = ROOT / 'surface-specialists'
ALUMINUM = BASE / 'surface_aluminum'
RECOVERY = BASE / 'external/3cad-pit-recovery'
FRAUNHOFER = BASE / 'external/fraunhofer-aluminum'
OUTPUT = BASE / 'external/pitting-followup'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def focused_crop(row, image_path, size):
    """Center the crop on the smallest pitting box and retain visible labels."""
    with Image.open(image_path) as image:
        w, h = image.size
        cw, ch = min(w, size), min(h, size)
        if (cw, ch) == (w, h):
            return None
        _, x, y, bw, bh = min((b for b in row['boxes'] if b[0] == 0), key=lambda b: b[3]*b[4])
        if bw*w > cw or bh*h > ch:
            return None
        left = max(0, min(w-cw, round(x*w-cw/2)))
        top = max(0, min(h-ch, round(y*h-ch/2)))
        rect = (left, top, left+cw, top+ch)
        boxes = clip_crop_boxes(row['boxes'], w, h, rect)
        if not boxes or not any(b[0] == 0 for b in boxes):
            return None
        path = Path(write_sample(OUTPUT, image_path.stem+f'_pit_{size}', image.crop(rect),
                                 boxes, split='train_detail'))
        return {'image': str(path.relative_to(OUTPUT)), 'boxes': boxes, 'sha256': digest(path),
                'split': 'train', 'group': row['group'], 'parent': row['identity'],
                'parent_sha256': row['original_sha256'], 'crop': list(rect),
                'augmentation': 'pitting_detail'}


def main():
    original_rows = json.loads((ALUMINUM / 'membership.json').read_text())
    recovery_rows = json.loads((RECOVERY / 'membership.json').read_text())
    source_rows = json.loads((ROOT/'expansion/results/3cad/expansion_membership.json').read_text())
    existing_sha = {r['original_sha256'] for r in source_rows}
    existing_identity = {r['identity'] for r in source_rows}
    train_groups = {r['group'] for r in original_rows if r['split'] == 'train'}
    if len(recovery_rows) != len({r['original_sha256'] for r in recovery_rows}):
        raise ValueError('Duplicate recovery candidates')
    for row in recovery_rows:
        if (row['original_sha256'] in existing_sha or row['identity'] in existing_identity
                or row['split'] != 'train' or row['group'] not in train_groups):
            raise ValueError('Recovery candidate conflicts with frozen source membership')
        if digest(RECOVERY/row['image']) != row['sha256']:
            raise ValueError('Recovery candidate image hash differs')

    OUTPUT.mkdir(parents=True, exist_ok=True)
    added = []
    for row in recovery_rows:
        path = RECOVERY / row['image']
        copy = OUTPUT/'images/train'/path.name
        if copy.is_file() and digest(copy) != row['sha256']:
            copy.unlink()  # Replace a stale derived copy with the audited original.
        copy = copy_sample(path, OUTPUT, row['boxes'], 'train')
        added.append({**row, 'image': str(copy.relative_to(OUTPUT)), 'sha256': digest(copy)})
        for size in (512, 768):
            crop = focused_crop(row, path, size)
            if crop:
                added.append(crop)

    # At most 40 additional small-defect views from each training family.
    # Keep all previous full images and detail crops, including scratch images.
    by_group = defaultdict(list)
    for row in original_rows:
        if row['split'] == 'train' and any(b[0] == 0 for b in row['boxes']):
            by_group[row['group']].append(row)
    for group in sorted(by_group):
        ordered = sorted(by_group[group], key=lambda r: min(b[3]*b[4] for b in r['boxes'] if b[0] == 0))
        made = 0
        for row in ordered:
            crop = focused_crop(row, ALUMINUM / row['image'], 384)
            if crop:
                added.append(crop)
                made += 1
            if made == 40:
                break

    base_paths = [Path(line) for line in (ALUMINUM/'train_detail.txt').read_text().splitlines()]
    external = json.loads((FRAUNHOFER/'membership.json').read_text())
    ext_train = [r for r in external['images'] if r['split'] == 'train'] + external['train_crops']
    for row in ext_train:
        path = FRAUNHOFER / row['image']
        if digest(path) != row['sha256']:
            raise ValueError('External aluminum image hash differs')
        base_paths.append(path)
    if len(base_paths) != 2527:
        raise ValueError('Unexpected baseline row count')
    new_paths = [OUTPUT/r['image'] for r in added]
    if len(set(base_paths+new_paths)) != len(base_paths+new_paths):
        raise ValueError('Duplicate list entry')
    base_boxes = Counter(int(b[0]) for path in base_paths for b in load_boxes(path))
    new_boxes = Counter(int(b[0]) for row in added for b in row['boxes'])
    train_list = ALUMINUM/'train_pitting_followup.txt'
    train_list.write_text(''.join(str(p.resolve())+'\n' for p in base_paths+new_paths))
    write_yaml(ALUMINUM, ALUMINUM_CLASSES, 'data_pitting_followup.yaml', train_list.resolve())
    audit = {
        'original_3cad_pitting_boxes_before': 368,
        'original_3cad_pitting_boxes_after': 368 + sum(b[0] == 0 for r in recovery_rows for b in r['boxes']),
        'new_original_images': len(recovery_rows),
        'added_detail_views': len(added)-len(recovery_rows),
        'base_train_rows': len(base_paths),
        'total_train_rows': len(base_paths+new_paths),
        'base_train_boxes': dict(base_boxes),
        'added_train_boxes': dict(new_boxes),
        'total_train_boxes': dict(base_boxes+new_boxes),
        'unchanged_3cad_val_images': sum(r['split']=='val' for r in original_rows),
        'unchanged_3cad_test_images': sum(r['split']=='test' for r in original_rows),
        'unchanged_fraunhofer_test_images': sum(r['split']=='test' for r in external['images']),
        'independent_new_aluminum_family': False,
    }
    (OUTPUT/'membership.json').write_text(json.dumps(added, indent=2))
    (OUTPUT/'data_audit.json').write_text(json.dumps(audit, indent=2))
    # Prepare a standalone artifact for a later, explicitly selected checkpoint.
    archive = OUTPUT/'pitting-followup.zip'
    with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as bundle:
        for name in ('membership.json', 'data_audit.json'):
            bundle.write(OUTPUT/name, name)
        for row in added:
            image = Path(row['image'])
            label = Path(str(image).replace('images/', 'labels/')).with_suffix('.txt')
            for name in (image, label):
                bundle.write(OUTPUT/name, str(name))
    print(json.dumps(audit, indent=2))


if __name__ == '__main__':
    main()
