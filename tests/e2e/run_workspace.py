"""Run the authenticated web/mobile flow with an isolated PostgreSQL database.

Requires DATABASE_URL (or local .env), psycopg, Playwright, and a Chrome executable.
PLAYWRIGHT_PYTHON may point at a separate environment containing Playwright.
The test database is uniquely named and removed after the run.
"""
import functools
import http.server
import os
import subprocess
import shutil
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
from urllib.request import urlopen

import psycopg
from psycopg import sql
from dotenv import load_dotenv

load_dotenv()
ROOT = Path(__file__).resolve().parents[2]
os.chdir(ROOT)
subprocess.run(['npm', 'run', 'export:web'], check=True)
parts = urlsplit(os.environ['DATABASE_URL'])
admin_url = urlunsplit(parts._replace(path='/postgres'))
name = 'inspectai_e2e_' + uuid.uuid4().hex[:12]
with psycopg.connect(admin_url, autocommit=True) as db:
    db.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(name)))


class Handler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        relative = self.path.split('?', 1)[0].lstrip('/')
        if not (ROOT / 'dist' / relative).is_file() and '.' not in Path(relative).name:
            self.path = '/index.html'
        super().do_GET()

    def log_message(self, *_args):
        pass


api = None
site = None
result = None
try:
    with tempfile.TemporaryDirectory(prefix='inspectai-browser-') as temporary:
        env = {**os.environ, 'DATABASE_URL': urlunsplit(parts._replace(path='/' + name)), 'INSPECTAI_DB_PATH': temporary + '/metrics.json', 'INSPECTAI_CORS_ORIGINS': '*'}
        artifacts = ROOT / 'test-results/workspace'
        artifacts.mkdir(parents=True, exist_ok=True)
        with (artifacts / 'api.log').open('w') as logfile:
            api = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'backend.fastapi_yolo.main:app', '--host', '127.0.0.1', '--port', '8073'], env=env, stdout=logfile, stderr=logfile)
            for _ in range(200):
                if api.poll() is not None:
                    raise RuntimeError('Test API exited; see test-results/workspace/api.log')
                try:
                    with urlopen('http://127.0.0.1:8073/api/v1/auth/status', timeout=1) as response:
                        if response.status == 200:
                            break
                except OSError:
                    time.sleep(.15)
            else:
                raise RuntimeError('Test API did not start')
            site = http.server.ThreadingHTTPServer(('127.0.0.1', 8082), functools.partial(Handler, directory=str(ROOT / 'dist')))
            threading.Thread(target=site.serve_forever, daemon=True).start()
            result = subprocess.run([os.getenv('PLAYWRIGHT_PYTHON', sys.executable), 'tests/e2e/workspace_browser.py', '--site', 'http://127.0.0.1:8082', '--backend', 'http://127.0.0.1:8073', '--setup-key-file', temporary + '/workspace.setup-key', '--artifacts', str(artifacts), '--chrome', os.getenv('PLAYWRIGHT_CHROMIUM_EXECUTABLE', shutil.which('google-chrome') or '')])
finally:
    if api:
        api.terminate()
        try:
            api.wait(timeout=10)
        except subprocess.TimeoutExpired:
            api.kill(); api.wait()
    if site:
        site.shutdown()
    with psycopg.connect(admin_url, autocommit=True) as db:
        db.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(name)))
raise SystemExit(result.returncode if result else 1)
