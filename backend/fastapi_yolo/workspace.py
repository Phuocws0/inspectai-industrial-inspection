"""Shared, authenticated inspection workspace for web and mobile clients."""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from psycopg import errors
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

try:
    from .trained_vision import InspectionTemplate, Region, MODEL_CLASSES, decode_image
    from .scope import can_access, require_plant, scope_sql
except ImportError:
    from trained_vision import InspectionTemplate, Region, MODEL_CLASSES, decode_image
    from scope import can_access, require_plant, scope_sql

Role = Literal['qc_inspector', 'qa_lead', 'plant_manager']
Mode = Literal['surface', 'structure', 'assembly', 'electrical']
ROLES = {'qc_inspector', 'qa_lead', 'plant_manager'}
MANAGERS = {'qa_lead', 'plant_manager'}
PLANTS = {'plant-hcm': 'Saigon Precision Plant', 'plant-bd': 'Binh Duong Heavy Foundry', 'plant-dn': 'Da Nang Micro-Electronics Hub'}
router = APIRouter(prefix='/api/v1', tags=['Workspace'])


def document(value):
    return json.loads(value) if isinstance(value, str) else value


def now():
    return datetime.now(timezone.utc).isoformat()


def uid(prefix):
    return f'{prefix}-{uuid.uuid4().hex}'


def fail(status, message):
    raise HTTPException(status, message)


class Input(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Credentials(Input):
    email: str = Field(min_length=3, max_length=200)
    password: str = Field(min_length=10, max_length=128)

    @field_validator('email')
    @classmethod
    def email_valid(cls, value):
        value = value.lower()
        if value.count('@') != 1 or not all(value.split('@')) or any(c.isspace() for c in value):
            raise ValueError('Invalid email address')
        return value


class Bootstrap(Credentials):
    name: str = Field(min_length=2, max_length=100)
    setupKey: str = Field(min_length=1, max_length=200)


class UserCreate(Credentials):
    name: str = Field(min_length=2, max_length=100)
    role: Role
    plantIds: list[str] | None = Field(default=None, max_length=100)


class UserUpdate(Input):
    name: str = Field(min_length=2, max_length=100)
    role: Role
    active: bool
    plantIds: list[str] | None = Field(default=None, max_length=100)
    revision: int = Field(ge=1)
    password: str | None = Field(default=None, min_length=10, max_length=128)


class PasswordChange(Input):
    currentPassword: str = Field(min_length=1, max_length=128)
    newPassword: str = Field(min_length=10, max_length=128)


class AssetInput(Input):
    code: str = Field(min_length=2, max_length=60, pattern=r'^[A-Za-z0-9_-]+$')
    name: str = Field(min_length=2, max_length=160)
    type: str = Field(min_length=2, max_length=100)
    plantId: str
    lineName: str = Field(min_length=1, max_length=160)
    serialNumber: str = Field(default='', max_length=100)
    manufacturer: str = Field(default='', max_length=100)
    imageUri: str = Field(default='', max_length=2_000_000)
    active: bool = True
    revision: int | None = Field(default=None, ge=1)

    @field_validator('imageUri')
    @classmethod
    def image_valid(cls, value):
        if value and not value.startswith(('data:image/jpeg;base64,', 'data:image/png;base64,', 'https://')):
            raise ValueError('Use a JPEG/PNG data URI or HTTPS image')
        return value


class TaskInput(Input):
    title: str = Field(min_length=3, max_length=160)
    assetId: str = Field(min_length=1, max_length=100)
    assigneeId: str = Field(min_length=1, max_length=100)
    priority: Literal['low', 'normal', 'high', 'urgent'] = 'normal'
    checklistVersion: int | None = Field(default=None, ge=1)
    mode: Mode
    assemblyTemplate: InspectionTemplate | None = None
    dueAt: datetime
    checklistId: str = Field(min_length=1, max_length=100)
    checklistName: str = Field(min_length=1, max_length=160)
    checklistItems: list[dict] = Field(min_length=1, max_length=40)
    instructions: str = Field(default='', max_length=3000)

    @model_validator(mode='after')
    def assembly_reference(self):
        if self.mode == 'assembly' and self.assemblyTemplate is None:
            raise ValueError('Assembly tasks require an expected component template')
        return self

    @field_validator('dueAt')
    @classmethod
    def aware_date(cls, value):
        if value.tzinfo is None:
            raise ValueError('Deadline requires timezone')
        return value

    @field_validator('checklistItems')
    @classmethod
    def checklist_valid(cls, items):
        ids = set()
        for item in items:
            if not isinstance(item.get('id'), str) or not item['id'] or item['id'] in ids:
                raise ValueError('Checklist item IDs must be unique')
            if not isinstance(item.get('title'), str) or not item['title'].strip():
                raise ValueError('Checklist titles required')
            if item.get('passed') is not None:
                raise ValueError('New checklist items cannot be pre-completed')
            ids.add(item['id'])
        return items


class TaskAction(Input):
    action: Literal['start', 'cancel', 'approve', 'request_changes']
    revision: int = Field(ge=1)
    note: str = Field(default='', max_length=3000)


class DefectInput(Input):
    id: str = Field(min_length=1, max_length=120)
    label: str = Field(min_length=1, max_length=300)
    category: str
    severity: Literal['critical', 'major', 'minor']
    confidence: float = Field(ge=0, le=1, allow_inf_nan=False)
    bbox: Region
    isoCode: str = Field(min_length=1, max_length=200)
    rootCause: str = Field(max_length=5000)
    recommendedAction: str = Field(max_length=5000)
    reviewState: Literal['confirmed', 'rejected']
    inspectorNote: str | None = Field(default=None, max_length=5000)
    isManual: bool | None = None
    source: Literal['trained_model', 'template_rule', 'manual'] | None = None
    evidenceId: str | None = None
    localized: bool | None = None
    corrected: bool | None = None
    original: dict | None = None

    @field_validator('category')
    @classmethod
    def known_category(cls, value):
        legacy = {'surface_crack', 'weld_porosity', 'solder_bridge', 'corrosion', 'misalignment', 'coating_void', 'dimensional_burr'}
        if value not in legacy | MODEL_CLASSES['surface'] | MODEL_CLASSES['anomalies']:
            raise ValueError('Unsupported defect category')
        return value


class EvidenceInput(Input):
    id: str = Field(min_length=1, max_length=120)
    angle: str = Field(min_length=1, max_length=100)
    imageUri: str = Field(min_length=10, max_length=10_000_000, pattern=r'^data:image/(jpeg|png|webp);base64,')
    width: int = Field(ge=32, le=10000)
    height: int = Field(ge=32, le=10000)
    modelVersion: str = Field(min_length=1, max_length=200)
    confidenceThreshold: float = Field(ge=0.05, le=0.95)
    inferenceMs: float = Field(ge=0, allow_inf_nan=False)
    surfaceProfile: Literal['steel', 'expanded']
    sampleName: str | None = Field(default=None, max_length=300)
    quality: dict | None = None
    qualityNote: str | None = Field(default=None, max_length=1000)


class SignedInspection(BaseModel):
    model_config = ConfigDict(extra='allow')
    id: str = Field(min_length=1, max_length=100)
    code: str = Field(min_length=1, max_length=100)
    assetId: str = Field(min_length=1, max_length=100)
    checklistId: str = Field(min_length=1, max_length=100)
    checklistName: str = Field(max_length=200)
    createdAt: datetime
    shift: Literal['morning', 'afternoon', 'night']
    imageUri: str = Field(min_length=10, max_length=10_000_000)
    signatureDataUri: str = Field(min_length=10, max_length=1_000_000)
    aiModelVersion: str = Field(max_length=200)
    aiProvider: Literal['edge_local', 'custom_yolo', 'gemini_vision', 'openai_vision']
    inferenceMs: float = Field(ge=0, allow_inf_nan=False)
    confidenceThreshold: float = Field(ge=0, le=1, allow_inf_nan=False)
    overallConfidence: float = Field(ge=0, le=1, allow_inf_nan=False)
    summaryNote: str = Field(max_length=10000)
    defects: list[DefectInput] = Field(max_length=200)
    evidenceVersion: Literal[2] | None = None
    evidence: list[EvidenceInput] | None = Field(default=None, min_length=1, max_length=4)

    @model_validator(mode='after')
    def evidence_valid(self):
        if self.evidenceVersion != 2 and self.evidence is None:
            return self
        if self.evidenceVersion != 2 or not self.evidence:
            raise ValueError('Evidence version and images are required')
        ids = {item.id for item in self.evidence}
        if len(ids) != len(self.evidence) or self.imageUri != self.evidence[0].imageUri:
            raise ValueError('Evidence IDs must be unique and primary image must match')
        if sum(len(item.imageUri) for item in self.evidence) + len(self.imageUri) > 16_000_000:
            raise ValueError('Evidence exceeds aggregate limit')
        for item in self.evidence:
            try:
                image = decode_image(item.imageUri)
            except HTTPException as error:
                raise ValueError('Invalid evidence image') from error
            if image.shape[1] != item.width or image.shape[0] != item.height:
                raise ValueError('Evidence dimensions do not match actual image')
            if not item.angle.strip() or (item.quality and item.quality.get('warnings') and not (item.qualityNote or '').strip()):
                raise ValueError('Each view needs a name and acknowledged quality warning')
        seen = set()
        for defect in self.defects:
            if defect.id in seen or defect.evidenceId not in ids:
                raise ValueError('Each defect must have a unique ID and a valid evidence image')
            seen.add(defect.id)
            if defect.source == 'manual':
                if not defect.isManual or not defect.localized or defect.confidence != 0 or defect.original is not None or not (defect.inspectorNote or '').strip():
                    raise ValueError('Manual annotation must have a real bounding box and reason')
            elif defect.source in ('trained_model', 'template_rule'):
                if defect.original is None:
                    raise ValueError('Preserve the original AI or rule prediction')
                original = defect.original
                if original.get('category') not in MODEL_CLASSES['surface'] | MODEL_CLASSES['anomalies']:
                    raise ValueError('Invalid original class')
                if original.get('bbox') is not None:
                    Region.model_validate(original['bbox'])
                confidence = original.get('confidence')
                if confidence is not None and (not isinstance(confidence, (float, int)) or not 0 <= confidence <= 1):
                    raise ValueError('Invalid original confidence')
                if defect.source == 'trained_model' and (original.get('bbox') is None or confidence is None):
                    raise ValueError('Model predictions need original confidence and box')
            else:
                raise ValueError('Evidence defects require provenance')
        return self

    checklistResults: list[dict] = Field(min_length=1, max_length=50)

    @field_validator('checklistResults')
    @classmethod
    def signed_checklist(cls, items):
        ids = set()
        for item in items:
            if not all(isinstance(item.get(key), str) and item[key] for key in ('id', 'code', 'title')) or item['id'] in ids:
                raise ValueError('Checklist results require unique IDs, codes and titles')
            if item.get('required', True) and item.get('passed') is not True:
                raise ValueError('Complete all mandatory checklist items')
            ids.add(item['id'])
        return items

    @field_validator('imageUri', 'signatureDataUri')
    @classmethod
    def embedded_image(cls, value):
        if not value.startswith(('data:image/jpeg;', 'data:image/png;', 'data:image/svg+xml;', 'data:image/webp;')):
            raise ValueError('Embed the inspection image/signature as a data URI')
        return value


class WorkflowUpdate(Input):
    revision: int = Field(ge=1)
    ncrStatus: Literal['open', 'in_progress', 'resolved', 'verified'] | None = None
    note: str = Field(default='', max_length=3000)
    capaReport: dict | None = None


class WorkspaceConnection:
    """Keep bound query parameters separate from SQL text."""
    def __init__(self, connection):
        self.connection = connection

    def execute(self, sql, parameters=()):
        return self.connection.execute(sql.replace('?', '%s'), parameters)


class WorkspaceStore:
    def __init__(self, database_url, data_dir):
        if not database_url or not database_url.startswith(('postgresql://', 'postgres://')):
            raise RuntimeError('Set DATABASE_URL to the shared PostgreSQL database. See .env.example and compose.yaml')
        directory = Path(data_dir)
        directory.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.attempts = {}
        self.setup_path = directory / 'workspace.setup-key'
        configured = os.getenv('INSPECTAI_SETUP_KEY')
        if configured:
            self.setup_key = configured
        else:
            try:
                fd = os.open(self.setup_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            except FileExistsError:
                self.setup_key = self.setup_path.read_text().strip()
            else:
                self.setup_key = secrets.token_urlsafe(32)
                with os.fdopen(fd, 'w') as handle:
                    handle.write(self.setup_key)
        self.pool = ConnectionPool(database_url, min_size=1, max_size=8, timeout=15,
                                   kwargs={'row_factory': dict_row}, open=True)
        self.pool.wait(timeout=20)
        try:
            from .migration_runner import migrate, check_schema
        except ImportError:
            from migration_runner import migrate, check_schema
        if os.getenv('INSPECTAI_AUTO_MIGRATE','1')=='1':migrate(self.pool)
        else:check_schema(self.pool)

    @contextmanager
    def tx(self):
        # Serializable transactions protect revisions, setup and review transitions across workers.
        try:
            with self.pool.connection() as connection:
                with connection.transaction():
                    connection.execute('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE')
                    yield WorkspaceConnection(connection)
        except (errors.SerializationFailure, errors.DeadlockDetected):
            fail(409, 'A concurrent update occurred. Refresh and retry')
        except (errors.UniqueViolation, errors.ForeignKeyViolation):
            fail(409, 'This item already exists or is referenced by another record')

    @staticmethod
    def public_user(row):
        return {**{k: (bool(row[k]) if k == 'active' else row[k]) for k in ('id', 'email', 'name', 'role', 'active', 'revision')}, 'plantIds': list(row.get('plant_ids', []))}

    @staticmethod
    def password_hash(password):
        salt = secrets.token_bytes(16)
        digest = hashlib.scrypt(password.encode(), salt=salt, n=16384, r=8, p=1, dklen=32)
        return base64.b64encode(salt + digest).decode()

    @staticmethod
    def password_ok(password, encoded):
        try:
            raw = base64.b64decode(encoded)
            actual = hashlib.scrypt(password.encode(), salt=raw[:16], n=16384, r=8, p=1, dklen=32)
            return hmac.compare_digest(raw[16:], actual)
        except (ValueError, TypeError):
            return False

    def user(self, request):
        token = request.headers.get('authorization', '')
        if not token.startswith('Bearer ') or len(token) > 200:
            fail(401, 'Please sign in')
        digest = hashlib.sha256(token[7:].encode()).hexdigest()
        with self.tx() as db:
            row = db.execute('SELECT u.* FROM users u JOIN sessions s ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>? AND u.active=1', (digest, time.time())).fetchone()
            if not row:
                fail(401, 'Session expired or revoked. Please sign in again')
            db.execute("UPDATE sessions SET last_seen_at=now() WHERE token_hash=? AND last_seen_at < now()-interval '5 minutes'", (digest,))
            return self.public_user(row)

    @staticmethod
    def manager(user):
        if user['role'] not in MANAGERS:
            fail(403, 'A QA lead or plant manager is required')

    @staticmethod
    def admin(user):
        if user['role'] != 'plant_manager':
            fail(403, 'Only a plant manager can manage accounts')

    def session(self, db, row, request=None):
        token = secrets.token_urlsafe(40)
        db.execute('DELETE FROM sessions WHERE expires<=?', (time.time(),))
        db.execute('INSERT INTO sessions(token_hash,user_id,expires,id,device) VALUES (?,?,?,?,?)', (hashlib.sha256(token.encode()).hexdigest(), row['id'], time.time() + 12 * 3600, uid('session'), request.headers.get('user-agent', 'Unknown device')[:200] if request else 'Unknown device'))
        return {'ok': True, 'token': token, 'user': self.public_user(row), 'expiresIn': 43200}

    def audit(self, db, actor, action, target, summary):
        entry = {'id': uid('audit'), 'timestamp': now(), 'actorId': actor['id'], 'actorName': actor['name'],
                 'actorRole': actor['role'], 'action': action, 'targetType': 'system', 'targetId': target,
                 'targetCode': target, 'summary': summary}
        plant = db.execute('SELECT plant_id FROM tasks WHERE id=? UNION ALL SELECT plant_id FROM assets WHERE id=? UNION ALL SELECT plant_id FROM inspections WHERE id=? UNION ALL SELECT plant_id FROM checklist_templates WHERE id=? UNION ALL SELECT plant_id FROM inspection_schedules WHERE id=? UNION ALL SELECT id AS plant_id FROM sites WHERE id=? LIMIT 1', (target,target,target,target,target,target)).fetchone()
        plant_id = plant['plant_id'] if plant else None
        entry['plantId'] = plant_id
        try:
            from .observability import request_id
        except ImportError:
            from observability import request_id
        entry['requestId'] = request_id.get()
        db.execute('INSERT INTO audit(id,actor_id,data,plant_id) VALUES (?,?,?,?)', (entry['id'], actor['id'], json.dumps(entry),plant_id))

    def notify(self, db, user_id, title, message, task_id=None, dedupe=None, work_order_id=None):
        entry = {'id': uid('notice'), 'title': title, 'message': message, 'taskId': task_id, 'workOrderId': work_order_id, 'createdAt': now()}
        db.execute('INSERT INTO notifications(id,user_id,dedupe,data,read_at) VALUES (?,?,?,?,NULL) ON CONFLICT (dedupe) DO NOTHING', (entry['id'], user_id, dedupe, json.dumps(entry)))

    def task(self, db, task_id, user):
        row = db.execute('SELECT * FROM tasks WHERE id=?', (task_id,)).fetchone()
        if not row or (user['role'] == 'qc_inspector' and row['assignee_id'] != user['id']):
            fail(404, 'Task not found')
        require_plant(user, row['plant_id'])
        return {**document(row['data']), 'id': row['id'], 'status': row['status'], 'revision': row['revision'], 'priority': row['priority']}

    def records(self, user, limit=500, after=0, summaries=False):
        clause, params = scope_sql(user)
        own = ' AND owner_id=?' if user['role'] == 'qc_inspector' else ''
        with self.tx() as db:
            rows = db.execute('SELECT data,revision,seq FROM inspections WHERE ' + clause + own + ' AND seq>? ORDER BY seq LIMIT ?',
                              params + ((user['id'],) if own else ()) + (after,limit)).fetchall()
            records = []
            for row in rows:
                data = {**document(row['data']), 'serverRevision': row['revision'], 'serverSeq': row['seq']}
                if summaries:
                    data['imageUri'] = ''
                    data['signatureDataUri'] = ''
                    if data.get('evidence'):
                        data['evidence'] = [{**item, 'imageUri': ''} for item in data['evidence']]
                    data['evidenceOmitted'] = True
                records.append(data)
            return records

    def record(self, user, record_id):
        with self.tx() as db:
            row = db.execute('SELECT * FROM inspections WHERE id=?', (record_id,)).fetchone()
            if not row or (user['role']=='qc_inspector' and row['owner_id'] != user['id']):
                fail(404,'Inspection not found')
            require_plant(user,row['plant_id'])
            return {**document(row['data']),'serverRevision':row['revision'],'serverSeq':row['seq']}

    def site(self, db, site_id, user, active=True):
        require_plant(user, site_id)
        row = db.execute('SELECT * FROM sites WHERE id=?', (site_id,)).fetchone()
        if not row or (active and not row['active']):
            fail(422,'Choose an active registered site')
        return document(row['data'])

    def user_sites(self, db, supplied):
        if supplied is None: fail(422,'Choose at least one authorized site for this account')
        ids = list(dict.fromkeys(supplied))
        if not ids or len(db.execute('SELECT id FROM sites WHERE active AND id=ANY(?)', (ids,)).fetchall()) != len(ids):
            fail(422,'Choose valid active sites for the account')
        return ids

    def sync(self, user, records):
        if len(records) > 50:
            fail(422, 'At most 50 inspections per sync')
        acknowledgements = []
        with self.tx() as db:
            for raw in records:
                if not isinstance(raw, dict) or not isinstance(raw.get('id'), str) or not 1 <= len(raw['id']) <= 100:
                    fail(422, 'Inspection ID required')
                try:
                    SignedInspection.model_validate(raw)
                except ValidationError:
                    fail(422, 'Inspection fields are invalid. Include an image, signature, completed checklist and finite model metrics')
                record = dict(raw)
                asset = db.execute('SELECT * FROM assets WHERE id=?', (record.get('assetId'),)).fetchone()
                if not asset or not document(asset['data']).get('active', True):
                    fail(422, 'Choose an active registered asset')
                require_plant(user, asset['plant_id'])
                asset_data = document(asset['data'])
                site = self.site(db, asset['plant_id'], user)
                if not record.get('signatureDataUri') or not record.get('imageUri') or not isinstance(record.get('defects'), list):
                    fail(422, 'Image, QC review and signature are required')
                if len(str(record['imageUri'])) > 10_000_000 or len(str(record['signatureDataUri'])) > 1_000_000:
                    fail(422, 'Inspection image or signature too large')
                if any(not isinstance(d, dict) or d.get('reviewState') not in ('confirmed', 'rejected') for d in record['defects']):
                    fail(422, 'Review every finding before synchronization')
                task_id = record.get('taskId')
                previous = db.execute('SELECT * FROM inspections WHERE id=?', (record['id'],)).fetchone()
                if previous and previous['owner_id'] != user['id']:
                    fail(403, 'Cannot replace another inspector\'s signed record')
                # The server supplies ownership, identity and asset metadata.
                for key in ('serverRevision', 'serverSeq', 'evidenceOmitted', 'synced', 'syncedAt', 'ownerId', 'approvalStatus'):
                    record.pop(key, None)
                record.update(ownerId=user['id'], inspectorName=user['name'], signedByRole=user['role'],
                              assetName=asset_data['name'], assetCode=asset['code'], plantId=asset_data['plantId'],
                              plantName=site['name'], lineName=asset_data['lineName'])
                confirmed = [d for d in record['defects'] if d['reviewState'] == 'confirmed']
                record['status'] = 'fail' if confirmed else 'pass'
                record['disposition'] = 'rework_required' if confirmed else 'approve_lot'
                if record.get('evidenceVersion') == 2:
                    if confirmed:
                        record['ncrStatus'] = 'open'
                    else:
                        record.pop('ncrStatus', None)
                digest = hashlib.sha256(json.dumps(record, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
                if previous:
                    if previous['payload_hash'] != digest:
                        fail(409, 'Signed records are immutable. Create a new inspection for rework')
                    acknowledgements.append(record['id'])
                    continue
                task = self.task(db, task_id, user) if task_id else None
                if task:
                    if task['assigneeId'] != user['id'] or task['assetId'] != record['assetId'] or task['mode'] != record.get('inspectionMode'):
                        fail(403, 'Inspection must match the assigned inspector, asset and mode')
                    if task['status'] not in ('assigned', 'in_progress', 'changes_requested'):
                        fail(409, 'Task is no longer accepting a submission')
                    if record.get('taskRevision') != task['revision']:
                        fail(409, 'Task changed. Refresh it before submitting')
                    if task['mode'] == 'assembly' and record.get('assemblyTemplate') != task.get('assemblyTemplate'):
                        fail(422, 'Use the assembly reference assigned by the manager')
                    results = record.get('checklistResults', [])
                    for required in task['checklistItems']:
                        if required.get('required', True) and not any(r.get('id') == required['id'] and r.get('passed') is True for r in results if isinstance(r, dict)):
                            fail(422, 'Complete the assigned checklist before submission')
                    task.update(inspectionId=record['id'], submittedAt=now(), reviewNote='')
                    db.execute('UPDATE tasks SET status=?,data=?,revision=revision+1 WHERE id=?', ('submitted', json.dumps(task), task_id))
                    for manager in db.execute('SELECT * FROM users WHERE active=1 AND role IN (?,?)', tuple(MANAGERS)).fetchall():
                        if not can_access(self.public_user(manager), asset['plant_id']): continue
                        self.notify(db, manager['id'], 'Inspection awaiting review', task['title'], task_id)
                if task:
                    record.update(checklistId=task['checklistId'],checklistName=task['checklistName'],checklistVersion=task.get('checklistVersion'))
                stamp = now()
                normalized = {**record, 'synced': True, 'syncedAt': stamp, 'approvalStatus': 'pending' if task else 'unassigned'}
                db.execute('INSERT INTO inspections(id,owner_id,task_id,data,payload_hash,revision,plant_id) VALUES (?,?,?,?,?,1,?)', (record['id'], user['id'], task_id, json.dumps(normalized), digest,asset['plant_id']))
                if record.get('evidenceVersion') == 2 and any(d['severity'] == 'critical' for d in confirmed):
                    for manager in db.execute('SELECT * FROM users WHERE active=1 AND role IN (?,?)', tuple(MANAGERS)):
                        if can_access(self.public_user(manager), asset['plant_id']):
                            self.notify(db, manager['id'], 'Critical visual finding', record['code'], task_id, f"critical:{record['id']}:{manager['id']}")
                self.audit(db, user, 'inspection_created', record['id'], 'Signed inspection synchronized' + (f' for {task_id}' if task else ''))
                acknowledgements.append(record['id'])
        return {'ok': True, 'syncedIds': acknowledgements, 'serverTimestamp': now()}


def store(request):
    return request.app.state.workspace


def actor(request):
    return request.state.user


@router.get('/auth/status')
def auth_status(request: Request):
    with store(request).tx() as db:
        initialized = bool(db.execute('SELECT 1 FROM users LIMIT 1').fetchone())
    return {'ok': True, 'initialized': initialized, 'service': 'inspectai-workspace'}


@router.post('/auth/setup', status_code=201)
def setup(body: Bootstrap, request: Request):
    ws = store(request)
    if not hmac.compare_digest(body.setupKey, ws.setup_key):
        fail(403, 'Invalid setup key. Obtain the key from the backend administrator')
    with ws.tx() as db:
        if db.execute('SELECT 1 FROM users LIMIT 1').fetchone():
            fail(409, 'Workspace is already initialized')
        user_id = uid('user')
        db.execute('INSERT INTO users(id,email,name,role,active,password,revision,created_at) VALUES (?,?,?,?,?,?,1,?)', (user_id, body.email, body.name, 'plant_manager', 1, ws.password_hash(body.password), now()))
        user = db.execute('SELECT * FROM users WHERE id=?', (user_id,)).fetchone()
        ws.audit(db, ws.public_user(user), 'workspace_initialized', user_id, 'Initial manager created')
        return ws.session(db, user, request)


@router.post('/auth/login')
def login(body: Credentials, request: Request):
    ws=store(request)
    key=hashlib.sha256(((request.client.host if request.client else 'local')+':'+body.email).encode()).hexdigest()
    result=None
    blocked=False
    with ws.tx() as db:
        db.execute('SELECT pg_advisory_xact_lock(hashtext(?))',(key,))
        entry=db.execute('SELECT * FROM login_attempts WHERE key=?',(key,)).fetchone()
        stamp=time.time()
        if entry and entry['failures']>=5 and stamp<entry['blocked_until']:
            blocked=True
        else:
            user=db.execute('SELECT * FROM users WHERE email=?',(body.email,)).fetchone()
            encoded=user['password'] if user else base64.b64encode(bytes(48)).decode()
            if ws.password_ok(body.password,encoded) and user and user['active']:
                db.execute('DELETE FROM login_attempts WHERE key=?',(key,))
                result=ws.session(db,user,request)
            else:
                count=(entry['failures'] if entry and stamp<entry['blocked_until'] else 0)+1
                db.execute('INSERT INTO login_attempts(key,failures,blocked_until,updated_at) VALUES (?,?,?,?) ON CONFLICT (key) DO UPDATE SET failures=EXCLUDED.failures,blocked_until=EXCLUDED.blocked_until,updated_at=EXCLUDED.updated_at',(key,count,stamp+900,stamp))
    if blocked:fail(429,'Too many attempts. Try again in 15 minutes')
    if result is None:fail(401,'Incorrect email or password')
    return result


@router.get('/auth/me')
def me(request: Request):
    return {'ok': True, 'user': actor(request)}


@router.post('/auth/logout')
def logout(request: Request):
    token = request.headers['authorization'][7:]
    with store(request).tx() as db:
        db.execute('DELETE FROM sessions WHERE token_hash=?', (hashlib.sha256(token.encode()).hexdigest(),))
    return {'ok': True}


@router.post('/auth/password')
def password_change(body: PasswordChange, request: Request):
    ws, user = store(request), actor(request)
    with ws.tx() as db:
        row = db.execute('SELECT * FROM users WHERE id=?', (user['id'],)).fetchone()
        if not ws.password_ok(body.currentPassword, row['password']):
            fail(403, 'Current password is incorrect')
        db.execute('UPDATE users SET password=?,revision=revision+1 WHERE id=?', (ws.password_hash(body.newPassword), user['id']))
        db.execute('DELETE FROM sessions WHERE user_id=?', (user['id'],))
        ws.audit(db, user, 'password_changed', user['id'], 'Password changed; sessions revoked')
    return {'ok': True}


@router.get('/workspace')
def snapshot(request: Request):
    try:
        from .enterprise import build_snapshot
    except ImportError:
        from enterprise import build_snapshot
    return build_snapshot(request)


@router.post('/users', status_code=201)
def create_user(body: UserCreate, request: Request):
    ws, user = store(request), actor(request)
    ws.admin(user)
    with ws.tx() as db:
        if db.execute('SELECT 1 FROM users WHERE email=?', (body.email,)).fetchone():
            fail(409, 'Email is already registered')
        user_id = uid('user')
        sites = ws.user_sites(db, body.plantIds)
        db.execute('INSERT INTO users(id,email,name,role,active,password,revision,created_at,plant_ids) VALUES (?,?,?,?,?,?,1,?,?)', (user_id, body.email, body.name, body.role, 1, ws.password_hash(body.password), now(),sites))
        ws.audit(db, user, 'user_created', user_id, f'Created {body.role} account')
        created = ws.public_user(db.execute('SELECT * FROM users WHERE id=?', (user_id,)).fetchone())
    return {'ok': True, 'user': created}


@router.patch('/users/{user_id}')
def update_user(user_id: str, body: UserUpdate, request: Request):
    ws, user = store(request), actor(request)
    ws.admin(user)
    with ws.tx() as db:
        row = db.execute('SELECT * FROM users WHERE id=?', (user_id,)).fetchone()
        if not row:
            fail(404, 'User not found')
        if row['revision'] != body.revision:
            fail(409, 'Account changed. Refresh before saving')
        if row['role'] == 'plant_manager' and row['active'] and (not body.active or body.role != 'plant_manager'):
            if db.execute("SELECT COUNT(*) AS count FROM users WHERE role='plant_manager' AND active=1").fetchone()['count'] <= 1:
                fail(409, 'At least one active plant manager is required')
        if not body.active and db.execute("SELECT 1 FROM tasks WHERE assignee_id=? AND status IN ('assigned','in_progress','changes_requested')", (user_id,)).fetchone():
            fail(409, 'Cancel active assignments before disabling this account')
        sites = ws.user_sites(db, body.plantIds if body.plantIds is not None else row['plant_ids'])
        pending = db.execute("SELECT plant_id FROM tasks WHERE assignee_id=? AND status IN ('assigned','in_progress','changes_requested')",(user_id,)).fetchall()
        if body.role != 'plant_manager' and any(r['plant_id'] not in sites for r in pending): fail(409,'Close active assignments before removing their site access')
        db.execute('UPDATE users SET name=?,role=?,active=?,password=?,plant_ids=?,revision=revision+1 WHERE id=?', (body.name, body.role, int(body.active), ws.password_hash(body.password) if body.password else row['password'], sites,user_id))
        db.execute('DELETE FROM sessions WHERE user_id=?', (user_id,))
        ws.audit(db, user, 'user_updated', user_id, 'Updated account; existing sessions revoked')
        updated = ws.public_user(db.execute('SELECT * FROM users WHERE id=?', (user_id,)).fetchone())
    return {'ok': True, 'user': updated}


@router.post('/assets', status_code=201)
def create_asset(body: AssetInput, request: Request):
    ws, user = store(request), actor(request)
    ws.manager(user)
    if body.revision is not None:
        fail(422, 'A new asset has no revision')
    asset_id = uid('asset')
    data = {**body.model_dump(exclude={'revision'}), 'id': asset_id, 'code': body.code.upper(), 'healthScore': 100,
            'status': 'healthy', 'lastInspectedAt': '', 'nextMaintenanceAt': '', 'totalInspections': 0, 'openDefects': 0}
    with ws.tx() as db:
        ws.site(db, body.plantId, user)
        if db.execute('SELECT 1 FROM assets WHERE code=?', (data['code'],)).fetchone():
            fail(409, 'Asset code already exists')
        db.execute('INSERT INTO assets(id,code,data,revision,plant_id) VALUES (?,?,?,1,?)', (asset_id, data['code'], json.dumps(data),body.plantId))
        ws.audit(db, user, 'asset_created', asset_id, data['name'])
    return {'ok': True, 'asset': {**data, 'revision': 1}}


@router.put('/assets/{asset_id}')
def update_asset(asset_id: str, body: AssetInput, request: Request):
    ws, user = store(request), actor(request)
    ws.manager(user)
    with ws.tx() as db:
        row = db.execute('SELECT * FROM assets WHERE id=?', (asset_id,)).fetchone()
        if not row:
            fail(404, 'Asset not found')
        require_plant(user,row['plant_id'])
        ws.site(db,body.plantId,user)
        if body.plantId != row['plant_id'] and db.execute("SELECT 1 FROM tasks WHERE asset_id=? UNION ALL SELECT 1 FROM inspections WHERE data->>'assetId'=?",(asset_id,asset_id)).fetchone(): fail(409,'An asset with history cannot move to a different site')
        if body.revision != row['revision']:
            fail(409, 'Asset changed. Refresh before saving')
        if not body.active and db.execute("SELECT 1 FROM tasks WHERE asset_id=? AND status NOT IN ('approved','cancelled')", (asset_id,)).fetchone():
            fail(409, 'Close or cancel active tasks before retiring this asset')
        code = body.code.upper()
        if db.execute('SELECT 1 FROM assets WHERE code=? AND id<>?', (code, asset_id)).fetchone():
            fail(409, 'Asset code already exists')
        data = {**document(row['data']), **body.model_dump(exclude={'revision'}), 'code': code}
        db.execute('UPDATE assets SET code=?,data=?,plant_id=?,revision=revision+1 WHERE id=?', (code, json.dumps(data), body.plantId,asset_id))
        ws.audit(db, user, 'asset_updated', asset_id, 'Updated equipment registration')
    return {'ok': True, 'asset': {**data, 'id': asset_id, 'revision': row['revision'] + 1}}


@router.delete('/assets/{asset_id}')
def delete_asset(asset_id: str, request: Request, revision: int):
    ws, user = store(request), actor(request)
    ws.admin(user)
    with ws.tx() as db:
        row = db.execute('SELECT * FROM assets WHERE id=?', (asset_id,)).fetchone()
        if not row:
            fail(404, 'Asset not found')
        require_plant(user,row['plant_id'])
        if revision != row['revision']:
            fail(409, 'Asset changed. Refresh before deleting')
        if db.execute('SELECT 1 FROM tasks WHERE asset_id=?', (asset_id,)).fetchone() or any(document(r['data']).get('assetId') == asset_id for r in db.execute('SELECT data FROM inspections')):
            fail(409, 'Asset has history. Retire it instead of deleting')
        db.execute('DELETE FROM assets WHERE id=?', (asset_id,))
        ws.audit(db, user, 'asset_deleted', asset_id, 'Deleted unused registration')
    return {'ok': True}


@router.post('/tasks', status_code=201)
def create_task(body: TaskInput, request: Request):
    ws,user=store(request),actor(request)
    ws.manager(user)
    if body.dueAt <= datetime.now(timezone.utc): fail(422,'Choose a future deadline')
    try:
        from .enterprise import normalized_task,insert_task
    except ImportError:
        from enterprise import normalized_task,insert_task
    with ws.tx() as db:
        data=normalized_task(db,ws,user,body)
        task=insert_task(db,ws,user,data)
    return {'ok':True,'task':task}


@router.get('/tasks/{task_id}')
def get_task(task_id: str, request: Request):
    ws, user = store(request), actor(request)
    with ws.tx() as db:
        return {'ok': True, 'task': ws.task(db, task_id, user)}


@router.post('/tasks/{task_id}/actions')
def task_action(task_id: str, body: TaskAction, request: Request):
    ws, user = store(request), actor(request)
    with ws.tx() as db:
        task = ws.task(db, task_id, user)
        if body.revision != task['revision']:
            fail(409, 'Task changed. Refresh before continuing')
        if body.action == 'start':
            if task['assigneeId'] != user['id']:
                fail(403, 'Only the assigned inspector can start this task')
            if task['status'] not in ('assigned', 'changes_requested'):
                fail(409, 'Task cannot be started in its current state')
            status = 'in_progress'
        else:
            ws.manager(user)
            if body.action == 'cancel':
                if task['status'] in ('approved', 'cancelled'):
                    fail(409, 'Task is already closed')
                if not body.note:
                    fail(422, 'Enter a reason for cancellation')
                status = 'cancelled'
            else:
                if task['status'] != 'submitted':
                    fail(409, 'Only submitted tasks can be reviewed')
                if task['assigneeId'] == user['id']:
                    fail(403, 'Another manager must review your own inspection')
                if body.action == 'request_changes' and not body.note:
                    fail(422, 'Explain what needs to be inspected again')
                status = 'approved' if body.action == 'approve' else 'changes_requested'
                record_row = db.execute('SELECT data FROM inspections WHERE id=?', (task['inspectionId'],)).fetchone()
                record = document(record_row['data'])
                record.update(approvalStatus=status, reviewedBy=user['name'], reviewedAt=now(), reviewNote=body.note)
                db.execute('UPDATE inspections SET data=?,revision=revision+1 WHERE id=?', (json.dumps(record), task['inspectionId']))
            task.update(reviewNote=body.note, reviewedBy=user['name'], reviewedAt=now())
            ws.notify(db, task['assigneeId'], 'Inspection task updated', f"{task['title']}: {status}. {body.note}", task_id)
        db.execute('UPDATE tasks SET status=?,data=?,revision=revision+1 WHERE id=?', (status, json.dumps(task), task_id))
        if status == 'cancelled':
            linked_orders = db.execute(
                "SELECT * FROM work_orders WHERE status='reinspection' AND data->>'retestTaskId'=?",
                (task_id,),
            ).fetchall()
            for wo in linked_orders:
                wo_data = document(wo['data'])
                wo_data.setdefault('retestHistory', [])
                if task_id not in wo_data['retestHistory']:
                    wo_data['retestHistory'].append(task_id)
                wo_data['retestTaskId'] = None
                wo_data.setdefault('events', []).append({
                    'id': uid('event'), 'time': now(), 'actor': user['name'],
                    'action': 'retest_cancelled', 'note': body.note,
                })
                wo_data.pop('status', None)
                wo_data.pop('revision', None)
                db.execute(
                    'UPDATE work_orders SET status=?,data=?,revision=revision+1 WHERE id=?',
                    ('awaiting_reinspection', json.dumps(wo_data), wo['id']),
                )
                ws.audit(db, user, 'work_order_retest_cancelled', wo['inspection_id'], f"{wo['id']}: {task_id} cancelled - {body.note}")
        ws.audit(db, user, 'task_' + body.action, task_id, body.note or status)
        updated = ws.task(db, task_id, user)
    return {'ok': True, 'task': updated}


@router.post('/notifications/read')
def read_notifications(request: Request):
    with store(request).tx() as db:
        db.execute('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', (now(), actor(request)['id']))
    return {'ok': True}


@router.patch('/inspections/{inspection_id}/workflow')
def update_workflow(inspection_id: str, body: WorkflowUpdate, request: Request):
    ws, user = store(request), actor(request)
    ws.manager(user)
    with ws.tx() as db:
        row = db.execute('SELECT * FROM inspections WHERE id=?', (inspection_id,)).fetchone()
        if not row:
            fail(404, 'Inspection not found')
        require_plant(user,row['plant_id'])
        if row['revision'] != body.revision:
            fail(409, 'Inspection changed. Refresh before updating')
        record = document(row['data'])
        if body.ncrStatus is not None:
            linked_order = db.execute('SELECT id FROM work_orders WHERE inspection_id=?', (inspection_id,)).fetchone()
            if linked_order and body.ncrStatus != record.get('ncrStatus'):
                fail(409, 'Use the linked work order to transition this NCR')
            transitions = {None: {'open'}, 'open': {'in_progress'}, 'in_progress': {'resolved', 'open'}, 'resolved': {'verified', 'in_progress'}, 'verified': {'open'}}
            current = record.get('ncrStatus')
            if body.ncrStatus != current and body.ncrStatus not in transitions.get(current, set()):
                fail(409, 'Follow the NCR workflow: open, in_progress, resolved, verified')
            record['ncrStatus'] = body.ncrStatus
            if body.note:
                record['summaryNote'] += f"\n[NCR {body.ncrStatus}] {body.note}"
        if body.capaReport is not None:
            record['capaReport'] = body.capaReport
        db.execute('UPDATE inspections SET data=?,revision=revision+1 WHERE id=?', (json.dumps(record), inspection_id))
        ws.audit(db, user, 'ncr_updated' if body.ncrStatus else 'capa_generated', inspection_id, body.note or 'Workflow metadata updated')
        ws.notify(db, row['owner_id'], 'Inspection follow-up updated', record['code'], row['task_id'])
    return {'ok': True, 'inspection': {**record, 'serverRevision': row['revision'] + 1}}
