"""Convert the independent Fraunhofer aluminum-plate dataset using source masks.

Plate numbers 0–3 are training only; 4–7 remain an independent holdout.
The two faces and all overlapping camera views of a plate stay together.
Only scratch instances (class 4 in the source masks) are target positives.
Sticker, dent, bump, fingerprint and waterstain are annotated nuisance regions
for a pit/scratch detector. They are retained separately, never relabelled as pits.
"""
import argparse
import hashlib
import io
import json
import zipfile
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image

from backend.training.prepare_surface_specialists import ALUMINUM_CLASSES, write_yaml, sha256
from backend.training.train_surface_expanded_repair import clip_crop_boxes, write_sample

SOURCE = 'https://fordatis.fraunhofer.de/handle/fordatis/412'
SOURCE_CLASSES = {0:'background',1:'bump',2:'dent',3:'fingerprint',4:'scratch',5:'sticker',6:'waterstain'}


def instance_boxes(seg, inst):
    if seg.ndim != 2 or seg.shape != inst.shape:
        raise ValueError('Invalid source masks')
    if not set(np.unique(seg)).issubset(SOURCE_CLASSES):
        raise ValueError('Unknown source class')
    if np.any((seg != 0) & (inst == 0)):
        raise ValueError('Incomplete instance mask')
    h,w=seg.shape
    result=[]
    for i in np.unique(inst):
        if i==0:continue
        mask=inst==i
        values=np.unique(seg[mask])
        if len(values)!=1 or values[0]==0:
            raise ValueError(f'Ambiguous instance {i}: {values}')
        yy,xx=np.where(mask)
        x1,y1,x2,y2=xx.min(),yy.min(),xx.max()+1,yy.max()+1
        result.append((int(values[0]),(x1+x2)/2/w,(y1+y2)/2/h,(x2-x1)/w,(y2-y1)/h))
    return result


def prepare(archive, root):
    root = root.resolve()
    root.mkdir(parents=True,exist_ok=True)
    records=[]; crops=[]; summary={}
    with zipfile.ZipFile(archive) as z:
        images=sorted(n for n in z.namelist() if '/images/' in n and n.endswith('.png'))
        for name in images:
            _,_,face,file=name.split('/')
            plate=int(face.split('_')[1])
            split='train' if plate<4 else 'test'
            raw=z.read(name)
            with Image.open(io.BytesIO(raw)) as image:
                im=image.convert('RGB')
            seg=np.asarray(Image.open(io.BytesIO(z.read(name.replace('/images/','/segmentation_masks/')))))
            inst=np.asarray(Image.open(io.BytesIO(z.read(name.replace('/images/','/instance_masks/')))))
            if seg.shape!=(im.height,im.width):
                raise ValueError('Image/mask dimension mismatch')
            annotations=instance_boxes(seg,inst)
            boxes=[(1,*b[1:]) for b in annotations if b[0]==4]
            stem=f'fraunhofer_{face}_{Path(file).stem}'
            # Keep the native-resolution source for train crops, downsample only full frames.
            full=im.copy(); full.thumbnail((1280,1280))
            target=Path(write_sample(root,stem,full,boxes,split))
            row={'image':str(target.relative_to(root)), 'identity':name,'plate':plate,'face':face,
                 'split':split,'original_sha256':hashlib.sha256(raw).hexdigest(),
                 'sha256':sha256(target),'boxes':boxes,'source_annotations':annotations}
            records.append(row)
            if split!='train':continue
            w,h=im.size
            # Preserve actual context and every scratch that intersects the crop.
            # Only take crops around an independently annotated sticker.
            stickers=[b for b in annotations if b[0]==5]
            for j,(_,x,y,bw,bh) in enumerate(stickers):
                size=max(768, int(1.5*max(bw*w,bh*h)))
                cw,ch=min(w,size),min(h,size)
                left=max(0,min(w-cw,round(x*w-cw/2)))
                top=max(0,min(h-ch,round(y*h-ch/2)))
                rect=(left,top,left+cw,top+ch)
                projected=clip_crop_boxes(boxes,w,h,rect)
                if projected is None:continue
                if not (left <= (x-bw/2)*w and (x+bw/2)*w <= rect[2]
                        and top <= (y-bh/2)*h and (y+bh/2)*h <= rect[3]):continue
                path=Path(write_sample(root,f'{stem}_sticker_{j}',im.crop(rect),projected,'train_sticker'))
                crops.append({'image':str(path.relative_to(root)),'parent':row['image'],'parent_sha256':row['sha256'],
                              'plate':plate,'boxes':projected,'sha256':sha256(path)})
    if len(records)!=192 or len({r['original_sha256'] for r in records})!=192:
        raise ValueError('Unexpected input membership')
    for split in ('train','test'):
        rows=[r for r in records if r['split']==split]
        counts=Counter(SOURCE_CLASSES[b[0]] for r in rows for b in r['source_annotations'])
        summary[split]={'images':len(rows),'independent_plates':sorted({r['plate'] for r in rows}),
                        'scratch_boxes':sum(len(r['boxes']) for r in rows),
                        'sticker_images':sum(any(b[0]==5 for b in r['source_annotations']) for r in rows),
                        'source_boxes_by_class':dict(counts)}
    summary['train_sticker_crops']=len(crops)
    summary['source']=SOURCE
    summary['license']='MIT (source full metadata)'
    summary['pitting_annotations']=0
    write_yaml(root,ALUMINUM_CLASSES)
    (root/'membership.json').write_text(json.dumps({'images':records,'train_crops':crops},indent=2))
    (root/'data_audit.json').write_text(json.dumps(summary,indent=2))
    print(json.dumps(summary,indent=2))
    return summary


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    prepare(args.archive,args.output)
