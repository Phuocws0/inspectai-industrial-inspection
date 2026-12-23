"""Train the pit/scratch specialist from S2 using verified aluminum-only data."""
import hashlib
import json
import shutil
import time
import zipfile
from collections import Counter
from pathlib import Path

import numpy as np

ALUMINUM_CLASSES = ('surface_pitting', 'surface_scratch')
ALUMINUM_START = 'ebf1ab28b8ac12ac58089adc3228989cff430a211a62c0007e7e9fbbf564c5d7'


def fixed_evaluation(checkpoint, rows, root, baseline, device=0):
    """Compare on identical images using the same predictor and confidence floor."""
    from ultralytics import YOLO
    import cv2
    model = YOLO(str(checkpoint))
    names = SURFACE_NAMES if baseline else ALUMINUM_CLASSES
    if list(model.names.values()) != list(names):
        raise ValueError('Unexpected model label order')
    mapping = {names.index(label): i for i,label in enumerate(ALUMINUM_CLASSES)}
    result = {}
    sticker_hits=0; sticker_images=0
    for offset in range(0,len(rows),8):
        batch=rows[offset:offset+8]
        frames=[cv2.imread(str(root/row['image'])) for row in batch]
        if any(im is None for im in frames):
            raise ValueError('Unreadable evaluation frame')
        preds=model.predict(frames,imgsz=768,conf=.001,iou=.7,max_det=300,device=device,verbose=False)
        for im,row,pred in zip(frames,batch,preds):
            h,w=im.shape[:2]
            truth=absolute_boxes(row['boxes'],w,h)
            boxes=pred.boxes.data.cpu().numpy().astype(float)
            boxes=boxes[np.isin(boxes[:,5],list(mapping))]
            boxes[:,5]=[mapping[int(c)] for c in boxes[:,5]]
            result[row['image']]=(truth,boxes)
            sticker_rows=[b for b in row.get('source_annotations',[]) if b[0]==5]
            if sticker_rows:
                sticker_images+=1
                stickers=absolute_boxes(sticker_rows,w,h)
                pits=boxes[(boxes[:,5]==0)&(boxes[:,4]>=.25)]
                if len(pits):
                    # Intersection relative to prediction area catches boxes wholly inside stickers.
                    wh=np.maximum(0,np.minimum(stickers[:,None,2:4],pits[None,:,2:4])-
                                  np.maximum(stickers[:,None,:2],pits[None,:,:2]))
                    area=np.prod(pits[:,2:4]-pits[:,:2],axis=1)
                    sticker_hits+=int(sum((wh.prod(2)/np.maximum(area,1e-9)).max(axis=0)>=.5))
    scored=score_rows(result)
    truth,cls,conf,match,errors=[np.concatenate(column) for column in zip(*scored.values())]
    metrics={}
    for i,name in enumerate(ALUMINUM_CLASSES):
        count=int(sum(truth==i));selected=cls==i;operating=selected&(conf>=.25)
        hits=int(sum(match&operating));fp=int(sum(~match&operating))
        metrics[name]={'support_boxes':count,'ap50':ap(count,conf[selected],match[selected]),
                       'tp_at_025':hits,'fp_at_025':fp,'recall_at_025':hits/count if count else None,
                       'fp_per_image_at_025':fp/len(rows)}
    valid=[row['ap50'] for row in metrics.values() if row['ap50'] is not None]
    return {'images':len(rows),'per_class':metrics,'map50':sum(valid)/len(valid),
            'sticker_images':sticker_images,'pitting_predictions_on_sticker_at_025':sticker_hits}


def append_pitting_followup(bundle, destination, membership, aluminum_rows, listed):
    """Verify a prepared train-only follow-up before adding its rows."""
    with zipfile.ZipFile(bundle) as archive:
        for member in archive.namelist():
            if not (destination/member).resolve().is_relative_to(destination.resolve()):
                raise ValueError('Unexpected pitting follow-up archive member')
        archive.extractall(destination)

    rows = json.loads((destination/'membership.json').read_text())
    audit = json.loads((destination/'data_audit.json').read_text())
    known = {row['identity']: row for row in membership}
    train = {row['identity']: row['original_sha256'] for row in aluminum_rows
             if row['split'] == 'train'}
    train_groups = {row['group'] for row in aluminum_rows if row['split'] == 'train'}
    known_hashes = {row['original_sha256'] for row in membership}
    recovered = [row for row in rows if 'augmentation' not in row]
    for row in recovered:
        if (row['identity'] in known or row['original_sha256'] in known_hashes
                or row['group'] not in train_groups or row['split'] != 'train'):
            raise ValueError('Recovery duplicates or crosses a frozen split')
        train[row['identity']] = row['original_sha256']
        known_hashes.add(row['original_sha256'])
        known[row['identity']] = row

    paths = []
    for row in rows:
        image = destination/row['image']
        if row['split'] != 'train' or row['group'] not in train_groups:
            raise ValueError('Pitting follow-up contains a non-training row')
        if row.get('augmentation') and train.get(row['parent']) != row['parent_sha256']:
            raise ValueError('Crop parent is not a verified training image')
        if sha256(image) != row['sha256']:
            raise ValueError('Pitting follow-up image hash differs')
        label = destination/Path(row['image'].replace('images/', 'labels/')).with_suffix('.txt')
        box_signature(label)
        actual = np.array([list(map(float, line.split())) for line in label.read_text().splitlines()])
        expected = np.array(row['boxes'], dtype=float)
        if (actual.shape != expected.shape or not np.allclose(actual, expected, atol=1e-6, rtol=0)
                or not np.isin(actual[:, 0], [0, 1]).all() or not (actual[:, 0] == 0).any()):
            raise ValueError('Pitting follow-up annotation differs')
        paths.append(str(image.resolve()))
    if len(set(listed + paths)) != len(listed) + len(paths):
        raise ValueError('Duplicate training path in pitting follow-up')
    if len(recovered) != audit['new_original_images'] or len(paths) + len(listed) != audit['total_train_rows']:
        raise ValueError('Pitting follow-up count differs')
    listed.extend(paths)
    return audit


def aluminum_main():
    subprocess.run([sys.executable,'-m','pip','install','-q','ultralytics==8.3.228'],check=True)
    import torch
    from ultralytics import YOLO
    from ultralytics.nn.tasks import DetectionModel
    from ultralytics.utils.torch_utils import intersect_dicts
    if not torch.cuda.is_available():
        raise RuntimeError('GPU required')
    output=OUTPUT_ROOT/'surface_aluminum';output.mkdir(parents=True,exist_ok=True)
    member_files=sorted(SOURCE_ROOT.rglob('expansion_membership.json'))
    sources=[]
    for p in member_files:
        data=json.loads(p.read_text())
        if isinstance(data,list) and sum(r.get('mode')=='surface' and r.get('source')=='3cad' for r in data)==2144:
            if (p.parent/'surface/images/train').is_dir():
                sources.append((p.parent,data))
    if not sources:
        raise ValueError('Verified 3CAD expansion output not found')
    source,membership=sources[0]
    root=output/'dataset'
    rows,audit=prepare_aluminum(source,membership,root)
    # Mount or extract the compact external dataset uploaded after mask verification.
    external_roots=sorted(p.parent for p in SOURCE_ROOT.rglob('fraunhofer_membership.json'))
    if external_roots:
        external=external_roots[0]
    else:
        bundle=next(SOURCE_ROOT.rglob('fraunhofer-aluminum.zip'))
        external=OUTPUT_ROOT/'fraunhofer'
        with zipfile.ZipFile(bundle) as z:
            for member in z.namelist():
                target=(external/member).resolve()
                if not target.is_relative_to(external.resolve()):
                    raise ValueError('Unexpected archive member')
            z.extractall(external)
    manifest=json.loads((external/'fraunhofer_membership.json').read_text())
    ext_rows=manifest['images']
    test_ext=[r for r in ext_rows if r['split']=='test']
    training_ext=[r for r in ext_rows if r['split']=='train']+manifest['train_crops']
    assert set(r['plate'] for r in training_ext)=={0,1,2,3}
    assert set(r['plate'] for r in test_ext)=={4,5,6,7}
    assert len(ext_rows)==192
    for r in ext_rows+manifest['train_crops']:
        if sha256(external/r['image'])!=r['sha256']:
            raise ValueError('External image hash differs')
    seen={r['original_sha256'] for r in rows}
    if seen.intersection(r['original_sha256'] for r in ext_rows):
        raise ValueError('External image overlaps old split')
    train_file=root/'train_detail.txt'
    listed=train_file.read_text().splitlines()
    for row in training_ext:
        image=external/row['image']
        if not image.with_name(image.name).is_file():raise FileNotFoundError(image)
        listed.append(str(image.resolve()))
    followup_bundles = sorted(SOURCE_ROOT.rglob('pitting-followup.zip'))
    if len(followup_bundles) > 1:
        raise ValueError('Ambiguous pitting follow-up bundles')
    if followup_bundles:
        audit['pitting_followup'] = append_pitting_followup(
            followup_bundles[0], OUTPUT_ROOT/'pitting-followup', membership, rows, listed)
    full_list=root/'train_specialist.txt';full_list.write_text('\n'.join(listed)+'\n')
    write_yaml(root,ALUMINUM_CLASSES,'data_specialist.yaml',full_list.resolve())
    audit['external']=json.loads((external/'fraunhofer_data_audit.json').read_text())
    audit['effective_train_rows']=len(listed)
    (root/'data_audit.json').write_text(json.dumps(audit,indent=2))
    checkpoint=next((p for p in sorted(SOURCE_ROOT.rglob('best.pt')) if sha256(p)==ALUMINUM_START),None)
    if checkpoint is None:raise FileNotFoundError('Verified S2 checkpoint missing')
    val_rows=[r for r in rows if r['split']=='val']
    test_rows=[r for r in rows if r['split']=='test']
    baseline=fixed_evaluation(checkpoint,val_rows,root,True)
    support=audit['splits']['val']['boxes']
    model=YOLO(str(checkpoint))
    reference=DetectionModel(model.model.yaml,nc=2,verbose=False).state_dict()
    compatible=intersect_dicts(model.model.state_dict(),reference)
    if len(compatible)<.8*len(reference):raise ValueError('Insufficient weight transfer')
    print(f'Warm start compatible: {len(compatible)}/{len(reference)}',flush=True)
    del reference,compatible
    # Keep the pretrained class-specific output rows for pitting and scratch.
    old_final={}
    for branch,layers in enumerate(model.model.model[-1].cv3):
        head=layers[-1]
        old_final[branch]=(head.weight.detach().cpu()[[3,5]].clone(),head.bias.detach().cpu()[[3,5]].clone())
    def init_class_rows(trainer):
        with torch.no_grad():
            for trained in (trainer.model, trainer.ema.ema):
                for i,layers in enumerate(trained.model[-1].cv3):
                    weight,bias=old_final[i]; target=layers[-1]
                    if target.weight.shape!=weight.shape or target.bias.shape!=bias.shape:
                        raise ValueError('Class output head shape differs')
                    target.weight.copy_(weight);target.bias.copy_(bias)
    model.add_callback('on_pretrain_routine_end',init_class_rows)
    best=output/'candidate_weakest.pt';best_score=None;epoch=0
    t0=time.monotonic()
    def callback(trainer):
        nonlocal best_score,epoch
        result=metric_payload(trainer.validator.metrics,ALUMINUM_CLASSES,support)
        s=(result['min_supported_class_ap50'],result['map50'],result['map50_95'])
        if best_score is None or s>best_score:
            best_score=s;epoch=trainer.epoch+1;shutil.copyfile(trainer.last,best)
        if time.monotonic()-t0>=40*60:trainer.stop=True
    model.add_callback('on_model_save',callback)
    model.train(data=str(root/'data_specialist.yaml'),epochs=45,patience=12,imgsz=768,batch=12,device=0,
                project=str(output),name='run',exist_ok=True,workers=4,cache=False,plots=False,seed=42,time=None,
                optimizer='AdamW',lr0=.0006,lrf=.05,warmup_epochs=1,warmup_bias_lr=.0006,
                weight_decay=.0005,mosaic=0.,scale=.08,translate=.02,fliplr=.5,flipud=.25,
                degrees=0.,hsv_h=0.,hsv_s=.08,hsv_v=.12)
    choices=[]
    for path in (best,output/'run/weights/best.pt'):
        if path.is_file():
            scores=fixed_evaluation(path,val_rows,root,False)
            vals=list(scores['per_class'].values())
            bs=list(baseline['per_class'].values())
            protected=all(v['ap50']>=b['ap50']-.02 for v,b in zip(vals,bs))
            score=(protected,min(v['ap50'] for v in vals),scores['map50'],
                   min(v['recall_at_025'] for v in vals),-sum(v['fp_per_image_at_025'] for v in vals))
            choices.append((score,path,scores))
    if not choices:raise ValueError('No checkpoint saved')
    _,selected,val=max(choices,key=lambda item:item[0])
    final=output/'best.pt';shutil.copyfile(selected,final)
    baseline_test=fixed_evaluation(checkpoint,test_rows,root,True)
    test=fixed_evaluation(final,test_rows,root,False)
    external_baseline=fixed_evaluation(checkpoint,test_ext,external,True)
    external_test=fixed_evaluation(final,test_ext,external,False)
    report={'mode':'surface_aluminum','input_size':768,'baseline_checkpoint_sha256':ALUMINUM_START,
           'selected_checkpoint_sha256':sha256(final),'classes':ALUMINUM_CLASSES,'selection_split':'val',
           'test_used_for_selection':False,'training_minutes_cap':40,'selected_weakest_epoch':epoch,
           'baseline_validation':baseline,'selected_validation':val,'baseline_test_same_scope':baseline_test,'test':test,
           'external_baseline':external_baseline,'external_test':external_test,
           'goal_reached':all(x['ap50']>=.85 for x in test['per_class'].values()),'deployed':False}
    (output/'metrics.json').write_text(json.dumps(report,indent=2,allow_nan=False))
    shutil.copyfile(output/'run/results.csv',output/'results.csv')
    tmp=OUTPUT_ROOT/'results_bundle.zip.partial'
    with zipfile.ZipFile(tmp,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as archive:
        for name in ('best.pt','metrics.json','results.csv','dataset/data_audit.json'):
            archive.write(output/name,arcname=f'surface_aluminum/{name}')
    tmp.replace(OUTPUT_ROOT/'results_bundle.zip')
    print(json.dumps(report,indent=2),flush=True)
