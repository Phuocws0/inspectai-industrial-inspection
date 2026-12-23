"""Re-evaluate existing Kaggle improvement checkpoints without retraining.

Mount the candidate checkpoint private dataset, baseline kernel output and
original source datasets. Failed kernel outputs cannot be mounted directly.
Output remains a candidate.
"""
import argparse
import json
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path


def validation_improves(candidate_score, baseline_score):
    """Convert NumPy/Torch scalars before JSON serialization."""
    return bool(float(candidate_score) > float(baseline_score))


def metrics(result, names):
    return {'precision': float(result.box.mp), 'recall': float(result.box.mr),
            'map50': float(result.box.map50), 'map50_95': float(result.box.map),
            'class_map50_95': {str(name): float(value) for name, value in zip(names, result.box.maps)},
            'class_recall': {str(names[int(index)]): float(value) for index, value in zip(result.box.ap_class_index, result.box.r)},
            'speed_ms': {str(key): float(value) for key, value in result.speed.items()}}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', choices=['surface', 'anomalies'], default='surface')
    args = parser.parse_args()
    try:
        from ultralytics import YOLO
    except ImportError:
        subprocess.run([sys.executable, '-m', 'pip', 'install', '-q', 'ultralytics==8.3.228'], check=True)
        from ultralytics import YOLO
    sources = Path('/kaggle/input')
    archive = next(sources.rglob('surface-recovery.zip'), None)
    if archive:
        destination = Path('/kaggle/working/recovery-input')
        destination.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(archive) as bundle:
            for info in bundle.infolist():
                relative = Path(info.filename)
                if relative.is_absolute() or '..' in relative.parts:
                    raise ValueError('Invalid recovery archive path')
            bundle.extractall(destination)
        sources = destination
    candidates = [p for p in sources.rglob('best.pt') if p.parent.name == args.mode and 'improvement' in str(p)]
    flat_candidate = next(sources.rglob(args.mode+'-candidate.pt'), None)
    if flat_candidate: candidates = [flat_candidate]
    baselines = [p for p in sources.rglob('best.pt') if p.parent.name == args.mode and 'improvement' not in str(p)]
    if len(candidates) != 1 or len(baselines) != 1:
        raise ValueError(f'Expected one candidate and baseline, found {len(candidates)}, {len(baselines)}')
    checkpoint, baseline = candidates[0], baselines[0]
    print(f'Recovering {args.mode}: candidate and baseline checkpoints found', flush=True)
    output = Path('/kaggle/working') / args.mode
    output.mkdir(parents=True, exist_ok=True)
    # The previous job exported its prepared splits; only remap their root path.
    source_data = checkpoint.parent / 'dataset'
    yaml = source_data / 'data.yaml'
    if not yaml.is_file():
        if args.mode!='anomalies' or 'prepare_anomalies' not in globals():
            raise ValueError('Prepared dataset missing from kernel outputs')
        loco=next(sources.rglob('screw_bag/defects_config.json')).parent.parent
        mpdd=next(sources.rglob('MPDD'))
        write_dataset(output,prepare_anomalies(loco,mpdd),ANOMALY_NAMES)
        prepared=output/'dataset/data.yaml'
        (output/'data.yaml').write_text(prepared.read_text())
    else:
        lines = yaml.read_text().splitlines()
        (output / 'data.yaml').write_text('\n'.join(f'path: {source_data}' if line.startswith('path:') else line for line in lines) + '\n')
    import torch
    device = 0 if torch.cuda.is_available() else 'cpu'
    candidate = YOLO(str(checkpoint))
    names = [candidate.names[i] for i in sorted(candidate.names)]
    size = 416 if args.mode == 'surface' else 640
    val = candidate.val(data=str(output / 'data.yaml'), split='val', imgsz=size, device=device, project=str(output), name='candidate_val', plots=True)
    previous = YOLO(str(baseline)).val(data=str(output / 'data.yaml'), split='val', imgsz=320 if args.mode == 'surface' else 640, device=device, project=str(output), name='baseline_val', plots=True)
    comparison = {'candidate': metrics(val, names), 'baseline': metrics(previous, names), 'selection_split': 'val',
                  'candidate_improves_validation_map50_95': validation_improves(val.box.map, previous.box.map), 'deployed': False,
                  'recovered_without_training': True}
    (output / 'validation_comparison.json').write_text(json.dumps(comparison, indent=2, allow_nan=False))
    test = candidate.val(data=str(output / 'data.yaml'), split='test', imgsz=size, device=device, project=str(output), name='test', plots=True)
    (output / 'metrics.json').write_text(json.dumps(metrics(test, names), indent=2, allow_nan=False))
    shutil.copyfile(checkpoint, output / 'best.pt')
    for filename in ['results.csv', 'dataset_manifest.json', 'balance_audit.json', 'split_membership.json']:
        source = checkpoint.parent / filename
        if source.is_file(): shutil.copyfile(source, output / filename)
    manifest = {'mode': args.mode, 'imgsz': size, 'baseline_imgsz': 320 if args.mode == 'surface' else 640,
                'validation_improved': comparison['candidate_improves_validation_map50_95'], 'deployed': False}
    (output / 'recovery.json').write_text(json.dumps(manifest, indent=2))
    print(json.dumps(manifest, indent=2), flush=True)


if __name__ == '__main__':
    main()
