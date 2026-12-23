"""Track private training runs with one Kaggle operation per interval."""
import argparse
import hashlib
import json
import re
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import urlopen

from kaggle import api
from kagglesdk.kernels.types.kernels_api_service import ApiDownloadKernelOutputRequest


ROOT = Path(__file__).resolve().parents[2] / 'backend/data/training/expanded-training'


def save_record(folder, record):
    target = folder / 'run.json'
    temporary = target.with_suffix('.tmp')
    temporary.write_text(json.dumps(record, indent=2))
    temporary.replace(target)


def download_bundle(folder, record):
    owner, slug = record['kernel'].split('/')
    request = ApiDownloadKernelOutputRequest()
    request.owner_slug = owner
    request.kernel_slug = slug
    request.version_number = record['version']
    request.file_path = 'results_bundle.zip'
    target = folder / 'results_bundle.zip'
    partial = target.with_suffix('.partial')
    with api.build_kaggle_client() as client:
        redirect = client.kernels.kernels_api_client.download_kernel_output(request)
        with urlopen(redirect.url, timeout=300) as response, partial.open('wb') as out:
            while chunk := response.read(1024 * 1024):
                out.write(chunk)
    partial.replace(target)
    mode = record['mode']
    if mode in ('surface_steel', 'surface_aluminum'):
        files = ('best.pt', 'metrics.json', 'dataset/data_audit.json')
        files += ('control_results.csv', 'lighting_results.csv') if mode == 'surface_steel' else ('results.csv',)
        required = {f'{mode}/{name}' for name in files}
        with zipfile.ZipFile(target) as archive:
            if set(archive.namelist()) != required or archive.testzip() is not None:
                raise ValueError(f'Incomplete or invalid {mode} bundle')
            archive.extractall(folder / 'results')
        result = folder / 'results' / mode
        metrics = json.loads((result / 'metrics.json').read_text())
        digest = hashlib.sha256((result / 'best.pt').read_bytes()).hexdigest()
        if digest != metrics['selected_checkpoint_sha256']:
            raise ValueError(f'{mode}: checkpoint digest mismatch')
        record.update(status='downloaded', goal_reached=metrics['goal_reached'],
                      test_ap50={label: row['ap50'] for label, row in metrics['test']['per_class'].items()},
                      validation_ap50={label: row['ap50'] for label, row in metrics['selected_validation']['per_class'].items()})
        print(json.dumps({'mode': mode, 'test_ap50': record['test_ap50'],
                          'goal_reached': record['goal_reached']}), flush=True)
        return
    if mode == 'specialists':
        modes = ('structure', 'electrical')
        required = {f'{name}/{file}' for name in modes for file in ('best.pt', 'metrics.json', 'results.csv', 'dataset/data_audit.json')}
        with zipfile.ZipFile(target) as archive:
            if set(archive.namelist()) != required or archive.testzip() is not None:
                raise ValueError('Incomplete or invalid specialist bundle')
            archive.extractall(folder / 'results')
        record['specialist_test_ap50'] = {}
        record['specialist_baseline_ap50'] = {}
        reached = []
        for name in modes:
            result = folder / 'results' / name
            metrics = json.loads((result / 'metrics.json').read_text())
            if hashlib.sha256((result / 'best.pt').read_bytes()).hexdigest() != metrics['selected_checkpoint_sha256']:
                raise ValueError(f'{name}: checkpoint digest mismatch')
            record['specialist_test_ap50'][name] = {label: row['ap50'] for label, row in metrics['test']['per_class'].items()}
            record['specialist_baseline_ap50'][name] = {label: row['ap50'] for label, row in metrics['baseline_test_same_scope']['per_class'].items()}
            reached.append(metrics['goal_reached'])
        record['goal_reached'] = all(reached)
        record['status'] = 'downloaded'
        print(json.dumps({'specialist_test_ap50': record['specialist_test_ap50'],
                          'specialist_baseline_ap50': record['specialist_baseline_ap50'], 'goal_reached': record['goal_reached']}), flush=True)
        return
    required = {f'{mode}/{name}' for name in ('best.pt', 'metrics.json', 'results.csv', 'dataset/data_audit.json')}
    with zipfile.ZipFile(target) as archive:
        names = set(archive.namelist())
        if not required <= names or names - required - {'components/metrics.json'}:
            raise ValueError('Unexpected training bundle members')
        if archive.testzip() is not None:
            raise ValueError('Training bundle checksum failure')
        archive.extractall(folder / 'results')
    result = folder / 'results' / mode
    metrics = json.loads((result / 'metrics.json').read_text())
    digest = hashlib.sha256((result / 'best.pt').read_bytes()).hexdigest()
    if digest != metrics['selected_checkpoint_sha256']:
        raise ValueError('Checkpoint digest mismatch')
    record['status'] = 'downloaded'
    record['goal_reached'] = metrics['goal_reached_on_combined_test']
    scores = metrics['test']['combined']['per_class']
    record['test_ap50'] = {name: row['ap50'] for name, row in scores.items()}
    record['validation_ap50'] = {name: row['ap50'] for name, row in metrics['selected_validation']['per_class'].items()}
    print(json.dumps({'mode': mode, 'test_ap50': record['test_ap50'], 'goal_reached': record['goal_reached']}), flush=True)


def step(folder, record):
    status = record['status']
    if status == 'prepared':
        response = api.kernels_push(str(folder), timeout=str(int((record['hours'] + 2) * 3600)))
        if response.error or response.invalid_kernel_sources or response.invalid_dataset_sources:
            raise RuntimeError('Kaggle rejected the notebook or one of its input sources')
        record.update(status='submitted', version=response.version_number)
    elif status == 'complete':
        download_bundle(folder, record)
    elif status == 'error':
        logs = api.kernels_logs(f"{record['kernel']}/{record['version']}")
        # Logs can contain download URLs; save a sanitized copy for diagnosis.
        logs = re.sub(r'https?://[^\s"<>]+', '[URL redacted]', logs)
        (folder / 'error.log').write_text(logs)
        record['status'] = 'error_log_saved'
    else:
        result = api.kernels_status(f"{record['kernel']}/{record['version']}")
        status = str(result.status).split('.')[-1].lower()
        record['status'] = status
        if result.failure_message:
            record['failure_message'] = re.sub(r'https?://[^\s"<>]+', '[URL redacted]', result.failure_message)
    record['last_checked_at'] = datetime.now(timezone.utc).isoformat()
    save_record(folder, record)
    print(record['last_checked_at'], record['kernel'], record['status'], flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('tags', nargs='+')
    parser.add_argument('--interval', type=int, default=300, help='Minimum seconds between all Kaggle operations')
    parser.add_argument('--initial-delay', type=int, default=300)
    args = parser.parse_args()
    if args.interval < 300:
        parser.error('Kaggle operations must be spaced by at least 300 seconds')
    folders = [ROOT / tag for tag in args.tags]
    terminal = {'downloaded', 'error_log_saved', 'cancelled', 'canceled', 'request_rejected'}
    time.sleep(args.initial_delay)
    while True:
        pending = False
        for folder in folders:
            record = json.loads((folder / 'run.json').read_text())
            if record['status'] in terminal:
                continue
            pending = True
            try:
                step(folder, record)
            except Exception as error:
                # Never print a signed URL or authentication response.
                response = getattr(error, 'response', None)
                code = getattr(response, 'status_code', None)
                record['last_monitor_error'] = {'type': type(error).__name__, 'http_status': code}
                if code in (400, 401, 403, 404) or isinstance(error, (RuntimeError, ValueError)):
                    record['status'] = 'request_rejected'
                    if response is not None:
                        details = re.sub(r'https?://[^\s"<>]+', '[URL redacted]', response.text[:3000])
                        (folder / 'request_error.txt').write_text(details)
                record['last_checked_at'] = datetime.now(timezone.utc).isoformat()
                save_record(folder, record)
                print(record['last_checked_at'], record['kernel'], record['last_monitor_error'], flush=True)
                if code == 429:
                    time.sleep(900)
            time.sleep(args.interval)
        if not pending:
            return


if __name__ == '__main__':
    main()
