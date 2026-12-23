"""Audit the Tianchi classification mirror using image-level labels only.

Match clean profiles to the pitting group by downsampled visual appearance.
No localization is assigned from image labels or model predictions.
"""
import hashlib
import io
import json
import re
import zipfile
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

from backend.training.prepare_surface_specialists import ROOT

SOURCE = ROOT/'surface-specialists/external/tianchi-source'
ARCHIVE = SOURCE/'aluminum-profile-surface-defects-data-set.zip'
OUTPUT = SOURCE/'image-level-audit'


def date(name):
    match = re.search(r'2018\d{4}', name)
    if not match:
        raise ValueError(f'Image capture date missing: {name}')
    return match.group()


def descriptor(raw):
    with Image.open(io.BytesIO(raw)) as image:
        image.draft('RGB',(320,240))
        return np.asarray(image.convert('RGB').resize((32,24),Image.Resampling.BILINEAR),
                          dtype=np.float32).ravel()/255.


def prepare():
    OUTPUT.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(ARCHIVE) as archive:
        names=sorted(n for n in archive.namelist() if n.lower().endswith('.jpg'))
        pitting=[n for n in names if '/pitting/' in n]
        clean=[n for n in names if '/Clean sample/' in n]
        if len(pitting)!=54 or len(clean)!=1018:
            raise ValueError('Unexpected Tianchi classification mirror contents')
        positive=np.stack([descriptor(archive.read(n)) for n in pitting])
        negative=np.stack([descriptor(archive.read(n)) for n in clean])
        # Greedy one-to-one match of coarse appearance; not a claim of physical identity.
        distances=np.stack([np.mean((negative-row)**2,axis=1) for row in positive])
        matches={}
        work=distances.copy()
        for _ in pitting:
            i,j=np.unravel_index(work.argmin(),work.shape)
            matches[i]=j
            work[i,:]=np.inf
            work[:,j]=np.inf
        rows=[]
        known_sha=set()
        for index, name in enumerate(pitting):
            for label,path in [(1,name),(0,clean[matches[index]])]:
                data=archive.read(path)
                digest=hashlib.sha256(data).hexdigest()
                if digest in known_sha:
                    raise ValueError('Duplicate image in matched source audit')
                known_sha.add(digest)
                target=OUTPUT/f'{index:03}_{label}.jpg'
                target.write_bytes(data)
                rows.append({'image':target.name,'source_path':path,'image_label':label,
                             'capture_date':date(path),'sha256':digest,'match_id':index,
                             'appearance_distance':float(distances[index,matches[index]]),
                             'bbox_available':False})
    classes=Counter(n.split('/')[1] for n in names)
    audit={'source':'https://www.kaggle.com/datasets/weihaoreal/aluminum-profile-surface-defects-data-set',
           'original':'https://tianchi.aliyun.com/dataset/140666',
           'source_classes':dict(classes),
           'total_images':len(names),
           'source_pitting_images':len(pitting),
           'source_clean_images':len(clean),
           'source_pitting_capture_dates':dict(Counter(date(n) for n in pitting)),
           'source_clean_capture_dates':dict(Counter(date(n) for n in clean)),
           'matched_images':len(rows),
           'box_annotations':0,
           'use':'image-level external diagnostic only; do not add to YOLO detection train',
           'limitation':'Capture dates do not overlap between clean and pitting images; different parts and lighting may confound image-level performance.'}
    (OUTPUT/'membership.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2))
    (OUTPUT/'audit.json').write_text(json.dumps(audit,indent=2))
    sheet=Image.new('RGB',(1200,1200),'white');draw=ImageDraw.Draw(sheet)
    for i,pair in enumerate(range(0,54,7)):
        for j in range(2):
            row=rows[pair*2+j]
            with Image.open(OUTPUT/row['image']) as im:
                im.thumbnail((290,140))
                x=(i%2)*600+j*300;y=(i//2)*300
                sheet.paste(im,(x,y))
                draw.text((x+3,y+145),f"{row['image']} / {row['capture_date']}",fill='black')
    sheet.save(OUTPUT/'matched_review.jpg')
    print(json.dumps(audit,indent=2),flush=True)
    return rows


def evaluate(rows):
    import cv2
    import torch
    from ultralytics import YOLO
    torch.set_num_threads(4)
    base=ROOT/'expanded-training'
    pilot=ROOT/'surface-specialists/pitting-cpu-pilot'
    checkpoints={
        'S2':(base/'exp1222-s2/results/surface/best.pt',3),
        'aluminum_v1':(base/'exp1222-aluminum-specialist/results/surface_aluminum/best.pt',0),
        'cpu_control':(pilot/'control/weights/last.pt',0),
        'cpu_followup':(pilot/'followup/weights/last.pt',0)
    }
    report={}
    for name,(path,category) in checkpoints.items():
        model=YOLO(str(path))
        assert model.names[category]=='surface_pitting'
        values=[]
        for offset in range(0,len(rows),8):
            batch=rows[offset:offset+8]
            frames=[cv2.imread(str(OUTPUT/r['image'])) for r in batch]
            predictions=model.predict(frames,imgsz=768,conf=.001,iou=.7,max_det=300,
                                      classes=[category],device='cpu',verbose=False)
            values.extend(float(p.boxes.conf.max()) if len(p.boxes) else 0. for p in predictions)
        scores=np.asarray(values)
        labels=np.asarray([r['image_label'] for r in rows])
        positive=scores[labels==1];negative=scores[labels==0]
        auc=float(((positive[:,None]>negative[None,:])+.5*(positive[:,None]==negative[None,:])).mean())
        report[name]={'checkpoint_sha256':hashlib.sha256(path.read_bytes()).hexdigest(),
                      'image_auc':auc,'flagged_pitting_at_025':int(sum(positive>=.25)),
                      'flagged_clean_at_025':int(sum(negative>=.25)),
                      'positive_images':len(positive),'clean_images':len(negative),
                      'image_max_confidence':values}
        (OUTPUT/'image_level_metrics.json').write_text(json.dumps(report,indent=2))
        print(name,{k:v for k,v in report[name].items() if k!='image_max_confidence'},flush=True)
        del model


if __name__=='__main__':
    evaluate(prepare())
