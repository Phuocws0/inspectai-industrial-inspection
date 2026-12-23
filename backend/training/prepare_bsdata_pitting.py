"""Convert the annotated BSData ball-screw images to detection labels.

Keep the two spindle types separate for the test split and hold complete
measurement locations out of type-2 training. Unannotated time-series images
are excluded. All output images retain the original JPEG bytes.
"""
import hashlib
import io
import json
import math
import re
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

from PIL import Image, ImageDraw

from backend.training.prepare_surface_specialists import ROOT

REVISION = '7204b28a621733c01cd75899ed9ea27f6ea0b9e3'
BASE = ROOT / 'surface-specialists/external'
SOURCE = BASE / 'bsdata-source'
OUTPUT = BASE / 'bsdata-pitting'


def main():
    tree = json.loads((SOURCE / 'tree.json').read_text())['tree']
    files = {row['path']: row for row in tree if row['type'] == 'blob'}
    prefix = f'BSData-{REVISION}/'
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(SOURCE / 'source.zip') as archive:
        def read(path):
            raw = archive.read(prefix + path)
            blob_hash = hashlib.sha1(f'blob {len(raw)}\0'.encode() + raw).hexdigest()
            if files[path]['sha'] != blob_hash:
                raise ValueError(f'Unexpected source content: {path}')
            return raw

        metadata = json.loads(read('image_data.json'))['images']
        annotated = [r for r in metadata if r['annotations']]

        # The type-2 images show repeated wear development on the same spindle.
        # Hold out complete locations, including all timestamps at each location.
        def group(row):
            if row['type'] == 1:
                return 'type-1'
            match = re.fullmatch(r'01_\d+_(\d+)_(\d+)_crop_\d+\.jpg', row['filename'])
            if row['type'] != 2 or not match:
                raise ValueError(f'Unknown image grouping: {row}')
            return 'type-2-' + '-'.join(match.groups())

        locations = sorted({group(r) for r in annotated if r['type'] == 2},
                           key=lambda g: hashlib.sha256(g.encode()).hexdigest())
        validation = set(locations[:3])
        seen = set()
        rows = []
        for row in annotated:
            location = group(row)
            split = 'test' if row['type'] == 1 else 'val' if location in validation else 'train'
            raw = read('data/' + row['filename'])
            annotation = json.loads(read('label/' + row['annotations']))
            digest = hashlib.sha256(raw).hexdigest()
            if digest in seen:
                raise ValueError(f'Duplicate original image: {row["filename"]}')
            seen.add(digest)
            with Image.open(io.BytesIO(raw)) as image:
                width, height = image.size
                image.verify()
            if (width, height) != (annotation['imageWidth'], annotation['imageHeight']):
                raise ValueError(f'Annotation size differs: {row["filename"]}')
            boxes = []
            polygons = []
            for shape in annotation['shapes']:
                if shape['label'] != 'Pitting' or shape['shape_type'] != 'polygon':
                    raise ValueError(f'Unexpected source annotation: {shape["label"]}')
                points = shape['points']
                if len(points) < 3 or any(not math.isfinite(v) for point in points for v in point):
                    raise ValueError(f'Invalid source polygon: {row["filename"]}')
                x, y = zip(*points)
                x1, y1, x2, y2 = max(0, min(x)), max(0, min(y)), min(width, max(x)), min(height, max(y))
                if x2 <= x1 or y2 <= y1:
                    raise ValueError(f'Empty source polygon: {row["filename"]}')
                boxes.append([0, (x1+x2)/(2*width), (y1+y2)/(2*height),
                              (x2-x1)/width, (y2-y1)/height])
                polygons.append(points)
            if not boxes:
                raise ValueError(f'Annotated image contains no targets: {row["filename"]}')
            image = Path('images') / split / ('bsdata_' + row['filename'])
            label = Path('labels') / split / image.with_suffix('.txt').name
            for path in (image, label):
                (OUTPUT / path).parent.mkdir(parents=True, exist_ok=True)
            (OUTPUT / image).write_bytes(raw)
            (OUTPUT / label).write_text(''.join(f'{c} {x:.8f} {y:.8f} {w:.8f} {h:.8f}\n'
                                                 for c, x, y, w, h in boxes))
            rows.append({'image': str(image), 'split': split, 'group': location,
                         'spindle_type': row['type'], 'identity': row['filename'],
                         'original_sha256': digest, 'sha256': digest,
                         'source_annotation': row['annotations'], 'boxes': boxes,
                         'source_polygons': polygons, 'wear_dev': row['wear_dev']})

    # Only a bounded number of timestamps per location should be replayed in
    # the small-budget transfer experiment. Keep the complete manifest for audit.
    train_groups = defaultdict(list)
    for row in rows:
        if row['split'] == 'train':
            train_groups[row['group']].append(row)
    sampled = []
    for group_rows in train_groups.values():
        ordered = sorted(group_rows, key=lambda r: r['identity'])
        count = min(10, len(ordered))
        indexes = [round(i * (len(ordered)-1) / max(1, count-1)) for i in range(count)]
        sampled.extend(ordered[i] for i in indexes)

    audit = {
        'source': 'https://github.com/2Obe/BSData',
        'revision': REVISION,
        'license': 'CC-BY-SA-4.0',
        'domain': 'ball-screw drives; independent of aluminum 3CAD',
        'unannotated_excluded': len(metadata) - len(annotated),
        'splits': {split: {'images': sum(r['split'] == split for r in rows),
                           'boxes': sum(len(r['boxes']) for r in rows if r['split'] == split),
                           'groups': sorted({r['group'] for r in rows if r['split'] == split})}
                   for split in ('train', 'val', 'test')},
        'bounded_train_rows': len(sampled),
        'bounded_train_boxes': sum(len(r['boxes']) for r in sampled),
    }
    if any(set(audit['splits'][x]['groups']) & set(audit['splits'][y]['groups'])
           for x, y in (('train', 'val'), ('train', 'test'), ('val', 'test'))):
        raise ValueError('Measurement location overlap')
    (OUTPUT / 'membership.json').write_text(json.dumps(rows, indent=2))
    (OUTPUT / 'audit.json').write_text(json.dumps(audit, indent=2))
    (OUTPUT / 'train_bounded.txt').write_text(''.join(str((OUTPUT / r['image']).resolve()) + '\n'
                                                       for r in sampled))
    (OUTPUT / 'LICENSE').write_bytes((SOURCE / 'LICENSE').read_bytes())
    # Audit a deterministic sample of TRAIN images only.
    sheet = Image.new('RGB', (1200, 800), 'white')
    draw = ImageDraw.Draw(sheet)
    sample = sorted(sampled, key=lambda r: r['identity'])
    for i in range(16):
        row = sample[round(i * (len(sample)-1) / 15)]
        with Image.open(OUTPUT / row['image']) as image:
            image = image.convert('RGB')
            image.thumbnail((290, 170))
            overlay = ImageDraw.Draw(image)
            w, h = image.size
            for _, x, y, bw, bh in row['boxes']:
                overlay.rectangle(((x-bw/2)*w, (y-bh/2)*h, (x+bw/2)*w, (y+bh/2)*h),
                                  outline='red', width=2)
            left, top = (i % 4) * 300, (i // 4) * 200
            sheet.paste(image, (left, top))
            draw.text((left+2, top+175), row['group'], fill='black')
    sheet.save(OUTPUT / 'train_review.jpg')
    print(json.dumps(audit, indent=2))


if __name__ == '__main__':
    main()
