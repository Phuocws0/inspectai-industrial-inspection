"""Check the aluminum specialist's YOLO labels against original 3CAD annotations."""
import json
from collections import Counter, defaultdict
from pathlib import Path
from statistics import median

import numpy as np
from PIL import Image

from backend.training.prepare_3cad import PITTING, SCRATCHES
from backend.training.prepare_surface_specialists import ROOT
from backend.training.train_surface_expanded_repair import load_boxes

BASE = ROOT/'surface-specialists'
ORIGINAL = BASE/'surface_aluminum'
RECOVERY = BASE/'external/3cad-pit-recovery'
FOLLOWUP = BASE/'external/pitting-followup'


def sorted_boxes(boxes):
    return np.asarray(sorted(tuple(b) for b in boxes),dtype=float).reshape(-1,5)


def main():
    source={}
    for file in sorted((ROOT/'expansion/3cad/3cad').glob('Aluminum*/bbox_annos.json')):
        for row in json.loads(file.read_text()):
            kind,name=row['name'].rsplit('-',1)
            key=f'3cad/{file.parent.name}/test/{kind}/{name}'
            if key in source:
                raise ValueError(f'Duplicate source identity {key}')
            source[key]=row

    audit={}
    for name,root in [('original',ORIGINAL),('recovered',RECOVERY)]:
        census=Counter()
        sizes=defaultdict(list)
        rows=json.loads((root/'membership.json').read_text())
        for row in rows:
            expected=[]
            annotation=source.get(row['identity'])
            if annotation:
                w,h=annotation['resized_width'],annotation['resized_height']
                for box in annotation['bboxes']:
                    label=box['label'].strip().lower()
                    if label not in PITTING|SCRATCHES:
                        continue
                    x1,y1,x2,y2=box['bbox_2d']
                    x1,y1,x2,y2=max(0,x1),max(0,y1),min(w,x2),min(h,y2)
                    if x2<=x1 or y2<=y1:
                        raise ValueError(f'Invalid source box {row["identity"]}')
                    category=int(label in SCRATCHES)
                    expected.append([category,(x1+x2)/(2*w),(y1+y2)/(2*h),(x2-x1)/w,(y2-y1)/h])
                    census[(row['split'],row['group'],label)]+=1

            actual=sorted_boxes(load_boxes(root/row['image']))
            expected=sorted_boxes(expected)
            if actual.shape!=expected.shape or not np.allclose(actual,expected,atol=1e-6,rtol=0):
                raise ValueError(f'YOLO annotation differs from source: {row["identity"]}')
            if not np.allclose(actual,sorted_boxes(row['boxes']),atol=1e-6,rtol=0):
                raise ValueError(f'YOLO annotation differs from manifest: {row["identity"]}')

            if any(b[0]==0 for b in row['boxes']):
                with Image.open(root/row['image']) as image:
                    w,h=image.size
                scale=768/max(w,h)
                for c,_,_,bw,bh in row['boxes']:
                    if c==0:
                        sizes[(row['split'],row['group'])].append(min(bw*w,bh*h)*scale)
        audit[name]={'checked_images':len(rows),
                     'target_labels_by_group':{'/'.join(k):v for k,v in sorted(census.items())},
                     'pitting_size_at_768':{'/'.join(k):{'boxes':len(v),
                         'median_min_edge':median(v),'min_edge_below_16':sum(x<16 for x in v)}
                         for k,v in sorted(sizes.items())}}

    crop_sizes=[]
    rows=json.loads((FOLLOWUP/'membership.json').read_text())
    for row in rows:
        if row.get('augmentation')!='pitting_detail':
            continue
        with Image.open(FOLLOWUP/row['image']) as image:
            w,h=image.size
        for c,_,_,bw,bh in row['boxes']:
            if c==0:
                crop_sizes.append(min(bw*w,bh*h)*768/max(w,h))
    audit['followup_crops']={'boxes':len(crop_sizes),'median_min_edge':median(crop_sizes),
                             'min_edge_below_16':sum(v<16 for v in crop_sizes)}
    audit['status']='source and manifest box coordinates verified for original and recovered images'
    (BASE/'aluminum_label_audit.json').write_text(json.dumps(audit,indent=2))
    print(json.dumps(audit,indent=2))


if __name__=='__main__':
    main()
