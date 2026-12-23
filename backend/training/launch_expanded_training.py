"""Build and submit one private Kaggle run using every prepared expansion source."""

import argparse
import ast
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
TRAINING = ROOT / 'backend' / 'training'
OUTPUT = ROOT / 'backend' / 'data' / 'training' / 'expanded-training'
KERNEL_SOURCES = [
    'phuoctv123/inspectai-anomalies-final-20261222-corrected',
    'phuoctv123/inspectai-surface-yolo11-20261221',
    'phuoctv123/inspectai-assembly-yolo11-20261221',
    'phuoctv123/inspectai-dataset-expansion-20261222',
    'phuoctv123/inspectai-cableinspect-expansion-20261222',
    'phuoctv123/inspectai-3cad-expansion-20261222',
    'phuoctv123/inspectai-pcad-expansion-20261222',
    'phuoctv123/inspectai-manta-expansion-20261222',
    'phuoctv123/inspectai-manta-recovery-20261222',
]
DATASET_SOURCES = [
    'ipythonx/mvtec-screws',
    'pmhuy454/mvtec-loco',
    'lephonghao/metal-parts-defect-detection-dataset-mpdd',
    'kaustubhdikshit/neu-surface-defect-database',
]


def without_entry_point(source):
    lines = source.splitlines(keepends=True)
    entries = [node for node in ast.parse(source).body if isinstance(node, ast.If)
               and isinstance(node.test, ast.Compare)
               and isinstance(node.test.left, ast.Name) and node.test.left.id == '__name__'
               and len(node.test.comparators) == 1
               and isinstance(node.test.comparators[0], ast.Constant)
               and node.test.comparators[0].value == '__main__']
    if len(entries) != 1:
        raise ValueError('Expected one script entry point')
    node = entries[0]
    return ''.join(lines[:node.lineno - 1] + lines[node.end_lineno:])


def build_script():
    parts = [without_entry_point((TRAINING / name).read_text()) for name in
             ('train_surface.py', 'train_assembly.py')]
    parts.append((TRAINING / 'expanded_training_core.py').read_text())
    parts.append('if __name__ == "__main__":\n    expanded_main()\n')
    source = '\n\n'.join(parts)
    compile(source, 'train_expanded.py', 'exec')
    return source


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--tag', default=datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S'))
    parser.add_argument('--kaggle', default='/tmp/inspectai-kaggle-cli/bin/kaggle')
    parser.add_argument('--push', action='store_true')
    parser.add_argument('--mode', required=True, choices=['anomalies', 'surface', 'components'])
    parser.add_argument('--epochs', type=int, default=80)
    parser.add_argument('--hours', type=float, default=5)
    parser.add_argument('--checkpoint-source', default=None)
    args = parser.parse_args()
    if not args.tag.replace('-', '').isalnum():
        parser.error('tag must contain only letters, numbers, and hyphens')
    folder = OUTPUT / args.tag
    folder.mkdir(parents=True, exist_ok=False)
    mode = args.mode
    mode_code = {'anomalies': 'anomaly', 'surface': 'surface', 'components': 'parts'}[mode]
    kernels = {'anomalies': [KERNEL_SOURCES[0], *KERNEL_SOURCES[3:]],
               'surface': [KERNEL_SOURCES[1], KERNEL_SOURCES[3], KERNEL_SOURCES[5], KERNEL_SOURCES[2]],
               'components': [KERNEL_SOURCES[2]]}[mode]
    datasets = {'anomalies': DATASET_SOURCES[1:3], 'surface': [DATASET_SOURCES[3], DATASET_SOURCES[0]],
                'components': [DATASET_SOURCES[0]]}[mode]
    if args.checkpoint_source:
        kernels[0] = args.checkpoint_source
    slug = f'inspectai-{mode_code}-{args.tag}'
    if len(slug) > 50:
        parser.error('Use a short run tag (Kaggle title limit)')
    metadata = {'id': f'phuoctv123/{slug}', 'title': slug.replace('-', ' '),
                'code_file': 'train_expanded.py', 'language': 'python', 'kernel_type': 'script',
                'is_private': True, 'enable_gpu': True, 'enable_internet': True,
                'dataset_sources': datasets, 'kernel_sources': kernels, 'competition_sources': []}
    script = build_script()
    flags = ['--mode', mode, '--epochs', str(args.epochs), '--hours', str(args.hours)]
    if args.checkpoint_source:
        flags.extend(['--checkpoint-hint', args.checkpoint_source.split('/')[-1]])
    script = script.replace('if __name__ == "__main__":\n    expanded_main()',
                            f'if __name__ == "__main__":\n    sys.argv.extend({flags!r})\n    expanded_main()')
    compile(script, 'train_expanded.py', 'exec')
    (folder / 'train_expanded.py').write_text(script)
    (folder / 'kernel-metadata.json').write_text(json.dumps(metadata, indent=2))
    record = {'created_at': datetime.now(timezone.utc).isoformat(), 'kernel': metadata['id'],
              'status': 'prepared', 'mode': mode, 'epochs': args.epochs, 'hours': args.hours,
              'all_expansion_sources': kernels[1:], 'dataset_sources': datasets,
              'targets': 'per-class AP50 >= 0.85', 'test_used_for_selection': False, 'deployed': False}
    (folder / 'run.json').write_text(json.dumps(record, indent=2))
    if args.push:
        result = subprocess.run([args.kaggle, 'kernels', 'push', '-p', str(folder)],
                                capture_output=True, text=True)
        print(result.stdout, end='')
        if result.stderr:
            print(result.stderr, end='')
        if result.returncode or 'successfully pushed' not in result.stdout + result.stderr:
            record['status'] = 'push_failed'
            (folder / 'run.json').write_text(json.dumps(record, indent=2))
            raise RuntimeError('Kaggle did not confirm the training job submission')
        record['status'] = 'submitted'
        (folder / 'run.json').write_text(json.dumps(record, indent=2))
    print(f'Prepared training: {metadata["id"]}')
    print(f'Run record: {folder / "run.json"}')


if __name__ == '__main__':
    main()
