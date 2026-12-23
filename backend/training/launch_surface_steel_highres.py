"""Build and optionally submit the private NEU-DET YOLO11s/m@512 Kaggle GPU job."""

import argparse
import json
import subprocess
from datetime import datetime, timezone

from backend.training.launch_expanded_training import OUTPUT, TRAINING, without_entry_point


DEFAULT_KAGGLE = '/home/tvphuoc/.local/share/kpw-kaggle/venv/bin/kaggle'
KERNEL_ID = 'phuoctv123/inspectai-steel-highres-1223'


def build():
    parts = [
        without_entry_point((TRAINING / 'train_surface.py').read_text()),
        (TRAINING / 'expanded_training_core.py').read_text(),
        (TRAINING / 'train_surface_steel_highres.py').read_text(),
        "if __name__ == '__main__':\n    steel_highres_main()\n",
    ]
    source = '\n\n'.join(parts)
    compile(source, 'train_steel_highres.py', 'exec')
    folder = OUTPUT / 'exp1223-steel-highres'
    folder.mkdir(parents=True, exist_ok=True)
    (folder / 'train_steel_highres.py').write_text(source)
    metadata = {
        'id': KERNEL_ID,
        'title': 'InspectAI Steel HighRes 1223',
        'code_file': 'train_steel_highres.py',
        'language': 'python',
        'kernel_type': 'script',
        'is_private': True,
        'enable_gpu': True,
        'enable_internet': True,
        'dataset_sources': ['kaustubhdikshit/neu-surface-defect-database'],
        'kernel_sources': ['phuoctv123/inspectai-surface-yolo11-20261221'],
        'competition_sources': [],
    }
    (folder / 'kernel-metadata.json').write_text(json.dumps(metadata, indent=2))
    run_file = folder / 'run.json'
    if not run_file.exists():
        run_file.write_text(json.dumps({
            'kernel': KERNEL_ID,
            'status': 'prepared',
            'mode': 'surface_steel_highres',
            'created_at': datetime.now(timezone.utc).isoformat(),
            'device': 'gpu',
            'arms': ['yolo11s@512', 'yolo11m@512', 'wbf_s_m', 'wbf_all_3'],
            'baseline': 'YOLO11n@320 (05306edcde...)',
            'selection_split': 'val',
            'test_used_for_selection': False,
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
