"""Stage and verify specialist weights before routing the existing API modes."""
import argparse
import hashlib
import json
import shutil
import tempfile
from pathlib import Path



ROOT = Path(__file__).resolve().parents[2]
WEIGHTS = ROOT / 'backend/data/weights'
TRAINING = ROOT / 'backend/data/training/expanded-training'
SPECIALISTS = {'structure': {'structural_damage','surface_contamination'},
               'electrical': {'connector_damage','surface_contamination'}}
DOMAINS = {'structure': 'Visible damage on metal parts, housings and mechanical/electronic parts',
           'electrical': 'Visible damage on splicing connectors, cables, terminals and connector families'}


def stage_model(source, destination, mode, tag):
    from ultralytics import YOLO
    report = json.loads((source/'metrics.json').read_text())
    checkpoint = source/'best.pt'
    digest = hashlib.sha256(checkpoint.read_bytes()).hexdigest()
    if digest != report['selected_checkpoint_sha256']:
        raise ValueError(f'{mode}: checkpoint digest mismatch')
    if set(YOLO(str(checkpoint)).names.values()) != SPECIALISTS[mode]:
        raise ValueError(f'{mode}: checkpoint classes do not match specialist contract')
    for split in ('selected_validation','test'):
        metrics = report[split]
        if set(metrics['per_class']) != SPECIALISTS[mode] or not metrics['all_classes_ap50_at_least_85']:
            raise ValueError(f'{mode}: {split} has not reached 85% AP50 for every specialist label')
    destination.mkdir(parents=True,exist_ok=False)
    shutil.copyfile(checkpoint,destination/'best.pt')
    shutil.copyfile(source/'metrics.json',destination/'training_report.json')
    payload = {**report['test'],'input_size':report['input_size'],
               'model_version':f'InspectAI-YOLO11/{mode}-specialist/{tag}',
               'domains':{mode:DOMAINS[mode]},'checkpoint_sha256':digest,
               'evaluation_scope':'Product-family scoped test; compared with A1 on identical images'}
    (destination/'metrics.json').write_text(json.dumps(payload,indent=2))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--tag',default='exp1222-anomaly-specialists')
    parser.add_argument('--install',action='store_true')
    args = parser.parse_args()
    import sys
    sys.path.insert(0,str(ROOT))
    import base64
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from backend.fastapi_yolo import trained_vision as vision
    source = TRAINING/args.tag/'results'
    with tempfile.TemporaryDirectory(prefix='specialist-stage-',dir=WEIGHTS.parent) as temporary:
        staging = Path(temporary)/'weights'
        shutil.copytree(WEIGHTS,staging)
        for mode in SPECIALISTS:
            target=staging/f'{mode}_specialist'
            if target.exists(): shutil.rmtree(target)
            stage_model(source/mode,target,mode,args.tag)
        vision.WEIGHTS=staging
        vision.registry=vision.ModelRegistry()
        app=FastAPI();app.include_router(vision.router)
        client=TestClient(app)
        checks=[]
        for mode,labels in SPECIALISTS.items():
            samples=client.get(f'/api/v1/trained/samples/{mode}').json()['samples']
            sample=next(item for item in samples if 'good' not in item['name'])
            image=client.get(sample['path']);image.raise_for_status()
            prediction=client.post('/api/v1/trained/predict',json={'mode':mode,'image_uri':'data:image/jpeg;base64,'+base64.b64encode(image.content).decode(),'confidence_threshold':.25})
            prediction.raise_for_status();result=prediction.json()
            assert '/'+mode+'-specialist/' in result['modelVersion']
            assert all(finding['className'] in labels for finding in result['findings'])
            checks.append({'mode':mode,'sample':sample['name'],'model_version':result['modelVersion'],'detections':len(result['findings'])})
        if args.install:
            # Replace each independently verified directory, preserving prior candidates.
            from datetime import datetime,timezone
            backup=WEIGHTS.parent/('specialists-backup-'+datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S'))
            backup.mkdir()
            installed=[]
            try:
                for mode in SPECIALISTS:
                    directory=f'{mode}_specialist'
                    target=WEIGHTS/directory
                    if target.exists(): target.rename(backup/directory)
                    (staging/directory).rename(target)
                    installed.append(directory)
            except Exception:
                for directory in installed:
                    shutil.rmtree(WEIGHTS/directory)
                for original in backup.iterdir(): original.rename(WEIGHTS/original.name)
                raise
            (TRAINING/args.tag/'deployment.json').write_text(json.dumps({'installed':True,'checks':checks,'backup':str(backup)},indent=2))
        print(json.dumps({'installed':args.install,'api_smoke':checks},indent=2))


if __name__ == '__main__':main()
