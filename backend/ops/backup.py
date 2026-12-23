"""Consistent PostgreSQL archive and restore drill, without overwriting an app DB.

backup --output backend/data/backups/inspection.dump
verify --archive backend/data/backups/inspection.dump
The verify command creates and always drops a uniquely named temporary database.
"""
import argparse
import json
import os
import shutil
import subprocess
import uuid
from datetime import datetime,timezone
from pathlib import Path
from urllib.parse import urlsplit,urlunsplit,unquote

import psycopg
from psycopg import sql
from dotenv import load_dotenv

TABLES=['users','sites','assets','tasks','inspections','notifications','audit','checklist_templates','checklist_versions','inspection_schedules','schedule_runs','workspace_schema','work_orders','feedback_reviews']


def tools(url):
    with psycopg.connect(url) as db:major=int(db.execute('SHOW server_version_num').fetchone()[0])//10000
    root=Path(f'/usr/lib/postgresql/{major}/bin')
    commands={name:str(root/name) if (root/name).is_file() else shutil.which(name) for name in ['pg_dump','pg_restore']}
    if not all(commands.values()):raise RuntimeError('Install the PostgreSQL client tools matching your server version')
    return commands


def environment(url,database=None):
    parts=urlsplit(url)
    return {**os.environ,'PGHOST':parts.hostname or '127.0.0.1','PGPORT':str(parts.port or 5432),'PGUSER':unquote(parts.username or ''),
            'PGPASSWORD':unquote(parts.password or ''),'PGDATABASE':database or parts.path.lstrip('/')}


def backup(url,output):
    commands=tools(url)
    output=Path(output)
    if output.exists() or output.with_suffix(output.suffix+'.json').exists():raise ValueError('Choose a new backup filename; existing archives are never overwritten')
    output.parent.mkdir(parents=True,exist_ok=True)
    temporary=output.with_suffix(output.suffix+'.partial')
    fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    try:
        with os.fdopen(fd,'wb') as archive,psycopg.connect(url) as db:
            db.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY')
            snapshot=db.execute('SELECT pg_export_snapshot()').fetchone()[0]
            counts={table:db.execute(sql.SQL('SELECT COUNT(*) FROM {}').format(sql.Identifier(table))).fetchone()[0] for table in TABLES if db.execute('SELECT to_regclass(%s)',('public.'+table,)).fetchone()[0] is not None}
            subprocess.run([commands['pg_dump'],'--format=custom','--no-owner','--no-acl','--snapshot='+snapshot],env=environment(url),stdout=archive,check=True)
            archive.flush();os.fsync(archive.fileno())
        temporary.replace(output)
        metadata={'createdAt':datetime.now(timezone.utc).isoformat(),'format':'postgresql-custom','counts':counts,'bytes':output.stat().st_size}
        manifest=output.with_suffix(output.suffix+'.json')
        with manifest.open('x') as handle:json.dump(metadata,handle,indent=2)
        manifest.chmod(0o600)
        print(json.dumps({'ok':True,'archive':str(output),'bytes':metadata['bytes'],'tables':len(counts)}))
    except Exception:
        temporary.unlink(missing_ok=True)
        raise


def verify(url,archive):
    commands=tools(url)
    archive=Path(archive)
    manifest=json.loads(archive.with_suffix(archive.suffix+'.json').read_text())
    parts=urlsplit(url)
    admin_url=urlunsplit(parts._replace(path='/postgres'))
    name='inspectai_restore_drill_'+uuid.uuid4().hex[:12]
    with psycopg.connect(admin_url,autocommit=True) as db:db.execute(sql.SQL('CREATE DATABASE {}').format(sql.Identifier(name)))
    try:
        with archive.open('rb') as handle:
            subprocess.run([commands['pg_restore'],'--no-owner','--no-acl','--exit-on-error','--dbname='+name],env=environment(url,name),stdin=handle,check=True)
        restored=urlunsplit(parts._replace(path='/'+name))
        with psycopg.connect(restored) as db:
            counts={table:db.execute(sql.SQL('SELECT COUNT(*) FROM {}').format(sql.Identifier(table))).fetchone()[0] for table in manifest['counts'] if table in TABLES}
            if counts!=manifest['counts']:raise RuntimeError('Restored row counts do not match the consistent backup snapshot')
            version=db.execute('SELECT MAX(version) FROM workspace_schema').fetchone()[0]
        print(json.dumps({'ok':True,'restoreVerified':True,'schemaVersion':version,'counts':counts}))
    finally:
        with psycopg.connect(admin_url,autocommit=True) as db:db.execute(sql.SQL('DROP DATABASE {} WITH (FORCE)').format(sql.Identifier(name)))


def main():
    load_dotenv()
    parser=argparse.ArgumentParser()
    sub=parser.add_subparsers(dest='action',required=True)
    sub.add_parser('backup').add_argument('--output',required=True)
    sub.add_parser('verify').add_argument('--archive',required=True)
    args=parser.parse_args()
    url=os.environ['DATABASE_URL']
    if args.action=='backup':backup(url,args.output)
    else:verify(url,args.archive)


if __name__=='__main__':main()
