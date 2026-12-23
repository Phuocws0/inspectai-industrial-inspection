"""Enterprise operations: site scope, versioned SOPs, schedules, sessions and reporting."""
from __future__ import annotations

import json
import hashlib
import time
import math
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Request, Query
from pydantic import Field

try:
    from .workspace import Input, TaskInput, actor, store, now, uid, fail, document
    from .scope import can_access, require_plant, scope_sql
except ImportError:
    from workspace import Input, TaskInput, actor, store, now, uid, fail, document
    from scope import can_access, require_plant, scope_sql

router = APIRouter(prefix='/api/v1/enterprise', tags=['Enterprise'])


class SiteInput(Input):
    code: str = Field(min_length=2,max_length=40,pattern=r'^[A-Za-z0-9_-]+$')
    name: str = Field(min_length=2,max_length=160)
    location: str = Field(default='',max_length=300)
    active: bool = True
    revision: int | None = Field(default=None,ge=1)


class ChecklistInput(Input):
    code: str = Field(min_length=2,max_length=60,pattern=r'^[A-Za-z0-9_-]+$')
    name: str = Field(min_length=2,max_length=160)
    plantId: str | None = None
    description: str = Field(default='',max_length=3000)
    standard: str = Field(default='Internal QC',max_length=150)
    category: str = Field(default='visual',max_length=80)
    items: list[dict] = Field(min_length=1,max_length=40)
    revision: int | None = Field(default=None,ge=1)
    active: bool = True


class ScheduleInput(TaskInput):
    intervalHours: int = Field(ge=1,le=8760)
    dueHours: int = Field(ge=1,le=8760)


class ScheduleAction(Input):
    active: bool
    revision: int = Field(ge=1)


def authorized_sites(db,user):
    rows = db.execute('SELECT * FROM sites ORDER BY code').fetchall()
    return [{**document(r['data']),'active':r['active'],'revision':r['revision']} for r in rows if can_access(user,r['id'])]


def checklist_list(db,user):
    rows = db.execute('SELECT t.*,v.data FROM checklist_templates t JOIN checklist_versions v ON v.template_id=t.id AND v.version=t.latest_version ORDER BY t.code').fetchall()
    return [{**document(r['data']),'version':r['latest_version'],'revision':r['revision'],'active':r['active'],'plantId':r['plant_id'],'code':r['code']} for r in rows if r['plant_id'] is None or can_access(user,r['plant_id'])]


def normalized_task(db,ws,user,body):
    asset = db.execute('SELECT * FROM assets WHERE id=?',(body.assetId,)).fetchone()
    assignee = db.execute('SELECT * FROM users WHERE id=? AND active=1',(body.assigneeId,)).fetchone()
    if not asset or not document(asset['data']).get('active',True) or not assignee:
        fail(422,'An active asset and active inspector are required')
    require_plant(user,asset['plant_id'])
    ws.site(db,asset['plant_id'],user)
    if not can_access(ws.public_user(assignee),asset['plant_id']):
        fail(422,'Assigned inspector is not authorized for this site')
    template = db.execute('SELECT * FROM checklist_templates WHERE id=? AND active',(body.checklistId,)).fetchone()
    if not template:
        fail(422,'Select an active published server checklist')
    if template['plant_id'] is not None and template['plant_id'] != asset['plant_id']:
        fail(422,'Checklist belongs to a different site')
    version = body.checklistVersion or template['latest_version']
    if version != template['latest_version']:
        fail(409,'A newer checklist version is available. Refresh before assigning')
    definition = db.execute('SELECT data FROM checklist_versions WHERE template_id=? AND version=?',(template['id'],version)).fetchone()
    data = {key:value for key,value in body.model_dump(mode='json').items() if key in TaskInput.model_fields}
    data.update(checklistName=document(definition['data'])['name'],checklistVersion=version,checklistItems=document(definition['data'])['items'],plantId=asset['plant_id'])
    return data


def insert_task(db,ws,user,data,task_id=None):
    task_id = task_id or uid('task')
    data = {**data,'id':task_id,'createdAt':now(),'createdBy':user['id'],'inspectionId':None,'reviewNote':''}
    db.execute('INSERT INTO tasks(id,asset_id,assignee_id,status,data,revision,plant_id,priority) VALUES (?,?,?,?,?,1,?,?)',
               (task_id,data['assetId'],data['assigneeId'],'assigned',json.dumps(data),data['plantId'],data.get('priority','normal')))
    ws.notify(db,data['assigneeId'],'New inspection assigned',data['title'],task_id)
    ws.audit(db,user,'task_created',task_id,'Assigned '+data['title'])
    return ws.task(db,task_id,user)


def build_snapshot(request):
    ws,user=store(request),actor(request)
    with ws.tx() as db:
        clause,params=scope_sql(user)
        sites=authorized_sites(db,user)
        assets=[{**document(r['data']),'id':r['id'],'code':r['code'],'revision':r['revision']} for r in db.execute('SELECT * FROM assets WHERE '+clause+' ORDER BY code LIMIT 1000',params)]
        own=' AND owner_id=?' if user['role']=='qc_inspector' else ''
        summaries=db.execute("SELECT data-'imageUri'-'signatureDataUri'-'evidence' AS data FROM inspections WHERE "+clause+own,params+((user['id'],) if own else ())).fetchall()
        by_asset={}
        for r in summaries: by_asset.setdefault(r['data']['assetId'],[]).append(r['data'])
        for asset in assets:
            history=by_asset.get(asset['id'],[])
            defects=[d for r in history if r.get('ncrStatus') not in ('resolved','verified') for d in r['defects'] if d['reviewState']=='confirmed']
            asset.update(totalInspections=len(history),lastInspectedAt=max((r['createdAt'] for r in history),default=''),openDefects=len(defects),
                         healthScore=max(0,100-sum({'critical':10,'major':6,'minor':3}[d['severity']] for d in defects)),
                         status='critical' if any(d['severity']=='critical' for d in defects) else 'warning' if defects else 'healthy')
        task_clause=clause+(' AND assignee_id=?' if user['role']=='qc_inspector' else '')
        task_params=params+((user['id'],) if user['role']=='qc_inspector' else ())
        task_rows=db.execute('SELECT id,seq FROM tasks WHERE '+task_clause+' ORDER BY seq DESC LIMIT 101',task_params).fetchall()
        tasks=[ws.task(db,r['id'],user) for r in task_rows[:100]]
        users=[ws.public_user(r) for r in db.execute('SELECT * FROM users ORDER BY name')]
        if user['role']=='qc_inspector': users=[user]
        elif user['role']!='plant_manager': users=[u for u in users if set(u['plantIds']) & set(user.get('plantIds',[]))]
        notifications=[{**document(r['data']),'readAt':r['read_at']} for r in db.execute('SELECT * FROM notifications WHERE user_id=? ORDER BY seq DESC LIMIT 150',(user['id'],))]
        if user['role']=='qc_inspector': audit_clause,audit_params='actor_id=?',(user['id'],)
        elif user['role']=='plant_manager': audit_clause,audit_params='TRUE',()
        else: audit_clause,audit_params=scope_sql(user)
        audits=[document(r['data']) for r in db.execute('SELECT data FROM audit WHERE '+audit_clause+' ORDER BY seq DESC LIMIT 200',audit_params)]
        schedules=[]
        if user['role']!='qc_inspector':
            schedules=[{**document(r['data']),'id':r['id'],'active':r['active'],'revision':r['revision'],'nextRunAt':r['next_run_at'].isoformat(),'intervalHours':r['interval_hours'],'dueHours':r['due_hours']}
                       for r in db.execute('SELECT * FROM inspection_schedules WHERE '+clause+' ORDER BY next_run_at LIMIT 200',params)]
        stats={status:0 for status in ['assigned','in_progress','submitted','approved','changes_requested','cancelled']}
        for r in db.execute('SELECT status,COUNT(*) AS count FROM tasks WHERE '+task_clause+' GROUP BY status',task_params): stats[r['status']]=r['count']
        overdue=db.execute("SELECT COUNT(*) AS count FROM tasks WHERE "+task_clause+" AND status IN ('assigned','in_progress','changes_requested') AND (data->>'dueAt')::timestamptz < now()",task_params).fetchone()['count']
    return {'ok':True,'sites':sites,'checklists':checklist_list_cached(ws,user),'assets':assets,'tasks':tasks,'users':users,'notifications':notifications,'auditLogs':audits,
            'schedules':schedules,'statistics':{'taskStatuses':stats,'overdue':overdue,'inspections':len(summaries)},
            'taskPage':{'hasMore':len(task_rows)>100,'nextCursor':task_rows[99]['seq'] if len(task_rows)>100 else None},'serverTimestamp':now()}


def checklist_list_cached(ws,user):
    with ws.tx() as db: return checklist_list(db,user)


@router.post('/sites',status_code=201)
def create_site(body:SiteInput,request:Request):
    ws,user=store(request),actor(request);ws.admin(user)
    site_id=uid('plant')
    data={'id':site_id,'code':body.code.upper(),'name':body.name,'location':body.location,'activeLines':0,'status':'operational'}
    with ws.tx() as db:
        db.execute('INSERT INTO sites(id,code,data,active) VALUES (?,?,?,?)',(site_id,data['code'],json.dumps(data),body.active))
        ws.audit(db,user,'site_created',site_id,body.name)
    return {'ok':True,'site':{**data,'active':body.active,'revision':1}}


@router.put('/sites/{site_id}')
def update_site(site_id:str,body:SiteInput,request:Request):
    ws,user=store(request),actor(request);ws.admin(user)
    with ws.tx() as db:
        row=db.execute('SELECT * FROM sites WHERE id=?',(site_id,)).fetchone()
        if not row: fail(404,'Site not found')
        if body.revision!=row['revision']:fail(409,'Site changed. Refresh and retry')
        if not body.active and (db.execute("SELECT 1 FROM assets WHERE plant_id=? AND (data->>'active')::boolean",(site_id,)).fetchone() or db.execute('SELECT 1 FROM inspection_schedules WHERE plant_id=? AND active',(site_id,)).fetchone()):
            fail(409,'Retire active equipment and pause schedules before archiving a site')
        data={**document(row['data']),'code':body.code.upper(),'name':body.name,'location':body.location}
        db.execute('UPDATE sites SET code=?,data=?,active=?,revision=revision+1 WHERE id=?',(data['code'],json.dumps(data),body.active,site_id))
        ws.audit(db,user,'site_updated',site_id,body.name)
    return {'ok':True}


def save_checklist(template_id,body,request):
    ws,user=store(request),actor(request);ws.manager(user)
    if body.plantId is None: ws.admin(user)
    with ws.tx() as db:
        if body.plantId: ws.site(db,body.plantId,user)
        # Reuse the same authoritative checklist validation as task creation.
        TaskInput.checklist_valid(body.items)
        for item in body.items:
            if not all(isinstance(item.get(k),str) and item[k].strip() for k in ('id','code','title','standard')) or not isinstance(item.get('required'),bool):
                fail(422,'Each checklist item needs an ID, code, title, standard and required flag')
        previous=db.execute('SELECT * FROM checklist_templates WHERE id=?',(template_id,)).fetchone() if template_id else None
        if template_id and not previous:fail(404,'Checklist not found')
        if previous:
            if previous['plant_id'] is None:ws.admin(user)
            else: require_plant(user,previous['plant_id'])
            if body.revision!=previous['revision']:fail(409,'Checklist changed. Refresh and retry')
            if previous['plant_id']!=body.plantId:fail(409,'Checklist scope cannot change after publication')
        elif body.revision is not None:fail(422,'New checklist has no revision')
        template_id=template_id or uid('checklist')
        version=previous['latest_version']+1 if previous else 1
        if previous:
            db.execute('UPDATE checklist_templates SET code=?,latest_version=?,active=?,revision=revision+1 WHERE id=?',(body.code.upper(),version,body.active,template_id))
        else:
            db.execute('INSERT INTO checklist_templates(id,code,plant_id,active) VALUES (?,?,?,?)',(template_id,body.code.upper(),body.plantId,body.active))
        data={**body.model_dump(exclude={'revision','active','plantId'}),'id':template_id}
        db.execute('INSERT INTO checklist_versions(template_id,version,data,published_by) VALUES (?,?,?,?)',(template_id,version,json.dumps(data),user['id']))
        ws.audit(db,user,'checklist_published',template_id,f"Published {body.code} version {version}")
    return {'ok':True,'id':template_id,'version':version}


@router.post('/checklists',status_code=201)
def create_checklist(body:ChecklistInput,request:Request):return save_checklist(None,body,request)


@router.put('/checklists/{template_id}')
def revise_checklist(template_id:str,body:ChecklistInput,request:Request):return save_checklist(template_id,body,request)


@router.get('/checklists/{template_id}/versions')
def checklist_versions(template_id:str,request:Request):
    ws,user=store(request),actor(request)
    with ws.tx() as db:
        template=db.execute('SELECT * FROM checklist_templates WHERE id=?',(template_id,)).fetchone()
        if not template:fail(404,'Checklist not found')
        if template['plant_id']:require_plant(user,template['plant_id'])
        versions=[{'version':r['version'],'data':r['data'],'publishedAt':r['created_at'].isoformat()} for r in db.execute('SELECT * FROM checklist_versions WHERE template_id=? ORDER BY version DESC',(template_id,))]
    return {'ok':True,'versions':versions}


@router.post('/schedules',status_code=201)
def create_schedule(body:ScheduleInput,request:Request):
    ws,user=store(request),actor(request);ws.manager(user)
    if body.dueAt<=datetime.now(timezone.utc):fail(422,'Choose a future first run')
    with ws.tx() as db:
        data=normalized_task(db,ws,user,body)
        schedule_id=uid('schedule')
        db.execute('INSERT INTO inspection_schedules(id,plant_id,created_by,next_run_at,interval_hours,due_hours,data) VALUES (?,?,?,?,?,?,?)',
                   (schedule_id,data['plantId'],user['id'],body.dueAt,body.intervalHours,body.dueHours,json.dumps(data)))
        ws.audit(db,user,'schedule_created',schedule_id,data['title'])
    return {'ok':True,'id':schedule_id}


@router.patch('/schedules/{schedule_id}')
def schedule_action(schedule_id:str,body:ScheduleAction,request:Request):
    ws,user=store(request),actor(request);ws.manager(user)
    with ws.tx() as db:
        row=db.execute('SELECT * FROM inspection_schedules WHERE id=?',(schedule_id,)).fetchone()
        if not row:fail(404,'Schedule not found')
        require_plant(user,row['plant_id'])
        if row['revision']!=body.revision:fail(409,'Schedule changed. Refresh and retry')
        db.execute('UPDATE inspection_schedules SET active=?,revision=revision+1 WHERE id=?',(body.active,schedule_id))
        ws.audit(db,user,'schedule_updated',schedule_id,'Resumed' if body.active else 'Paused')
    return {'ok':True}


@router.get('/sessions')
def sessions(request:Request):
    ws,user=store(request),actor(request)
    token_hash=hashlib.sha256(request.headers['authorization'][7:].encode()).hexdigest()
    with ws.tx() as db:
        rows=[{'id':r['id'],'device':r['device'],'createdAt':r['created_at'].isoformat(),'lastSeenAt':r['last_seen_at'].isoformat(),'expiresAt':datetime.fromtimestamp(r['expires'],timezone.utc).isoformat(),'current':r['token_hash']==token_hash}
              for r in db.execute('SELECT * FROM sessions WHERE user_id=? AND expires>? ORDER BY created_at DESC',(user['id'],time.time()))]
    return {'ok':True,'sessions':rows}


@router.delete('/sessions/{session_id}')
def revoke_session(session_id:str,request:Request):
    ws,user=store(request),actor(request)
    with ws.tx() as db:
        row=db.execute('DELETE FROM sessions WHERE id=? AND user_id=? RETURNING id',(session_id,user['id'])).fetchone()
        if not row:fail(404,'Session not found')
        ws.audit(db,user,'session_revoked',session_id,'Revoked login session')
    return {'ok':True}


@router.get('/tasks')
def task_page(request:Request,before:int=Query(default=2**63-1,ge=1),limit:int=Query(default=100,ge=1,le=200)):
    ws,user=store(request),actor(request)
    clause,params=scope_sql(user)
    if user['role']=='qc_inspector':clause+=' AND assignee_id=?';params+=(user['id'],)
    with ws.tx() as db:
        rows=db.execute('SELECT id,seq FROM tasks WHERE '+clause+' AND seq<? ORDER BY seq DESC LIMIT ?',params+(before,limit+1)).fetchall()
        tasks=[ws.task(db,r['id'],user) for r in rows[:limit]]
    return {'ok':True,'tasks':tasks,'hasMore':len(rows)>limit,'nextCursor':rows[limit-1]['seq'] if len(rows)>limit else None}


def worker_tick(ws, stamp=None):
    """Claim due schedules in PostgreSQL; duplicate workers cannot duplicate slots."""
    stamp=stamp or datetime.now(timezone.utc)
    result={'generated':0,'paused':0,'overdueNotices':0}
    with ws.tx() as db:
        rows=db.execute('SELECT * FROM inspection_schedules WHERE active AND next_run_at<=? ORDER BY next_run_at FOR UPDATE SKIP LOCKED LIMIT 30',(stamp,)).fetchall()
        for row in rows:
            data=document(row['data'])
            interval=timedelta(hours=row['interval_hours'])
            skipped=max(0,math.floor((stamp-row['next_run_at']).total_seconds()/interval.total_seconds()))
            slot=row['next_run_at']+skipped*interval
            creator=db.execute('SELECT * FROM users WHERE id=? AND active=1',(row['created_by'],)).fetchone()
            failure=None
            try:
                # A savepoint isolates a retired asset or revoked account from other schedules.
                with db.connection.transaction():
                    if not creator:fail(409,'Schedule owner is inactive')
                    owner=ws.public_user(creator)
                    ws.manager(owner)
                    task_body={k:v for k,v in data.items() if k in TaskInput.model_fields}
                    task_body.update(dueAt=(slot+timedelta(hours=row['due_hours'])).isoformat(),checklistVersion=None)
                    normalized=normalized_task(db,ws,owner,TaskInput.model_validate(task_body))
                    task=insert_task(db,ws,owner,{**normalized,'scheduleId':row['id'],'scheduledFor':slot.isoformat(),'skippedIntervals':skipped},task_id=f"task-{row['id']}-{int(slot.timestamp())}")
                    db.execute('INSERT INTO schedule_runs(id,schedule_id,slot,task_id) VALUES (?,?,?,?)',(uid('run'),row['id'],slot,task['id']))
                    db.execute('UPDATE inspection_schedules SET next_run_at=?,revision=revision+1 WHERE id=?',(slot+interval,row['id']))
                    result['generated']+=1
            except Exception as error:
                # Do not swallow database serialization failures; let PostgreSQL roll back/retry the tick.
                from fastapi import HTTPException
                if not isinstance(error,(HTTPException,ValueError)):raise
                failure=error.detail if isinstance(error,HTTPException) else 'Invalid schedule configuration'
            if failure:
                db.execute('UPDATE inspection_schedules SET active=FALSE,data=?,revision=revision+1 WHERE id=?',(json.dumps({**data,'lastError':failure}),row['id']))
                if creator:
                    ws.notify(db,creator['id'],'Recurring inspection paused',data['title']+': '+failure)
                    ws.audit(db,ws.public_user(creator),'schedule_failed',row['id'],failure)
                result['paused']+=1
        overdue=db.execute("SELECT t.* FROM tasks t WHERE status IN ('assigned','in_progress','changes_requested') AND (data->>'dueAt')::timestamptz<? AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.dedupe='overdue:'||t.id||':'||t.assignee_id) ORDER BY seq LIMIT 200",(stamp,)).fetchall()
        for row in overdue:
            data=document(row['data'])
            recipients={row['assignee_id']}
            recipients.update(r['id'] for r in db.execute("SELECT * FROM users WHERE active=1 AND role IN ('qa_lead','plant_manager')") if can_access(ws.public_user(r),row['plant_id']))
            for user_id in recipients:
                ws.notify(db,user_id,'Inspection overdue',data['title'],row['id'],f"overdue:{row['id']}:{user_id}")
                result['overdueNotices']+=1
        repairs = db.execute("""SELECT w.* FROM work_orders w WHERE status<>'closed'
          AND (data->>'dueAt')::timestamptz<? AND NOT EXISTS
          (SELECT 1 FROM notifications n WHERE n.dedupe='repair-overdue:'||w.id||':'||w.assignee_id)
          LIMIT 200""", (stamp,)).fetchall()
        for row in repairs:
            data = document(row['data'])
            recipients = {row['assignee_id']}
            recipients.update(r['id'] for r in db.execute("SELECT * FROM users WHERE active=1 AND role IN ('qa_lead','plant_manager')") if can_access(ws.public_user(r), row['plant_id']))
            for user_id in recipients:
                ws.notify(db,user_id,'Repair overdue',data['assetName'],dedupe=f"repair-overdue:{row['id']}:{user_id}",work_order_id=row['id'])
                result['overdueNotices'] += 1
        db.execute("INSERT INTO worker_status(id,last_seen_at,last_result) VALUES ('scheduler',?,?) ON CONFLICT (id) DO UPDATE SET last_seen_at=EXCLUDED.last_seen_at,last_result=EXCLUDED.last_result",(stamp,json.dumps(result)))
    return result


@router.get('/operations')
def operations(request:Request):
    ws,user=store(request),actor(request);ws.admin(user)
    with ws.tx() as db:
        db.execute('SELECT 1')
        versions=[{'version':r['version'],'name':r['name'],'installedAt':r['installed_at'].isoformat()} for r in db.execute('SELECT * FROM workspace_schema ORDER BY version')]
        worker=db.execute("SELECT * FROM worker_status WHERE id='scheduler'").fetchone()
        sessions=db.execute('SELECT COUNT(*) AS count FROM sessions WHERE expires>?',(time.time(),)).fetchone()['count']
        failures=db.execute('SELECT COUNT(*) AS count FROM login_attempts WHERE failures>=5 AND blocked_until>?',(time.time(),)).fetchone()['count']
        counts={table:db.execute('SELECT COUNT(*) AS count FROM '+table).fetchone()['count'] for table in ['users','sites','assets','tasks','inspections','audit','inspection_schedules']}
    heartbeat=worker['last_seen_at'] if worker else None
    return {'ok':True,'database':'postgresql','migrations':versions,'counts':counts,'activeSessions':sessions,'blockedLoginKeys':failures,
            'worker':{'healthy':bool(heartbeat and (datetime.now(timezone.utc)-heartbeat).total_seconds()<90),'lastSeenAt':heartbeat.isoformat() if heartbeat else None,'lastResult':worker['last_result'] if worker else None},'serverTimestamp':now()}
