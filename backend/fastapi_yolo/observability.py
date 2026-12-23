"""Bounded request telemetry without payloads, credentials or high-cardinality labels."""
import contextvars
import json
import logging
import os
import re
import time
import uuid

from fastapi import HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from prometheus_client import Counter, Histogram, generate_latest, CONTENT_TYPE_LATEST

request_id=contextvars.ContextVar('request_id',default='background')
REQUESTS=Counter('inspectai_http_requests_total','HTTP responses',['method','route','status'])
DURATION=Histogram('inspectai_http_request_duration_seconds','HTTP response latency',['method','route'],buckets=(.01,.05,.1,.25,.5,1,2,5,15,60))
logger=logging.getLogger('inspectai.requests')
logger.setLevel(logging.INFO if os.getenv('INSPECTAI_REQUEST_LOG','1')=='1' else logging.WARNING)
if not logger.handlers:
    handler=logging.StreamHandler()
    handler.setFormatter(logging.Formatter('%(message)s'))
    logger.addHandler(handler)
logger.propagate=False


def error_payload(status,detail,rid):
    code={400:'bad_request',401:'unauthenticated',403:'forbidden',404:'not_found',409:'conflict',413:'payload_too_large',422:'validation_error',429:'rate_limited',503:'service_unavailable'}.get(status,'request_failed')
    return {'ok':False,'detail':detail,'error':{'code':code,'requestId':rid}}


def install(app):
    @app.exception_handler(HTTPException)
    async def http_error(request,error):
        return JSONResponse(error_payload(error.status_code,error.detail,request_id.get()),status_code=error.status_code,headers=error.headers)

    @app.exception_handler(RequestValidationError)
    async def validation_error(request,error):
        response=error_payload(422,'Check the highlighted request fields',request_id.get())
        response['fields']=[{'field':'.'.join(map(str,item['loc'])),'message':item['msg']} for item in error.errors()]
        return JSONResponse(response,status_code=422)

    @app.middleware('http')
    async def trace(request:Request,call_next):
        supplied=request.headers.get('x-request-id','')
        rid=supplied if re.fullmatch(r'[A-Za-z0-9_.:-]{1,80}',supplied) else str(uuid.uuid4())
        token=request_id.set(rid)
        start=time.monotonic()
        try:
            maximum=int(os.getenv('INSPECTAI_MAX_BODY_BYTES','20000000'))
            length=request.headers.get('content-length')
            if length and (not length.isdigit() or int(length)>maximum):
                response=JSONResponse(error_payload(413,'Request body exceeds the configured limit',rid),status_code=413)
            elif request.method in ('POST','PUT','PATCH'):
                chunks=[];size=0
                async for chunk in request.stream():
                    size+=len(chunk)
                    if size>maximum:break
                    chunks.append(chunk)
                if size>maximum:
                    response=JSONResponse(error_payload(413,'Request body exceeds the configured limit',rid),status_code=413)
                else:
                    request._body=b''.join(chunks)
                    response=await call_next(request)
            else:response=await call_next(request)
        except Exception as error:
            logger.error(json.dumps({'event':'request_error','requestId':rid,'type':type(error).__name__}))
            response=JSONResponse(error_payload(500,'Unexpected server error. Contact support with the request ID',rid),status_code=500)
        elapsed=time.monotonic()-start
        route=getattr(request.scope.get('route'),'path','unmatched')
        REQUESTS.labels(request.method,route,str(response.status_code)).inc()
        DURATION.labels(request.method,route).observe(elapsed)
        response.headers['X-Request-ID']=rid
        response.headers['X-Content-Type-Options']='nosniff'
        response.headers['Referrer-Policy']='no-referrer'
        if request.url.path.startswith('/api/v1/auth/') or request.url.path.startswith('/api/v1/enterprise/sessions'):
            response.headers['Cache-Control']='no-store'
        logger.info(json.dumps({'event':'http_request','requestId':rid,'method':request.method,'route':route,'status':response.status_code,'durationMs':round(elapsed*1000,2)}))
        request_id.reset(token)
        return response

    @app.get('/api/v1/enterprise/metrics',include_in_schema=False)
    def metrics(request:Request):
        request.app.state.workspace.admin(request.state.user)
        return Response(generate_latest(),headers={'Content-Type':CONTENT_TYPE_LATEST,'Cache-Control':'no-store'})

    @app.get('/api/v1/live',include_in_schema=False)
    def live():return {'ok':True}

    @app.get('/api/v1/ready',include_in_schema=False)
    def ready(request:Request):
        try:
            with request.app.state.workspace.tx() as db:
                db.execute('SELECT 1')
                version=db.execute('SELECT MAX(version) AS version FROM workspace_schema').fetchone()['version']
            return {'ok':True,'database':'postgresql','schemaVersion':version}
        except Exception:
            return JSONResponse({'ok':False,'detail':'Database unavailable'},status_code=503)
