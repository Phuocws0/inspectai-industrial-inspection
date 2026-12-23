"""Install the explicitly approved experimental models for the local demo."""
import argparse
import base64
import hashlib
import json
import shutil
import tempfile
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
from ultralytics import YOLO

from backend.fastapi_yolo import trained_vision as vision

ROOT = Path(__file__).resolve().parents[1] / 'data'
TRAIN = ROOT / 'training'
WEIGHTS = ROOT / 'weights'
SURFACE = TRAIN / 'expanded-training/exp1222-s2/results/surface'
STRUCTURE = TRAIN / 'expanded-training/exp1222-anomaly-specialists/recovered-artifacts/structure'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def stage(name, source, target, version, metrics, domain, scope, size, report):
    checkpoint = source / 'best.pt'
    digest = sha(checkpoint)
    if digest != report['selected_checkpoint_sha256']:
        raise ValueError(f'{name}: checkpoint SHA differs from training report')
    if set(YOLO(str(checkpoint)).names.values()) != vision.MODEL_CLASSES[name]:
        raise ValueError(f'{name}: unexpected class contract')
    target.mkdir()
    shutil.copy2(checkpoint, target / 'best.pt')
    shutil.copy2(source / 'metrics.json', target / 'training_report.json')
    (target / 'metrics.json').write_text(json.dumps({
        **metrics, 'input_size': size, 'model_version': version,
        'domains': domain, 'evaluation_scope': scope,
        'checkpoint_sha256': digest, 'experimental': True,
    }, indent=2))
    (target / 'demo_images').mkdir()


def surface_samples(target):
    root = TRAIN / 'surface-audit/surface'
    # Select by existing source annotations and split; do not rank by prediction quality.
    for prefix, classes in [('3cad_', (3, 5)), ('gc10_', (2, 3, 5))]:
        for category in classes:
            chosen = next((p for p in sorted((root/'images/test').glob(prefix+'*.jpg'))
                           if any(int(line.split()[0]) == category
                                  for line in (root/'labels/test'/p.with_suffix('.txt').name).read_text().splitlines())), None)
            if chosen:
                shutil.copy2(chosen, target/chosen.name)
    if not list(target.glob('3cad_*.jpg')):
        raise ValueError('Missing held-out aluminum samples')


def structure_samples(target):
    source = TRAIN/'expansion/3cad/smoke'
    source_manifest = json.loads((source/'expansion_membership.json').read_text())
    full = json.loads((TRAIN/'expansion/results/3cad/expansion_membership.json').read_text())
    holdout = {r['original_sha256'] for r in full if r['split']=='test' and r['mode']=='anomalies'}
    for row in source_manifest:
        if row['mode']=='anomalies' and row['split']=='test' and row['original_sha256'] in holdout:
            shutil.copy2(source/row['image'], target/Path(row['image']).name)
    for path in (WEIGHTS/'anomalies/demo_images').glob('*.jpg'):
        if not path.name.startswith('splicing_connectors'):
            shutil.copy2(path, target/path.name)


def smoke():
    app = FastAPI()
    app.include_router(vision.router)
    with TestClient(app) as client:
        cases = []
        for mode, profile, model_name in [
            ('surface', 'steel', 'surface'), ('surface', 'expanded', 'surface_expanded'),
            ('structure', 'steel', 'structure_specialist'), ('electrical', 'steel', 'anomalies'),
            ('assembly', 'steel', 'components'),
        ]:
            query = f'?surface_profile={profile}'
            response = client.get('/api/v1/trained/models'+query)
            response.raise_for_status()
            status = next(r for r in response.json()['models'] if r['mode']==mode)
            assert status['ready'] and status['model']==model_name
            samples = client.get('/api/v1/trained/samples/'+mode+query).json()['samples']
            sample = next((s for s in samples if 'good' not in s['name']), samples[0])
            image = client.get(sample['path'])
            image.raise_for_status()
            payload = {'mode': mode, 'surface_profile': profile,
                       'image_uri': 'data:image/jpeg;base64,'+base64.b64encode(image.content).decode(),
                       'confidence_threshold': .25}
            if mode=='assembly':
                payload['template']={'name':'Demo reference','rules':[
                    {'component':name,'count':count} for name,count in sample['referenceCounts'].items()]}
            prediction = client.post('/api/v1/trained/predict',json=payload)
            prediction.raise_for_status()
            result=prediction.json()
            assert result['modelVersion']==status['modelVersion']
            items=result['components'] if mode=='assembly' else result['findings']
            assert all(r['className'] in vision.MODEL_CLASSES[model_name] for r in items)
            cases.append({'mode':mode,'profile':profile,'model':model_name,'sample':sample['name'],
                          'version':result['modelVersion'],'detections':len(items),
                          'inference_ms':result['inferenceMs']})
        assert client.get('/api/v1/trained/models?surface_profile=unknown').status_code==422
        return cases


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--install',action='store_true')
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='demo-models-',dir=WEIGHTS.parent) as tmp:
        staged=Path(tmp)/'weights'
        shutil.copytree(WEIGHTS,staged)
        surface=json.loads((SURFACE/'metrics.json').read_text())
        structure=json.loads((STRUCTURE/'metrics.json').read_text())
        for name in ('surface_expanded','structure_specialist'):
            if (staged/name).exists():
                shutil.rmtree(staged/name)
        stage('surface_expanded',SURFACE,staged/'surface_expanded','InspectAI-YOLO11/surface/S2',
              surface['test']['combined'],{'surface':'NEU-DET, GC10-DET and 3CAD surface defects'},
              '949 held-out images (combined steel and expanded sources); aluminum pitting remains weak.',
              surface['experiment']['imgsz'],surface)
        stage('structure_specialist',STRUCTURE,staged/'structure_specialist',
              'InspectAI-YOLO11/structure-specialist/exp1222',
              structure['test'],{'structure':'Visible structural damage and contamination on mechanical parts'},
              'Product-family scoped test; two labels. Metrics recovered from Kaggle output; full dataset audit unavailable.',
              structure['input_size'],structure)
        surface_samples(staged/'surface_expanded/demo_images')
        structure_samples(staged/'structure_specialist/demo_images')
        vision.WEIGHTS=staged
        vision.registry=vision.ModelRegistry()
        checks=smoke()
        if args.install:
            names=('surface_expanded','structure_specialist')
            for name in names:
                if (WEIGHTS/name).exists() and sha(WEIGHTS/name/'best.pt')!=sha(staged/name/'best.pt'):
                    raise ValueError(f'Existing {name} differs; retain existing model until explicitly replaced')
            for name in names:
                if not (WEIGHTS/name).exists():
                    (staged/name).rename(WEIGHTS/name)
            (TRAIN/'expanded-training/demo-model-deployment.json').write_text(json.dumps({
                'installed':True,'experimental':True,'checks':checks},indent=2))
        print(json.dumps({'installed':args.install,'checks':checks},indent=2))


if __name__=='__main__':
    main()
