"""Sample the CableInspect subset of MMR-AD without downloading its 13 GB ZIP.

Retain original CableInspect research license. Split by entire physical cable.
Only labeled anomaly images and documented good images are accepted.
"""
import argparse
import hashlib
import io
import json
import struct
import threading
import time
import zipfile
import zlib
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import requests
from PIL import Image

REVISION = '99f89fd9308c9c67c7a46c62e1873d9438e1cad0'
URL = f'https://huggingface.co/datasets/xcyao00/MMR-AD/resolve/{REVISION}/cableinspect.zip'
SIZE = 12953061009
NAMES = ['missing_component','extra_component','wrong_component','incorrect_assembly',
         'structural_damage','connector_damage','surface_contamination']
MAP = {'broken strand line':'connector_damage','damaged strand line':'connector_damage',
       'untightened strand line':'connector_damage','deformation':'connector_damage','dent':'connector_damage',
       'long scratch':'connector_damage','stain':'surface_contamination','contamination':'surface_contamination'}
SPLITS = {1:'train',2:'val',3:'test'}
LOCAL = threading.local()


def get_range(start, length):
    if not hasattr(LOCAL,'session'):
        LOCAL.session = requests.Session()
    end = min(start + length, SIZE) - 1
    if end < start:
        return b''
    # A different query per range prevents intermediate caches returning a stale range.
    for attempt in range(3):
        try:
            with LOCAL.session.get(URL,params={'range_start':str(start)},headers={'Range':f'bytes={start}-{end}'},timeout=(15,60),stream=True) as response:
                expected = f'bytes {start}-{end}/{SIZE}'
                if response.status_code != 206 or response.headers.get('Content-Range') != expected:
                    if response.status_code in (429,503) and attempt < 2:
                        delay=response.headers.get('Retry-After','')
                        time.sleep(min(30,int(delay)) if delay.isdigit() else 3*(attempt+1))
                        continue
                    raise IOError(f'Unexpected HTTP range response {response.status_code}')
                payload = response.content
                if len(payload) != end-start+1:
                    raise IOError('Truncated range')
                return payload
        except (requests.RequestException, OSError):
            if attempt == 2:
                raise


class RangeZip(io.RawIOBase):
    def __init__(self): self.pos=0
    def readable(self): return True
    def seekable(self): return True
    def tell(self): return self.pos
    def seek(self,offset,whence=0):
        self.pos = offset if whence==0 else self.pos+offset if whence==1 else SIZE+offset
        return self.pos
    def read(self,count=-1):
        count = SIZE-self.pos if count < 0 else min(count,SIZE-self.pos)
        payload = get_range(self.pos,count)
        self.pos += len(payload)
        return payload


def member_bytes(info):
    # One request per small member, including its local ZIP header and compressed data.
    header_size = 30 + len(info.filename.encode('utf-8')) + 4096
    chunk = get_range(info.header_offset,info.compress_size+header_size)
    magic, _,flags,method,_,_,_,_,_,name_len,extra_len = struct.unpack('<4s5H3I2H',chunk[:30])
    if magic != b'PK\x03\x04' or flags & 1 or method != info.compress_type:
        raise ValueError('Invalid ZIP member header')
    offset = 30+name_len+extra_len
    if offset > header_size:
        chunk = get_range(info.header_offset,offset+info.compress_size)
    compressed = chunk[offset:offset+info.compress_size]
    if method == zipfile.ZIP_STORED:
        payload = compressed
    elif method == zipfile.ZIP_DEFLATED:
        payload = zlib.decompress(compressed,-zlib.MAX_WBITS)
    else:
        raise ValueError(f'Unsupported ZIP compression {method}')
    if len(payload) != info.file_size or (zlib.crc32(payload) & 0xffffffff) != info.CRC:
        raise ValueError('ZIP member checksum mismatch')
    return payload


def convert(row):
    width,height = row['resized_width'],row['resized_height']
    result=[]
    for item in row['bboxes']:
        if item['label'] not in MAP:
            return None
        x1,y1,x2,y2=item['bbox_2d']
        x1,y1,x2,y2 = max(0,x1),max(0,y1),min(width,x2),min(height,y2)
        if not (x2>x1 and y2>y1):
            return None
        result.append((MAP[item['label']],(x1+x2)/(2*width),(y1+y2)/(2*height),(x2-x1)/width,(y2-y1)/height))
    return result or None


def evenly(items,limit):
    if len(items)<=limit:return items
    return [items[i*len(items)//limit] for i in range(limit)]


def acquire(job,output):
    cable,info,labels,mask_info = job
    split = SPLITS[cable]
    stem = Path(info.filename).stem
    raw = member_bytes(info)
    digest = hashlib.sha256(raw).hexdigest()
    with Image.open(io.BytesIO(raw)) as im:
        if labels:
            # Compare normalized boxes against an independently provided pixel mask.
            with Image.open(io.BytesIO(member_bytes(mask_info))) as mask:
                binary = np.array(mask.convert('L').resize((392,224),Image.Resampling.NEAREST))>0
            covered = np.zeros_like(binary)
            for _,x,y,w,h in labels:
                x1,x2=max(0,int((x-w/2)*392)),min(392,int(np.ceil((x+w/2)*392)))
                y1,y2=max(0,int((y-h/2)*224)),min(224,int(np.ceil((y+h/2)*224)))
                covered[y1:y2,x1:x2]=True
            if not binary.any() or (binary & covered).sum()/binary.sum() < .70:
                return None, f'{stem}: mask/box alignment below 70%'
        target=output/'images'/split/f'cableinspect_{stem}.jpg'
        rgb=im.convert('RGB');rgb.thumbnail((1280,1280));rgb.save(target,quality=93)
    (output/'labels'/split/f'cableinspect_{stem}.txt').write_text(''.join(
        f'{NAMES.index(label)} {x:.6f} {y:.6f} {w:.6f} {h:.6f}\n' for label,x,y,w,h in labels))
    return {'image':str(target.relative_to(output)), 'original_sha256':digest, 'source_member':info.filename,
            'split':split,'physical_cable':cable,'boxes':dict(Counter(label for label,*_ in labels))},None


def acquire_safely(job, output):
    try:
        return acquire(job, output)
    except (requests.RequestException, OSError, ValueError, zlib.error) as error:
        # Continue collecting other samples and make failures visible in the manifest.
        return None, f'{job[1].filename}: {type(error).__name__}'


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--output',type=Path,default=Path('/kaggle/working/cableinspect'))
    parser.add_argument('--positive-limit',type=int,default=240)
    parser.add_argument('--normal-limit',type=int,default=100)
    parser.add_argument('--workers',type=int,default=4)
    args=parser.parse_args()
    output=args.output
    for split in SPLITS.values():
        (output/'images'/split).mkdir(parents=True,exist_ok=True)
        (output/'labels'/split).mkdir(parents=True,exist_ok=True)
    jobs=[]
    with zipfile.ZipFile(RangeZip()) as z:
        index={i.filename:i for i in z.infolist()}
        for cable in SPLITS:
            prefix=f'cableinspect/Cable_{cable}'
            annotations=json.loads(z.read(prefix+'/bbox_annos.json'))
            positives=[]
            annotated={Path(row['name']).name for row in annotations}
            for row in sorted(annotations,key=lambda item:item['name']):
                labels=convert(row)
                name=Path(row['name']).name
                image=index.get(prefix+'/test/anomaly/'+name)
                mask=index.get(prefix+'/ground_truth/anomaly/'+name)
                if labels and image and mask:
                    positives.append((cable,image,labels,mask))
            normals=[(cable,info,[],None) for path,info in sorted(index.items())
                     if path.startswith(prefix+'/good/') and path.endswith('.png') and Path(path).name not in annotated]
            jobs.extend(evenly(positives,args.positive_limit))
            jobs.extend(evenly(normals,args.normal_limit))
    print(f'Selected {len(jobs)} frames across 3 physically disjoint cables',flush=True)
    rows=[]; rejected=[];digests={}
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for row,error in pool.map(lambda job:acquire_safely(job,output),jobs):
            if error:
                rejected.append(error)
                continue
            if row['original_sha256'] in digests:
                path=output/row['image'];path.unlink()
                (output/'labels'/row['split']/(path.stem+'.txt')).unlink()
                rejected.append(f"{row['image']}: duplicate image")
                continue
            digests[row['original_sha256']]=row['split']
            rows.append(row)
            if len(rows)%50==0:print(f'Accepted {len(rows)}',flush=True)
    stats=defaultdict(lambda:{'images':0,'normal_images':0,'boxes':Counter()})
    for row in rows:
        stat=stats[row['split']];stat['images']+=1;stat['normal_images']+=int(not row['boxes']);stat['boxes'].update(row['boxes'])
    (output/'data.yaml').write_text(f'path: {output.resolve()}\ntrain: images/train\nval: images/val\ntest: images/test\nnames:\n'+''.join(f'  {i}: {n}\n' for i,n in enumerate(NAMES)))
    (output/'manifest.json').write_text(json.dumps({'stats':stats,'rejected':rejected,'selected':len(jobs),'revision':REVISION,
                 'split_by_cable':SPLITS,'original_license':'CC BY-NC-SA 4.0', 'original_source':'https://mila-iqia.github.io/cableinspect-ad/',
                 'annotation_source':'https://xcyao00.github.io/MMR-AD/','changes':'selected frames, remapped boxes, resized images'},indent=2))
    (output/'membership.json').write_text(json.dumps(rows,indent=2))
    print(json.dumps(stats,indent=2),flush=True)


if __name__=='__main__':
    main()
