"""Kaggle CPU steel-only fine-tuning with a matched photometric ablation."""
import csv
import hashlib
import json
import shutil
import time
import zipfile
from pathlib import Path

STEEL_START_SHA256 = '05306edcde36d5455787e2e85e1d795454eea501258688e92f00b780499fbe51'


def steel_main():
    subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'ultralytics==8.3.228'], check=True)
    from ultralytics import YOLO
    from ultralytics.nn.tasks import DetectionModel
    from ultralytics.utils.torch_utils import intersect_dicts

    out = OUTPUT_ROOT / 'surface_steel'
    out.mkdir(parents=True, exist_ok=True)
    neu = next(p for p in SOURCE_ROOT.rglob('NEU-DET') if p.is_dir())
    original = prepare_dataset(neu, OUTPUT_ROOT/'base_surface')
    rows, audit = prepare_steel(original.parent, out/'dataset')
    (out/'dataset/data_audit.json').write_text(json.dumps(audit,indent=2))
    support = {split:stats['boxes'] for split,stats in audit['splits'].items()}
    names = SURFACE_NAMES
    selected = sorted(p for p in SOURCE_ROOT.rglob('best.pt') if hashlib.sha256(p.read_bytes()).hexdigest()==STEEL_START_SHA256)
    if not selected:
        raise ValueError('Verified NEU baseline not found')
    print(f'Found {len(selected)} byte-identical NEU checkpoints', flush=True)
    start=selected[0]
    data=out/'dataset/data.yaml'
    optimizer={'optimizer':'AdamW','lr0':.0004,'lrf':.08,'warmup_epochs':1,'warmup_bias_lr':.0004,
               'weight_decay':.0005,'mosaic':0.,'scale':.08,'translate':.02,'degrees':0.,
               'hsv_h':0.,'hsv_s':0.,'hsv_v':0.,'fliplr':0.,'flipud':0.}
    # Same number of optimizer steps (equal-length train lists) and epoch cap.
    # Repeated unmodified parents in the control match the photometric samples.
    parents=sorted((out/'dataset/images/train_lighting').glob('*.jpg'))
    originals=sorted((out/'dataset/images/train').glob('*.jpg'))
    control=out/'dataset/train_control.txt'
    repeat=[out/'dataset/images/train'/f'{p.stem.removesuffix("_photometric")}.jpg' for p in parents]
    assert all(p.is_file() for p in repeat)
    control.write_text(''.join(str(p.resolve())+'\n' for p in originals+repeat))
    write_yaml(out/'dataset',names,'data_control.yaml',control.resolve())
    # Each variant has identical hyperparameters and no other augmentation change.
    args={'device':'cpu','imgsz':320,'epochs':12,'batch':16,'patience':12,'workers':2,
          'seed':42,'time':None,'plots':False,'cache':False,'exist_ok':True,**optimizer}
    def measure(path, split, name):
        return evaluate(path,data,split,names,support,out,name,device='cpu',imgsz=320)
    def selection(metrics):
        classes=metrics['per_class']
        return (min(v['ap50'] for v in classes.values()),metrics['map50'],metrics['map50_95'])
    choices={'starting':(start,measure(start,'val','starting_val'))}
    experiment={'mode':'surface_steel','input_size':320,'start_sha256':STEEL_START_SHA256,
                'selection_split':'val','test_used_for_selection':False,'device':'cpu',
                'controlled_variable':'photometric augmentation vs repeated unmodified parent images',
                'effective_train_rows_per_arm':len(originals)+len(repeat),'optimizer':args,
                'minutes_per_arm_cap':25}
    for arm in ('control','lighting'):
        model=YOLO(str(start))
        reference=DetectionModel(model.model.yaml,nc=len(names),verbose=False).state_dict()
        state=model.model.state_dict()
        if len(intersect_dicts(state,reference))!=len(reference):
            raise ValueError('Incomplete warm start')
        del reference,state
        best_score=None;best_epoch=0;dest=out/f'{arm}_best.pt'
        t0=time.monotonic()
        def save_epoch(trainer):
            nonlocal best_score,best_epoch
            result=metric_payload(trainer.validator.metrics,names,support['val'])
            score=selection(result)
            if best_score is None or score>best_score:
                best_score=score;best_epoch=trainer.epoch+1
                shutil.copyfile(trainer.last,dest)
            if time.monotonic()-t0>=25*60:trainer.stop=True
        model.add_callback('on_model_save',save_epoch)
        model.train(data=str(out/'dataset'/f'data_{arm}.yaml'),project=str(out),name=arm,**args)
        if not dest.is_file():raise RuntimeError(f'{arm}: no saved checkpoint')
        choices[arm]=(dest,measure(dest,'val',f'{arm}_val'))
        shutil.copyfile(out/arm/'results.csv',out/f'{arm}_results.csv')
        history=list(csv.DictReader((out/f'{arm}_results.csv').open()))
        experiment[f'{arm}_epochs']=len(history)
        experiment[f'{arm}_selected_epoch']=best_epoch
        shutil.rmtree(out/arm,ignore_errors=True)
        del model
    # The two arms can differ if the time cap terminates one early. Record that
    # limitation and continue to select a candidate independently on validation.
    experiment['matched_epoch_count']=experiment['control_epochs']==experiment['lighting_epochs']
    chosen=max(choices,key=lambda key:selection(choices[key][1]))
    best=out/'best.pt';shutil.copyfile(choices[chosen][0],best)
    tests={key:measure(path,'test',f'{key}_test') for key,(path,_) in choices.items()}
    report={'experiment':experiment,'selected':chosen,
            'selected_validation':choices[chosen][1],
            'validation_by_arm':{key:v for key,(_,v) in choices.items()},
            'test_by_arm':tests,'test':tests[chosen],
            'selected_checkpoint_sha256':hashlib.sha256(best.read_bytes()).hexdigest(),
            'goal_reached':tests[chosen]['all_classes_ap50_at_least_85'],'deployed':False}
    (out/'metrics.json').write_text(json.dumps(report,indent=2,allow_nan=False))
    tmp=OUTPUT_ROOT/'results_bundle.zip.partial'
    with zipfile.ZipFile(tmp,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=3) as z:
        for name in ('best.pt','metrics.json','control_results.csv','lighting_results.csv','dataset/data_audit.json'):
            z.write(out/name,arcname=f'surface_steel/{name}')
    tmp.replace(OUTPUT_ROOT/'results_bundle.zip')
    for path in (out/'dataset',OUTPUT_ROOT/'base_surface'):
        shutil.rmtree(path,ignore_errors=True)
    print(json.dumps(report,indent=2),flush=True)
