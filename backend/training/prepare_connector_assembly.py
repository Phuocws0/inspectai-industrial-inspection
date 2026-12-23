"""Supplemental supervised labels from MANTA and PCAD (CPU preparation only).

This module uses the validated HTTP range ZIP reader from prepare_cableinspect.
The Kaggle launcher embeds that reader before this script, with one entry point.
"""
import argparse
import hashlib
import io
import json
import re
import sys
import zipfile
import zlib
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np
import requests
from PIL import Image, UnidentifiedImageError

try:
    from backend.training import prepare_cableinspect as range_reader
except ImportError:
    range_reader = sys.modules[__name__]

MMR_REVISION='99f89fd9308c9c67c7a46c62e1873d9438e1cad0'
SOURCES={
    'manta':(f'https://huggingface.co/datasets/xcyao00/MMR-AD/resolve/{MMR_REVISION}/manta.zip',53367262170),
    'pcad':('https://drive.usercontent.google.com/download?id=1EXARrwablC6Y3rt6hBclqz5IxVMb5EW9&export=download&confirm=t',3913423718),
}
CLASSES=['missing_component','extra_component','wrong_component','incorrect_assembly',
         'structural_damage','connector_damage','surface_contamination']
MANTA_CATEGORIES=('type_c','terminal','wire_cap','block_inductor','power_inductor','led_pad','led')
CONNECTOR_CATEGORIES={'type_c','terminal','wire_cap'}
PHYSICAL_DAMAGE={'broken','severely broken','damaged','damaged surface','dent','small dent','long dent',
                 'crack','cutted','cutted off','hole','incision','notch','fragmentation','gouge',
                 'deformation','deformation (upwards)','deformation, protrusion',
                 'deformation, abnormal protrusion','abnormal protrusion','abnormal protrusion part',
                 'protrusion','bump','strip-shaped bump','indentation','broken, dent',
                 'severely broken, deformation','abnormal protrusion, broken','scratch','scratches'}
PCAD_GROUPS={'bus_coppler_gray':('bus_coppler','train'),'bus_coppler_green':('bus_coppler','train'),
             'switch_8_port':('switch','val'),'switch_16_port':('switch','val'),'2700642':('router','test')}
PCAD_LABELS={'defect-exchange-rails-cl-cr':'incorrect_assembly','defect-exchange-rails-l-cr':'incorrect_assembly',
             'defect-mount-clipper':'missing_component','defect-rail-cr':'missing_component','defect-rail-l':'missing_component',
             'defect-connector-side':'missing_component','defect-bottom-left':'missing_component',
             'defect-bottom-right':'missing_component','defect-top-left':'missing_component','defect-top-right':'missing_component'}


def normalized_box(label,x1,y1,x2,y2,width,height):
    x1,y1,x2,y2=max(0,x1),max(0,y1),min(width,x2),min(height,y2)
    if min(width,height)<=0 or x2<=x1 or y2<=y1:
        raise ValueError('Invalid box')
    return label,(x1+x2)/(2*width),(y1+y2)/(2*height),(x2-x1)/width,(y2-y1)/height


def manta_label(category,label):
    label=label.strip().lower()
    if label in {'missing part','missing component','missing tip'}:
        return 'missing_component'
    if label in {'non-tightly inserted','misplaced','untightly wrapped wires','abnormally wrapped wires'}:
        return 'incorrect_assembly'
    if label in {'stain','contamination'}:
        return 'surface_contamination'
    if label in {'scratch','scratches'} and category not in CONNECTOR_CATEGORIES:
        return None
    if label in PHYSICAL_DAMAGE:
        return 'connector_damage' if category in CONNECTOR_CATEGORIES else 'structural_damage'
    return None


def manta_group(category,name):
    match=re.fullmatch(r'(.+)_view[1-5]\.png',name)
    if match is None:raise ValueError('MANTA image without view identifier')
    return category+'/'+match.group(1)


def group_split(group):
    bucket=int(hashlib.sha256(('42:'+group).encode()).hexdigest()[:8],16)%100
    return 'train' if bucket<70 else 'val' if bucket<85 else 'test'


def evenly(items,limit):
    return items if len(items)<=limit else [items[i*len(items)//limit] for i in range(limit)]


def manta_jobs(archive):
    index={i.filename:i for i in archive.infolist()};jobs=[];skipped=Counter()
    for category in MANTA_CATEGORIES:
        prefix=f'manta/{category}'
        annotation=index.get(prefix+'/bbox_annos.json')
        if not annotation:continue
        data=json.loads(archive.read(annotation));positive_ids=set()
        for row in data:
            kind,_,name=row['name'].rpartition('-')
            group=manta_group(category,name)
            positive_ids.add(group)
            view=name.rsplit('_',1)[1].removesuffix('.png')
            image=index.get(f'{prefix}/test/{kind}/{view}/{name}');mask=index.get(f'{prefix}/ground_truth/{kind}/{view}/{name}')
            if not image or not mask:
                skipped['missing_image_or_mask']+=1;continue
            labels=[]
            for b in row['bboxes']:
                label=manta_label(category,b['label'])
                if not label:break
                labels.append(normalized_box(label,*b['bbox_2d'],row['resized_width'],row['resized_height']))
            if not labels or len(labels)!=len(row['bboxes']):
                skipped['unsupported_or_mixed_labels']+=1;continue
            jobs.append(('manta',category,group,group_split(group),image,mask,labels))
        normal_candidates=defaultdict(list)
        for name,info in index.items():
            if not name.startswith(prefix+'/test_good/') or not name.endswith('.png'):continue
            group=manta_group(category,Path(name).name)
            if group not in positive_ids:normal_candidates[group].append(info)
        # One view per confirmed normal object, cap normal objects per category.
        groups=evenly(sorted(normal_candidates),min(200,len(positive_ids)))
        for group in groups:
            views=sorted(normal_candidates[group],key=lambda item:item.filename)
            chosen=views[int(hashlib.sha256(group.encode()).hexdigest()[:8],16)%len(views)]
            jobs.append(('manta',category,group,group_split(group),chosen,None,[]))
    return jobs,skipped


def pcad_jobs(archive):
    index={i.filename:i for i in archive.infolist()};jobs=[];skipped=Counter()
    by_group=defaultdict(list)
    for name,info in index.items():
        fields=name.split('/')
        if len(fields)!=5 or fields[0]!='own' or fields[1] not in PCAD_GROUPS or not name.endswith('.png'):continue
        product,partition,kind=fields[1:4]
        if (partition=='train' and kind=='good') or (partition=='test' and kind in PCAD_LABELS):by_group[(product,partition,kind)].append(info)
    for (product,partition,kind),images in sorted(by_group.items()):
        family,split=PCAD_GROUPS[product]
        for image in evenly(sorted(images,key=lambda item:item.filename),96 if kind=='good' else 128):
            if kind=='good':
                mask=None;labels=[]
            else:
                mask=index.get(image.filename.replace('/test/','/ground_truth/',1))
                if mask is None:skipped['missing_mask']+=1;continue
                labels=PCAD_LABELS[kind]
            jobs.append(('pcad',product,family,split,image,mask,labels))
    return jobs,skipped


def pcad_mask_boxes(mask,label):
    binary=np.asarray(mask.convert('L'))>0
    if not binary.any():return []
    h,w=binary.shape
    if label=='missing_component':
        y,x=np.where(binary)
        return [normalized_box(label,int(x.min()),int(y.min()),int(x.max())+1,int(y.max())+1,w,h)]
    # Rail exchange has two spatially distinct regions. Preserve each region.
    count,_,stats,_=cv2.connectedComponentsWithStats(binary.astype(np.uint8),connectivity=8)
    boxes=[]
    if count>1:
        threshold=max(16,int(max(stats[1:,cv2.CC_STAT_AREA])*.001))
        for x,y,width,height,area in stats[1:]:
            if area>=threshold:boxes.append(normalized_box(label,int(x),int(y),int(x+width),int(y+height),w,h))
    return boxes


def mask_matches(mask,labels):
    binary=np.asarray(mask.convert('L').resize((448,448),Image.Resampling.NEAREST))>0
    covered=np.zeros_like(binary)
    for _,x,y,w,h in labels:
        x1,x2=max(0,int((x-w/2)*448)),min(448,int(np.ceil((x+w/2)*448)))
        y1,y2=max(0,int((y-h/2)*448)),min(448,int(np.ceil((y+h/2)*448)))
        covered[y1:y2,x1:x2]=True
    return bool(binary.any() and (binary&covered).sum()/binary.sum()>=.70)


def process_image(job,read_member,output):
    source,category,group,split,image,mask,labels=job
    try:
        raw=read_member(image);digest=hashlib.sha256(raw).hexdigest()
        with Image.open(io.BytesIO(raw)) as im:
            if mask:
                with Image.open(io.BytesIO(read_member(mask))) as m:
                    if m.size!=im.size:return None,'mask_shape_mismatch'
                    if source=='pcad':labels=pcad_mask_boxes(m,labels)
                    elif not mask_matches(m,labels):return None,'mask_box_alignment'
                    if not labels:return None,'empty_mask'
            rgb=im.convert('RGB');rgb.thumbnail((1280,1280))
            encoded=io.BytesIO();rgb.save(encoded,format='JPEG',quality=93)
        stem=source+'_'+hashlib.sha256(image.filename.encode()).hexdigest()[:20]
        path=output/'images'/split/(stem+'.jpg');path.write_bytes(encoded.getvalue())
        (output/'labels'/split/(stem+'.txt')).write_text(''.join(f'{CLASSES.index(l)} {x:.6f} {y:.6f} {w:.6f} {h:.6f}\n' for l,x,y,w,h in labels))
        return {'source':source,'category':category,'group':group,'split':split,'source_member':image.filename,
                'original_sha256':digest,'image':str(path.relative_to(output)), 'boxes':dict(Counter(l for l,*_ in labels))},None
    except (UnidentifiedImageError,OSError,ValueError,zipfile.BadZipFile,requests.RequestException,zlib.error) as error:
        return None,type(error).__name__


def prepare_dataset(source,archive,read_member,output,workers=1,include_members=None):
    jobs,skipped=(manta_jobs if source=='manta' else pcad_jobs)(archive)
    if include_members is not None:
        jobs=[job for job in jobs if job[4].filename in include_members]
        found={job[4].filename for job in jobs}
        if found!=include_members:
            raise ValueError(f'{len(include_members-found)} recovery members no longer match the original selection')
        skipped=Counter()
    print(f'{source}: selected {len(jobs)} images',flush=True)
    for split in ('train','val','test'):
        (output/'images'/split).mkdir(parents=True,exist_ok=True);(output/'labels'/split).mkdir(parents=True,exist_ok=True)
    rows=[];invalid=[];seen=set();stats=defaultdict(lambda:{'images':0,'normal_images':0,'boxes':Counter()})
    def collect(job):return process_image(job,read_member,output)
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for job,(row,error) in zip(jobs,pool.map(collect,jobs)):
            if error:skipped[error]+=1;invalid.append({'member':job[4].filename,'reason':error});continue
            if row['original_sha256'] in seen:
                path=output/row['image'];path.unlink();(output/'labels'/row['split']/(path.stem+'.txt')).unlink()
                skipped['duplicate_raw_image']+=1;continue
            seen.add(row['original_sha256']);rows.append(row)
            stat=stats[row['split']];stat['images']+=1;stat['normal_images']+=int(not row['boxes']);stat['boxes'].update(row['boxes'])
            if len(rows)%100==0:print(f'{source}: accepted {len(rows)}',flush=True)
    (output/'membership.json').write_text(json.dumps(rows,indent=2))
    manifest={'source':source,'selected':len(jobs),'accepted':len(rows),'stats':stats,'skipped':skipped,'invalid_files':invalid,
              'group_policy':'Physical object with all views in one split' if source=='manta' else 'Entire assembly family in one split',
              'original_source':'https://grainnet.github.io/MANTA.html' if source=='manta' else 'https://github.com/tmdt-buw/pcad-dataset',
              'usage':'Private non-commercial academic research; retain original source attribution'}
    (output/'manifest.json').write_text(json.dumps(manifest,indent=2))
    (output/'data.yaml').write_text(f'path: {output.resolve()}\ntrain: images/train\nval: images/val\ntest: images/test\nnames:\n'+''.join(f'  {i}: {name}\n' for i,name in enumerate(CLASSES)))
    print(json.dumps({k:v for k,v in manifest.items() if k!='invalid_files'},indent=2),flush=True)


def download_pcad(path):
    """Fetch the 3.9 GB public archive in CRC-verifiable ZIP chunks.

    This avoids thousands of separate Google Drive requests for PCAD views.
    """
    size=SOURCES['pcad'][1]
    if path.is_file() and path.stat().st_size==size:
        return
    partial=path.with_suffix('.partial')
    chunk_size=32*2**20
    offset=partial.stat().st_size if partial.exists() else 0
    if offset>size:
        raise ValueError('Unexpected PCAD partial size')
    with partial.open('ab') as stream:
        while offset<size:
            data=range_reader.get_range(offset,min(chunk_size,size-offset))
            stream.write(data);offset+=len(data)
            if offset%(256*2**20)==0 or offset==size:
                print(f'PCAD archive {offset}/{size} bytes',flush=True)
    partial.replace(path)


def assembly_main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--source',choices=['manta','pcad'],required=True)
    parser.add_argument('--archive',type=Path)
    parser.add_argument('--output',type=Path)
    parser.add_argument('--workers',type=int,default=6)
    parser.add_argument('--retry-list',type=Path)
    args=parser.parse_args()
    output=args.output or Path('/kaggle/working')/args.source
    include_members=set(json.loads(args.retry_list.read_text())) if args.retry_list else None
    if args.archive:
        with zipfile.ZipFile(args.archive) as archive:
            prepare_dataset(args.source,archive,archive.read,output,1,include_members)
    else:
        range_reader.URL,range_reader.SIZE=SOURCES[args.source]
        if args.source=='pcad':
            path=Path('/tmp/inspectai-pcad-final.zip')
            download_pcad(path)
            with zipfile.ZipFile(path) as archive:
                prepare_dataset(args.source,archive,archive.read,output,1,include_members)
        else:
            with zipfile.ZipFile(range_reader.RangeZip()) as archive:
                prepare_dataset(args.source,archive,range_reader.member_bytes,output,args.workers,include_members)


if __name__=='__main__':
    assembly_main()
