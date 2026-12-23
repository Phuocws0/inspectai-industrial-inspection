"""Install validated expanded checkpoints after all 26 labels reach AP50 0.85."""
import argparse
import base64
import hashlib
import json
import os
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from backend.training.expanded_training_core import ANOMALY_NAMES, SURFACE_NAMES, FASTENER_NAMES

WEIGHTS = ROOT / 'backend/data/weights'
TRAINING = ROOT / 'backend/data/training/expanded-training'
LABELS = {'anomalies': ANOMALY_NAMES, 'surface': SURFACE_NAMES, 'components': FASTENER_NAMES}
DOMAINS = {
    'surface': {'surface': 'NEU-DET steel defects, GC10-DET and 3CAD industrial surface imagery'},
    'anomalies': {'structure': 'MPDD, MVTec LOCO, MVTec AD, GC10-DET, 3CAD, PCAD and MANTA',
                  'electrical': 'MVTec LOCO and AD, CableInspect, 3CAD stator wires, PCAD and MANTA connectors'},
}


def require_target(metrics, mode):
    per_class = metrics['per_class']
    if set(per_class) != set(LABELS[mode]):
        raise ValueError(f'{mode}: incorrect class mapping in evaluation')
    below = [name for name, row in per_class.items()
             if not row['support_boxes'] or row['ap50'] is None or row['ap50'] < .85]
    if below:
        raise ValueError(f'{mode}: AP50 below 85% or missing support: {", ".join(below)}')


def stage_checkpoint(staging, tag, mode):
    source = TRAINING / tag / 'results' / mode
    report = json.loads((source / 'metrics.json').read_text())
    metrics = report['test']['combined']
    require_target(metrics, mode)
    require_target(report['selected_validation'], mode)
    checkpoint = source / 'best.pt'
    if hashlib.sha256(checkpoint.read_bytes()).hexdigest() != report['selected_checkpoint_sha256']:
        raise ValueError(f'{mode}: checkpoint checksum differs from the evaluation report')
    destination = staging / mode
    shutil.copyfile(checkpoint, destination / 'best.pt')
    shutil.copyfile(source / 'metrics.json', destination / 'training_report.json')
    shutil.copyfile(source / 'results.csv', destination / 'results.csv')
    payload = {**metrics, 'input_size': report['experiment']['imgsz'], 'domains': DOMAINS[mode],
               'model_version': f'InspectAI-YOLO11/{mode}/{tag}', 'checkpoint_sha256': report['selected_checkpoint_sha256'],
               'class_map50_95': {name: row['ap50_95'] for name, row in metrics['per_class'].items()},
               'class_map50': {name: row['ap50'] for name, row in metrics['per_class'].items()}}
    (destination / 'metrics.json').write_text(json.dumps(payload, indent=2))


def api_smoke(weights):
    # Use the application's exact routes with the candidate weights in isolation.
    os.environ['INSPECTAI_WEIGHTS_DIR'] = str(weights)
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from backend.fastapi_yolo import trained_vision as vision
    vision.WEIGHTS = weights
    vision.registry = vision.ModelRegistry()
    app = FastAPI()
    app.include_router(vision.router)
    client = TestClient(app)
    model_status = client.get('/api/v1/trained/models')
    model_status.raise_for_status()
    assert all(item['ready'] for item in model_status.json()['models'])
    cases = []
    for mode, (name, _, _) in vision.MODES.items():
        response = client.get(f'/api/v1/trained/samples/{mode}')
        response.raise_for_status()
        samples = response.json()['samples']
        if not samples:
            raise ValueError(f'No held-out sample for {mode}')
        sample = next((sample for sample in samples if 'good' not in sample['name']), samples[0])
        image = client.get(sample['path'])
        image.raise_for_status()
        payload = {'mode': mode, 'image_uri': 'data:image/jpeg;base64,' + base64.b64encode(image.content).decode(),
                   'confidence_threshold': .25}
        if mode == 'assembly':
            payload['template'] = {'name': 'Reference assembly', 'rules': [
                {'component': label, 'count': count} for label, count in sample['referenceCounts'].items()]}
        prediction = client.post('/api/v1/trained/predict', json=payload)
        prediction.raise_for_status()
        result = prediction.json()
        assert result['ok'] and result['modelVersion']
        predicted = result['components'] if mode == 'assembly' else result['findings']
        for item in predicted:
            assert item['className'] in LABELS[name]
            assert 0 <= item['confidence'] <= 1
            box = item['bbox']
            assert 0 <= box['x'] <= 1 and 0 <= box['y'] <= 1 and box['width'] > 0 and box['height'] > 0
        cases.append({'mode': mode, 'sample': sample['name'], 'model_version': result['modelVersion'],
                      'detections': len(predicted), 'inference_ms': result['inferenceMs']})
    return cases


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--anomalies', required=True)
    parser.add_argument('--surface', required=True)
    parser.add_argument('--components', help='Run tag containing the component evaluation; defaults to the surface tag')
    parser.add_argument('--install', action='store_true')
    args = parser.parse_args()
    component_tag = args.components or args.surface
    component_report = json.loads((TRAINING / component_tag / 'results/components/metrics.json').read_text())
    require_target(component_report, 'components')
    if component_report['checkpoint_sha256'] != hashlib.sha256((WEIGHTS / 'components/best.pt').read_bytes()).hexdigest():
        raise ValueError('Existing component checkpoint differs from the evaluated checkpoint')
    with tempfile.TemporaryDirectory(prefix='weights-stage-', dir=WEIGHTS.parent) as temp:
        stage = Path(temp) / 'weights'
        shutil.copytree(WEIGHTS, stage)
        stage_checkpoint(stage, args.anomalies, 'anomalies')
        stage_checkpoint(stage, args.surface, 'surface')
        (stage / 'components/metrics.json').write_text(json.dumps(component_report, indent=2))
        cases = api_smoke(stage)
        print(json.dumps({'api_smoke': cases, 'installed': False}, indent=2))
        if not args.install:
            return
        backup = WEIGHTS.parent / ('weights-backup-' + datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S'))
        WEIGHTS.rename(backup)
        try:
            stage.rename(WEIGHTS)
            cases = api_smoke(WEIGHTS)
        except Exception:
            if WEIGHTS.exists():
                WEIGHTS.rename(Path(temp) / 'failed-weights')
            backup.rename(WEIGHTS)
            raise
        (TRAINING / 'deployment.json').write_text(json.dumps({'installed': True, 'backup': str(backup),
            'anomalies': args.anomalies, 'surface': args.surface, 'components': component_tag, 'api_smoke': cases}, indent=2))
        print(json.dumps({'installed': True, 'backup': str(backup), 'api_smoke': cases}, indent=2))


if __name__ == '__main__':
    main()
