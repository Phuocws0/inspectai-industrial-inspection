"""Optional Expo push delivery. The local workflow uses persisted in-app notices."""
import json
import os
import time
import urllib.request
import urllib.error


def dispatch_push(ws):
    if os.getenv('INSPECTAI_ENABLE_PUSH', '0') != '1':
        return {'pushEnabled': False}
    with ws.tx() as db:
        rows = db.execute("""SELECT d.id AS device_id,d.token,n.id AS notification_id,n.data
          FROM notification_devices d JOIN sessions s ON s.token_hash=d.session_hash
          JOIN notifications n ON n.user_id=d.user_id
          WHERE s.expires>? AND (n.data->>'createdAt')::timestamptz>=d.registered_at
          AND n.read_at IS NULL AND NOT EXISTS
          (SELECT 1 FROM push_deliveries p WHERE p.device_id=d.id AND p.notification_id=n.id)
          ORDER BY n.seq LIMIT 50""", (time.time(),)).fetchall()
        for row in rows:
            db.execute('INSERT INTO push_deliveries(device_id,notification_id,status) VALUES (?,?,?) ON CONFLICT DO NOTHING',
                       (row['device_id'],row['notification_id'],'claimed'))
    sent = 0
    for row in rows:
        notice = row['data']
        payload = {'to':row['token'],'title':notice['title'][:120],'body':'Open InspectAI to view the update.',
                   'data':{'taskId':notice.get('taskId'),'workOrderId':notice.get('workOrderId')},
                   'channelId':'inspection'}
        status = 'failed'
        try:
            headers = {'Content-Type':'application/json','Accept':'application/json'}
            if os.getenv('INSPECTAI_EXPO_PUSH_ACCESS_TOKEN'):
                headers['Authorization'] = 'Bearer ' + os.environ['INSPECTAI_EXPO_PUSH_ACCESS_TOKEN']
            request = urllib.request.Request('https://exp.host/--/api/v2/push/send', data=json.dumps(payload).encode(), headers=headers)
            with urllib.request.urlopen(request, timeout=10) as response:
                result = json.load(response).get('data', {})
            if result.get('status') == 'ok':
                sent += 1
                status = 'sent'
            elif result.get('details', {}).get('error') == 'DeviceNotRegistered':
                with ws.tx() as db:
                    db.execute('DELETE FROM notification_devices WHERE id=?', (row['device_id'],))
        except (OSError, ValueError):
            # Delivery may have reached the provider. Keep an at-most-once claim to avoid duplicates.
            status = 'unknown'
        with ws.tx() as db:
            db.execute('UPDATE push_deliveries SET status=? WHERE device_id=? AND notification_id=?',
                       (status,row['device_id'],row['notification_id']))
    return {'pushEnabled': True, 'pushSent': sent}
