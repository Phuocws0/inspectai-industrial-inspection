"""Durable scheduler/overdue notification worker. Run separately from the HTTP API."""
import json
import logging
import os
import signal
import threading
from pathlib import Path

from dotenv import load_dotenv

try:
    from .workspace import WorkspaceStore
    from .enterprise import worker_tick
    from .push_delivery import dispatch_push
except ImportError:
    from workspace import WorkspaceStore
    from enterprise import worker_tick
    from push_delivery import dispatch_push


def main():
    explicit_database='DATABASE_URL' in os.environ
    load_dotenv()
    runtime=Path(__file__).resolve().parents[1]/'data/runtime.env'
    if runtime.is_file() and not explicit_database and os.getenv('INSPECTAI_USE_RUNTIME_ROLE','1')=='1':load_dotenv(runtime,override=True)
    logging.basicConfig(level=logging.INFO,format='%(message)s')
    data=Path(os.getenv('INSPECTAI_DB_PATH',str(Path(__file__).resolve().parents[1]/'data/inspectai_db.json'))).parent
    ws=WorkspaceStore(os.getenv('DATABASE_URL',''),data)
    stop=threading.Event()
    signal.signal(signal.SIGTERM,lambda *_:stop.set())
    signal.signal(signal.SIGINT,lambda *_:stop.set())
    try:
        while not stop.is_set():
            try:logging.info(json.dumps({'event':'scheduler_tick',**worker_tick(ws),**dispatch_push(ws)}))
            except Exception as error:logging.error(json.dumps({'event':'scheduler_error','type':type(error).__name__}))
            stop.wait(30)
    finally:ws.pool.close()


if __name__=='__main__':main()
