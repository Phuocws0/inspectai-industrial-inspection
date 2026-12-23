"""Build a standalone recovery job with exactly one mode-aware entry point."""
import argparse
import ast
import json
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]


def without_entry_point(source):
    lines = source.splitlines(keepends=True)
    entries = [node for node in ast.parse(source).body if isinstance(node, ast.If)
               and isinstance(node.test, ast.Compare)
               and isinstance(node.test.left, ast.Name) and node.test.left.id == '__name__'
               and len(node.test.comparators) == 1
               and isinstance(node.test.comparators[0], ast.Constant)
               and node.test.comparators[0].value == '__main__']
    if len(entries) != 1:
        raise ValueError('Expected exactly one script entry point')
    node = entries[0]
    return ''.join(lines[:node.lineno - 1] + lines[node.end_lineno:])


def build_script(mode):
    if mode not in ('surface', 'anomalies'):
        raise ValueError('Unknown recovery mode')
    folder = ROOT / 'backend/training'
    parts = []
    if mode == 'anomalies':
        parts.append(without_entry_point((folder / 'train_assembly.py').read_text()))
    parts.append(without_entry_point((folder / 'recover_evaluation.py').read_text()))
    parts.append(f'if __name__ == "__main__":\n    sys.argv.extend(["--mode", {mode!r}])\n    main()\n')
    source = '\n\n'.join(parts)
    compile(source, f'recover_{mode}.py', 'exec')
    return source


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--mode', required=True, choices=['surface', 'anomalies'])
    parser.add_argument('--directory', required=True, type=Path)
    parser.add_argument('--push', action='store_true')
    parser.add_argument('--kaggle', default='kaggle')
    args = parser.parse_args()
    # Reuse reviewed private notebook metadata and its existing input sources.
    metadata = json.loads((args.directory / 'kernel-metadata.json').read_text())
    if metadata.get('is_private') is not True:
        raise ValueError('Recovery notebook must remain private')
    filename = f'recover_{args.mode}.py'
    (args.directory / filename).write_text(build_script(args.mode))
    metadata['code_file'] = filename
    (args.directory / 'kernel-metadata.json').write_text(json.dumps(metadata, indent=2))
    if args.push:
        subprocess.run([args.kaggle, 'kernels', 'push', '-p', str(args.directory)], check=True)
    print(f'Prepared {args.mode} recovery with one entry point; serving weights unchanged.')


if __name__ == '__main__':
    main()
