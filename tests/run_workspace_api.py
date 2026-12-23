"""Exercise workspace APIs on a temporary PostgreSQL database, leaving app data intact."""
import os
import subprocess
import sys
import uuid
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import psycopg
from psycopg import sql
from dotenv import load_dotenv

root = Path(__file__).resolve().parents[1]
os.chdir(root)
load_dotenv(root / '.env')
parts = urlsplit(os.environ['DATABASE_URL'])
admin_url = urlunsplit(parts._replace(path='/postgres'))
name = 'inspectai_api_test_' + uuid.uuid4().hex[:12]
with psycopg.connect(admin_url, autocommit=True) as database:
    database.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(name)))
try:
    environment = {**os.environ, 'INSPECTAI_REQUEST_LOG': '0', 'INSPECTAI_TEST_DATABASE_URL': urlunsplit(parts._replace(path='/' + name))}
    result = subprocess.run([sys.executable, '-m', 'unittest', 'tests/unit/workspace_api_test.py', '-v'], env=environment)
finally:
    with psycopg.connect(admin_url, autocommit=True) as database:
        database.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(name)))
raise SystemExit(result.returncode)
