"""Matched, CPU-only check of pitting follow-up data with frozen feature layers.

This is a small-data adaptation diagnostic, not a full specialist benchmark.
The original three product-family holdouts and deployed weights are untouched.
"""
import argparse
import gc
import hashlib
import json
from collections import defaultdict
from pathlib import Path

import torch
from ultralytics import YOLO
import yaml

from backend.training import train_surface_aluminum_specialist as evaluation
from backend.training.audit_surface_regression import ap, score_rows
from backend.training.expanded_training_core import SURFACE_NAMES
from backend.training.mine_surface_negatives import absolute_boxes
from backend.training.prepare_surface_specialists import ALUMINUM_CLASSES, ROOT, sha256

BASE = ROOT / 'surface-specialists'
ALUMINUM = BASE / 'surface_aluminum'
FOLLOWUP = BASE / 'external/pitting-followup'
FRAUNHOFER = BASE / 'external/fraunhofer-aluminum'
OUTPUT = BASE / 'pitting-cpu-pilot'
START = ROOT/'expanded-training/exp1222-aluminum-specialist/results/surface_aluminum/best.pt'
EXPECTED_START = '113373df9cabe3839694e26b9c10b5d361d4014d00e8abd9dfce7f46dca5ef8a'


def stable(rows):
    return sorted(rows, key=lambda r: hashlib.sha256(('pitting-cpu-42/'+r['image']).encode()).hexdigest())


def kind(row):
    labels = {b[0] for b in row['boxes']}
    return 'pitting' if 0 in labels else 'scratch' if 1 in labels else 'negative'


def sample_plan():
    original = json.loads((ALUMINUM/'membership.json').read_text())
    followup = json.loads((FOLLOWUP/'membership.json').read_text())
    external = json.loads((FRAUNHOFER/'membership.json').read_text())['images']
    train = [r for r in original if r['split'] == 'train']
    val = [r for r in original if r['split'] == 'val']
    grouped = defaultdict(list)
    for row in train:
        grouped[(row['group'], kind(row))].append(row)

    shared = []
    for (group, category), rows in sorted(grouped.items()):
        count = {'pitting': 12, 'scratch': 16, 'negative': 12}[category]
        shared.extend(ALUMINUM/r['image'] for r in stable(rows)[:count])
    shared.extend(FRAUNHOFER/r['image'] for r in stable([r for r in external if r['split']=='train'])[:24])
    selected = [r for r in followup if not r.get('augmentation')]
    selected += stable([r for r in followup if r.get('augmentation')])[:26]

    # Match the group and full-image vs detail-view mix in both arms.
    by_group = defaultdict(list)
    for row in train:
        if kind(row) == 'pitting':
            by_group[row['group']].append(row)
    originals = {r['image']: r for r in train}
    detail = defaultdict(list)
    for path in (ALUMINUM/'images/train_detail').glob('*.jpg'):
        parent = path.name.rsplit('_detail_', 1)[0]+'.jpg'
        row = originals.get('images/train/'+parent)
        if row and kind(row)=='pitting':
            # In a mixed image, a detail crop need not contain pitting.
            label = ALUMINUM/'labels/train_detail'/path.with_suffix('.txt').name
            if any(line.split()[0]=='0' for line in label.read_text().splitlines()):
                detail[row['group']].append({'image': str(path.relative_to(ALUMINUM))})

    control = []
    for row in selected:
        pool = detail[row['group']] if row.get('augmentation') else by_group[row['group']]
        choices = [ALUMINUM/r['image'] for r in stable(pool)
                   if ALUMINUM/r['image'] not in shared+control]
        if not choices:
            raise ValueError(f'Cannot match control for {row["group"]}')
        control.append(choices[0])

    arms = {'control': shared+control, 'followup': shared+[FOLLOWUP/r['image'] for r in selected]}
    pilot_val = [r for r in val if kind(r)=='pitting']
    for category in ('scratch','negative'):
        pilot_val += stable([r for r in val if kind(r)==category])[:32]
    identities = {r['identity'] for r in val}
    if identities.intersection(r.get('parent',r.get('identity')) for r in selected):
        raise ValueError('Follow-up overlaps validation')
    assert len(arms['control'])==len(arms['followup'])
    assert all(len(paths)==len(set(paths)) for paths in arms.values())
    return arms, pilot_val


def evaluate(checkpoint, rows):
    evaluation.SURFACE_NAMES = SURFACE_NAMES
    evaluation.absolute_boxes = absolute_boxes
    evaluation.score_rows = score_rows
    evaluation.ap = ap
    answer = evaluation.fixed_evaluation(checkpoint, rows, ALUMINUM, False, device='cpu')
    return answer


def main():
    torch.set_num_threads(4)
    torch.set_num_interop_threads(2)
    if sha256(START)!=EXPECTED_START:
        raise ValueError('Unexpected aluminum warm start')
    OUTPUT.mkdir(parents=True,exist_ok=True)
    arms, val = sample_plan()
    val_file = OUTPUT/'val.txt'
    val_file.write_text(''.join(str((ALUMINUM/r['image']).resolve())+'\n' for r in val))
    report = {'train_rows_per_arm': len(arms['control']), 'validation_images':len(val),
              'validation_pit_boxes':sum(b[0]==0 for r in val for b in r['boxes']),
              'start_sha256':EXPECTED_START, 'training_resolution':416,
              'evaluation_resolution':768, 'epochs':2, 'freeze_layers':23, 'device':'cpu'}
    (OUTPUT/'plan.json').write_text(json.dumps({**report,
        'arms':{name:[str(path) for path in paths] for name,paths in arms.items()},
        'validation':[r['image'] for r in val]}, indent=2))
    report['starting']=evaluate(START,val)
    (OUTPUT/'results.json').write_text(json.dumps(report,indent=2))
    for name, paths in arms.items():
        print(f'BEGIN {name}: {len(paths)} rows',flush=True)
        train_file=OUTPUT/f'{name}.txt'
        train_file.write_text(''.join(str(path.resolve())+'\n' for path in paths))
        settings=OUTPUT/f'{name}.yaml'
        settings.write_text(yaml.safe_dump({'train':str(train_file.resolve()),'val':str(val_file.resolve()),
                                            'names':list(ALUMINUM_CLASSES)}))
        model=YOLO(str(START))
        if len(model.model.model)!=24:
            raise ValueError('Unexpected head architecture')
        model.train(data=str(settings),epochs=2,imgsz=416,batch=4,workers=0,
                    optimizer='AdamW',lr0=.0005,lrf=.1,freeze=23,
                    device='cpu',amp=False,seed=42,deterministic=True,
                    project=str(OUTPUT),name=name,exist_ok=True,plots=False,cache=False,
                    val=False,mosaic=0.,mixup=0.,scale=0.,translate=0.,degrees=0.,
                    fliplr=0.,flipud=0.,hsv_h=0.,hsv_s=0.,hsv_v=0.,warmup_epochs=0.,
                    verbose=False)
        checkpoint=OUTPUT/name/'weights/last.pt'
        del model
        gc.collect()
        report[name]=evaluate(checkpoint,val)
        report[name]['checkpoint_sha256']=sha256(checkpoint)
        (OUTPUT/'results.json').write_text(json.dumps(report,indent=2))
        print(name,report[name],flush=True)


def full_validation():
    torch.set_num_threads(4)
    rows = [r for r in json.loads((ALUMINUM/'membership.json').read_text()) if r['split']=='val']
    if len(rows)!=394 or sha256(START)!=EXPECTED_START:
        raise ValueError('Unexpected checkpoint or frozen validation')
    report={}
    for arm, checkpoint in [('starting', START), ('control', OUTPUT/'control/weights/last.pt'),
                            ('followup', OUTPUT/'followup/weights/last.pt')]:
        scores=evaluate(checkpoint, rows)
        scores['checkpoint_sha256']=sha256(checkpoint)
        report[arm]=scores
        (OUTPUT/'full-validation.json').write_text(json.dumps(report,indent=2))
        print(arm, scores,flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--full-validation',action='store_true',
                        help='Evaluate existing pilot checkpoints on all 394 validation images')
    options=parser.parse_args()
    if options.full_validation:
        full_validation()
    else:
        main()
