"""Workspace integration checks against a separate, empty PostgreSQL test database.

Set INSPECTAI_TEST_DATABASE_URL explicitly. Never point it at the application DB.
"""
import copy
import os
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta, timezone

URL = os.getenv('INSPECTAI_TEST_DATABASE_URL')


@unittest.skipUnless(URL, 'Requires an isolated PostgreSQL INSPECTAI_TEST_DATABASE_URL')
class WorkspaceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from fastapi.testclient import TestClient
        cls.directory = tempfile.TemporaryDirectory(prefix='inspectai-workspace-test-')
        os.environ['DATABASE_URL'] = URL
        os.environ['INSPECTAI_DB_PATH'] = cls.directory.name + '/metrics.json'
        from backend.fastapi_yolo.main import app
        cls.app = app
        cls.client = TestClient(app)
        cls.password = 'test-password-only-2026'
        body = {'email': 'manager@example.test', 'name': 'Manager', 'password': cls.password, 'setupKey': app.state.workspace.setup_key}
        result = cls.client.post('/api/v1/auth/setup', json=body)
        assert result.status_code == 201, result.text
        cls.manager = {'Authorization': 'Bearer ' + result.json()['token']}
        cls.manager_user = result.json()['user']
        cls.inspectors = []
        for index in range(2):
            result = cls.client.post('/api/v1/users', headers=cls.manager, json={'email': f'qc{index}@example.test', 'name': f'Inspector {index}', 'password': cls.password, 'role': 'qc_inspector', 'plantIds': ['plant-hcm']})
            assert result.status_code == 201, result.text
            user = result.json()['user']
            signed_in = cls.client.post('/api/v1/auth/login', json={'email': user['email'], 'password': cls.password})
            cls.inspectors.append((user, {'Authorization': 'Bearer ' + signed_in.json()['token']}))

    @classmethod
    def tearDownClass(cls):
        cls.client.close()
        cls.app.state.workspace.pool.close()
        cls.directory.cleanup()

    def asset(self):
        body = {'code': 'TEST-' + uuid.uuid4().hex[:12], 'name': 'Test assembly', 'type': 'Fastener fixture', 'plantId': 'plant-hcm', 'lineName': 'Cell 01', 'serialNumber': 'SN-01', 'manufacturer': 'Test manufacturer', 'active': True, 'imageUri': ''}
        result = self.client.post('/api/v1/assets', headers=self.manager, json=body)
        self.assertEqual(result.status_code, 201, result.text)
        return result.json()['asset'], body

    def task(self, asset, assignee=None):
        assignee = assignee or self.inspectors[0][0]
        body = {'title': 'Check ' + uuid.uuid4().hex[:8], 'assetId': asset['id'], 'assigneeId': assignee['id'], 'mode': 'surface', 'dueAt': (datetime.now(timezone.utc) + timedelta(days=1)).isoformat(), 'checklistId': 'visual-review', 'checklistName': 'Visual inspection review', 'checklistItems': [{'id': 'image-clear', 'code': 'VIS-01', 'title': 'Image is clear', 'standard': 'Internal QC', 'required': True},{'id': 'findings-reviewed', 'code': 'VIS-02', 'title': 'Findings reviewed', 'standard': 'Internal QC', 'required': True}], 'instructions': 'Review independently'}
        result = self.client.post('/api/v1/tasks', headers=self.manager, json=body)
        self.assertEqual(result.status_code, 201, result.text)
        return result.json()['task']

    def record(self, asset, task=None):
        return {'id': 'record-' + uuid.uuid4().hex, 'code': 'INS-TEST-' + uuid.uuid4().hex[:8], 'assetId': asset['id'], 'assetName': asset['name'], 'assetCode': asset['code'], 'plantId': 'plant-hcm', 'plantName': 'Plant', 'lineName': 'Cell 01', 'checklistId': 'checklist-test', 'checklistName': 'Visual QC', 'inspectorName': 'Cannot impersonate manager', 'shift': 'morning', 'createdAt': datetime.now(timezone.utc).isoformat(), 'status': 'pass', 'disposition': 'approve_lot', 'imageUri': 'data:image/png;base64,aW1hZ2U=', 'signatureDataUri': 'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg"><path d="M1 1L2 2"/></svg>', 'aiModelVersion': 'test-model', 'aiProvider': 'custom_yolo', 'inferenceMs': 12, 'confidenceThreshold': .35, 'overallConfidence': 0, 'defects': [], 'checklistResults': [{'id': 'image-clear', 'code': 'VIS-01', 'title': 'Image is clear', 'standard': 'Internal QC', 'required': True, 'passed': True},{'id': 'findings-reviewed', 'code': 'VIS-02', 'title': 'Findings reviewed', 'standard': 'Internal QC', 'required': True, 'passed': True}], 'summaryNote': 'Reviewed', 'synced': False, 'inspectionMode': 'surface', **({'taskId': task['id'], 'taskRevision': task['revision']} if task else {})}

    def sync(self, record, headers=None):
        return self.client.post('/api/v1/inspections/sync', headers=headers or self.inspectors[0][1], json={'inspections': [record]})

    def test_product_multi_view_feedback_repair_and_pdf(self):
        import base64
        import io
        import zipfile
        from PIL import Image
        asset, _ = self.asset()
        qc_user, qc = self.inspectors[0]
        repair_user, repair = self.inspectors[1]
        task = self.task(asset, qc_user)
        record = self.record(asset, task)
        output = io.BytesIO()
        Image.new('RGB', (320, 240), '#909090').save(output, 'PNG')
        image = 'data:image/png;base64,' + base64.b64encode(output.getvalue()).decode()
        quality = self.client.post('/api/v1/trained/quality', headers=qc, json={'image_uri': image})
        self.assertEqual(quality.status_code, 200, quality.text)
        self.assertIn('possible_blur', quality.json()['warnings'])
        evidence = {'id':'front','angle':'Front','imageUri':image,'width':320,'height':240,
                    'modelVersion':'test-model','surfaceProfile':'steel','inferenceMs':12,'confidenceThreshold':.35,
                    'quality':quality.json(),'qualityNote':'Fixture quality acknowledged'}
        record.update(imageUri=image,evidenceVersion=2,evidence=[evidence,{**evidence,'id':'side','angle':'Side','sampleName':'heldout.png'}],
                      ncrStatus='open')
        box={'x':.1,'y':.2,'width':.3,'height':.4}
        defect={'id':'missed','label':'Scratch','category':'surface_scratch','severity':'major','confidence':0,
                'bbox':box,'localized':True,'evidenceId':'front','source':'manual','isManual':True,
                'inspectorNote':'Missed defect verified','isoCode':'VISUAL-QC','rootCause':'Unknown','recommendedAction':'Review','reviewState':'confirmed'}
        record['defects']=[defect,{**defect,'id':'rejected','source':'trained_model','isManual':False,'confidence':.5,'reviewState':'rejected',
                                  'original':{'category':'surface_scratch','bbox':box,'confidence':.5}}]
        invalid=copy.deepcopy(record)
        invalid['defects'][0]['evidenceId']='wrong'
        self.assertEqual(self.sync(invalid,qc).status_code,422)
        submitted=self.sync(record,qc)
        self.assertEqual(submitted.status_code,200,submitted.text)
        self.assertEqual(self.sync(record,qc).status_code,200)
        full=self.client.get('/api/v1/inspections/'+record['id'],headers=self.manager).json()['inspection']
        self.assertEqual(full['status'],'fail')
        self.assertEqual(len(full['evidence']),2)
        self.assertEqual(full['defects'][0]['source'],'manual')
        summaries=self.client.get('/api/v1/inspections?summaries=true',headers=self.manager).json()['inspections']
        self.assertEqual(next(r for r in summaries if r['id']==record['id'])['evidence'][0]['imageUri'],'')
        current=next(t for t in self.client.get('/api/v1/workspace',headers=self.manager).json()['tasks'] if t['id']==task['id'])
        approved=self.client.post('/api/v1/tasks/'+task['id']+'/actions',headers=self.manager,json={'action':'approve','revision':current['revision'],'note':'Reviewed'})
        self.assertEqual(approved.status_code,200,approved.text)
        feedback={'inspectionId':record['id'],'evidenceId':'front','verifiedTrainingSource':True}
        self.assertEqual(self.client.post('/api/v1/feedback/review',headers=self.manager,json={**feedback,'evidenceId':'side'}).status_code,422)
        self.assertEqual(self.client.post('/api/v1/feedback/review',headers=self.manager,json=feedback).status_code,200)
        bundle=self.client.get('/api/v1/feedback/export?mode=surface',headers=self.manager)
        self.assertEqual(bundle.status_code,200,bundle.text[:100])
        import json
        with zipfile.ZipFile(io.BytesIO(bundle.content)) as archive:
            manifest=json.loads(archive.read('manifest.json'))
            self.assertTrue(any(item['inspectionId']==record['id'] and item['boxes']==1 for item in manifest['images']))
        pdf=self.client.get('/api/v1/inspections/'+record['id']+'/report.pdf',headers=self.manager)
        self.assertEqual(pdf.status_code,200,pdf.text[:100])
        self.assertTrue(pdf.content.startswith(b'%PDF'))
        self.assertEqual(self.client.get('/api/v1/inspections/'+record['id']+'/report.pdf',headers=repair).status_code,404)
        created=self.client.post('/api/v1/work-orders',headers=self.manager,json={'inspectionId':record['id'],'assigneeId':repair_user['id'],
          'dueAt':(datetime.now(timezone.utc)+timedelta(days=2)).isoformat(),'instructions':'Repair the scratch'})
        self.assertEqual(created.status_code,201,created.text)
        order=created.json()['order']
        url='/api/v1/work-orders/'+order['id']+'/actions'
        self.assertEqual(self.client.post(url,headers=qc,json={'action':'start','revision':1}).status_code,404)
        event=self.client.post(url,headers=repair,json={'action':'start','revision':1})
        self.assertEqual(event.status_code,200,event.text)
        event=self.client.post(url,headers=repair,json={'action':'submit','revision':2,'note':'Repaired','repairImageUri':image})
        self.assertEqual(event.status_code,200,event.text)
        event=self.client.post(url,headers=self.manager,json={'action':'reinspect','revision':3,'inspectorId':qc_user['id']})
        self.assertEqual(event.status_code,200,event.text)
        retest_id=event.json()['order']['retestTaskId']
        self.assertEqual(self.client.post(url,headers=self.manager,json={'action':'close','revision':4,'note':'Premature'}).status_code,409)
        retest=next(t for t in self.client.get('/api/v1/workspace',headers=self.manager).json()['tasks'] if t['id']==retest_id)
        pass_record=self.record(asset,retest)
        self.assertEqual(self.sync(pass_record,qc).status_code,200)
        retest=next(t for t in self.client.get('/api/v1/workspace',headers=self.manager).json()['tasks'] if t['id']==retest_id)
        result=self.client.post('/api/v1/tasks/'+retest_id+'/actions',headers=self.manager,json={'action':'approve','revision':retest['revision']})
        self.assertEqual(result.status_code,200,result.text)
        result=self.client.post(url,headers=self.manager,json={'action':'close','revision':4,'note':'Verified repaired'})
        self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(result.json()['order']['status'],'closed')
        original=self.client.get('/api/v1/inspections/'+record['id'],headers=self.manager).json()['inspection']
        self.assertEqual(original['ncrStatus'],'verified')
        timeline=self.client.get('/api/v1/assets/'+asset['id']+'/timeline',headers=self.manager)
        self.assertEqual(timeline.status_code,200,timeline.text)
        self.assertTrue(any(event['title']=='close' for event in timeline.json()['events']))
        ranks=self.client.get('/api/v1/assets/risk-ranking',headers=self.manager)
        self.assertEqual(ranks.status_code,200,ranks.text)
        self.assertEqual(next(r for r in ranks.json()['assets'] if r['assetId']==asset['id'])['score'],0)
        with zipfile.ZipFile(io.BytesIO(bundle.content)) as archive:
            coco=json.loads(archive.read('annotations.json'))
            self.assertEqual(coco['annotations'][0]['bbox'],[32.0,48.0,96.0,96.0])

        metrics=self.client.get('/api/v1/analytics/ai?mode=surface&model=test-model',headers=self.manager)
        self.assertEqual(metrics.status_code,200,metrics.text)
        self.assertGreaterEqual(metrics.json()['totals']['manual'],1)
        self.assertGreaterEqual(metrics.json()['totals']['rejected'],1)

    def test_product_evidence_maximum_and_device_scope(self):
        import base64
        import io
        from PIL import Image
        asset, _=self.asset()
        qc=self.inspectors[0][1]
        image_buffer=io.BytesIO()
        Image.new('RGB',(320,240),'#999999').save(image_buffer,'JPEG')
        uri='data:image/jpeg;base64,'+base64.b64encode(image_buffer.getvalue()).decode()
        record=self.record(asset)
        evidence={'id':'view','angle':'Front','imageUri':uri,'width':320,'height':240,'modelVersion':'test-model',
                  'confidenceThreshold':.35,'inferenceMs':0,'surfaceProfile':'steel'}
        record.update(imageUri=uri,evidenceVersion=2,evidence=[{**evidence,'id':f'view-{i}','angle':f'Angle {i}'} for i in range(4)])
        invalid=copy.deepcopy(record)
        invalid['evidence'].append({**evidence,'id':'fifth'})
        self.assertEqual(self.sync(invalid,qc).status_code,422)
        self.assertEqual(self.sync(record,qc).status_code,200)
        retrieved=self.client.get('/api/v1/inspections/'+record['id'],headers=qc).json()['inspection']
        self.assertEqual(len(retrieved['evidence']),4)
        self.assertEqual(retrieved['status'],'pass')
        token='ExpoPushToken[test_device_token_not_real]'
        response=self.client.post('/api/v1/notifications/devices',headers=qc,json={'token':token})
        self.assertEqual(response.status_code,200,response.text)
        device_id=response.json()['id']
        other=self.inspectors[1][1]
        self.assertEqual(self.client.delete('/api/v1/notifications/devices/'+device_id,headers=other).status_code,200)
        with self.app.state.workspace.tx() as db:
            self.assertIsNotNone(db.execute('SELECT 1 FROM notification_devices WHERE id=?',(device_id,)).fetchone())
        self.assertEqual(self.client.delete('/api/v1/notifications/devices/'+device_id,headers=qc).status_code,200)
        with self.app.state.workspace.tx() as db:
            self.assertIsNone(db.execute('SELECT 1 FROM notification_devices WHERE id=?',(device_id,)).fetchone())

    def test_product_demo_setup_is_idempotent(self):
        body={'plantId':'plant-hcm','assigneeId':self.inspectors[0][0]['id']}
        path='/api/v1/demo/setup'
        first=self.client.post(path,headers=self.manager,json=body)
        self.assertEqual(first.status_code,200,first.text)
        second=self.client.post(path,headers=self.manager,json=body)
        self.assertEqual(second.status_code,200,second.text)
        self.assertEqual([t['id'] for t in first.json()['tasks']],[t['id'] for t in second.json()['tasks']])
        self.assertEqual(len(first.json()['tasks']),4)

    def test_unauthenticated_and_role_guards(self):
        for path in ['/api/v1/workspace', '/api/v1/inspections', '/api/v1/trained/models', '/api/v1/audit-logs']:
            self.assertEqual(self.client.get(path).status_code, 401, path)
        qc = self.inspectors[0][1]
        _, body = self.asset()
        self.assertEqual(self.client.post('/api/v1/assets', headers=qc, json=body).status_code, 403)
        self.assertEqual(self.client.post('/api/v1/users', headers=qc, json={'email': 'x@example.test', 'name': 'Other', 'password': self.password, 'role': 'plant_manager'}).status_code, 403)
        self.assertEqual(self.client.get('/api/v1/datasets/export', headers=qc).status_code, 403)
        self.assertEqual(self.client.get('/api/v1/auth/me', headers={'Authorization': 'Bearer invalid'}).status_code, 401)

    def test_task_review_rework_scope_and_idempotency(self):
        asset, _ = self.asset()
        task = self.task(asset)
        qc = self.inspectors[0][1]
        other = self.inspectors[1][1]
        start = self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=qc, json={'action': 'start', 'revision': task['revision']})
        self.assertEqual(start.status_code, 200, start.text)
        task = start.json()['task']
        record = self.record(asset, task)
        self.assertEqual(self.sync(record).status_code, 200)
        self.assertEqual(self.sync(record).status_code, 200)
        items = self.client.get('/api/v1/inspections', headers=qc).json()['inspections']
        stored = next(item for item in items if item['id'] == record['id'])
        self.assertEqual(stored['inspectorName'], self.inspectors[0][0]['name'])
        self.assertEqual(stored['ownerId'], self.inspectors[0][0]['id'])
        self.assertEqual(self.client.get(f"/api/v1/inspections/{record['id']}", headers=other).status_code, 404)
        self.assertEqual(self.sync(record, other).status_code, 403)
        changed = {**record, 'summaryNote': 'altered signed evidence'}
        self.assertEqual(self.sync(changed).status_code, 409)
        snapshot = self.client.get('/api/v1/workspace', headers=self.manager).json()
        task = next(t for t in snapshot['tasks'] if t['id'] == task['id'])
        denied = self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=qc, json={'action': 'approve', 'revision': task['revision']})
        self.assertEqual(denied.status_code, 403)
        reviewed = self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=self.manager, json={'action': 'request_changes', 'revision': task['revision'], 'note': 'Take a clearer picture'})
        self.assertEqual(reviewed.status_code, 200, reviewed.text)
        task = reviewed.json()['task']
        second = self.record(asset, task)
        self.assertEqual(self.sync(second).status_code, 200)
        task = next(t for t in self.client.get('/api/v1/workspace', headers=self.manager).json()['tasks'] if t['id'] == task['id'])
        approved = self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=self.manager, json={'action': 'approve', 'revision': task['revision'], 'note': 'Reviewed'})
        self.assertEqual(approved.status_code, 200, approved.text)
        self.assertEqual(approved.json()['task']['status'], 'approved')
        self.assertEqual(self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=self.manager, json={'action': 'approve', 'revision': task['revision']}).status_code, 409)
        qc_view = self.client.get('/api/v1/workspace', headers=qc).json()
        self.assertTrue(any(n['taskId'] == task['id'] for n in qc_view['notifications']))
        self.assertEqual(self.client.post('/api/v1/notifications/read', headers=qc).status_code, 200)
        self.assertTrue(all(n['readAt'] for n in self.client.get('/api/v1/workspace', headers=qc).json()['notifications']))
        self.assertTrue(all(t['assigneeId'] == self.inspectors[1][0]['id'] for t in self.client.get('/api/v1/workspace', headers=other).json()['tasks']))

    def test_missing_checklist_stale_task_and_signature_are_rejected(self):
        asset, _ = self.asset()
        task = self.task(asset)
        record = self.record(asset, task)
        record['checklistResults'][0]['passed'] = False
        self.assertEqual(self.sync(record).status_code, 422)
        record['checklistResults'][0]['passed'] = True
        record['taskRevision'] = 99
        self.assertEqual(self.sync(record).status_code, 409)
        record['taskRevision'] = task['revision']
        record['signatureDataUri'] = ''
        self.assertEqual(self.sync(record).status_code, 422)
        self.assertNotIn(record['id'], [r['id'] for r in self.client.get('/api/v1/inspections', headers=self.manager).json()['inspections']])

    def test_assets_revision_unique_delete_and_history(self):
        asset, body = self.asset()
        self.assertEqual(self.client.post('/api/v1/assets', headers=self.manager, json=body).status_code, 409)
        self.assertEqual(self.client.put(f"/api/v1/assets/{asset['id']}", headers=self.manager, json={**body, 'revision': 99}).status_code, 409)
        update = self.client.put(f"/api/v1/assets/{asset['id']}", headers=self.manager, json={**body, 'revision': 1, 'name': 'Updated asset'})
        self.assertEqual(update.status_code, 200, update.text)
        self.assertEqual(self.client.delete(f"/api/v1/assets/{asset['id']}?revision=2", headers=self.manager).status_code, 200)
        asset, body = self.asset()
        self.task(asset)
        self.assertEqual(self.client.delete(f"/api/v1/assets/{asset['id']}?revision=1", headers=self.manager).status_code, 409)
        self.assertEqual(self.client.put(f"/api/v1/assets/{asset['id']}", headers=self.manager, json={**body, 'revision': 1, 'active': False}).status_code, 409)

    def test_self_approval_and_last_manager_guard(self):
        asset, _ = self.asset()
        task = self.task(asset, self.manager_user)
        record = self.record(asset, task)
        self.assertEqual(self.sync(record, self.manager).status_code, 200)
        task = next(t for t in self.client.get('/api/v1/workspace', headers=self.manager).json()['tasks'] if t['id'] == task['id'])
        self.assertEqual(self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=self.manager, json={'action': 'approve', 'revision': task['revision']}).status_code, 403)
        body = {'name': 'Manager', 'role': 'qc_inspector', 'active': True, 'revision': self.manager_user['revision']}
        self.assertEqual(self.client.patch(f"/api/v1/users/{self.manager_user['id']}", headers=self.manager, json=body).status_code, 409)

    def test_sessions_logout_and_password_revocation(self):
        email = f'revoke-{uuid.uuid4().hex[:8]}@example.test'
        result = self.client.post('/api/v1/users', headers=self.manager, json={'email': email, 'name': 'Temporary', 'password': self.password, 'role': 'qc_inspector', 'plantIds': ['plant-hcm']})
        self.assertEqual(result.status_code, 201)
        first = self.client.post('/api/v1/auth/login', json={'email': email, 'password': self.password}).json()
        second = self.client.post('/api/v1/auth/login', json={'email': email, 'password': self.password}).json()
        first_h = {'Authorization': 'Bearer ' + first['token']}
        second_h = {'Authorization': 'Bearer ' + second['token']}
        self.assertEqual(self.client.post('/api/v1/auth/logout', headers=first_h).status_code, 200)
        self.assertEqual(self.client.get('/api/v1/auth/me', headers=first_h).status_code, 401)
        self.assertEqual(self.client.post('/api/v1/auth/password', headers=second_h, json={'currentPassword': self.password, 'newPassword': 'new-password-test-2026'}).status_code, 200)
        self.assertEqual(self.client.get('/api/v1/auth/me', headers=second_h).status_code, 401)
        self.assertEqual(self.client.post('/api/v1/auth/login', json={'email': email, 'password': self.password}).status_code, 401)
        self.assertEqual(self.client.post('/api/v1/auth/login', json={'email': email, 'password': 'new-password-test-2026'}).status_code, 200)

    def test_concurrent_review_is_applied_once(self):
        from concurrent.futures import ThreadPoolExecutor
        asset, _ = self.asset()
        task = self.task(asset)
        self.assertEqual(self.sync(self.record(asset, task)).status_code, 200)
        task = next(t for t in self.client.get('/api/v1/workspace', headers=self.manager).json()['tasks'] if t['id'] == task['id'])
        def review(action):
            return self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=self.manager, json={'action': action, 'revision': task['revision'], 'note': 'Concurrent review test'}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            statuses = list(pool.map(review, ['approve', 'request_changes']))
        self.assertEqual(sorted(statuses), [200, 409])

    def test_workflow_metadata_has_separate_role_and_revision_guards(self):
        asset, _ = self.asset()
        record = self.record(asset)
        self.assertEqual(self.sync(record).status_code, 200)
        route = f"/api/v1/inspections/{record['id']}/workflow"
        self.assertEqual(self.client.patch(route, headers=self.inspectors[0][1], json={'revision': 1, 'ncrStatus': 'open'}).status_code, 403)
        opened = self.client.patch(route, headers=self.manager, json={'revision': 1, 'ncrStatus': 'open', 'note': 'Follow-up'})
        self.assertEqual(opened.status_code, 200, opened.text)
        self.assertEqual(self.client.patch(route, headers=self.manager, json={'revision': 1, 'ncrStatus': 'in_progress'}).status_code, 409)
        self.assertEqual(self.client.patch(route, headers=self.manager, json={'revision': 2, 'ncrStatus': 'verified'}).status_code, 409)
        result = self.client.patch(route, headers=self.manager, json={'revision': 2, 'ncrStatus': 'in_progress'})
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()['inspection']['signatureDataUri'], record['signatureDataUri'])

    def test_enterprise_site_scope_blocks_read_write_and_assignment(self):
        from backend.fastapi_yolo.workspace import now
        email='lead-'+uuid.uuid4().hex[:8]+'@example.test'
        created=self.client.post('/api/v1/users',headers=self.manager,json={'name':'Scoped lead','email':email,'password':self.password,'role':'qa_lead','plantIds':['plant-hcm']})
        self.assertEqual(created.status_code,201,created.text)
        signed=self.client.post('/api/v1/auth/login',json={'email':email,'password':self.password}).json()
        lead={'Authorization':'Bearer '+signed['token']}
        asset,body=self.asset()
        other=self.client.post('/api/v1/assets',headers=self.manager,json={**body,'code':'BD-'+uuid.uuid4().hex[:8],'plantId':'plant-bd'}).json()['asset']
        qc_b_email='b-'+uuid.uuid4().hex[:8]+'@example.test'
        qc_b=self.client.post('/api/v1/users',headers=self.manager,json={'name':'Site B inspector','email':qc_b_email,'password':self.password,'role':'qc_inspector','plantIds':['plant-bd']}).json()['user']
        other_task=self.task(other,qc_b)
        visible=self.client.get('/api/v1/workspace',headers=lead).json()
        self.assertTrue(all(a['plantId']=='plant-hcm' for a in visible['assets']))
        self.assertNotIn(other_task['id'],[t['id'] for t in visible['tasks']])
        self.assertEqual(self.client.post(f"/api/v1/tasks/{other_task['id']}/actions",headers=lead,json={'action':'cancel','revision':1,'note':'Denied'}).status_code,404)
        self.assertEqual(self.client.post('/api/v1/assets',headers=lead,json={**body,'code':'DENIED-'+uuid.uuid4().hex[:8],'plantId':'plant-bd'}).status_code,404)
        invalid={**other_task,'assetId':asset['id'],'assigneeId':qc_b['id']}
        payload={key:invalid[key] for key in ['title','assetId','assigneeId','mode','dueAt','checklistId','checklistName','checklistItems']}
        self.assertEqual(self.client.post('/api/v1/tasks',headers=lead,json=payload).status_code,422)

    def test_versioned_checklist_history_and_task_snapshot(self):
        body={'code':'SOP-'+uuid.uuid4().hex[:8],'name':'Version one','plantId':'plant-hcm','standard':'Internal QC','category':'visual','description':'Test','items':[{'id':'one','code':'QC-1','title':'First criterion','standard':'QC','required':True}]}
        created=self.client.post('/api/v1/enterprise/checklists',headers=self.manager,json=body)
        self.assertEqual(created.status_code,201,created.text)
        template=created.json()['id']
        asset,_=self.asset()
        task_body={'title':'Versioned task','assetId':asset['id'],'assigneeId':self.inspectors[0][0]['id'],'mode':'surface','dueAt':(datetime.now(timezone.utc)+timedelta(days=1)).isoformat(),'checklistId':template,'checklistVersion':1,'checklistName':'Cannot overwrite server title','checklistItems':body['items']}
        task=self.client.post('/api/v1/tasks',headers=self.manager,json=task_body).json()['task']
        self.assertEqual(task['checklistName'],'Version one')
        revised=self.client.put('/api/v1/enterprise/checklists/'+template,headers=self.manager,json={**body,'name':'Version two','revision':1,'items':[{**body['items'][0],'title':'Revised criterion'}]})
        self.assertEqual(revised.status_code,200,revised.text)
        self.assertEqual(revised.json()['version'],2)
        self.assertEqual(self.client.post('/api/v1/tasks',headers=self.manager,json=task_body).status_code,409)
        kept=next(t for t in self.client.get('/api/v1/workspace',headers=self.manager).json()['tasks'] if t['id']==task['id'])
        self.assertEqual(kept['checklistItems'][0]['title'],'First criterion')
        versions=self.client.get('/api/v1/enterprise/checklists/'+template+'/versions',headers=self.manager).json()['versions']
        self.assertEqual([v['version'] for v in versions],[2,1])

    def test_scheduler_coalesces_missed_slots_and_is_idempotent(self):
        from backend.fastapi_yolo.enterprise import worker_tick
        asset,_=self.asset()
        body={'title':'Recurring sample','assetId':asset['id'],'assigneeId':self.inspectors[0][0]['id'],'mode':'surface','dueAt':(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat(),'checklistId':'visual-review','checklistName':'Visual','checklistItems':[{'id':'placeholder','title':'Server replaces this','required':True}],'intervalHours':24,'dueHours':8}
        result=self.client.post('/api/v1/enterprise/schedules',headers=self.manager,json=body)
        self.assertEqual(result.status_code,201,result.text)
        schedule=result.json()['id']
        stamp=datetime.now(timezone.utc)
        with self.app.state.workspace.tx() as db:
            db.execute('UPDATE inspection_schedules SET next_run_at=? WHERE id=?',(stamp-timedelta(hours=49),schedule))
        first=worker_tick(self.app.state.workspace,stamp)
        second=worker_tick(self.app.state.workspace,stamp)
        self.assertEqual(first['generated'],1)
        self.assertEqual(second['generated'],0)
        with self.app.state.workspace.tx() as db:
            runs=db.execute('SELECT * FROM schedule_runs WHERE schedule_id=?',(schedule,)).fetchall()
            self.assertEqual(len(runs),1)
            task=self.app.state.workspace.task(db,runs[0]['task_id'],self.manager_user)
            self.assertEqual(task['skippedIntervals'],2)
            self.assertEqual(task['checklistVersion'],1)
        current=next(s for s in self.client.get('/api/v1/workspace',headers=self.manager).json()['schedules'] if s['id']==schedule)
        self.assertEqual(self.client.patch('/api/v1/enterprise/schedules/'+schedule,headers=self.manager,json={'active':False,'revision':current['revision']}).status_code,200)

    def test_sessions_can_only_revoke_own_session(self):
        qc=self.inspectors[0][1]
        listed=self.client.get('/api/v1/enterprise/sessions',headers=qc)
        self.assertEqual(listed.status_code,200)
        self.assertTrue(any(s['current'] for s in listed.json()['sessions']))
        manager_session=self.client.get('/api/v1/enterprise/sessions',headers=self.manager).json()['sessions'][0]['id']
        self.assertEqual(self.client.delete('/api/v1/enterprise/sessions/'+manager_session,headers=qc).status_code,404)

    def test_login_rate_limit_persists_and_errors_include_request_id(self):
        email='missing-'+uuid.uuid4().hex[:8]+'@example.test'
        for _ in range(5):
            response=self.client.post('/api/v1/auth/login',json={'email':email,'password':'wrong-password-2026'},headers={'X-Request-ID':'enterprise-test-request'})
            self.assertEqual(response.status_code,401)
        blocked=self.client.post('/api/v1/auth/login',json={'email':email,'password':'wrong-password-2026'})
        self.assertEqual(blocked.status_code,429)
        self.assertTrue(blocked.json()['error']['requestId'])
        self.assertTrue(blocked.headers['x-request-id'])
        with self.app.state.workspace.tx() as db:
            self.assertTrue(db.execute('SELECT 1 FROM login_attempts WHERE failures>=5').fetchone())

    def test_history_append_only_and_paginated_summary_omits_evidence(self):
        import psycopg
        asset,_=self.asset()
        record=self.record(asset)
        self.assertEqual(self.sync(record).status_code,200)
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            with self.app.state.workspace.tx() as db:db.execute('UPDATE audit SET data=data')
        summaries=self.client.get('/api/v1/inspections?limit=1&summaries=true',headers=self.manager).json()
        self.assertEqual(len(summaries['inspections']),1)
        self.assertEqual(summaries['inspections'][0]['imageUri'],'')
        self.assertTrue(summaries['inspections'][0]['evidenceOmitted'])
        full=self.client.get('/api/v1/inspections/'+record['id'],headers=self.manager).json()['inspection']
        self.assertEqual(full['imageUri'],record['imageUri'])
        ready=self.client.get('/api/v1/ready')
        self.assertEqual(ready.status_code,200)
        self.assertEqual(ready.json()['schemaVersion'],4)
        self.assertEqual(self.client.get('/api/v1/enterprise/metrics',headers=self.inspectors[0][1]).status_code,403)
        self.assertIn('inspectai_http_requests_total',self.client.get('/api/v1/enterprise/metrics',headers=self.manager).text)

    def test_consistent_backup_restores_populated_database(self):
        import contextlib,io
        from backend.ops.backup import backup,verify
        asset,_=self.asset()
        self.assertEqual(self.sync(self.record(asset)).status_code,200)
        with tempfile.TemporaryDirectory(prefix='inspectai-backup-test-') as directory:
            archive=directory+'/inspection.dump'
            with contextlib.redirect_stdout(io.StringIO()):
                backup(URL,archive)
                verify(URL,archive)

    def test_limited_runtime_role_can_use_api_but_cannot_alter_schema(self):
        import psycopg,secrets
        from psycopg import sql
        from urllib.parse import urlsplit,urlunsplit,quote
        from unittest.mock import patch
        from backend.fastapi_yolo.workspace import WorkspaceStore
        role='inspectai_test_runtime_'+uuid.uuid4().hex[:8]
        password=secrets.token_urlsafe(24)
        parts=urlsplit(URL)
        with psycopg.connect(URL) as db:
            db.execute(sql.SQL('CREATE ROLE {} LOGIN PASSWORD {} NOSUPERUSER NOCREATEDB NOCREATEROLE').format(sql.Identifier(role),sql.Literal(password)))
            db.execute(sql.SQL('GRANT USAGE ON SCHEMA public TO {}').format(sql.Identifier(role)))
            db.execute(sql.SQL('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO {}').format(sql.Identifier(role)))
            db.execute(sql.SQL('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO {}').format(sql.Identifier(role)))
            db.execute(sql.SQL('REVOKE UPDATE,DELETE ON audit,checklist_versions FROM {}').format(sql.Identifier(role)))
            db.execute(sql.SQL('REVOKE INSERT,UPDATE,DELETE ON workspace_schema FROM {}').format(sql.Identifier(role)))
        runtime_url=urlunsplit(parts._replace(netloc=f'{quote(role)}:{quote(password)}@{parts.hostname}:{parts.port or 5432}'))
        original=self.app.state.workspace
        limited=None
        try:
            with patch.dict(os.environ,{'INSPECTAI_AUTO_MIGRATE':'0'}):limited=WorkspaceStore(runtime_url,self.directory.name)
            self.app.state.workspace=limited
            self.assertEqual(self.client.get('/api/v1/workspace',headers=self.manager).status_code,200)
            self.asset()
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                with limited.tx() as db:db.execute('ALTER TABLE assets ADD COLUMN forbidden TEXT')
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                with limited.tx() as db:db.execute('DELETE FROM audit')
        finally:
            self.app.state.workspace=original
            if limited:limited.pool.close()
            with psycopg.connect(URL) as db:
                db.execute(sql.SQL('DROP OWNED BY {}').format(sql.Identifier(role)))
                db.execute(sql.SQL('DROP ROLE {}').format(sql.Identifier(role)))

    def test_task_cursor_pages_do_not_repeat_rows(self):
        asset,_=self.asset()
        self.task(asset)
        self.task(asset)
        first=self.client.get('/api/v1/enterprise/tasks?limit=1',headers=self.manager)
        self.assertEqual(first.status_code,200,first.text)
        first=first.json()
        self.assertTrue(first['hasMore'])
        self.assertIsInstance(first['nextCursor'],int)
        second=self.client.get(f"/api/v1/enterprise/tasks?limit=1&before={first['nextCursor']}",headers=self.manager).json()
        self.assertEqual(len(second['tasks']),1)
        self.assertNotEqual(first['tasks'][0]['id'],second['tasks'][0]['id'])
        scoped=self.client.get('/api/v1/enterprise/tasks?limit=1',headers=self.inspectors[1][1]).json()
        self.assertTrue(all(t['assigneeId']==self.inspectors[1][0]['id'] for t in scoped['tasks']))

    def test_transaction_rolls_back_a_mixed_invalid_batch(self):
        asset, _ = self.asset()
        valid = self.record(asset)
        invalid = copy.deepcopy(valid)
        invalid['id'] = 'invalid-' + uuid.uuid4().hex
        invalid['assetId'] = 'does-not-exist'
        result = self.client.post('/api/v1/inspections/sync', headers=self.inspectors[0][1], json={'inspections': [valid, invalid]})
        self.assertEqual(result.status_code, 422)
        self.assertEqual(self.client.get(f"/api/v1/inspections/{valid['id']}", headers=self.manager).status_code, 404)

    def test_retest_cancellation_recovers_work_order_and_allows_reassignment(self):
        import base64
        import io
        from PIL import Image
        asset, _ = self.asset()
        qc_user, qc = self.inspectors[0]
        repair_user, repair = self.inspectors[1]
        task = self.task(asset, qc_user)
        output = io.BytesIO()
        Image.new('RGB', (320, 240), '#808080').save(output, 'PNG')
        image = 'data:image/png;base64,' + base64.b64encode(output.getvalue()).decode()
        record = self.record(asset, task)
        box = {'x': .1, 'y': .2, 'width': .3, 'height': .4}
        record.update(
            imageUri=image,
            evidenceVersion=2,
            ncrStatus='open',
            evidence=[{'id': 'front', 'angle': 'Front', 'imageUri': image, 'width': 320, 'height': 240,
                       'modelVersion': 'test-model', 'surfaceProfile': 'steel', 'inferenceMs': 12,
                       'confidenceThreshold': .35, 'qualityNote': ''}],
            defects=[{'id': 'd1', 'label': 'Crack', 'category': 'surface_crack', 'severity': 'major',
                      'confidence': 0, 'bbox': box, 'localized': True, 'evidenceId': 'front',
                      'source': 'manual', 'isManual': True, 'inspectorNote': 'Verified', 'isoCode': 'VISUAL-QC',
                      'rootCause': 'Unknown', 'recommendedAction': 'Repair', 'reviewState': 'confirmed'}],
        )
        self.assertEqual(self.sync(record, qc).status_code, 200)
        current = next(t for t in self.client.get('/api/v1/workspace', headers=self.manager).json()['tasks'] if t['id'] == task['id'])
        self.assertEqual(self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=self.manager, json={'action': 'approve', 'revision': current['revision'], 'note': 'Approved FAIL'}).status_code, 200)
        created = self.client.post('/api/v1/work-orders', headers=self.manager, json={
            'inspectionId': record['id'], 'assigneeId': repair_user['id'],
            'dueAt': (datetime.now(timezone.utc) + timedelta(days=2)).isoformat(),
            'instructions': 'Repair crack',
        })
        self.assertEqual(created.status_code, 201, created.text)
        order = created.json()['order']
        url = f"/api/v1/work-orders/{order['id']}/actions"
        self.assertEqual(self.client.post(url, headers=repair, json={'action': 'start', 'revision': 1}).status_code, 200)
        self.assertEqual(self.client.post(url, headers=repair, json={'action': 'submit', 'revision': 2, 'note': 'Done', 'repairImageUri': image}).status_code, 200)
        r1 = self.client.post(url, headers=self.manager, json={'action': 'reinspect', 'revision': 3, 'inspectorId': qc_user['id']})
        self.assertEqual(r1.status_code, 200, r1.text)
        task1_id = r1.json()['order']['retestTaskId']
        self.assertEqual(r1.json()['order']['retestTaskStatus'], 'assigned')
        t1 = next(t for t in self.client.get('/api/v1/workspace', headers=self.manager).json()['tasks'] if t['id'] == task1_id)
        cancel = self.client.post(f"/api/v1/tasks/{task1_id}/actions", headers=self.manager, json={'action': 'cancel', 'revision': t1['revision'], 'note': 'Wrong inspector'})
        self.assertEqual(cancel.status_code, 200, cancel.text)
        wo = self.client.get(f"/api/v1/work-orders/{order['id']}", headers=self.manager).json()['order']
        self.assertEqual(wo['status'], 'awaiting_reinspection')
        self.assertIsNone(wo['retestTaskId'])
        self.assertIn(task1_id, wo['retestHistory'])
        self.assertTrue(any(e['action'] == 'retest_cancelled' for e in wo['events']))
        r2 = self.client.post(url, headers=self.manager, json={'action': 'reinspect', 'revision': wo['revision'], 'inspectorId': qc_user['id']})
        self.assertEqual(r2.status_code, 200, r2.text)
        task2_id = r2.json()['order']['retestTaskId']
        self.assertNotEqual(task1_id, task2_id)
        t2 = next(t for t in self.client.get('/api/v1/workspace', headers=self.manager).json()['tasks'] if t['id'] == task2_id)
        pass_record = self.record(asset, t2)
        self.assertEqual(self.sync(pass_record, qc).status_code, 200)
        t2 = next(t for t in self.client.get('/api/v1/workspace', headers=self.manager).json()['tasks'] if t['id'] == task2_id)
        self.assertEqual(self.client.post(f"/api/v1/tasks/{task2_id}/actions", headers=self.manager, json={'action': 'approve', 'revision': t2['revision'], 'note': 'Approved PASS'}).status_code, 200)
        wo = self.client.get(f"/api/v1/work-orders/{order['id']}", headers=self.manager).json()['order']
        self.assertEqual(wo['retestTaskStatus'], 'approved')
        closed = self.client.post(url, headers=self.manager, json={'action': 'close', 'revision': wo['revision'], 'note': 'Closed after retest'})
        self.assertEqual(closed.status_code, 200, closed.text)
        self.assertEqual(closed.json()['order']['status'], 'closed')
        self.assertEqual(closed.json()['order']['retestHistory'], [task1_id, task2_id])
        self.assertEqual(self.client.get(f"/api/v1/inspections/{record['id']}", headers=self.manager).json()['inspection']['ncrStatus'], 'verified')

    def test_heldout_demo_image_rejected_even_without_sample_name(self):
        import base64
        import io
        from pathlib import Path
        from PIL import Image
        from backend.fastapi_yolo.trained_vision import WEIGHTS
        candidates = sorted(p for p in WEIGHTS.glob('surface/demo_images/*') if p.suffix.lower() in {'.jpg', '.jpeg', '.png'})
        if not candidates:
            self.skipTest('No local held-out demo image installed')
        # Re-encode as JPEG quality 80 to simulate client prepareInspectionImage compression.
        buf = io.BytesIO()
        with Image.open(candidates[0]) as src:
            src.convert('RGB').save(buf, format='JPEG', quality=80)
        image_uri = 'data:image/jpeg;base64,' + base64.b64encode(buf.getvalue()).decode()
        asset, _ = self.asset()
        qc_user, qc = self.inspectors[0]
        task = self.task(asset, qc_user)
        record = self.record(asset, task)
        record.update(
            imageUri=image_uri,
            evidenceVersion=2,
            evidence=[{'id': 'front', 'angle': 'Front', 'imageUri': image_uri, 'width': 200, 'height': 200,
                       'modelVersion': 'test-model', 'surfaceProfile': 'steel', 'inferenceMs': 5,
                       'confidenceThreshold': .35, 'qualityNote': ''}],
        )
        self.assertEqual(self.sync(record, qc).status_code, 200)
        current = next(t for t in self.client.get('/api/v1/workspace', headers=self.manager).json()['tasks'] if t['id'] == task['id'])
        self.assertEqual(self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=self.manager, json={'action': 'approve', 'revision': current['revision']}).status_code, 200)
        denied = self.client.post('/api/v1/feedback/review', headers=self.manager, json={'inspectionId': record['id'], 'evidenceId': 'front', 'verifiedTrainingSource': True})
        self.assertEqual(denied.status_code, 422, denied.text)

    def test_analytics_excludes_heldout_sample_on_normal_asset_and_get_task_by_id(self):
        import base64
        import io
        from PIL import Image
        asset, _ = self.asset()
        qc_user, qc = self.inspectors[0]
        other_user, other = self.inspectors[1]
        task = self.task(asset, qc_user)
        # Verify single-task lookup respects assignee scope (A12).
        fetched = self.client.get(f"/api/v1/tasks/{task['id']}", headers=qc)
        self.assertEqual(fetched.status_code, 200, fetched.text)
        self.assertEqual(fetched.json()['task']['id'], task['id'])
        self.assertEqual(self.client.get(f"/api/v1/tasks/{task['id']}", headers=other).status_code, 404)
        self.assertEqual(self.client.get(f"/api/v1/tasks/{task['id']}", headers=self.manager).status_code, 200)
        # Verify held-out sampleName on a regular asset is excluded when include_demo=false (A14).
        buf = io.BytesIO()
        Image.new('RGB', (320, 240), '#888888').save(buf, format='PNG')
        uri = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode()
        record = self.record(asset, task)
        box = {'x': .1, 'y': .1, 'width': .2, 'height': .2}
        record.update(
            imageUri=uri,
            evidenceVersion=2,
            evidence=[{'id': 'sview', 'angle': 'Sample', 'imageUri': uri, 'width': 320, 'height': 240,
                       'modelVersion': 'heldout-filter-model', 'surfaceProfile': 'steel', 'inferenceMs': 5,
                       'confidenceThreshold': .35, 'qualityNote': '', 'sampleName': 'patches_241.jpg'}],
            defects=[{'id': 'sd1', 'label': 'Patch', 'category': 'surface_patch', 'severity': 'major',
                      'confidence': .9, 'bbox': box, 'localized': True, 'evidenceId': 'sview',
                      'source': 'trained_model', 'isManual': False, 'isoCode': 'VISUAL-QC',
                      'rootCause': 'Unknown', 'recommendedAction': 'Review', 'reviewState': 'confirmed',
                      'original': {'category': 'surface_patch', 'bbox': box, 'confidence': .9}}],
        )
        self.assertEqual(self.sync(record, qc).status_code, 200)
        current = next(t for t in self.client.get('/api/v1/workspace', headers=self.manager).json()['tasks'] if t['id'] == task['id'])
        self.assertEqual(self.client.post(f"/api/v1/tasks/{task['id']}/actions", headers=self.manager, json={'action': 'approve', 'revision': current['revision']}).status_code, 200)
        excluded = self.client.get('/api/v1/analytics/ai?model=heldout-filter-model&include_demo=false', headers=self.manager).json()
        included = self.client.get('/api/v1/analytics/ai?model=heldout-filter-model&include_demo=true', headers=self.manager).json()
        self.assertEqual(excluded['totals']['predictions'], 0)
        self.assertEqual(included['totals']['predictions'], 1)


if __name__ == '__main__':
    unittest.main()
