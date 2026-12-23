"""Recover previously omitted *training-family* 3CAD images with explicit pit labels.

Both source box and pixel mask must support the annotation. Images with mixed
defects retain every pit/scratch box, and preserve the other labels in metadata.
No validation/test product family or prior image digest can be used for train.
"""
import json
import hashlib
import io
from collections import Counter
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from PIL import Image

from backend.training import prepare_3cad as source, prepare_cableinspect as reader

ROOT=Path(__file__).resolve().parents[1]/'data/training'
OUTPUT=ROOT/'surface-specialists/external/3cad-pit-recovery'
TARGET={**{name:0 for name in source.PITTING},**{name:1 for name in source.SCRATCHES}}
OTHER=source.STRUCTURAL|{'bruise','uneven'}


def main():
    reader.URL=source.ARCHIVE_URL
    reader.SIZE=source.ARCHIVE_SIZE
    exp=ROOT/'expansion'
    members={r['path']:r for r in json.loads((exp/'3cad/archive_members.json').read_text())}
    existing=json.loads((exp/'results/3cad/expansion_membership.json').read_text())
    known={r['identity']:r for r in existing}
    digests={r['original_sha256'] for r in existing}
    candidates=[]
    for file in sorted((exp/'3cad/3cad').glob('Aluminum*/bbox_annos.json')):
        family=file.parent.name
        if source.SPLITS[family]!='train':continue
        for row in json.loads(file.read_text()):
            kind,filename=row['name'].rsplit('-',1)
            key=f'3cad/{family}/test/{kind}/{filename}'
            types={b['label'].lower().strip() for b in row['bboxes']}
            if key in known or not types.intersection(source.PITTING):continue
            if not types.issubset(set(TARGET)|OTHER):continue
            mask=key.replace('/test/','/ground_truth/')
            if key in members and mask in members:candidates.append((family,key,mask,row))
    print('Known omitted candidates',len(candidates),flush=True)
    OUTPUT.mkdir(parents=True,exist_ok=True)
    def extract(key):
        d=members[key]
        # The original 3CAD index lacks CRC but the underlying ZIP local header
        # provides the CRC for these members. Check sizes and header/path before decoding.
        import struct,zlib
        head=reader.get_range(d['offset'],d['compressed']+512)
        magic,_,flags,method,_,_,crc,_,_,n,x=struct.unpack('<4s5H3I2H',head[:30])
        assert magic==b'PK\x03\x04' and not flags&1 and head[30:30+n].decode()==key
        start=30+n+x; data=head[start:start+d['compressed']]
        body=zlib.decompress(data,-15) if method==8 else data
        assert len(body)==d['size']
        if not flags&8:assert zlib.crc32(body)==crc
        return body
    def review(item):
        family,key,mask,row=item
        raw=extract(key);digest=hashlib.sha256(raw).hexdigest()
        if digest in digests:return None,'previously_used_hash'
        image=Image.open(io.BytesIO(raw)).convert('RGB')
        with Image.open(io.BytesIO(extract(mask))) as m:
            width,height=row['resized_width'],row['resized_height']
            pixel=np.array(m.convert('L').resize((width,height),Image.Resampling.NEAREST))>0
        if not pixel.any():return None,'empty_mask'
        covered=np.zeros_like(pixel)
        selected=[];annotations=[]
        for box in row['bboxes']:
            kind=box['label'].strip().lower()
            x1,y1,x2,y2=box['bbox_2d']
            x1,y1,x2,y2=max(0,x1),max(0,y1),min(width,x2),min(height,y2)
            if x2<=x1 or y2<=y1:return None,'invalid_box'
            covered[y1:y2,x1:x2]=True
            labels=[(x1+x2)/2/width,(y1+y2)/2/height,(x2-x1)/width,(y2-y1)/height]
            annotations.append({'label':kind,'bbox':labels})
            if kind in TARGET:
                region=pixel[y1:y2,x1:x2]
                if region.mean()<.10:return None,'insufficient_target_mask_support'
                selected.append([TARGET[kind],*labels])
        coverage=float((pixel&covered).sum()/pixel.sum())
        if coverage<.90:return None,'incomplete_mask_coverage'
        if not any(b[0]==0 for b in selected):return None,'missing_pit_target'
        image.thumbnail((1280,1280))
        stem='recovered_pit_'+hashlib.sha256(key.encode()).hexdigest()[:20]
        return {'identity':key,'group':family,'split':'train','original_sha256':digest,'boxes':selected,
                'source_annotations':annotations,'mask_coverage':coverage,'stem':stem,'image_object':image},None
    rejected=Counter();rows=[]
    with ThreadPoolExecutor(4) as pool:
        for item,outcome in zip(candidates,pool.map(review,candidates)):
            rec,error=outcome
            if error:rejected[error]+=1;continue
            if rec['original_sha256'] in digests:
                rejected['duplicate_recovery_hash']+=1;continue
            digests.add(rec['original_sha256'])
            from backend.training.train_surface_expanded_repair import write_sample
            path=Path(write_sample(OUTPUT,rec.pop('stem'),rec.pop('image_object'),rec['boxes']))
            rec['image']=str(path.relative_to(OUTPUT));rec['sha256']=hashlib.sha256(path.read_bytes()).hexdigest()
            rows.append(rec)
    report={'candidate_images':len(candidates),'accepted_images':len(rows),'rejected':dict(rejected),
            'boxes':dict(Counter('pitting' if b[0]==0 else 'scratch' for r in rows for b in r['boxes'])),
            'groups':dict(Counter(r['group'] for r in rows)),'independent_new_product_families':0,
            'source_revision':source.REVISION,'split':'train'}
    (OUTPUT/'membership.json').write_text(json.dumps(rows,indent=2))
    (OUTPUT/'data_audit.json').write_text(json.dumps(report,indent=2))
    print(report,flush=True)


if __name__=='__main__':main()
