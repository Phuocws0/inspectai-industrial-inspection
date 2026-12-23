"""Start the shared API with local configuration and an optional limited DB role."""
import os
import sys
from pathlib import Path
from dotenv import load_dotenv
import uvicorn

root=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(root))
explicit_database='DATABASE_URL' in os.environ
load_dotenv(root/'.env')
runtime=root/'backend/data/runtime.env'
if runtime.is_file() and not explicit_database and os.getenv('INSPECTAI_USE_RUNTIME_ROLE','1')=='1':load_dotenv(runtime,override=True)
if __name__=='__main__':
    uvicorn.run('backend.fastapi_yolo.main:app',host='0.0.0.0',port=int(os.getenv('API_PORT','8000')))
