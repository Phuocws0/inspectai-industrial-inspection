"""Two isolated browser sessions exercise the real workspace and YOLO backend."""
import argparse
import json
from datetime import datetime, timedelta
from pathlib import Path
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument('--site', required=True)
parser.add_argument('--backend', required=True)
parser.add_argument('--setup-key-file', required=True)
parser.add_argument('--artifacts', required=True)
parser.add_argument('--chrome', default='/usr/bin/google-chrome')
args = parser.parse_args()
artifacts = Path(args.artifacts)
artifacts.mkdir(parents=True, exist_ok=True)
password = 'Browser-test-only-password-2026'
errors = []


def log_errors(page):
    page.on('pageerror', lambda error: errors.append(str(error)))


def fill_login(page, email):
    if not page.get_by_test_id('login-backend').is_visible():
        page.get_by_test_id('toggle-server-config').click()
    page.get_by_test_id('login-backend').fill(args.backend)
    page.get_by_test_id('login-email').fill(email)
    page.get_by_test_id('login-password').fill(password)


def wait_workspace(page):
    page.get_by_test_id('open-workspace').wait_for(timeout=30000)
    page.get_by_test_id('open-workspace').click()
    page.get_by_text('Tasks & management', exact=True).first.wait_for()


with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, **({'executable_path': args.chrome} if args.chrome else {}))
    admin_ctx = browser.new_context(viewport={'width': 1440, 'height': 1000})
    phone_ctx = browser.new_context(viewport={'width': 390, 'height': 844})
    admin_ctx.add_init_script("localStorage.setItem('@inspectai:v2:lang', 'en');")
    phone_ctx.add_init_script("localStorage.setItem('@inspectai:v2:lang', 'en');")
    admin = admin_ctx.new_page()
    phone = phone_ctx.new_page()
    log_errors(admin); log_errors(phone)
    admin.set_default_timeout(15000); phone.set_default_timeout(15000)
    try:
        admin.goto(args.site + '/workspace')
        fill_login(admin, 'manager@browser.test')
        admin.get_by_role('button', name='First-time setup / Check backend').click()
        admin.get_by_test_id('setup-name').fill('Browser Manager')
        admin.get_by_test_id('setup-key').fill(Path(args.setup_key_file).read_text().strip())
        admin.get_by_test_id('login-submit').click()
        wait_workspace(admin)
        # A real workspace starts empty instead of mixing sample records with user data.
        admin.get_by_role('button', name='Equipment', exact=True).click()
        admin.get_by_test_id('create-asset').click()
        for field, value in [('code', 'E2E-STEEL-01'), ('name', 'Steel inspection fixture'), ('type', 'Steel surface specimen'), ('lineName', 'QC workbench'), ('serialNumber', 'SN-E2E'), ('manufacturer', 'Course demo')]:
            admin.get_by_test_id('asset-' + field).fill(value)
        admin.get_by_test_id('save-asset').click()
        admin.get_by_role('button', name='Details & history').wait_for(timeout=15000)
        admin.get_by_text('E2E-STEEL-01 · Steel inspection fixture', exact=True).wait_for()
        admin.get_by_test_id('qr-code').first.screenshot(path=str(artifacts / 'equipment-qr.png'))
        print('PASS: first-time setup and equipment registration')
        admin.get_by_role('button', name='Users', exact=True).click()
        admin.get_by_test_id('create-user').click()
        admin.get_by_test_id('user-name').fill('Browser Inspector')
        admin.get_by_test_id('user-email').fill('inspector@browser.test')
        admin.get_by_test_id('user-password').fill(password)
        admin.get_by_test_id('save-user').click()
        admin.get_by_text('Browser Inspector · inspector@browser.test', exact=True).wait_for()
        admin.get_by_test_id('open-enterprise').click()
        admin.get_by_test_id('enterprise-tab-sites').click()
        admin.get_by_test_id('create-site').click()
        admin.get_by_test_id('site-code').fill('E2E-SITE')
        admin.get_by_test_id('site-name').fill('Enterprise test site')
        admin.get_by_test_id('site-location').fill('Demo location')
        admin.get_by_test_id('save-site').click()
        admin.get_by_text('E2E-SITE · Enterprise test site', exact=True).wait_for()
        admin.get_by_test_id('enterprise-tab-sops').click()
        admin.get_by_test_id('create-checklist').click()
        admin.get_by_test_id('sop-code').fill('E2E-SOP')
        admin.get_by_test_id('sop-name').fill('Enterprise visual review')
        admin.get_by_test_id('sop-item-0').fill('Independently verify the image')
        admin.get_by_test_id('save-checklist').click()
        admin.get_by_text('E2E-SOP · Enterprise visual review', exact=True).wait_for()
        admin.get_by_test_id('enterprise-tab-sessions').click()
        admin.get_by_text('Current session', exact=True).wait_for()
        admin.get_by_test_id('enterprise-tab-service').click()
        admin.get_by_text('FastAPI · PostgreSQL', exact=True).wait_for()
        admin.screenshot(path=str(artifacts / 'enterprise-service.png'), full_page=True)
        print('PASS: enterprise site registration, published SOP, sessions and service status')
        admin.get_by_role('button', name='Tasks', exact=True).click()
        admin.get_by_test_id('create-task').click()
        admin.get_by_test_id('task-title').fill('Inspect steel specimen')
        admin.get_by_test_id('task-asset').click()
        admin.get_by_text('E2E-STEEL-01 · Steel inspection fixture', exact=True).last.click()
        admin.get_by_test_id('task-assignee').click()
        admin.get_by_text('Browser Inspector · QC inspector', exact=True).click()
        admin.get_by_test_id('task-deadline').fill((datetime.now() + timedelta(days=1)).strftime('%Y-%m-%dT%H:%M'))
        admin.get_by_test_id('save-task').click()
        admin.locator('text="Inspect steel specimen" >> visible=true').first.wait_for()
        admin.get_by_test_id('task-search').fill('no-matching-task')
        admin.get_by_text('No matching tasks.', exact=True).wait_for()
        admin.get_by_role('button', name='Clear filters', exact=True).click()
        admin.get_by_role('button', name='Board', exact=True).click()
        admin.get_by_role('button', name='Open task Inspect steel specimen', exact=True).click()
        admin.get_by_text('Task details & actions', exact=True).wait_for()
        admin.screenshot(path=str(artifacts / 'manager-board.png'), full_page=True)
        admin.get_by_role('button', name='Table', exact=True).click()
        admin.screenshot(path=str(artifacts / 'manager-assignment.png'), full_page=True)
        print('PASS: manager assigns task, searches, switches table/board and opens details')
        phone.goto(args.site + '/workspace')
        fill_login(phone, 'inspector@browser.test')
        phone.get_by_test_id('login-submit').click()
        wait_workspace(phone)
        # A06: Maintenance & AI button must remain fully inside the 390px viewport.
        maint_box = phone.get_by_test_id('open-product').bounding_box()
        assert maint_box and maint_box['x'] >= 0 and maint_box['x'] + maint_box['width'] <= 390, f'Maintenance & AI clipped on 390px: {maint_box}'
        phone.get_by_text('Inspect steel specimen', exact=True).wait_for(timeout=15000)
        assert phone.get_by_test_id('create-task').count() == 0
        assert phone.get_by_role('button', name='Users', exact=True).count() == 0
        phone.get_by_role('button', name='Perform inspection', exact=True).click()
        phone.get_by_text('Model ready', exact=True).wait_for(timeout=20000)
        # A16: locked task config card collapses on mobile width.
        phone.get_by_role('button', name='Details', exact=True).wait_for(timeout=5000)
        # The original steel model remains the default. Verify the optional
        # expanded model on a real image and then return to the assigned steel task.
        expanded = Path('backend/data/weights/surface_expanded/demo_images')
        if expanded.is_dir():
            phone.get_by_test_id('trained-surface-profile').click()
            phone.get_by_text('Aluminum / expanded metals (experimental)', exact=True).last.click()
            phone.get_by_text('Experimental model · QC review required', exact=True).wait_for(timeout=20000)
            with phone.expect_file_chooser() as chooser:
                phone.get_by_role('button', name='Upload photo', exact=True).click()
            chooser.value.set_files(str(sorted(expanded.glob('3cad_*.jpg'))[0]))
            phone.get_by_role('button', name='Run trained YOLO11').click()
            phone.get_by_text('InspectAI-YOLO11/surface/S2', exact=False).wait_for(timeout=45000)
            phone.get_by_test_id('trained-surface-profile').click()
            phone.get_by_text('Rolled steel (NEU-DET · WBF3)', exact=True).last.click()
            # A13: switching profile with unsaved results requires confirmation.
            phone.get_by_role('button', name='Discard & switch', exact=True).click()
            phone.get_by_text('Model ready', exact=True).wait_for(timeout=20000)
            assert phone.get_by_text('InspectAI-YOLO11/surface/S2', exact=False).count()==0
            print('PASS: material selector routes to S2 and confirms before discarding unsaved draft')
        with phone.expect_file_chooser() as chooser:
            phone.get_by_role('button', name='Upload photo', exact=True).click()
        chooser.value.set_files('backend/data/training/surface/dataset/images/test/scratches_241.jpg')
        phone.get_by_role('button', name='Run trained YOLO11').click()
        phone.get_by_role('button', name='Confirm', exact=True).first.wait_for(timeout=45000)
        for button in phone.get_by_role('button', name='Confirm', exact=True).all():
            button.click()
        if phone.get_by_test_id('quality-note').count():
            phone.get_by_test_id('quality-note').fill('Held-out test image resolution acknowledged')
        phone.get_by_test_id('add-manual-finding').click()
        layer = phone.get_by_test_id('annotation-draw-layer')
        layer.scroll_into_view_if_needed()
        box = layer.bounding_box()
        assert box
        phone.mouse.move(box['x'] + box['width']*.2, box['y'] + box['height']*.2)
        phone.mouse.down()
        phone.mouse.move(box['x'] + box['width']*.5, box['y'] + box['height']*.5, steps=8)
        phone.mouse.up()
        phone.get_by_test_id('annotation-note').fill('Manual review test annotation')
        phone.get_by_test_id('commit-annotation').click()
        phone.get_by_text('QC added', exact=False).first.wait_for()
        phone.get_by_test_id('add-angle').click()
        with phone.expect_file_chooser() as chooser:
            phone.get_by_role('button', name='Upload photo', exact=True).click()
        chooser.value.set_files('backend/data/training/surface/dataset/images/test/scratches_241.jpg')
        phone.get_by_role('button', name='Run trained YOLO11').click()
        phone.get_by_role('button', name='Confirm', exact=True).first.wait_for(timeout=45000)
        for button in phone.get_by_role('button', name='Confirm', exact=True).all():
            button.click()
        if phone.get_by_test_id('quality-note').count():
            phone.get_by_test_id('quality-note').fill('Second view test quality acknowledged')
        phone.get_by_text('2/2 views reviewed', exact=True).wait_for()
        assert phone.get_by_test_id('trained-save').is_disabled()
        # Complete the assigned SOP and independently confirm the image.
        for toggle in phone.get_by_role('switch').all():
            if toggle.get_attribute('aria-checked') != 'true': toggle.click()
        pad = phone.get_by_test_id('trained-signature')
        pad.scroll_into_view_if_needed()
        box = pad.bounding_box()
        assert box
        x, y = box['x'] + 20, box['y'] + box['height'] * .55
        phone.mouse.move(x, y); phone.mouse.down()
        phone.mouse.move(x + 35, y - 10, steps=5)
        phone.mouse.move(x + 75, y + 6, steps=5)
        phone.mouse.move(x + 110, y - 5, steps=5)
        phone.mouse.up()
        phone.route('**/api/v1/inspections/sync', lambda route: route.abort())
        phone.get_by_test_id('trained-save').click()
        phone.get_by_role('button', name='Sync to backend', exact=True).wait_for()
        phone.get_by_role('button', name='Sync to backend', exact=True).click()
        phone.wait_for_function("() => Object.keys(localStorage).filter(k => k.startsWith('@inspectai:v1:syncQueue:')).some(k => JSON.parse(localStorage.getItem(k) || '[]').some(q => q.status === 'failed'))")
        phone.unroute('**/api/v1/inspections/sync')
        phone.get_by_role('button', name='Sync to backend', exact=True).click()
        phone.wait_for_function("() => Object.keys(localStorage).filter(k => k.startsWith('@inspectai:v1:inspections:')).some(k => JSON.parse(localStorage.getItem(k) || '[]').some(r => r.taskId && r.synced))")
        print('PASS: disconnected sync preserves signed evidence and retry uploads it')
        phone.get_by_test_id('open-workspace').click()
        phone.get_by_role('button', name='Refresh', exact=True).click()
        phone.locator('text="Awaiting review" >> visible=true').first.wait_for(timeout=20000)
        # A01: refresh workspace twice, then verify both evidence images remain visible on detail screen.
        phone.get_by_role('button', name='Refresh', exact=True).click()
        phone.wait_for_timeout(400)
        phone.get_by_role('button', name='View submission', exact=True).first.click()
        phone.get_by_text('INS-AI-', exact=False).first.wait_for(timeout=10000)
        phone.get_by_text('Locked (signed)', exact=True).first.wait_for(timeout=10000)
        assert phone.get_by_text('Image unavailable', exact=True).count() == 0, 'A01: phone image missing after refreshes'
        assert phone.get_by_role('button', name='Confirm', exact=True).count() == 0, 'A09: signed record still shows Confirm'
        assert phone.get_by_role('button', name='Reject', exact=True).count() == 0, 'A09: signed record still shows Reject'
        phone.get_by_test_id('open-workspace').click()
        phone.locator('text="Awaiting review" >> visible=true').first.wait_for(timeout=20000)
        phone.screenshot(path=str(artifacts / 'phone-submission.png'), full_page=True)
        print('PASS: mobile-width login, assigned checklist, real YOLO inference, signature, sync, A01 evidence persistence and A09 lock')
        admin.get_by_role('button', name='Refresh', exact=True).click()
        admin.get_by_role('button', name='Open task', exact=True).first.click()
        admin.get_by_role('button', name='Approve inspection', exact=True).wait_for(timeout=15000)
        admin.get_by_role('button', name='View submission', exact=True).click()
        admin.get_by_text('INS-AI-', exact=False).first.wait_for(timeout=10000)
        assert admin.get_by_text('Image unavailable', exact=True).count() == 0, 'A01: admin evidence missing'
        assert admin.get_by_role('button', name='Confirm', exact=True).count() == 0, 'A09: admin signed record still shows Confirm'
        assert 'Not calibrated' in admin.locator('body').inner_text() or 'Image-relative' in admin.locator('body').inner_text() or '% of image' in admin.locator('body').inner_text()
        with admin.expect_download() as downloaded:
            admin.get_by_role('button',name='PDF',exact=True).click()
        downloaded.value.save_as(str(artifacts/'inspection-report.pdf'))
        assert (artifacts/'inspection-report.pdf').read_bytes().startswith(b'%PDF')

        admin.get_by_test_id('open-workspace').click()
        admin.get_by_role('button', name='Open task', exact=True).first.click()
        admin.get_by_role('button', name='Approve inspection', exact=True).click()
        admin.locator('text="Approved" >> visible=true').first.wait_for(timeout=15000)
        phone.get_by_role('button', name='Refresh', exact=True).click()
        phone.locator('text="Approved" >> visible=true').first.wait_for(timeout=15000)
        phone.get_by_role('button', name='Notifications', exact=False).click()
        phone.get_by_text('Inspection task updated', exact=False).wait_for()
        print('PASS: manager sees signed submission, approves, and inspector receives notification')
        # New operations UI: manager assigns repair, mobile inspector submits evidence,
        # manager opens the before/after evidence and creates a reinspection task.
        admin.get_by_test_id('open-product').last.click()
        admin.get_by_test_id('repair-source').click()
        admin.get_by_text('INS-AI-',exact=False).last.click()
        admin.get_by_test_id('repair-assignee').click()
        admin.get_by_text('Browser Inspector',exact=True).last.click()
        admin.get_by_test_id('repair-instructions').fill('Inspect and remedy the visible finding')
        admin.get_by_test_id('create-work-order').click()
        admin.get_by_role('button',name='Details',exact=True).first.wait_for()
        admin.screenshot(path=str(artifacts/'maintenance-web.png'),full_page=True)
        phone.get_by_test_id('open-product').last.click()
        phone.get_by_role('button',name='Details',exact=True).first.click()
        phone.get_by_role('button',name='Start repair',exact=True).click()
        phone.get_by_role('button',name='Upload repair photo',exact=True).wait_for()
        with phone.expect_file_chooser() as chooser:
            phone.get_by_role('button',name='Upload repair photo',exact=True).click()
        chooser.value.set_files('backend/data/training/surface/dataset/images/test/scratches_241.jpg')
        phone.get_by_test_id('repair-note').fill('Demonstration repair evidence; real repair not claimed')
        phone.get_by_role('button',name='Submit for reinspection',exact=True).click()
        phone.get_by_text('awaiting reinspection',exact=False).first.wait_for()
        phone.screenshot(path=str(artifacts/'repair-mobile.png'),full_page=True)
        admin.get_by_role('button',name='Refresh',exact=True).click()
        admin.get_by_role('button',name='Details',exact=True).first.click()
        admin.get_by_role('button',name='Assign reinspection',exact=True).click()
        admin.get_by_role('button',name='Open reinspection task',exact=True).wait_for()
        admin.get_by_role('button',name='AI & QC',exact=True).click()
        admin.get_by_text('AI/QC review metrics',exact=True).wait_for()
        admin.get_by_text('AI/QC agreement',exact=False).wait_for()
        assert '0' in admin.get_by_test_id('ai-count-corrected').inner_text()
        assert '1' in admin.get_by_test_id('ai-count-manual').inner_text()
        admin.screenshot(path=str(artifacts/'ai-feedback-dashboard.png'),full_page=True)
        print('PASS: browser multi-view manual annotation, repair assignment/evidence, reinspection assignment and AI dashboard')
        phone.get_by_test_id('open-workspace').click()

        # Reloading a session restores its own account; sign-out exposes the login gate.
        phone.reload()
        phone.get_by_test_id('open-workspace').wait_for(timeout=20000)
        phone.get_by_role('button', name='Sign out', exact=True).click()
        phone.get_by_test_id('login-submit').wait_for(timeout=10000)
        assert phone.get_by_text('Inspect steel specimen', exact=True).count() == 0
        print('PASS: session restoration and logout gate')
        assert not errors, errors
        print('PASS: no browser runtime errors')
    except Exception:
        for label, page in [('admin', admin), ('phone', phone)]:
            page.screenshot(path=str(artifacts / f'{label}-failure.png'), full_page=True)
            (artifacts / f'{label}-failure.txt').write_text(page.locator('body').inner_text())
        raise
    finally:
        browser.close()
