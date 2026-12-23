"""Transactional, ordered schema migrations with a database-wide advisory lock."""
import hashlib
from pathlib import Path


def migrate(pool):
    with pool.connection() as connection:
        with connection.transaction():
            connection.execute('SELECT pg_advisory_xact_lock(7312202601)')
            connection.execute('CREATE TABLE IF NOT EXISTS workspace_schema (version INTEGER PRIMARY KEY, installed_at TIMESTAMPTZ NOT NULL DEFAULT now())')
            connection.execute('ALTER TABLE workspace_schema ADD COLUMN IF NOT EXISTS name TEXT')
            connection.execute('ALTER TABLE workspace_schema ADD COLUMN IF NOT EXISTS checksum TEXT')
            applied = {row['version']: row for row in connection.execute('SELECT * FROM workspace_schema')}
            for path in sorted((Path(__file__).parent / 'migrations').glob('*.sql')):
                version = int(path.name.split('_')[0])
                content = path.read_text()
                checksum = hashlib.sha256(content.encode()).hexdigest()
                if version in applied:
                    if applied[version]['checksum'] not in (None, checksum):
                        raise RuntimeError(f'Migration {version} was edited after installation')
                    if applied[version]['checksum'] is None:
                        connection.execute('UPDATE workspace_schema SET name=%s,checksum=%s WHERE version=%s', (path.name, checksum, version))
                    continue
                connection.execute(content)
                connection.execute('INSERT INTO workspace_schema(version,name,checksum) VALUES (%s,%s,%s)', (version,path.name,checksum))


def check_schema(pool):
    expected=[int(path.name.split('_')[0]) for path in (Path(__file__).parent/'migrations').glob('*.sql')]
    with pool.connection() as connection:
        row=connection.execute('SELECT MAX(version) AS version FROM workspace_schema').fetchone()
        if row['version']!=max(expected):raise RuntimeError('Database migrations must be applied before starting this API version')
