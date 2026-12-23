"""Convert the public MMR-AD 3CAD subset to InspectAI's existing YOLO classes.

Use only vetted class mappings, validate boxes against pixel masks, and hold
out entire product families. The archive is read directly without extracting it.
"""
import argparse
import hashlib
import io
import json
from collections import Counter, defaultdict
from pathlib import Path
import zipfile

import numpy as np
from PIL import Image, UnidentifiedImageError
import requests

REVISION = '99f89fd9308c9c67c7a46c62e1873d9438e1cad0'
ARCHIVE_URL = f'https://huggingface.co/datasets/xcyao00/MMR-AD/resolve/{REVISION}/3cad.zip'
ARCHIVE_SIZE = 2006441879
NAMES = {
    'anomalies': ['missing_component','extra_component','wrong_component','incorrect_assembly',
                  'structural_damage','connector_damage','surface_contamination'],
    'surface': ['surface_crack','surface_inclusion','surface_patch','surface_pitting','rolled_in_scale','surface_scratch'],
}
SPLITS = {
    'Aluminum_Camera_Cover':'train', 'Aluminum_Ipad':'train','Aluminum_New_Ipad':'train',
    'Copper_Stator':'train','Iron_Stator':'train','Aluminum_Middle_Frame':'val',
    'Aluminum_New_Middle_Frame':'val','Aluminum_Pc':'test',
}
STRUCTURAL = {
    'bump','small bump','strip-shaped bump','bulge','bent surface','warped surface','protrusion',
    'abnormal protrusion','dent','small dent','dents','indentation','broken','damaged edge',
    'damaged','notch','small notch','cutted','cutted off','incision','splitted','warping, splitted',
    'dent, bump','bump, notch','damaged, uneven',
}
PITTING = {'pit','pits','large pit','small pit','pinhole'}
SCRATCHES = {'scratch','scratchs','scratches','small scratch'}


def label_for(category, defect_kind, label):
    if category == 'Copper_Stator':
        if defect_kind == 'wire_damage' and label in {'damaged','broken'}:
            return 'anomalies','connector_damage'
        return None
    if label in STRUCTURAL:
        return 'anomalies','structural_damage'
    if label in {'stain','slight dirt','paint contamination'}:
        return 'anomalies','surface_contamination'
    if category.startswith('Aluminum_'):
        if label in PITTING:
            return 'surface','surface_pitting'
        if label in SCRATCHES:
            return 'surface','surface_scratch'
        if label == 'crack':
            return 'surface','surface_crack'
    return None


def convert(category, row):
    defect_kind, separator, filename = row['name'].rpartition('-')
    if not separator or not filename.endswith('.png'):
        return None
    width,height = row['resized_width'],row['resized_height']
    if min(width,height) <= 0:
        return None
    labels=[]
    mode=None
    for item in row['bboxes']:
        mapping=label_for(category,defect_kind,item['label'].strip().lower())
        if not mapping or (mode is not None and mode!=mapping[0]):
            return None  # skip the entire image if any label is unsupported or belongs to another mode
        mode,name=mapping
        x1,y1,x2,y2=item['bbox_2d']
        x1,y1,x2,y2=max(0,x1),max(0,y1),min(width,x2),min(height,y2)
        if x2<=x1 or y2<=y1:
            return None
        labels.append((name,(x1+x2)/(2*width),(y1+y2)/(2*height),(x2-x1)/width,(y2-y1)/height))
    return (mode,defect_kind,filename,labels) if labels else None


def evenly(items,limit):
    return items if len(items)<=limit else [items[i*len(items)//limit] for i in range(limit)]


def list_jobs(archive):
    members=set(archive.namelist());jobs=[];skipped=Counter()
    for category,split in SPLITS.items():
        prefix=f'3cad/{category}'
        annotation=prefix+'/bbox_annos.json'
        if annotation not in members:
            continue
        rows=json.loads(archive.read(annotation))
        positives=Counter()
        for row in rows:
            converted=convert(category,row)
            if converted is None:
                skipped['unsupported_or_mixed_labels']+=1
                continue
            mode,kind,name,labels=converted
            image=f'{prefix}/test/{kind}/{name}'
            mask=f'{prefix}/ground_truth/{kind}/{name}'
            if image not in members or mask not in members:
                skipped['missing_image_or_mask']+=1
                continue
            jobs.append((mode,category,split,image,mask,labels));positives[mode]+=1
        # Retain a bounded number of true-negative images. Allocate distinct
        # negatives to the two models and keep them in the category's holdout.
        normals=sorted(n for n in members if n.startswith(prefix+'/train_good/') and n.endswith('.png'))
        if split!='train':
            normals=sorted(n for n in members if n.startswith(prefix+'/test_good/') and n.endswith('.png'))
        caps={mode:min(150,positives[mode]//2) for mode in NAMES}
        selected=evenly(normals,sum(caps.values())) if sum(caps.values()) else []
        offset=0
        for mode,count in caps.items():
            jobs.extend((mode,category,split,image,None,[]) for image in selected[offset:offset+count])
            offset+=count
    return jobs,skipped


def alignment_ok(archive, mask, labels):
    with Image.open(io.BytesIO(archive.read(mask))) as im:
        pixels=np.asarray(im.convert('L').resize((448,448),Image.Resampling.NEAREST))>0
    covered=np.zeros_like(pixels)
    for _,x,y,w,h in labels:
        x1,x2=max(0,int((x-w/2)*448)),min(448,int(np.ceil((x+w/2)*448)))
        y1,y2=max(0,int((y-h/2)*448)),min(448,int(np.ceil((y+h/2)*448)))
        covered[y1:y2,x1:x2]=True
    return bool(pixels.any() and (pixels&covered).sum()/pixels.sum() >= .70)


def prepare(archive,output):
    jobs,skipped=list_jobs(archive)
    print(f'Selected {len(jobs)} images before mask/hash validation',flush=True)
    stats=defaultdict(lambda:defaultdict(lambda:{'images':0,'normal_images':0,'boxes':Counter()}))
    rows=[];seen=set();invalid_files=[]
    for mode,category,split,member,mask,labels in jobs:
        if mask:
            try:
                if not alignment_ok(archive,mask,labels):
                    skipped['mask_box_alignment']+=1
                    continue
            except (UnidentifiedImageError, OSError, zipfile.BadZipFile, ValueError) as error:
                skipped['unreadable_mask']+=1
                invalid_files.append({'member':mask,'type':type(error).__name__})
                print(f'Skip unreadable mask: {mask} ({type(error).__name__})',flush=True)
                continue
        try:
            raw=archive.read(member)
            digest=hashlib.sha256(raw).hexdigest()
            if digest in seen:
                skipped['duplicate_raw_image']+=1
                continue
            # Encode to memory first so an unreadable image never leaves a partial JPG.
            encoded=io.BytesIO()
            with Image.open(io.BytesIO(raw)) as im:
                rgb=im.convert('RGB')
                rgb.thumbnail((1280,1280))
                rgb.save(encoded,format='JPEG',quality=93)
        except (UnidentifiedImageError, OSError, zipfile.BadZipFile, ValueError) as error:
            skipped['unreadable_image']+=1
            invalid_files.append({'member':member,'type':type(error).__name__})
            print(f'Skip unreadable image: {member} ({type(error).__name__})',flush=True)
            continue
        stem='3cad_'+hashlib.sha256(member.encode()).hexdigest()[:20]
        path=output/mode/'images'/split/(stem+'.jpg')
        label=output/mode/'labels'/split/(stem+'.txt')
        path.parent.mkdir(parents=True,exist_ok=True);label.parent.mkdir(parents=True,exist_ok=True)
        path.write_bytes(encoded.getvalue())
        label.write_text(''.join(f'{NAMES[mode].index(name)} {x:.6f} {y:.6f} {w:.6f} {h:.6f}\n' for name,x,y,w,h in labels))
        seen.add(digest)
        stat=stats[mode][split];stat['images']+=1;stat['normal_images']+=int(not labels);stat['boxes'].update(name for name,*_ in labels)
        rows.append({'mode':mode,'source':'3cad','split':split,'group':category,'identity':member,
                     'original_sha256':digest,'image':str(path.relative_to(output)),'boxes':len(labels)})
        if len(rows)%500==0:print(f'Accepted {len(rows)} images',flush=True)
    for mode,names in NAMES.items():
        base=output/mode
        for split in ('train','val','test'):
            (base/'images'/split).mkdir(parents=True,exist_ok=True);(base/'labels'/split).mkdir(parents=True,exist_ok=True)
        (base/'data.yaml').write_text(f'path: {base.resolve()}\ntrain: images/train\nval: images/val\ntest: images/test\nnames:\n'+''.join(f'  {i}: {name}\n' for i,name in enumerate(names)))
    manifest={'stats':stats,'skipped':skipped,'invalid_files':invalid_files,'source':'https://github.com/ShuCvlab/3CAD',
              'annotation_source':'https://xcyao00.github.io/MMR-AD/','revision':REVISION,
              'product_split':SPLITS,'selected':len(jobs),'accepted':len(rows),
              'usage':'Private academic non-commercial experiment; cite original 3CAD and MMR-AD authors',
              'changes':'Conservative class remapping, grouped product holdouts, mask checks, resized images'}
    (output/'manifest.json').write_text(json.dumps(manifest,indent=2))
    (output/'expansion_membership.json').write_text(json.dumps(rows,indent=2))
    print(json.dumps(manifest,indent=2),flush=True)


def download_archive(path):
    if path.is_file() and path.stat().st_size==ARCHIVE_SIZE:
        return
    temp=path.with_suffix('.partial')
    with requests.get(ARCHIVE_URL,params={'download':'true'},stream=True,timeout=(20,120)) as response:
        response.raise_for_status()
        if response.status_code != 200:
            raise ValueError(f'Expected complete archive response, got {response.status_code}')
        with temp.open('wb') as stream:
            size=0
            for chunk in response.iter_content(2**20):
                if chunk:
                    stream.write(chunk);size+=len(chunk)
                    if size % (256*2**20) == 0:
                        print(f'Downloaded {size//2**20} MiB',flush=True)
    if temp.stat().st_size!=ARCHIVE_SIZE:
        raise ValueError('3CAD ZIP download size mismatch')
    temp.replace(path)


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--source',type=Path)
    parser.add_argument('--output',type=Path,default=Path('/kaggle/working/3cad_expansion'))
    args=parser.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    if args.source:
        with zipfile.ZipFile(args.source) as archive:
            prepare(archive,args.output)
    else:
        archive_path=Path('/tmp/inspectai-3cad.zip')
        download_archive(archive_path)
        with zipfile.ZipFile(archive_path) as archive:
            prepare(archive,args.output)


if __name__=='__main__':
    main()
