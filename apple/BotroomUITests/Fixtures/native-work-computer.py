"""Synthetic account for Work, Requests, Computer and the two composer actions. It keeps schedule revisions, a request ledger, a cloud computer and jobs, and can lose one reply."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse
import argparse
import base64
import json
import struct
import threading
import time
import uuid
import zlib

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=36012)
args = parser.parse_args()

lock = threading.Lock()
posts = []
reads = []
streams = {'version': 0, 'kind': 'jobs.changed'}
EPOCH = '00000000-0000-4000-8000-000000000001'
NOW = int(time.time() * 1000)
MINUTE, HOUR, DAY = 60000, 3600000, 86400000
MODEL = {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5', 'tier': 'strongest', 'contextWindow': 400000, 'input': ['text'], 'payPerUse': False, 'overCap': False,
         'needsSignIn': False, 'custom': False, 'visible': True, 'older': False}


def png(accent, mark=None):
    width, height = 1024, 768
    page, bar, card, ink = (246, 244, 240), (214, 208, 200), (255, 255, 255), (70, 62, 54)
    rows = bytearray()
    for y in range(height):
        rows.append(0)
        for x in range(0, width, 8):
            color = page
            if y < 56:
                color = bar if not (x > 120 and x < 800 and 14 < y < 42) else card
            elif 96 < y < 300 and 64 < x < 960:
                color = accent
            elif y > 330 and 64 < x < 960 and (y - 330) % 60 < 16 and (y - 330) // 60 < 6 and x < 960 - 90 * (((y - 330) // 60) % 3):
                color = ink
            if mark and abs(x - mark[0]) < 16 and abs(y - mark[1]) < 12:
                color = (214, 48, 60)
            rows += bytes(color) * 8
    def chunk(kind, data):
        raw = kind + data
        return struct.pack('>I', len(data)) + raw + struct.pack('>I', zlib.crc32(raw))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(bytes(rows), 6)) + chunk(b'IEND', b'')


def face(body, color):
    return {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1}


def schedule(key, prompt, spec, **change):
    return {'id': key, 'botId': 'planner', 'chatId': 'chat-planner', 'prompt': prompt, 'spec': spec, 'enabled': True, 'revision': 3, 'runsAsYou': True, 'nextDue': NOW + DAY, 'ending': None,
            'suppressedBy': None, **change}


def work_now():
    return [
        {'id': 'w1', 'title': 'Book the Whitby train', 'kind': 'task', 'status': 'waiting', 'doneWhen': 'Four seats are booked and on the calendar', 'nextAction': 'Compare the 08:14 and the 10:02',
         'waitingOn': 'You to choose a time', 'nextActionAt': NOW + 3 * HOUR, 'authority': 'Asks before it spends', 'priority': 1, 'revision': 2, 'updated': NOW - 20 * MINUTE, 'goal': None, 'ending': None,
         'watch': {'id': 'x1', 'workItemId': 'w1', 'url': 'https://rail.example.com/fares', 'everyMinutes': 30, 'failures': 1, 'lastChanged': NOW - 2 * HOUR, 'nextCheck': NOW + HOUR}},
        {'id': 'w2', 'title': 'Keep the garden plan up to date', 'kind': 'goal', 'status': 'active', 'doneWhen': 'Every bed has a June plan', 'nextAction': None, 'waitingOn': None, 'nextActionAt': None,
         'authority': 'Within the plan you approved', 'priority': 2, 'revision': 4, 'updated': NOW - 3 * HOUR, 'watch': None,
         'goal': {'state': 'working', 'cardId': 'policy-1', 'spentMicros': 1250000, 'spendLimitMicros': 5000000, 'endsAt': NOW + 5 * DAY, 'endReason': None,
                  'lines': [{'sink': 'net.read', 'hosts': ['rhs.org.uk']}]},
         'ending': {'source': 'wake', 'outcome': 'not_accepted', 'reasonCode': 'quota', 'failure': None, 'provider': 'openai', 'at': NOW - HOUR}},
    ]


def schedules_now():
    return [
        schedule('s1', 'Send me the plan for the day', {'type': 'weekly', 'days': [1, 2, 3, 4, 5], 'time': '07:30', 'timezone': 'Europe/London'}),
        schedule('s2', 'Watch', {'type': 'arrival_watch', 'source': {'tool': 'mail_search', 'args': {'query': {'from': 'school@example.com'}}}, 'label': 'Home mail', 'everyMinutes': 60,
                                 'standing': ['mail_label']}, watchLastArrival=NOW - 5 * HOUR, watchProblem=None, nextDue=None),
    ]


def ask(key, kind, title, status, answerable, ago, **extra):
    return {'id': key, 'kind': kind, 'title': title, 'response': 'answer', 'status': status, 'answerable': answerable, 'created': NOW - ago, 'deadline': None, 'delivery': None, **extra}


def requests_now():
    rows = [
        ask('conversation-q1', 'conversation', 'Which train do you want, the 08:14 or the 10:02?', 'pending', True, 12 * MINUTE, revision=1, sourceEntryId='2', unneeded=False),
        ask('intent-q2', 'intent', 'How many seats?', 'answered', False, 2 * DAY, unneeded=False),
        ask('policy-q3', 'policy', 'Read rail.example.com', 'approved', False, 3 * DAY),
        ask('credential-q4', 'credential', 'Your rail account', 'expired', False, 9 * DAY),
        ask('schedule-q5', 'schedule', 'Send the plan every weekday', 'approved', False, 12 * DAY),
    ]
    return rows + [ask(f'setting-old{n}', 'setting', f'An older setting {n}', 'withdrawn', False, (20 + n) * DAY) for n in range(38)]


def job(key, status, ago, engine=None, command=None, result=None, **extra):
    return {'id': key, 'chatId': 'chat-planner', 'status': status, 'reason': '', 'reasonCode': None, 'workerId': 'mac', 'created': NOW - ago,
            'input': {'engine': engine, 'command': command, 'action': None, 'workspaceId': 'house', 'prompt': 'Sort the receipts by month' if engine else None}, 'result': result, **extra}


def jobs_now():
    return [
        job('j1', 'running', 2 * MINUTE, engine='codex'),
        job('j2', 'completed', 4 * HOUR, command='receipts', result={'output': 'Sorted 42 receipts into 3 months.\nNothing was left over.', 'error': None, 'truncated': False, 'eventsTruncated': False}),
        job('j3', 'failed', DAY, command='backup', reasonCode='worker_offline', reason='The computer did not answer.', result={'output': None, 'error': 'No answer in 30 s', 'truncated': False, 'eventsTruncated': True}),
    ]


def cloud_now(mode):
    jobs = {'none': [], 'bot': [bot_job()], 'mine': [own_job()]}[mode]
    return {'enabled': True, 'persistent': True, 'budget': {'usedMs': 1110000, 'limitMs': None}, 'jobs': jobs,
            'notice': 'Cloud is opt-in. Copies use the latest owner-confirmed clean checkpoint; released copies pause with their files retained.',
            'computers': [{'id': 'c1', 'role': 'primary', 'state': 'running' if jobs else 'paused', 'problem': None, 'lease': None, 'botId': 'planner', 'sandbox': 'on', 'lastActivity': NOW,
                           'still': {'line': 'reading rail.example.com', 'version': 7, 'waiting': False}}]}


def bot_job():
    return {'id': 'cj-bot', 'requestId': 'run-1', 'owner': False, 'state': 'leased', 'created': NOW, 'computerId': 'c1', 'view': True, 'heldByYou': False, 'needsYou': True}


def own_job(request='mine', state='leased'):
    return {'id': 'cj-mine', 'requestId': request, 'owner': True, 'state': state, 'created': NOW, 'computerId': 'c1', 'view': False, 'heldByYou': False, 'needsYou': False}


def steps_now():
    def step(n, op, ago, decision='allowed', outcome='ok', **extra):
        return {'id': n, 'at': NOW - ago, 'jobId': 'cj-bot', 'computerId': 'c1', 'profile': 'general', 'actor': 'bot', 'op': op, 'host': 'rail.example.com', 'url': None, 'target': None, 'decision': decision,
                'outcome': outcome, 'revision': n, **extra}
    return [step(3, 'browse.click', MINUTE, target='Search fares'), step(2, 'browse.open', 2 * MINUTE, url='https://rail.example.com/fares?from=york'),
            step(1, 'browse.fill', 5 * MINUTE, target='Password', decision='denied', outcome='unavailable')]


def fresh(options):
    empty, mine = options.get('empty', False), options.get('mine', True)
    planner = {'id': 'planner', 'name': 'Planner', 'face': face('squircle', 'teal'), 'mine': mine, 'chat': None if options.get('noChat') else 'chat-planner',
               'entries': [('user', 'Can you book the train to Whitby?'), ('assistant', 'I found two trains with four seats together. Which train do you want, the 08:14 or the 10:02?')]}
    notes = {'id': 'notes', 'name': 'Notes', 'face': face('pebble', 'indigo'), 'mine': True, 'chat': 'chat-notes', 'entries': [('user', 'Note that the boiler is booked.'), ('assistant', 'Noted.')]}
    return {'bots': [planner, notes], 'work': [] if empty else work_now(), 'schedules': [] if empty else schedules_now(), 'requests': [] if empty else requests_now(), 'jobs': [] if empty else jobs_now(),
            'cloud': None if options.get('noCloud') or empty else cloud_now(options.get('cloud', 'none')), 'workers': [] if options.get('noWorkers') else [
                {'id': 'mac', 'name': 'Alex’s Mac', 'online': True, 'revoked': False}, {'id': 'old', 'name': 'Old laptop', 'online': False, 'revoked': False}],
            'attention': [] if empty else [{'chatId': 'chat-planner', 'kind': 'failure', 'target': 'job-j3', 'at': NOW - DAY, 'crossing': None, 'eventId': 3}],
            'lose': options.get('lose', 0), 'refuse': options.get('refuse'), 'audit': 40, 'mark': None, 'events': {'j1': [(1, 'session', {'status': 'Started Codex'}), (2, 'tool_start', {'text': 'Reading receipts/may'})]},
            'undo': {}, 'clears': {}, 'created': {}}


state = fresh({})


def find(bot_id):
    return next((bot for bot in state['bots'] if bot['id'] == bot_id), None)


def listed(bot):
    place = {'pinned': False, 'revision': 0, 'lastMessageAt': NOW - 600000 * (state['bots'].index(bot) + 1), 'lastMessageId': f'{bot["id"]}-2'}
    return {'id': bot['id'], 'name': bot['name'], 'face': bot['face'], 'faceCustom': True, 'owned': bot['mine'], 'provider': 'openai', 'model': 'gpt-5.5', 'created': '2026-11-01T09:00:00.000Z',
            'notificationsMuted': False, 'roster': place, 'activity': {'state': 'idle', 'label': '', 'since': None, 'needsYou': 0, 'chatId': bot['chat']}}


def full(bot):
    return {**listed(bot), 'formerNames': [], 'instructions': 'Plans the week and keeps Saturday free.',
            'access': {'mine': bot['mine'], 'owner': 'Alex Morgan' if bot['mine'] else 'Sam Rivera', 'limited': False, 'groupOnly': False, 'sharedWith': []}}


def chats():
    return [{'id': bot['chat'], 'botId': bot['id'], 'title': bot['name'], 'archived': False, 'busy': False, 'canSend': True, 'preview': 'Here it is.',
             'conversationModel': {'override': None, 'effective': {'provider': 'openai', 'model': 'gpt-5.5'}, 'revision': 0}} for bot in state['bots'] if bot['chat']]


def workspace(chat):
    planner = chat == 'chat-planner'
    return {'bots': [full(bot) for bot in state['bots']], 'chats': chats(), 'groups': [], 'viewer': {'owner': True}, 'workers': state['workers'], 'policyCards': [], 'approvals': [], 'models': [MODEL],
            'people': [{'key': 'me', 'name': 'Alex Morgan', 'email': 'design@example.com', 'you': True}], 'preferred': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'},
            'viewSettings': {'nerdView': False}, 'knowledge': [], 'compactions': [], 'settings': {'timezone': 'Europe/London'}, 'preferenceAudit': [],
            'attention': {'context': 'work-fixture', 'count': len(state['attention']), 'items': state['attention'], 'chats': []},
            'work': state['work'] if planner else [], 'schedules': state['schedules'], 'scheduleProposals': [], 'jobs': state['jobs'] if planner else [], 'artifacts': [],
            'cloud': state['cloud'] if planner else (None if state['cloud'] is None else {**state['cloud'], 'jobs': [], 'computers': []}),
            'modelSettings': {'jobs': {'new_bot': {'source': 'default', 'chosen': None, 'model': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'unavailable': False, 'elsewhere': None, 'revision': 0}}}}


def transcript(bot):
    entries = [{'id': i + 1, 'kind': 'botroom.input' if role == 'user' else 'pi.assistant', 'journalEntryId': None if role == 'user' else f'j{i}',
                'model': [{'role': role, 'content': text, 'timestamp': NOW - 900000 + i * 60000, 'messageTarget': {'entryId': str(i + 1), 'messageIndex': 0}}]} for i, (role, text) in enumerate(bot['entries'])]
    ids = [entry['id'] for entry in entries]
    return {'entries': entries, 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': len(ids), 'firstId': ids[0], 'lastId': ids[-1], 'hasEarlier': False, 'hasLater': False}}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def send(self, status, body, kind='application/json'):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def answer(self, data):
        self.send(200, {'data': data, 'meta': {'requestId': str(uuid.uuid4()), 'contractVersion': '1', 'epoch': EPOCH, 'cursor': '1'}})

    def refuse(self, status, code, message='No.'):
        self.send(status, {'error': {'code': code, 'message': message, 'retryable': False, 'requestId': str(uuid.uuid4())}})

    def changed(self, data):
        streams['version'] += 1
        if state['lose'] > 0:
            state['lose'] -= 1
            return self.refuse(503, 'unavailable', 'Could not connect to Botroom. Check again.')
        return self.answer(data)

    def do_GET(self):
        url = urlparse(self.path)
        path, query = unquote(url.path), parse_qs(url.query)
        with lock:
            if path == '/__posts':
                return self.answer(posts)
            if path == '/__reads':
                return self.answer([{'path': item} for item in reads])
            if path == '/__schedules':
                return self.answer(state['schedules'])
            if path != '/api/v1/events':
                reads.append(path)
            if path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if path == '/api/v1/state':
                return self.answer({'bots': [listed(bot) for bot in state['bots']], 'chats': chats(), 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': len(state['attention'])}})
            if path == '/api/v1/attention':
                return self.answer({'context': 'work-fixture', 'chats': [], 'received': [], 'unread': [], 'items': state['attention']})
            if path == '/api/v1/workspace':
                return self.answer(workspace(query.get('chat', [None])[0]))
            if path.endswith('/requests'):
                rows = state['requests'] if '/chat-planner/' in path else []
                offset = int(query.get('offset', ['0'])[0])
                page = rows[offset:offset + 40]
                return self.answer({'available': find('planner')['mine'], 'requests': page if find('planner')['mine'] else [], 'total': len(rows), 'counts': {},
                                    'nextOffset': offset + 40 if offset + 40 < len(rows) else None})
            if path.endswith('/computer/still'):
                return self.send(200, png((201, 224, 214)), 'image/png')
            if path.endswith('/computer/actions'):
                if not find(path.split('/')[4])['mine']:
                    return self.refuse(403, 'operation_denied')
                return self.answer({'actions': steps_now() if '/planner/' in path and state['cloud'] else []})
            if path.startswith('/api/v1/jobs/') and path.endswith('/events'):
                after = int(query.get('after', ['0'])[0])
                return self.answer({'events': [{'id': n, 'kind': kind, 'payload': payload, 'created': NOW} for n, kind, payload in state['events'].get(path.split('/')[4], []) if n > after]})
            parts = path.split('/')
            if path.endswith('/transcript'):
                bot = next((bot for bot in state['bots'] if bot['chat'] == parts[4]), None)
                return self.answer(transcript(bot)) if bot else self.refuse(404, 'not_found', 'Chat not found.')
            if path != '/api/v1/events':
                return self.refuse(404, 'not_found')
            seen = streams['version']
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        try:
            while True:
                if streams['version'] != seen:
                    seen = streams['version']
                    event = {'type': 'chat.updated', 'epoch': EPOCH, 'cursor': str(seen + 1), 'resources': {'chatId': 'chat-planner'}, 'data': {}}
                    self.wfile.write(f'event: chat.updated\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': work fixture\n\n')
                self.wfile.flush()
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def schedule(self, path, data):
        parts = path.split('/')
        held = next((item for item in state['schedules'] if item['id'] == parts[4]), None)
        if not held:
            return self.refuse(404, 'not_found', 'Schedule not found.')
        action = parts[5]
        if action == 'run':
            return self.changed({'scheduleId': held['id'], 'occurrenceId': 'o', 'replayed': False})
        if action == 'enabled':
            held['enabled'] = data['enabled']
            return self.changed(held)
        if not held['runsAsYou']:
            return self.refuse(403, 'operation_denied', 'Set up by someone else.')
        if 'expectedRevision' in data and data['expectedRevision'] != held['revision']:
            return self.refuse(409, 'stale_revision', 'This schedule changed since you opened it.')
        state['audit'] += 1
        state['undo'][state['audit']] = json.loads(json.dumps(held))
        if action == 'standing':
            held['spec']['standing'] = data['standing']
            held['revision'] += 1
            return self.changed({'schedule': held, 'changed': True, 'revision': held['revision']})
        if action == 'edit':
            held.update(prompt=data['prompt'], spec=data['spec'], revision=held['revision'] + 1)
            return self.changed({'schedule': held, 'changed': True, 'auditId': state['audit'], 'revision': held['revision']})
        state['schedules'].remove(held)
        return self.changed({'deleted': True, 'botId': 'planner', 'auditId': state['audit'], 'revision': held['revision']})

    def computer(self, action, data):
        jobs = state['cloud']['jobs']
        held = next((item for item in jobs if item['id'] == data.get('jobId')), None)
        if action == 'acquire':
            if not any(item['owner'] for item in jobs):
                jobs.append(own_job(data['requestId']))
            return self.changed({'status': 'leased', 'jobId': 'cj-mine', 'computerId': 'c1', 'providerId': 'p', 'leaseId': 'l', 'generation': 1, 'deadline': NOW + HOUR})
        if not held:
            return self.refuse(400, 'invalid_input', 'Computer job is not in this conversation.')
        if action == 'actions':
            step = data['action']
            if step['type'] == 'screenshot':
                return self.answer({'mimeType': 'image/png', 'data': base64.b64encode(png((222, 214, 190), state['mark'])).decode()})
            if step['type'] == 'shell':
                return self.changed({'exitCode': 0, 'output': f'ran: {step["command"]}\nreceipts  notes.txt', 'truncatedAtBytes': 65536})
            if step['type'] == 'click':
                state['mark'] = (step['x'], step['y'])
            return self.changed({'ok': True})
        if action == 'takeover':
            held['heldByYou'] = True
            return self.changed({'controller': 'person:me', 'revision': 1})
        if action == 'handback':
            held['heldByYou'] = False
            return self.changed({'controller': 'bot', 'revision': 2})
        held['state'] = 'completed'
        return self.changed({'computerId': 'c1', 'state': 'paused', 'retained': True, 'paused': True})

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        with lock:
            if path == '/__reset':
                state.clear()
                state.update(fresh(data))
                posts.clear()
                reads.clear()
                streams['version'] += 1
                return self.answer({'ok': True})
            if path == '/__edit':
                held = next(item for item in state['schedules'] if item['id'] == data['id'])
                held.update(prompt=data['prompt'], revision=held['revision'] + 1)
                return self.answer(held)
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': []})
            if path == '/api/v1/schedules/preview':
                return self.answer({'occurrences': [NOW + DAY * n for n in range(1, 6)]})
            posts.append({'path': path, 'body': data})
            if state['refuse']:
                return self.refuse(400, 'invalid_input', state['refuse'])
            if path == '/api/v1/desks':
                find(data['botId'])['chat'] = f'chat-{data["botId"]}'
                return self.answer({'chat': chats()[0], 'operation': {'id': data['operationId'], 'replayed': False}})
            if path.endswith('/question-feedback'):
                held = next(item for item in state['requests'] if item['id'] == data['requestId'])
                held['unneeded'] = True
                return self.changed({'requestId': data['requestId'], 'unneeded': True})
            if path.startswith('/api/v1/schedules/'):
                return self.schedule(path, data)
            if path.endswith('/schedules'):
                held = state['created'].get(data['requestId'])
                if not held:
                    held = schedule(f'new-{len(state["created"])}', data['prompt'], data['spec'], revision=1)
                    state['created'][data['requestId']] = held
                    state['schedules'].append(held)
                return self.changed({'schedule': held, 'replayed': False})
            if path == '/api/v1/preferences/undo':
                before = state['undo'].pop(data['id'])
                state['schedules'] = [item for item in state['schedules'] if item['id'] != before['id']] + [before]
                return self.changed({'undone': True})
            if '/bot-computer/' in path:
                return self.computer(path.split('/')[-1], data)
            if path.endswith('/computer/clear'):
                held = state['clears'].get(data['operationId'])
                state['clears'][data['operationId']] = True
                return self.changed({'operationId': data['operationId'], 'botId': 'planner', 'status': 'cleared' if held else 'clearing', 'pendingHosts': 0 if held else 1, 'message':
                                     'Computer files and website sign-ins cleared. Your chats and Library copies stay.' if held else
                                     'Clearing computer files and website sign-ins. The bot cannot use its computer until every host confirms removal.'})
            if path.startswith('/api/v1/jobs/'):
                held = next(item for item in state['jobs'] if item['id'] == path.split('/')[4])
                held['status'] = 'cancelled'
                return self.changed({'id': held['id'], 'status': 'cancelled'})
            if path.endswith('/jobs'):
                given = data['job']
                state['jobs'].insert(0, {**job(f'made-{len(state["jobs"])}', 'queued', 0, engine=given.get('engine'), command=given.get('command')), 'workerId': None})
                state['jobs'][0]['input'].update(workspaceId=given['workspaceId'], prompt=given.get('prompt'))
                return self.changed({'id': state['jobs'][0]['id'], 'status': 'queued'})
            if path.endswith('/native-sessions/reset'):
                return self.changed({'reset': True, 'notice': 'Future work starts a fresh native context.'})
        return self.refuse(403, 'forbidden')


print(f'Synthetic work and computer fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
