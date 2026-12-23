"""Mine candidate hard negatives from the 3CAD *training* split on CPU.

A proposal is never automatically declared a negative. It must be visually
reviewed and checked against the available annotation and source mask.
"""
import argparse
import hashlib
import json
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np
from ultralytics import YOLO

from backend.training.audit_surface_regression import ROOT, overlap


def selected_training_images(rows, sample_per_group):
    groups = defaultdict(list)
    for row in rows:
        if row['split'] != 'train':
            continue
        labels = {box[0] for box in row['boxes']}
        kind = 'pitting' if 0 in labels else ('scratch' if labels else 'target_negative')
        groups[(row['group'],kind)].append(row)
    result = []
    for group, samples in sorted(groups.items()):
        samples.sort(key=lambda r:hashlib.sha256(('hard-negative-v1/42/'+r['identity']).encode()).digest())
        result.extend(samples[:sample_per_group])
    return result


def absolute_boxes(labels, w, h):
    rows = np.asarray(labels,dtype=float).reshape(-1,5)
    x,y,bw,bh = rows[:,1:].T
    return np.column_stack(((x-bw/2)*w,(y-bh/2)*h,(x+bw/2)*w,(y+bh/2)*h,rows[:,0]))


def candidates(pred, truth):
    if not len(pred):
        return []
    # Any overlap with a known defect is reserved for positive/ambiguous examples.
    iou = overlap(truth,pred)
    max_iou = iou.max(axis=0,initial=0)
    left = np.maximum(truth[:,None,:2], pred[None,:,:2])
    right = np.minimum(truth[:,None,2:4], pred[None,:,2:4])
    intersects = np.prod(np.maximum(0,right-left),axis=2).max(axis=0,initial=0)>0
    eligible=(pred[:,5]==3)&(pred[:,4]>=.25)&(max_iou<.10)&~intersects
    return pred[eligible].tolist()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sample-per-group',type=int,default=24)
    parser.add_argument('--root',type=Path,default=ROOT/'surface-specialists/surface_aluminum')
    args=parser.parse_args()
    import torch
    torch.set_num_threads(4)
    root=args.root
    rows=json.loads((root/'membership.json').read_text())
    selected=selected_training_images(rows,args.sample_per_group)
    checkpoint=ROOT/'expanded-training/exp1222-s2/results/surface/best.pt'
    model=YOLO(checkpoint)
    values=[]
    for offset in range(0,len(selected),4):
        batch=selected[offset:offset+4]
        frames=[cv2.imread(str(root/r['image'])) for r in batch]
        if any(frame is None for frame in frames):
            raise ValueError('Missing training frame')
        predictions=model.predict(frames,imgsz=768,conf=.25,iou=.7,device='cpu',verbose=False)
        for frame,row,result in zip(frames,batch,predictions):
            h,w=frame.shape[:2]
            truth=absolute_boxes(row['original_boxes'],w,h)
            pred=result.boxes.data.cpu().numpy().astype(float)
            values.append({'image':row['image'],'identity':row['identity'],'group':row['group'],
                           'original_sha256':row['original_sha256'],'proposals':candidates(pred,truth)})
        if (offset//4+1)%5==0 or len(values)==len(selected):
            print(f'{len(values)}/{len(selected)} images audited',flush=True)
    result={'checkpoint_sha256':hashlib.sha256(checkpoint.read_bytes()).hexdigest(),
            'split':'train','selected_images':len(selected),'images_with_candidates':sum(bool(r['proposals']) for r in values),
            'proposals':sum(len(r['proposals']) for r in values),'review_status':'pending_visual_and_mask_review','rows':values}
    dest=root/'hard_negative_candidates.json'
    dest.write_text(json.dumps(result,indent=2))
    print(json.dumps({k:v for k,v in result.items() if k!='rows'},indent=2))


if __name__=='__main__':
    main()
