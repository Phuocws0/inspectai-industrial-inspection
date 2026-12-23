"""Inspection feedback, corrective work orders and operational statistics."""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Request, HTTPException, Query
from fastapi.responses import Response
from pydantic import Field

try:
    from .workspace import Input, actor, store, document, now, uid, fail, TaskInput
    from .scope import scope_sql, require_plant, can_access
    from .enterprise import insert_task
    from .trained_vision import decode_image, MODEL_CLASSES, WEIGHTS
except ImportError:
    from workspace import Input, actor, store, document, now, uid, fail, TaskInput
    from scope import scope_sql, require_plant, can_access
    from enterprise import insert_task
    from trained_vision import decode_image, MODEL_CLASSES, WEIGHTS

router = APIRouter(prefix='/api/v1', tags=['Inspection operations'])

_HELDOUT_CACHE: dict[str, object] = {'signature': None, 'hashes': set(), 'thumbnails': []}


def _image_thumbnail(image):
    import cv2
    import numpy as np
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    small = cv2.resize(gray, (16, 16), interpolation=cv2.INTER_AREA).astype(np.float32)
    return small if float(np.std(small)) >= 5.0 else None


def heldout_fingerprints():
    import cv2
    files = sorted(
        path for path in WEIGHTS.glob('*/demo_images/*')
        if path.is_file() and path.suffix.lower() in {'.jpg', '.jpeg', '.png', '.webp'}
    )
    signature = tuple((str(p), p.stat().st_mtime_ns, p.stat().st_size) for p in files)
    if _HELDOUT_CACHE['signature'] == signature:
        return _HELDOUT_CACHE['hashes'], _HELDOUT_CACHE['thumbnails']
    hashes = set()
    thumbnails = []
    for path in files:
        try:
            raw = path.read_bytes()
        except OSError:
            continue
        hashes.add(hashlib.sha256(raw).hexdigest())
        image = cv2.imread(str(path), cv2.IMREAD_COLOR)
        if image is not None:
            thumb = _image_thumbnail(image)
            if thumb is not None:
                thumbnails.append(thumb)
    _HELDOUT_CACHE['signature'] = signature
    _HELDOUT_CACHE['hashes'] = hashes
    _HELDOUT_CACHE['thumbnails'] = thumbnails
    return hashes, thumbnails


def is_heldout_image(raw: bytes, image) -> bool:
    import numpy as np
    hashes, thumbnails = heldout_fingerprints()
    if hashlib.sha256(raw).hexdigest() in hashes:
        return True
    thumb = _image_thumbnail(image)
    if thumb is not None:
        for ref in thumbnails:
            if float(np.mean(np.abs(thumb - ref))) < 3.0:
                return True
    return False


def attach_retest_status(db, data):
    retest_id = data.get('retestTaskId')
    if not retest_id:
        data['retestTaskStatus'] = None
        return data
    row = db.execute('SELECT status FROM tasks WHERE id=?', (retest_id,)).fetchone()
    data['retestTaskStatus'] = row['status'] if row else None
    return data


def read_record(db, user, inspection_id):
    row = db.execute('SELECT * FROM inspections WHERE id=?', (inspection_id,)).fetchone()
    if not row or (user['role'] == 'qc_inspector' and row['owner_id'] != user['id']):
        fail(404, 'Inspection not found')
    require_plant(user, row['plant_id'])
    return row, document(row['data'])


def scoped_records(db, user, asset_id=None, include_images=False):
    clause, params = scope_sql(user)
    if user['role'] == 'qc_inspector':
        clause += ' AND owner_id=?'
        params += (user['id'],)
    if asset_id:
        clause += " AND data->>'assetId'=?"
        params += (asset_id,)
    # Keep evidence metadata for per-model statistics; do not transmit image bytes to clients.
    projection = "data" if include_images else """(data - 'imageUri' - 'signatureDataUri' - 'evidence') ||
        CASE WHEN jsonb_typeof(data->'evidence')='array' THEN jsonb_build_object('evidence',
          (SELECT jsonb_agg(e - 'imageUri') FROM jsonb_array_elements(data->'evidence') e))
        ELSE '{}'::jsonb END"""
    records = db.execute('SELECT ' + projection + ' AS data FROM inspections WHERE ' + clause + ' ORDER BY seq DESC', params).fetchall()
    for row in records:
        record = document(row['data'])
        if not include_images:
            record.pop('imageUri', None)
            record.pop('signatureDataUri', None)
            for evidence in record.get('evidence') or []:
                evidence.pop('imageUri', None)
        yield record


def work_order_row(db, user, order_id):
    row = db.execute('SELECT * FROM work_orders WHERE id=?', (order_id,)).fetchone()
    if not row or (user['role'] == 'qc_inspector' and row['assignee_id'] != user['id']):
        fail(404, 'Work order not found')
    require_plant(user, row['plant_id'])
    return row


def order_document(row, summary=False):
    data = {**document(row['data']), 'status': row['status'], 'revision': row['revision']}
    if summary:
        data.pop('repairImageUri', None)
    return data


def order_event(data, user, action, note):
    data.setdefault('events', []).append({'id': uid('event'), 'time': now(), 'actor': user['name'], 'action': action, 'note': note})


class WorkOrderInput(Input):
    inspectionId: str
    assigneeId: str
    dueAt: datetime
    instructions: str = Field(min_length=1, max_length=3000)


class WorkOrderAction(Input):
    action: Literal['start', 'submit', 'reinspect', 'close', 'reopen']
    revision: int = Field(ge=1)
    note: str = Field(default='', max_length=3000)
    repairImageUri: str | None = Field(default=None, max_length=3_000_000)
    inspectorId: str | None = None


def assignable(db, ws, user_id, plant):
    row = db.execute('SELECT * FROM users WHERE id=? AND active=1', (user_id,)).fetchone()
    if not row or not can_access(ws.public_user(row), plant):
        fail(422, 'Choose an active user with access to this site')
    return row


@router.get('/work-orders')
def list_orders(request: Request):
    ws, user = store(request), actor(request)
    clause, params = scope_sql(user)
    if user['role'] == 'qc_inspector':
        clause += ' AND assignee_id=?'
        params += (user['id'],)
    with ws.tx() as db:
        rows = db.execute('SELECT * FROM work_orders WHERE ' + clause + ' ORDER BY id DESC', params).fetchall()
        return {'orders': [attach_retest_status(db, order_document(row, True)) for row in rows]}


@router.get('/work-orders/{order_id}')
def get_order(order_id: str, request: Request):
    with store(request).tx() as db:
        row = work_order_row(db, actor(request), order_id)
        data = attach_retest_status(db, order_document(row))
        source = db.execute('SELECT data FROM inspections WHERE id=?', (row['inspection_id'],)).fetchone()
        record = document(source['data'])
        def preview(value):
            return {'code': value['code'], 'status': value['status'], 'defects': value['defects'],
                    'evidence': value.get('evidence') or [{'id': None, 'angle': 'Primary', 'imageUri': value['imageUri']}]}
        data['before'] = preview(record)
        if data.get('retestTaskId'):
            task = db.execute('SELECT data FROM tasks WHERE id=?', (data['retestTaskId'],)).fetchone()
            retest_id = document(task['data']).get('inspectionId') if task else None
            if retest_id:
                retest = db.execute('SELECT data FROM inspections WHERE id=?', (retest_id,)).fetchone()
                data['after'] = preview(document(retest['data']))
        return {'order': data}


@router.post('/work-orders', status_code=201)
def create_order(body: WorkOrderInput, request: Request):
    ws, user = store(request), actor(request)
    ws.manager(user)
    if body.dueAt.tzinfo is None or body.dueAt <= datetime.now(timezone.utc):
        fail(422, 'Choose a future deadline with timezone')
    with ws.tx() as db:
        row, record = read_record(db, user, body.inspectionId)
        if record['status'] != 'fail' or record.get('approvalStatus') != 'approved' or record.get('ncrStatus') == 'verified':
            fail(422, 'Select an approved failed inspection with an unresolved NCR')
        previous = db.execute('SELECT * FROM work_orders WHERE inspection_id=?', (body.inspectionId,)).fetchone()
        if previous:
            fail(409, 'A work order already exists for this inspection')
        assignee = assignable(db, ws, body.assigneeId, row['plant_id'])
        data = {'id': uid('work'), 'inspectionId': record['id'], 'inspectionCode': record['code'],
                'assetId': record['assetId'], 'assetName': record['assetName'], 'plantId': row['plant_id'],
                'assigneeId': assignee['id'], 'assigneeName': assignee['name'], 'dueAt': body.dueAt.isoformat(),
                'instructions': body.instructions, 'createdAt': now(), 'retestTaskId': None,
                'priority': 'urgent' if any(d['severity']=='critical' and d['reviewState']=='confirmed' for d in record['defects']) else 'normal',
                'defects': [{'id': d['id'], 'label': d['label'], 'severity': d['severity']} for d in record['defects'] if d['reviewState'] == 'confirmed']}
        order_event(data, user, 'assigned', body.instructions)
        db.execute('INSERT INTO work_orders(id,inspection_id,asset_id,plant_id,assignee_id,status,data) VALUES (?,?,?,?,?,?,?)',
                   (data['id'], record['id'], record['assetId'], row['plant_id'], assignee['id'], 'assigned', json.dumps(data)))
        record['ncrStatus'] = 'in_progress'
        db.execute('UPDATE inspections SET data=?,revision=revision+1 WHERE id=?', (json.dumps(record), record['id']))
        ws.audit(db, user, 'work_order_created', record['id'], data['id'])
        ws.notify(db, assignee['id'], 'Repair assigned', record['assetName'] + ': ' + body.instructions, dedupe=data['id'] + ':assigned', work_order_id=data['id'])
        return {'order': {**data, 'status': 'assigned', 'revision': 1}}


@router.post('/work-orders/{order_id}/actions')
def act_order(order_id: str, body: WorkOrderAction, request: Request):
    ws, user = store(request), actor(request)
    with ws.tx() as db:
        row = work_order_row(db, user, order_id)
        if row['revision'] != body.revision:
            fail(409, 'Work order changed; refresh')
        data = order_document(row)
        source_row = db.execute('SELECT * FROM inspections WHERE id=?', (row['inspection_id'],)).fetchone()
        source = document(source_row['data'])
        status = row['status']
        if body.action in ('start', 'submit'):
            if row['assignee_id'] != user['id']:
                fail(403, 'Only the repair assignee can perform this action')
            if body.action == 'start' and status == 'assigned':
                status = 'in_progress'
            elif body.action == 'submit' and status == 'in_progress':
                if not body.note.strip() or not body.repairImageUri:
                    fail(422, 'Repair notes and an after photo are required')
                decode_image(body.repairImageUri)
                data.update(repairNote=body.note, repairImageUri=body.repairImageUri, repairedAt=now())
                status = 'awaiting_reinspection'
                for manager in db.execute("SELECT * FROM users WHERE active=1 AND role IN ('qa_lead','plant_manager')"):
                    if can_access(ws.public_user(manager), row['plant_id']):
                        ws.notify(db, manager['id'], 'Repair ready for reinspection', data['assetName'], dedupe=f'{order_id}:{row["revision"]}:{manager["id"]}', work_order_id=order_id)
            else:
                fail(409, 'Invalid work order transition')
        else:
            ws.manager(user)
            current_retest = None
            if data.get('retestTaskId'):
                current_retest = db.execute('SELECT * FROM tasks WHERE id=?', (data['retestTaskId'],)).fetchone()
            can_reassign_retest = status == 'awaiting_reinspection' or (
                status == 'reinspection' and (not current_retest or current_retest['status'] == 'cancelled')
            )
            if body.action == 'reinspect' and can_reassign_retest:
                original = db.execute('SELECT data FROM tasks WHERE id=?', (source_row['task_id'],)).fetchone()
                if not original:
                    fail(422, 'Source inspection must have an assigned inspection template')
                task = document(original['data'])
                inspector_id = body.inspectorId or task['assigneeId']
                assignable(db, ws, inspector_id, row['plant_id'])
                values = {key: task[key] for key in TaskInput.model_fields if key in task}
                values.update(assigneeId=inspector_id, title=('Reinspection: ' + source['assetName'])[:160],
                              dueAt=(datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
                              instructions=('Verify repair for ' + data['inspectionCode'] + '. ' + body.note)[:3000])
                values['checklistItems'] = [{k: v for k, v in item.items() if k != 'passed'} for item in values['checklistItems']]
                validated = TaskInput.model_validate(values).model_dump(mode='json')
                validated.update(plantId=row['plant_id'])
                retest = insert_task(db, ws, user, validated)
                data['retestTaskId'] = retest['id']
                data.setdefault('retestHistory', []).append(retest['id'])
                status = 'reinspection'
            elif body.action in ('close', 'reopen') and status == 'reinspection':
                retest = db.execute('SELECT * FROM tasks WHERE id=?', (data['retestTaskId'],)).fetchone()
                if not retest or retest['status'] != 'approved':
                    fail(409, 'QA must approve the reinspection first')
                retest_id = document(retest['data'])['inspectionId']
                _, result = read_record(db, user, retest_id)
                if body.action == 'close' and result['status'] == 'pass' and body.note.strip():
                    status = 'closed'
                    source['ncrStatus'] = 'verified'
                    data.update(closedAt=now(), reinspectionId=retest_id)
                elif body.action == 'reopen' and result['status'] == 'fail' and body.note.strip():
                    status = 'in_progress'
                    data['retestTaskId'] = None
                else:
                    fail(409, 'Closing requires approved PASS; reopening requires approved FAIL and a reason')
            else:
                fail(409, 'Invalid work order transition')
        order_event(data, user, body.action, body.note)
        data.pop('status', None)
        data.pop('revision', None)
        db.execute('UPDATE work_orders SET status=?,data=?,revision=revision+1 WHERE id=?', (status, json.dumps(data), order_id))
        if body.action == 'close':
            db.execute('UPDATE inspections SET data=?,revision=revision+1 WHERE id=?', (json.dumps(source), source['id']))
        ws.audit(db, user, 'work_order_' + body.action, source['id'], order_id + ': ' + body.note)
        if body.action in ('close', 'reopen', 'reinspect'):
            ws.notify(db, row['assignee_id'], 'Repair status updated', status, dedupe=f'{order_id}:{row["revision"]}:assignee', work_order_id=order_id)
        result_order = attach_retest_status(db, {**data, 'status': status, 'revision': row['revision'] + 1})
        return {'order': result_order}


class FeedbackApproval(Input):
    inspectionId: str
    evidenceId: str
    verifiedTrainingSource: Literal[True]


@router.get('/feedback')
def list_feedback(request: Request):
    ws, user = store(request), actor(request)
    ws.manager(user)
    with ws.tx() as db:
        clause, params = scope_sql(user)
        approved = {(row['inspection_id'], row['evidence_id']) for row in db.execute('SELECT * FROM feedback_reviews WHERE ' + clause, params)}
        items = []
        for record in scoped_records(db, user):
            if record.get('approvalStatus') != 'approved':
                continue
            for evidence in record.get('evidence') or []:
                defects = [d for d in record['defects'] if d.get('evidenceId') == evidence['id']]
                items.append({'inspectionId': record['id'], 'code': record['code'], 'evidenceId': evidence['id'],
                              'angle': evidence['angle'], 'sampleName': evidence.get('sampleName') or ('DEMO' if record['assetId'].startswith('demo-') else None),
                              'mode': record.get('inspectionMode'), 'modelVersion': evidence['modelVersion'],
                              'findings': len(defects), 'manual': sum(d.get('source') == 'manual' for d in defects),
                              'approved': (record['id'], evidence['id']) in approved})
        return {'items': items}


@router.post('/feedback/review')
def approve_feedback(body: FeedbackApproval, request: Request):
    ws, user = store(request), actor(request)
    ws.manager(user)
    with ws.tx() as db:
        row, record = read_record(db, user, body.inspectionId)
        evidence = next((e for e in record.get('evidence', []) if e['id'] == body.evidenceId), None)
        if record.get('approvalStatus') != 'approved' or not evidence or evidence.get('sampleName') or record['assetId'].startswith('demo-') or row['owner_id'] == user['id']:
            fail(422, 'Independent QA approval and non-held-out training evidence are required')
        image = decode_image(evidence['imageUri'])
        raw = base64.b64decode(evidence['imageUri'].split(',', 1)[1], validate=True)
        if is_heldout_image(raw, image):
            fail(422, 'Held-out demo sample images cannot be approved for training export')
        db.execute('INSERT INTO feedback_reviews(inspection_id,evidence_id,reviewer_id,plant_id) VALUES (?,?,?,?) ON CONFLICT DO NOTHING',
                   (body.inspectionId, body.evidenceId, user['id'], row['plant_id']))
        ws.audit(db, user, 'feedback_approved', body.inspectionId, body.evidenceId)
        return {'ok': True}


@router.get('/feedback/export')
def export_feedback(request: Request, mode: Literal['surface','structure','assembly','electrical'] = 'surface'):
    ws, user = store(request), actor(request)
    ws.manager(user)
    classes = sorted(MODEL_CLASSES['surface'] if mode == 'surface' else MODEL_CLASSES['anomalies'])
    manifest = []
    coco_images = []
    coco_annotations = []
    candidates = {}
    conflicts = set()
    excluded_heldout = set()
    blob = io.BytesIO()
    with ws.tx() as db, zipfile.ZipFile(blob, 'w', zipfile.ZIP_DEFLATED) as archive:
        clause, params = scope_sql(user)
        reviews = {(r['inspection_id'], r['evidence_id']) for r in db.execute('SELECT * FROM feedback_reviews WHERE ' + clause, params)}
        for record in scoped_records(db, user, include_images=True):
            if record.get('approvalStatus') != 'approved' or record.get('inspectionMode') != mode or record['assetId'].startswith('demo-'):
                continue
            for evidence in record.get('evidence', []):
                if evidence.get('sampleName') or (record['id'], evidence['id']) not in reviews:
                    continue
                # Positive localized boxes only. Full-image/absence rules cannot serve as object annotations.
                confirmed = [d for d in record['defects'] if d.get('evidenceId') == evidence['id'] and d['reviewState'] == 'confirmed']
                if not confirmed or any(not d.get('localized') or d.get('source') == 'template_rule' or d['category'] not in classes for d in confirmed):
                    continue
                try:
                    image = decode_image(evidence['imageUri'])
                    raw = base64.b64decode(evidence['imageUri'].split(',', 1)[1], validate=True)
                except (ValueError, HTTPException):
                    continue
                height, width = image.shape[:2]
                digest = hashlib.sha256(raw).hexdigest()
                if is_heldout_image(raw, image):
                    excluded_heldout.add(digest)
                    continue
                ext = evidence['imageUri'].split(';', 1)[0].split('/')[-1]
                lines = []
                for d in confirmed:
                    b = d['bbox']
                    lines.append(f"{classes.index(d['category'])} {b['x']+b['width']/2:.6f} {b['y']+b['height']/2:.6f} {b['width']:.6f} {b['height']:.6f}")
                annotation_key = tuple(sorted(lines))
                if digest in candidates and candidates[digest][0] != annotation_key:
                    conflicts.add(digest)
                candidates.setdefault(digest, (annotation_key, raw, ext, width, height, confirmed, record['id'], evidence))
        for digest, (lines, raw, ext, width, height, confirmed, record_id, evidence) in candidates.items():
            if digest in conflicts:
                continue
            name = digest[:24]
            path = f'images/train/{name}.{ext}'
            archive.writestr(path, raw)
            archive.writestr(f'labels/train/{name}.txt', '\n'.join(lines) + '\n')
            image_id = len(coco_images) + 1
            coco_images.append({'id':image_id,'file_name':path,'width':width,'height':height})
            for defect in confirmed:
                b = defect['bbox']
                bbox = [b['x']*width,b['y']*height,b['width']*width,b['height']*height]
                coco_annotations.append({'id':len(coco_annotations)+1,'image_id':image_id,'category_id':classes.index(defect['category'])+1,
                                         'bbox':bbox,'area':bbox[2]*bbox[3],'iscrowd':0})
            manifest.append({'file': path, 'sha256': digest, 'inspectionId': record_id, 'evidenceId': evidence['id'], 'modelVersion': evidence['modelVersion'], 'boxes': len(lines)})
        archive.writestr('annotations.json', json.dumps({'images':coco_images,'annotations':coco_annotations,
              'categories':[{'id':i+1,'name':name} for i,name in enumerate(classes)]}, indent=2))
        archive.writestr('classes.txt', '\n'.join(classes) + '\n')
        archive.writestr('manifest.json', json.dumps({'mode': mode, 'classes': classes, 'images': manifest, 'excludedConflictingHashes': sorted(conflicts), 'excludedHeldoutHashes': sorted(excluded_heldout)}, indent=2))
        archive.writestr('data.yaml', 'path: .\ntrain: images/train\nnames:\n' + ''.join(f'  {i}: {name}\n' for i, name in enumerate(classes)))
    return Response(blob.getvalue(), media_type='application/zip', headers={'Content-Disposition': f'attachment; filename=inspectai-feedback-{mode}.zip'})


@router.get('/analytics/ai')
def ai_analytics(request: Request, plant: str | None = None, mode: str | None = None, model: str | None = None, since: str | None = None, include_demo: bool = False):
    ws, user = store(request), actor(request)
    if plant:
        require_plant(user, plant)
    counts = defaultdict(Counter)
    trends = defaultdict(Counter)
    row_records = defaultdict(set)
    with ws.tx() as db:
        for record in scoped_records(db, user):
            if (not include_demo and record['assetId'].startswith('demo-')) or record.get('approvalStatus') != 'approved' or (plant and record['plantId'] != plant) or (mode and record.get('inspectionMode') != mode):
                continue
            if since and record['createdAt'][:10] < since:
                continue
            by_view = {e['id']: e['modelVersion'] for e in record.get('evidence', [])}
            by_view_sample = {e['id']: bool(e.get('sampleName')) for e in record.get('evidence', [])}
            for d in record['defects']:
                if not include_demo and by_view_sample.get(d.get('evidenceId'), False):
                    continue
                version = by_view.get(d.get('evidenceId'), record['aiModelVersion'])
                if model and version != model:
                    continue
                key = (record.get('inspectionMode', 'legacy'), version, d['original']['category'] if d.get('original') else d['category'])
                bucket = counts[key]
                daily = trends[record['createdAt'][:10]]
                row_records[key].add(record['id'])
                if d.get('source') == 'manual' or d.get('isManual'):
                    if d['reviewState'] == 'confirmed':
                        bucket['manual'] += 1
                        daily['manual'] += 1
                elif d.get('source') == 'trained_model':
                    bucket['predictions'] += 1
                    daily['predictions'] += 1
                    if d['reviewState'] == 'rejected':
                        bucket['rejected'] += 1
                        daily['rejected'] += 1
                    elif d.get('original') and (d.get('corrected') or d.get('inspectorNote')) and (
                        d['category'] != d['original']['category'] or
                        (d['original']['bbox'] is not None and any(abs(d['bbox'][key]-d['original']['bbox'][key])>.0001 for key in ('x','y','width','height')))):
                        bucket['corrected'] += 1
                        daily['corrected'] += 1
                    elif d['reviewState'] == 'confirmed':
                        bucket['confirmed'] += 1
                        daily['confirmed'] += 1
    rows = [{'mode': key[0], 'modelVersion': key[1], 'category': key[2], 'inspectionIds': sorted(row_records[key])[:100], **{k: value[k] for k in ('predictions','confirmed','rejected','corrected','manual')}} for key, value in sorted(counts.items())]
    totals = {k: sum(row[k] for row in rows) for k in ('predictions','confirmed','rejected','corrected','manual')}
    return {'rows': rows, 'totals': totals, 'trend':[{'date':day, **{k: value[k] for k in totals}} for day,value in sorted(trends.items())]}


def calculate_risk(db, user, asset_id, records):
    approved = [r for r in records if r.get('approvalStatus') == 'approved']
    open_defects = [d for r in approved if r.get('ncrStatus') in ('open','in_progress','resolved') for d in r['defects'] if d['reviewState'] == 'confirmed']
    severity_weights = {'critical':30, 'major':15, 'minor':5}
    # Count a defect category once per NCR because multiple views may show the same defect.
    severity = 0
    for record in approved:
        if record.get('ncrStatus') not in ('open','in_progress','resolved'):
            continue
        by_category = {}
        for defect in record['defects']:
            if defect['reviewState'] == 'confirmed':
                key = defect['category']
                by_category[key] = max(by_category.get(key, 0), severity_weights[defect['severity']])
        severity += sum(by_category.values())
    severity = min(60, severity)
    own = ' AND assignee_id=?' if user['role'] == 'qc_inspector' else ''
    overdue = any(row['status'] != 'closed' and datetime.fromisoformat(document(row['data'])['dueAt']) < datetime.now(timezone.utc) for row in db.execute('SELECT * FROM work_orders WHERE asset_id=?' + own, (asset_id,) + ((user['id'],) if own else ())))
    task_scope = ' AND assignee_id=?' if user['role'] == 'qc_inspector' else ''
    overdue = overdue or bool(db.execute("SELECT 1 FROM tasks WHERE asset_id=? AND status IN ('assigned','in_progress','changes_requested') AND (data->>'dueAt')::timestamptz<now()" + task_scope + ' LIMIT 1',
        (asset_id,) + ((user['id'],) if task_scope else ())).fetchone())
    repeat = Counter(category for r in approved if r['createdAt'][:10] >= (datetime.now(timezone.utc) - timedelta(days=30)).date().isoformat() for category in {d['category'] for d in r['defects'] if d['reviewState'] == 'confirmed'})
    repeated = min(20, sum(max(0, n - 1) for n in repeat.values()) * 10)
    score = severity + (20 if overdue else 0) + repeated
    risk = {'score': score if approved else None, 'severityPoints': severity, 'overduePoints': 20 if overdue else 0, 'repeatPoints': repeated,
            'level': 'unknown' if not approved else 'high' if score >= 60 or any(d['severity'] == 'critical' for d in open_defects) else 'medium' if score >= 30 else 'low'}
    return risk


@router.get('/assets/{asset_id}/timeline')
def asset_timeline(asset_id: str, request: Request, limit: int = Query(100, ge=1, le=300), offset: int = Query(0, ge=0)):
    ws, user = store(request), actor(request)
    with ws.tx() as db:
        asset = db.execute('SELECT * FROM assets WHERE id=?', (asset_id,)).fetchone()
        if not asset:
            fail(404, 'Asset not found')
        require_plant(user, asset['plant_id'])
        records = list(scoped_records(db, user, asset_id))
        events = []
        for record in records:
            events.append({'time': record['createdAt'], 'title': record['code'], 'detail': record['status'], 'inspectionId': record['id']})
            if record.get('reviewedAt'):
                events.append({'time': record['reviewedAt'], 'title': record['approvalStatus'], 'detail': record.get('reviewNote', ''), 'inspectionId': record['id']})
        own = ' AND assignee_id=?' if user['role'] == 'qc_inspector' else ''
        for row in db.execute('SELECT * FROM work_orders WHERE asset_id=?' + own, (asset_id,) + ((user['id'],) if own else ())):
            data = document(row['data'])
            events.extend({'time': e['time'], 'title': e['action'], 'detail': e['note'], 'workOrderId': row['id']} for e in data['events'])
        risk = calculate_risk(db, user, asset_id, records)
        return {'events': sorted(events, key=lambda e: e['time'], reverse=True)[offset:offset+limit], 'hasMore':len(events)>offset+limit,'risk': risk}


@router.get('/inspections/{inspection_id}/report.pdf')
def report_pdf(inspection_id: str, request: Request):
    try:
        from .pdf_report import build_report
    except ImportError:
        from pdf_report import build_report
    ws, user = store(request), actor(request)
    with ws.tx() as db:
        _, record = read_record(db, user, inspection_id)
        row = db.execute('SELECT * FROM work_orders WHERE inspection_id=?', (inspection_id,)).fetchone()
        order = order_document(row) if row else None
        if order and order.get('retestTaskId'):
            task = db.execute('SELECT data FROM tasks WHERE id=?', (order['retestTaskId'],)).fetchone()
            retest_id = document(task['data']).get('inspectionId') if task else None
            if retest_id:
                retest = db.execute('SELECT data FROM inspections WHERE id=?', (retest_id,)).fetchone()
                if retest:
                    order['retest'] = document(retest['data'])
    return Response(build_report(record, order), media_type='application/pdf', headers={'Content-Disposition': 'attachment; filename=inspection.pdf'})


@router.get('/assets/risk-ranking')
def risk_ranking(request: Request):
    ws, user = store(request), actor(request)
    with ws.tx() as db:
        clause, params = scope_sql(user)
        grouped = defaultdict(list)
        for record in scoped_records(db, user):
            grouped[record['assetId']].append(record)
        risks = []
        for asset in db.execute('SELECT id,data FROM assets WHERE ' + clause, params):
            data = document(asset['data'])
            if data.get('active',True):
                risks.append({'assetId':asset['id'],'code':data['code'],'name':data['name'],**calculate_risk(db,user,asset['id'],grouped[asset['id']])})
        return {'assets':sorted(risks,key=lambda item:(item['level']=='high', item['score'] if item['score'] is not None else -1),reverse=True)}


class DemoSetup(Input):
    plantId: str
    assigneeId: str
    newRound: bool = False


@router.post('/demo/setup')
def setup_demo(body: DemoSetup, request: Request):
    """Create isolated, clearly labelled demo assets/tasks in an authorized workspace."""
    ws, user = store(request), actor(request)
    ws.manager(user)
    try:
        from .trained_vision import samples
    except ImportError:
        from trained_vision import samples
    with ws.tx() as db:
        ws.site(db, body.plantId, user)
        assignable(db, ws, body.assigneeId, body.plantId)
        suffix = (uid('round').split('-')[1][:10] if body.newRound else hashlib.sha256((body.plantId + ':' + body.assigneeId).encode()).hexdigest()[:10])
        checklist = document(db.execute("SELECT data FROM checklist_versions WHERE template_id='visual-review' ORDER BY version DESC LIMIT 1").fetchone()['data'])
        result = []
        for mode in ('surface', 'structure', 'assembly', 'electrical'):
            asset_id = f'demo-{suffix}-{mode}'
            task_id = 'demo-task-' + suffix + '-' + mode
            existing = db.execute('SELECT id FROM tasks WHERE id=?', (task_id,)).fetchone()
            if existing:
                result.append(ws.task(db, task_id, user))
                continue
            if not db.execute('SELECT id FROM assets WHERE id=?', (asset_id,)).fetchone():
                asset = {'id': asset_id, 'name': 'DEMO · ' + mode.title(), 'code': 'DEMO-' + suffix.upper() + '-' + mode.upper(),
                         'type': mode, 'plantId': body.plantId, 'lineName': 'Demo inspection', 'active': True,
                         'serialNumber': '', 'manufacturer': '', 'imageUri': '', 'healthScore': 100, 'status': 'healthy',
                         'lastInspectedAt': '', 'nextMaintenanceAt': '', 'totalInspections': 0, 'openDefects': 0}
                db.execute('INSERT INTO assets(id,code,data,plant_id) VALUES (?,?,?,?)', (asset_id, asset['code'], json.dumps(asset), body.plantId))
                ws.audit(db, user, 'asset_created', asset_id, 'Demo equipment')
            reference = None
            if mode == 'assembly':
                catalog = samples('assembly')
                entries = catalog.get('samples', [])
                example = next((sample for sample in entries if sample.get('referenceCounts')), None)
                if example:
                    reference = {'name': 'Demo reference', 'rules': [{'component': name, 'count': count, 'region': None} for name, count in example['referenceCounts'].items()],
                                 'reference_positions': example.get('referencePositions', []), 'reject_unlisted': True}
                else:
                    reference = {'name': 'Demo example reference', 'rules': [{'component': 'bolt', 'count': 1, 'region': None}],
                                 'reject_unlisted': False, 'reference_positions': []}
            template_version = db.execute("SELECT latest_version FROM checklist_templates WHERE id='visual-review'").fetchone()['latest_version']
            data = {'assetId': asset_id, 'plantId': body.plantId, 'assigneeId': body.assigneeId, 'title': 'DEMO · ' + mode.title(), 'mode': mode,
                    'priority': 'normal', 'checklistId': checklist['id'], 'checklistVersion': template_version, 'checklistName': checklist['name'],
                    'checklistItems': checklist['items'], 'assemblyTemplate': reference,
                    'instructions': 'Demonstration only: select held-out image or upload a labeled demo photo; review every view independently.',
                    'dueAt': (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()}
            result.append(insert_task(db, ws, user, data, task_id=task_id))
        return {'tasks': result}


class DeviceRegistration(Input):
    token: str = Field(min_length=15, max_length=200, pattern=r'^(Expo|Exponent)PushToken\[[A-Za-z0-9_-]+\]$')


@router.post('/notifications/devices')
def register_notification_device(body: DeviceRegistration, request: Request):
    ws, user = store(request), actor(request)
    session_hash = hashlib.sha256(request.headers['authorization'][7:].encode()).hexdigest()
    with ws.tx() as db:
        db.execute('DELETE FROM notification_devices WHERE token=?', (body.token,))
        device_id = uid('device')
        db.execute('INSERT INTO notification_devices(id,user_id,session_hash,token) VALUES (?,?,?,?)',
                   (device_id,user['id'],session_hash,body.token))
    return {'id': device_id, 'enabled': os.getenv('INSPECTAI_ENABLE_PUSH','0') == '1'}


@router.delete('/notifications/devices/{device_id}')
def unregister_notification_device(device_id: str, request: Request):
    with store(request).tx() as db:
        db.execute('DELETE FROM notification_devices WHERE id=? AND user_id=?', (device_id, actor(request)['id']))
    return {'ok': True}
