"""Two limited-budget physical defect detectors with frozen product holdouts."""
import os
import hashlib
import subprocess
import sys
import time
import json
import shutil
import zipfile
from collections import Counter, defaultdict
from pathlib import Path

import yaml

SPECIALISTS = {
    'structure': ['structural_damage', 'surface_contamination'],
    'electrical': ['connector_damage', 'surface_contamination'],
}
ELECTRICAL_MANTA = {'type_c', 'terminal', 'wire_cap'}


def domain_for(root, image, membership):
    """Use the recorded product family, never predicted defect labels, for scope."""
    if root.name == 'dataset' and root.parent.name == 'base_anomalies':
        return 'electrical' if image.name.startswith('splicing_connectors_') else 'structure'
    row = membership.get((str(root), image.stem))
    if row is None:
        raise ValueError(f'Missing source/product metadata: {image}')
    source = row.get('source', 'cableinspect' if 'physical_cable' in row else '')
    if source == 'pcad':
        return 'assembly'
    if source == 'cableinspect':
        return 'electrical'
    if source == 'gc10_det':
        return 'structure'
    if source == '3cad':
        return 'electrical' if row['group'] == 'Copper_Stator' else 'structure'
    if source == 'mvtec_ad':
        return 'electrical' if row['identity'].split('/')[0] in {'cable', 'transistor'} else 'structure'
    if source == 'manta':
        return 'electrical' if row['category'] in ELECTRICAL_MANTA else 'structure'
    raise ValueError(f'Unrecognized source: {source}')


def source_membership(roots):
    result = {}
    for root in roots:
        if (root / 'membership.json').is_file():
            rows = json.loads((root / 'membership.json').read_text())
        else:
            rows = [row for row in json.loads((root.parent / 'expansion_membership.json').read_text())
                    if row['mode'] == root.name]
        for row in rows:
            result[(str(root), Path(row['image']).stem)] = row
    return result


def find_root(image):
    return image.parents[2]


def project_labels(rows, target_names):
    index = {ANOMALY_NAMES.index(name): i for i, name in enumerate(target_names)}
    return [(index[int(row[0])], *row[1:]) for row in rows if int(row[0]) in index]


def link_or_copy(source, target):
    try:
        os.link(source, target)
    except OSError:
        shutil.copyfile(source, target)


def write_specialist_data(merged, membership, output, mode):
    names = SPECIALISTS[mode]
    data = yaml.safe_load(merged.read_text())
    scope = {split: [] for split in ('train', 'val', 'test')}
    stats = {}
    class_support = {}
    rejected = Counter()
    for split in scope:
        images = list(dict.fromkeys(Path(data[split]).read_text().splitlines()))
        counts = Counter()
        positives, negatives = [], defaultdict(list)
        for filename in images:
            image = Path(filename)
            root = find_root(image)
            domain = domain_for(root, image, membership)
            old_labels = box_signature(root/'labels'/split/image.with_suffix('.txt').name)
            labels = project_labels(old_labels, names)
            # The two damage types appear on their corresponding product families.
            # Include any explicitly annotated target damage even if the product is unusual.
            target_damage = ANOMALY_NAMES.index(names[0])
            in_scope = domain == mode or any(int(row[0]) == target_damage for row in old_labels)
            if not in_scope:
                rejected[f'{split}/{domain}'] += 1
                continue
            row = (image, labels, domain)
            if labels:
                positives.append(row)
            else:
                # These are confirmed target-negative images, including other known defects.
                negatives[str(root)].append(row)
        selected = list(positives)
        if split == 'train':
            # Preserve all positives. Limit only excess negatives from each source.
            # Interleave by hashed identity to avoid long correlated image runs.
            cap = max(80, len(positives)//max(1, len(negatives)))
            for source, rows in sorted(negatives.items()):
                rows.sort(key=lambda row: hashlib.sha256(str(row[0]).encode()).hexdigest())
                selected.extend(rows[:cap])
        else:
            for rows in negatives.values():
                selected.extend(rows)
        all_paths = []
        original_paths = []
        positive_counts = Counter()
        rows_by_source = Counter()
        for image, labels, domain in selected:
            rows_by_source[str(find_root(image))] += 1
            identifier = hashlib.sha256(str(image).encode()).hexdigest()[:16]
            target = output/'images'/split/f'{identifier}_{image.name}'
            label = output/'labels'/split/target.with_suffix('.txt').name
            target.parent.mkdir(parents=True, exist_ok=True)
            label.parent.mkdir(parents=True, exist_ok=True)
            link_or_copy(image, target)
            label.write_text(''.join(f'{c} {x:.6f} {y:.6f} {w:.6f} {h:.6f}\n' for c,x,y,w,h in labels))
            all_paths.append(str(target.absolute()))
            original_paths.append(str(image))
            counts.update(names[int(row[0])] for row in labels)
            positive_counts.update({names[int(row[0])] for row in labels})
        if not all_paths or any(counts[name] == 0 for name in names):
            raise ValueError(f'{mode}/{split}: insufficient target support: {counts}')
        # Balance the rarer of the two labels without duplicating holdout rows.
        unique = len(all_paths)
        if split == 'train':
            for (image, labels, _), path in zip(selected, all_paths[:]):
                if labels and any(positive_counts[names[int(row[0])]] < max(positive_counts.values())/2 for row in labels):
                    all_paths.append(path)
        (output/f'{split}.txt').write_text('\n'.join(all_paths)+'\n')
        (output/f'{split}_original.txt').write_text('\n'.join(original_paths)+'\n')
        stats[split] = {'unique_images':unique,'positive_images':len(positives),
                        'rows':len(all_paths),'boxes':dict(counts),'sources':dict(rows_by_source)}
        class_support[split] = dict(counts)
    def write_yaml(name, labels, suffix=''):
        path = output/name
        path.write_text(yaml.safe_dump({**{split:str(output/f'{split}{suffix}.txt') for split in scope},
                                       'names':dict(enumerate(labels))},sort_keys=False))
        return path
    target = write_yaml('data.yaml',names)
    original = write_yaml('a1_scope.yaml',ANOMALY_NAMES,'_original')
    audit = {'mode':mode,'classes':names,'scope':'product-family routed; all existing in-scope validation/test images retained',
             'split_counts':stats,'annotation_support':class_support,'out_of_scope':dict(rejected)}
    (output/'data_audit.json').write_text(json.dumps(audit,indent=2))
    print(json.dumps(audit,indent=2),flush=True)
    return target, original, audit


def score_specialist(metrics):
    scores = [row['ap50'] for row in metrics['per_class'].values()]
    return min(scores), sum(scores)/len(scores), metrics['map50_95']


def project_baseline(result, target_names, support):
    all_metrics = metric_payload(result, ANOMALY_NAMES, support)
    rows = {name:all_metrics['per_class'][name] for name in target_names}
    return {'per_class':rows,'map50':sum(row['ap50'] for row in rows.values())/len(rows),
            'map50_95':sum(row['ap50_95'] for row in rows.values())/len(rows)}


def train_specialist(mode, data, original, audit, checkpoint, output, minutes):
    from ultralytics import YOLO
    import torch
    names = SPECIALISTS[mode]
    support = audit['annotation_support']
    # Same image population as the specialist evaluation and the original class IDs.
    # Baseline held-out metrics are for comparison only; no test selection.
    baseline_model = YOLO(str(checkpoint))
    def baseline(split):
        result = baseline_model.val(data=str(original),split=split,imgsz=640,batch=8,device=0,
                                    project=str(output),name=f'a1_{split}',plots=False,verbose=False)
        return project_baseline(result,names,support[split])
    baseline_val = baseline('val')
    del baseline_model
    torch.cuda.empty_cache()
    model = YOLO(str(checkpoint))
    assert checkpoint_names(model) == ANOMALY_NAMES
    # The backbone transfers from A1; the new detect head adapts to two classes.
    from ultralytics.nn.tasks import DetectionModel
    from ultralytics.utils.torch_utils import intersect_dicts
    reference = DetectionModel(model.model.yaml,nc=len(names),verbose=False).state_dict()
    compatible = intersect_dicts(model.model.state_dict(),reference)
    if len(compatible) < .80*len(reference):
        raise ValueError(f'Insufficient transfer: {len(compatible)}/{len(reference)}')
    print(f'{mode}: compatible weights {len(compatible)}/{len(reference)}',flush=True)
    del reference, compatible
    start = time.monotonic()
    best_score = None
    best_path = output/'weakest_best.pt'
    def save_epoch(trainer):
        nonlocal best_score
        payload = metric_payload(trainer.validator.metrics,names,support['val'])
        score = score_specialist(payload)
        if best_score is None or score > best_score:
            best_score = score
            shutil.copyfile(trainer.last,best_path)
            print(f'{mode} epoch {trainer.epoch+1}: min AP50={score[0]:.4f}, mean={score[1]:.4f}',flush=True)
        if time.monotonic()-start >= minutes*60 or score[0]>=.85:
            trainer.stop=True
    model.add_callback('on_model_save',save_epoch)
    model.train(data=str(data),epochs=45,patience=12,imgsz=640,batch=8,device=0,project=str(output),name='run',
                seed=42,workers=4,cache=False,plots=False,exist_ok=True,save_period=-1,
                time=None,optimizer='AdamW',lr0=.001,lrf=.05,warmup_epochs=2,warmup_bias_lr=.001,
                mosaic=.05,close_mosaic=8,scale=.12,translate=.025,fliplr=0.,flipud=0.,hsv_h=0.,hsv_s=.08,hsv_v=.10)
    del model
    torch.cuda.empty_cache()
    choices=[]
    for path in (best_path,output/'run/weights/best.pt'):
        if path.is_file():
            val=evaluate(path,data,'val',names,support,output,f'candidate_val_{len(choices)}',imgsz=640)
            choices.append((score_specialist(val),path,val))
    if not choices:
        raise ValueError(f'{mode}: no trained checkpoint')
    _,chosen,val=max(choices,key=lambda row:row[0])
    best=output/'best.pt';shutil.copyfile(chosen,best)
    test=evaluate(best,data,'test',names,support,output,'test',imgsz=640)
    baseline_model=YOLO(str(checkpoint))
    baseline_test=baseline('test')
    del baseline_model
    torch.cuda.empty_cache()
    report={'mode':mode,'source_checkpoint_sha256':hashlib.sha256(checkpoint.read_bytes()).hexdigest(),
            'selected_checkpoint_sha256':hashlib.sha256(best.read_bytes()).hexdigest(),'input_size':640,
            'training_minutes_cap':minutes,'selection_split':'val','test_used_for_selection':False,
            'selected_validation':val,'baseline_validation_same_scope':baseline_val,
            'test':test,'baseline_test_same_scope':baseline_test,
            'goal_reached':test['all_classes_ap50_at_least_85'],'deployed':False}
    (output/'metrics.json').write_text(json.dumps(report,indent=2,allow_nan=False))
    shutil.copyfile(output/'run/results.csv',output/'results.csv')
    shutil.rmtree(output/'run',ignore_errors=True);best_path.unlink(missing_ok=True)
    print(json.dumps(report,indent=2),flush=True)
    return report


def package_specialists(output_root, finished_modes):
    """Replace the previous artifact only after saving every completed specialist."""
    target = output_root / 'results_bundle.zip'
    temporary = output_root / 'results_bundle.zip.partial'
    files = ('best.pt', 'metrics.json', 'results.csv', 'dataset/data_audit.json')
    try:
        with zipfile.ZipFile(temporary, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
            for mode in finished_modes:
                for name in files:
                    archive.write(output_root / mode / name, arcname=f'{mode}/{name}')
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)


def specialists_main():
    subprocess.run([sys.executable,'-m','pip','install','-q','ultralytics==8.3.228'],check=True)
    import torch
    if not torch.cuda.is_available(): raise RuntimeError('GPU required')
    roots=discover_expansions(ANOMALY_NAMES,6,'anomalies')
    validate_group_splits(roots)
    loco=next(SOURCE_ROOT.rglob('screw_bag/defects_config.json')).parent.parent
    mpdd=next(path for path in SOURCE_ROOT.rglob('MPDD') if path.is_dir())
    base=write_dataset(OUTPUT_ROOT/'base_anomalies',prepare_anomalies(loco,mpdd),ANOMALY_NAMES)
    merged,_,_,audit=build_merged_dataset(base,roots,OUTPUT_ROOT/'merged',ANOMALY_NAMES,'anomalies')
    assert audit['split_images']=={'train':9077,'val':2623,'test':2424},audit['split_images']
    membership=source_membership(roots)
    checkpoint=find_checkpoint(ANOMALY_NAMES,'inspectai-anomaly-exp1222-a1')
    prepared={}
    for mode in SPECIALISTS:
        output=OUTPUT_ROOT/mode;output.mkdir(parents=True,exist_ok=True)
        prepared[mode]=write_specialist_data(merged,membership,output/'dataset',mode)
    results={}
    for mode in SPECIALISTS:
        data,original,stats=prepared[mode]
        results[mode]=train_specialist(mode,data,original,stats,checkpoint,OUTPUT_ROOT/mode,40)
        # Save after each specialist so a later failure does not erase completed work.
        package_specialists(OUTPUT_ROOT, results)
    # Audits of earlier modes are required when packaging subsequent results.
    for mode in SPECIALISTS:
        shutil.rmtree(OUTPUT_ROOT/mode/'dataset',ignore_errors=True)
    shutil.rmtree(OUTPUT_ROOT/'base_anomalies',ignore_errors=True)
    shutil.rmtree(OUTPUT_ROOT/'merged',ignore_errors=True)
    print('Both specialists complete',flush=True)
