"""Submit bounded private GPU experiments, without creating a monitoring loop."""
import argparse
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

try:
    from .launch_recovery import without_entry_point
except ImportError:
    from launch_recovery import without_entry_point


FOLDER = Path(__file__).resolve().parent
ROOT = FOLDER.parents[1]
JOBS = {
    'anomalies': {
        'preparation': 'train_assembly.py',
        'datasets': ['pmhuy454/mvtec-loco', 'lephonghao/metal-parts-defect-detection-dataset-mpdd',
                     'phuoctv123/inspectai-anomalies-recovery-artifacts-20261221'],
        'kernels': [],
    },
    'surface': {
        'preparation': 'train_surface.py',
        'datasets': ['kaustubhdikshit/neu-surface-defect-database'],
        'kernels': ['phuoctv123/inspectai-surface-yolo11-20261221'],
    },
}


def build_script(mode, final_trial=False, device='0'):
    preparation = without_entry_point((FOLDER / JOBS[mode]['preparation']).read_text())
    experiment = without_entry_point((FOLDER / 'train_refinement.py').read_text())
    arguments = ['--mode', mode] + (['--final-trial'] if final_trial else [])
    if device == 'cpu':
        arguments.extend(['--device', 'cpu'])
    entry = f'if __name__ == "__main__":\n    sys.argv.extend({arguments!r})\n    refinement_main()\n'
    source = '\n\n'.join([preparation, experiment, entry])
    compile(source, f'refine_{mode}.py', 'exec')
    return source


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--push', action='store_true')
    parser.add_argument('--kaggle', default='kaggle')
    parser.add_argument('--final-trial', action='store_true')
    parser.add_argument('--tag', default=datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S'))
    args = parser.parse_args()
    if not args.tag.replace('-', '').isalnum():
        parser.error('Invalid run tag')
    folder = ROOT / 'backend/data/training/refinement' / args.tag
    folder.mkdir(parents=True, exist_ok=False)
    record = {'created_at': datetime.now(timezone.utc).isoformat(), 'deployed': False, 'jobs': {}}
    state_file = folder / 'jobs.json'
    for mode, job in JOBS.items():
        target = folder / mode
        target.mkdir()
        filename = f'refine_{mode}.py'
        (target / filename).write_text(build_script(mode, args.final_trial))
        label = 'final' if args.final_trial else 'refine'
        slug = f'phuoctv123/inspectai-{mode}-{label}-{args.tag}'
        metadata = {'id': slug, 'title': f'InspectAI {mode} {label} {args.tag}', 'code_file': filename,
                    'language': 'python', 'kernel_type': 'script', 'is_private': True,
                    'enable_gpu': True, 'enable_internet': True, 'dataset_sources': job['datasets'],
                    'kernel_sources': job['kernels'], 'competition_sources': []}
        (target / 'kernel-metadata.json').write_text(json.dumps(metadata, indent=2))
        record['jobs'][mode] = {'kernel': slug, 'directory': str(target), 'status': 'prepared'}
        state_file.write_text(json.dumps(record, indent=2))
        if args.push:
            result = subprocess.run([args.kaggle, 'kernels', 'push', '-p', str(target)],
                                    capture_output=True, text=True)
            print(result.stdout, end='')
            if result.stderr:
                print(result.stderr, end='')
            # Some CLI versions return code 0 despite a server-side push rejection.
            if result.returncode or 'successfully pushed' not in result.stdout + result.stderr:
                record['jobs'][mode]['status'] = 'push_failed'
                state_file.write_text(json.dumps(record, indent=2))
                raise RuntimeError(f'Kaggle did not confirm submission for {mode}')
            record['jobs'][mode]['status'] = 'submitted'
            state_file.write_text(json.dumps(record, indent=2))
        print(f'{mode}: {slug}', flush=True)
    print(f'Run record: {state_file}', flush=True)


if __name__ == '__main__':
    main()
