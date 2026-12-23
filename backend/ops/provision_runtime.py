"""Provision a non-owner application role after running migrations with a DB owner.

Creates backend/data/runtime.env without printing credentials. Existing roles
are never modified by this command. Deployment owners retain migration/backup rights.
"""
import os
import re
import secrets
from pathlib import Path
from urllib.parse import urlsplit,urlunsplit,quote
import psycopg
from psycopg import sql
from dotenv import load_dotenv


def main():
    load_dotenv()
    role=os.getenv('INSPECTAI_RUNTIME_ROLE','inspectai_runtime')
    if not re.fullmatch(r'[a-z][a-z0-9_]{2,50}',role):raise ValueError('Invalid runtime role name')
    output=Path('backend/data/runtime.env')
    if output.exists():raise RuntimeError('runtime.env already exists; existing credentials are preserved')
    password=secrets.token_urlsafe(40)
    url=os.environ['DATABASE_URL']
    parts=urlsplit(url)
    database=parts.path.lstrip('/')
    with psycopg.connect(url) as db:
        if db.execute('SELECT 1 FROM pg_roles WHERE rolname=%s',(role,)).fetchone():raise RuntimeError('Role already exists; use a new role name or keep its existing credentials')
        db.execute(sql.SQL('CREATE ROLE {} LOGIN PASSWORD {} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT').format(sql.Identifier(role),sql.Literal(password)))
        db.execute(sql.SQL('GRANT CONNECT ON DATABASE {} TO {}').format(sql.Identifier(database),sql.Identifier(role)))
        db.execute(sql.SQL('GRANT USAGE ON SCHEMA public TO {}').format(sql.Identifier(role)))
        db.execute(sql.SQL('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO {}').format(sql.Identifier(role)))
        db.execute(sql.SQL('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO {}').format(sql.Identifier(role)))
        db.execute(sql.SQL('REVOKE UPDATE,DELETE ON audit,checklist_versions FROM {}').format(sql.Identifier(role)))
        db.execute(sql.SQL('REVOKE INSERT,UPDATE,DELETE ON workspace_schema FROM {}').format(sql.Identifier(role)))
    authority=f'{quote(role)}:{quote(password)}@{parts.hostname}:{parts.port or 5432}'
    runtime_url=urlunsplit(parts._replace(netloc=authority))
    output.parent.mkdir(parents=True,exist_ok=True)
    fd=os.open(output,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    with os.fdopen(fd,'w') as handle:handle.write(f'DATABASE_URL={runtime_url}\nINSPECTAI_AUTO_MIGRATE=0\n')
    print('Created least-privilege runtime role. Credentials saved only in ignored backend/data/runtime.env')


if __name__=='__main__':main()
