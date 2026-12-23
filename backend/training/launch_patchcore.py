"""Build and optionally submit the private PatchCore anomaly detection Kaggle GPU job."""

import argparse
import json
import subprocess
from datetime import datetime, timezone

from backend.training.launch_expanded_training import OUTPUT, TRAINING


DEFAULT_KAGGLE = '/home/tvphuoc/.local/share/kpw-kaggle/venv/bin/kaggle'
KERNEL_ID = 'phuoctv123/inspectai-patchcore-anomaly-1223'


def build():
    source = (TRAINING / 'train_patchcore.py').read_text()
    compile(source, 'train_patchcore.py', 'exec')
    folder = OUTPUT / 'exp1223-patchcore'
    folder.mkdir(parents=True, exist_ok=True)
    (folder / 'train_patchcore.py').write_text(source)
    metadata = {
        'id': KERNEL_ID,
        'title': 'InspectAI PatchCore Anomaly 1223',
        'code_file': 'train_patchcore.py',
        'language': 'python',
        'kernel_type': 'script',
        'is_private': True,
        'enable_gpu': True,
        'enable_internet': True,
        'dataset_sources': [
            'pmhuy454/mvtec-loco',
            'lephonghao/metal-parts-defect-detection-dataset-mpdd',
            'ipythonx/mvtec-ad',
        ],
        'kernel_sources': [],
        'competition_sources': [],
    }
    (folder / 'kernel-metadata.json').write_text(json.dumps(metadata, indent=2))
    run_file = folder / 'run.json'
    if not run_file.exists():
        run_file.write_text(json.dumps({
            'kernel': KERNEL_ID,
            'status': 'prepared',
            'mode': 'patchcore',
            'created_at': datetime.now(timezone.utc).isoformat(),
            'device': 'gpu',
            'backbone': 'wide_resnet50_2',
            'img_size': 256,
            'k_neighbors': 9,
            'categories': 11,
            'domains': ['electrical', 'structure'],
            'deployed': False,
        }, indent=2))
    return folder


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--kaggle', default=DEFAULT_KAGGLE)
    parser.add_argument('--push', action='store_true')
    args = parser.parse_args()
    folder = build()
    print(f'Built {folder}')
    if args.push:
        result = subprocess.run(
            [args.kaggle, 'kernels', 'push', '-p', str(folder)],
            text=True, capture_output=True, check=False,
        )
        print(result.stdout)
        if result.stderr:
            print(result.stderr)
        if result.returncode != 0 or 'successfully pushed' not in result.stdout.lower():
            raise RuntimeError('Kaggle did not confirm kernel push')
        run_file = folder / 'run.json'
        data = json.loads(run_file.read_text())
        data.update({'status': 'submitted', 'submitted_at': datetime.now(timezone.utc).isoformat()})
        run_file.write_text(json.dumps(data, indent=2))


if __name__ == '__main__':
    main()
