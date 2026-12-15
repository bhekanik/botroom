"""Synthetic account for Memory, Library and pages. It keeps note revisions, can lose one reply, and serves a page host on localhost and a card that both try to reach the app."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse
import argparse
import copy
import json
import threading
import time
import uuid

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35981)
args = parser.parse_args()

MODELS = [
    {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5', 'tier': 'strongest', 'contextWindow': 400000, 'input': ['text', 'image']},
    {'provider': 'openai', 'id': 'gpt-5.5-mini', 'name': 'GPT-5.5 mini', 'tier': 'fast', 'contextWindow': 400000, 'input': ['text', 'image']},
    {'provider': 'openrouter', 'id': 'anthropic/claude-sonnet-5.5', 'name': 'Claude Sonnet 5.5', 'payPerUse': True, 'lab': 'Anthropic', 'input': ['text', 'image'],
     'contextWindow': 1000000, 'price': {'input': 3, 'output': 15, 'cacheRead': 0.3}},
]
for model in MODELS:
    for key, value in {'payPerUse': False, 'overCap': False, 'needsSignIn': False, 'custom': False, 'visible': True, 'older': False}.items():
        model.setdefault(key, value)

BODIES = ['blob', 'pebble', 'squircle', 'capsule', 'drop', 'shield', 'hexagon', 'diamond', 'star', 'cloud', 'heart', 'clover']
COLORS = ['ivory', 'graphite', 'red', 'tangerine', 'amber', 'green', 'teal', 'sky', 'indigo', 'violet', 'magenta']
lock = threading.Lock()
posts = []
web = []
opened = []
streams = {'version': 0}
EPOCH = '00000000-0000-4000-8000-000000000001'
NOW = int(time.time() * 1000)


def seeded(bot_id):
    h = 0x811c9dc5
    for unit in bot_id:
        h = ((h ^ ord(unit)) * 0x01000193) & 0xffffffff
    return {'v': 1, 'body': BODIES[h % len(BODIES)], 'color': COLORS[(h >> 8) % len(COLORS)], 'eyes': 'pill', 'eyeScale': 1}


def made(bot_id, name, face=None, instructions='', chat=True, mine=True, shared=()):
    return {'id': bot_id, 'name': name, 'formerNames': [], 'instructions': instructions, 'provider': 'openai', 'model': 'gpt-5.5',
            'face': face or seeded(bot_id), 'faceCustom': face is not None, 'mine': mine, 'sharedWith': list(shared), 'muted': False,
            'chat': f'chat-{bot_id}' if chat else None, 'entries': [], 'created': '2026-11-01T09:00:00.000Z'}


def face(body, color, eyes='pill'):
    return {'v': 1, 'body': body, 'color': color, 'eyes': eyes, 'eyeScale': 1}


PAGE_ID = '0123456789abcdef0123456789abcdef'
OTHER_PAGE = 'fedcba9876543210fedcba9876543210'
CARD_POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts"
PAGE_POLICY = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts"
PROBE = "fetch('http://127.0.0.1:%d/api/v1/state',{credentials:'include'}).catch(()=>0);const f=document.createElement('iframe');f.src='http://127.0.0.1:%d/api/v1/attention';document.body.append(f);setTimeout(()=>{location.href='http://127.0.0.1:%d/api/v1/workspace'},200);" % (args.port, args.port, args.port)
STYLE = 'body{font:16px/1.5 -apple-system,sans-serif;margin:0;padding:20px;background:Canvas;color:CanvasText}:root{color-scheme:light dark}'
DAY = 86400000
FILES = {'f1': ('Boiler service notes.md', b'# Boiler service\n\nThe service is on Tuesday at 09:00. The engineer needs the airing cupboard clear.\n', 'saved'),
         'f2': ('School run.csv', b'day,time\nMonday,08:20\nTuesday,08:20\n', 'job'),
         'f3': ('Holiday budget.html', b'<!doctype html><title>Budget</title><h1>Budget</h1><p id="p">Still</p><script>document.getElementById("p").textContent="Ran"</script>', 'saved')}


def note(key, title, body, kind='fact', tags=(), scope='private', editable=True, revision=1):
    return {'id': key, 'revision': revision, 'title': title, 'body': body, 'type': kind, 'tags': list(tags), 'links': [], 'claim': 'observation', 'eventTime': None, 'validFrom': None,
            'validUntil': None, 'confidence': 1, 'sensitivity': 'ordinary', 'scope': scope, 'observed': '2026-11-30T10:00:00.000Z', 'editable': editable,
            'sources': [{'chatId': 'chat-planner', 'entryId': 2, 'timestamp': NOW - DAY}] if editable else [], 'citation': f'knowledge:{key}@{revision}'}


def notes_now():
    return [
        note('11111111-1111-4111-8111-111111111111', 'The boiler is serviced every May', 'Northgate Heating does it. They need the airing cupboard clear the evening before.', tags=['home/heating'], revision=3),
        note('22222222-2222-4222-8222-222222222222', 'School run starts at 08:20', 'Leave by 08:05 when it rains.', kind='project', tags=['school', 'family/mornings']),
        note('33333333-3333-4333-8333-333333333333', 'Bins go out on Wednesday night', 'Recycling one week, general the next.', scope='shared', editable=False, kind='concept'),
    ]


def compaction():
    return {'id': 'cmp-7', 'chatId': 'chat-planner', 'status': 'recorded', 'reason': 'threshold', 'generation': 2, 'coveredCount': 48, 'keptEntryId': 'reply-41', 'created': NOW - DAY,
            'summary': '<summary>\nThe household is planning May: the boiler service, the school trip and a weekend away. Planner keeps Saturday free, asks before it moves anything that another person booked, and has the dentist on Thursday.\nOpen: book the train, confirm the cat sitter, and check the trip form.\n</summary>',
            'pinned': {'openWork': 2}, 'audit': {'keptEntries': 12, 'trigger': 'threshold', 'quality': 'degraded', 'reason': 'One date is missing.', 'coveredAt': {'from': NOW - 12 * DAY, 'to': NOW - 2 * DAY}}}


def page(key, title, **change):
    return {'id': key, 'botId': 'planner', 'botName': 'Planner', 'chatId': 'chat-planner', 'title': title, 'visibility': 'owner', 'version': 2, 'keep': False, 'expiresAt': NOW + 5 * DAY, 'created': NOW - DAY,
            'updated': NOW - 3 * 3600000, 'removed': None, 'removedReason': None, 'link': f'http://localhost:{args.port}/p/{key}/', 'fromCall': None, 'scriptsOff': False, **change}


def library_now():
    ages = {'f1': 2 * 3600000, 'f2': 3 * DAY, 'f3': 12 * DAY}
    rows = [{'id': key, 'jobId': 'saved:1', 'name': name, 'bytes': len(data), 'created': NOW - ages[key], 'chatId': 'chat-planner', 'kind': kind, 'hash': 'x', 'mine': True} for key, (name, data, kind) in FILES.items()]
    rows[0]['inputEntryId'] = '2'
    rows[1].pop('mine')
    return rows + [{'id': 'l1', 'jobId': 'link:1', 'name': 'Holiday budget', 'bytes': 0, 'created': NOW - 4 * DAY, 'chatId': 'chat-planner', 'kind': 'link', 'url': 'https://docs.example.com/budget', 'source': 'Google Drive', 'mine': True, 'request': 3}]


def fresh(empty=False, mine=True, people=True):
    planner = made('planner', 'Planner', face('squircle', 'teal'), 'Plans the week.\n\nKeeps Saturday free and puts the long jobs first. Ask before it moves anything that another person booked.', mine=mine)
    planner['entries'] = [('user', 'Can you plan the weekend?'), ('assistant', [{'type': 'text', 'text': 'Here is the plan for the weekend, and the train times beside it.'},
                          {'type': 'toolCall', 'id': 'page-1', 'name': 'publish_page', 'arguments': {'title': 'Weekend plan'}}, {'type': 'toolCall', 'id': 'card-1', 'name': 'show_html', 'arguments': {'title': 'Train times'}}]),
                          ('page-1', json.dumps({'status': 'published', 'id': PAGE_ID, 'title': 'Weekend plan', 'link': f'http://localhost:{args.port}/p/{PAGE_ID}/'})), ('card-1', json.dumps({'shown': True, 'title': 'Train times'}))]
    notes = made('notes', 'Notes', face('pebble', 'indigo'), 'Writes down what Planner decides and asks Planner when a date is missing.')
    notes['entries'] = [('user', 'Note that the boiler service is booked.'), ('assistant', 'Noted.')]
    return {'notes': [] if empty else notes_now(), 'cards': [], 'library': [] if empty else library_now(), 'pages': [] if empty else [page(PAGE_ID, 'Weekend plan'), page(OTHER_PAGE, 'Old packing list', removed=NOW - DAY, removedReason='expired', expiresAt=NOW - DAY)],
            'compact': not empty, 'bots': [planner, notes], 'audit': [], 'next': 10, 'lose': 0, 'delay': 0, 'refuse': None,
            'people': [{'key': 'me', 'name': 'Alex Morgan', 'email': 'design@example.com', 'you': True}] + ([
                {'key': 'sam', 'name': 'Sam Rivera', 'email': 'sam@example.com', 'you': False},
                {'key': 'kit', 'name': 'Kit Okafor', 'email': None, 'you': False}] if people else [])}


state = fresh()


def find(bot_id):
    return next((bot for bot in state['bots'] if bot['id'] == bot_id), None)


def revision(key):
    return max([row['id'] for row in state['audit'] if row['setting'] == key], default=0)


def record(key, before, after):
    state['next'] += 1
    state['audit'].append({'id': state['next'], 'setting': key, 'actor': 'human', 'created': NOW, 'beforeValue': json.dumps(before), 'afterValue': json.dumps(after)})
    return state['next']


def place(bot):
    last = len(bot['entries'])
    return {'pinned': False, 'revision': 0, 'lastMessageAt': NOW - 600000 * (state['bots'].index(bot) + 1), 'lastMessageId': f'{bot["id"]}-{last}'}


def listed(bot):
    return {'id': bot['id'], 'name': bot['name'], 'face': bot['face'], 'faceCustom': bot['faceCustom'], 'owned': bot['mine'], 'provider': bot['provider'], 'model': bot['model'],
            'created': bot['created'], 'notificationsMuted': bot['muted'], 'roster': place(bot), 'activity': {'state': 'idle', 'label': '', 'since': None, 'needsYou': 0, 'chatId': bot['chat']}}


def full(bot):
    names = {person['key']: person['name'] for person in state['people']}
    return {**listed(bot), 'formerNames': bot['formerNames'], 'instructions': bot['instructions'],
            'access': {'mine': bot['mine'], 'owner': 'Alex Morgan' if bot['mine'] else 'Sam Rivera', 'limited': False, 'groupOnly': False,
                       'sharedWith': [{'key': key, 'name': names.get(key)} for key in bot['sharedWith']]}}


def chats():
    return [{'id': bot['chat'], 'botId': bot['id'], 'title': bot['name'], 'archived': False, 'busy': False, 'canSend': True,
             'preview': "Here is the plan." if bot['entries'] else '', 'conversationModel': {'override': None, 'effective': {'provider': bot['provider'], 'model': bot['model']}, 'revision': 0}}
            for bot in state['bots'] if bot['chat']]


def workspace(chat):
    bot = next((bot for bot in state['bots'] if bot['chat'] == chat), None) if chat else None
    keys = {f'{setting}:{bot["id"]}' for setting in ('name', 'model', 'responsibility', 'face')} if bot else set()
    return {'bots': [full(bot) for bot in state['bots']], 'chats': chats(), 'groups': [], 'viewer': {'owner': True}, 'workers': [], 'policyCards': state['cards'], 'approvals': [], 'jobs': [],
            'models': MODELS, 'people': state['people'], 'preferred': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'viewSettings': {'nerdView': False},
            'knowledge': state['notes'] if bot and bot['id'] == 'planner' else [], 'compactions': [compaction()] if bot and bot['id'] == 'planner' and state['compact'] else [],
            'context': {'state': 'condensed', 'technical': {'contextWindow': 400000, 'lastInputTokens': 82400, 'warnAt': 1, 'compactAt': 340000}}, 'settings': {'timezone': 'Europe/London'},
            'preferenceAudit': [row for row in state['audit'] if row['setting'] in keys],
            'modelSettings': {'jobs': {'new_bot': {'source': 'default', 'chosen': None, 'model': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'unavailable': False, 'elsewhere': None, 'revision': 0}}}}


def transcript(bot):
    entries = []
    for index, (role, text) in enumerate(bot['entries']):
        if role not in ('user', 'assistant'):
            entries.append({'id': index + 1, 'kind': 'pi.tool', 'model': [{'role': 'toolResult', 'toolCallId': role, 'isError': False, 'content': [{'type': 'text', 'text': text}]}]})
            continue
        entries.append({'id': index + 1, 'kind': 'botroom.input' if role == 'user' else 'pi.assistant', 'journalEntryId': None if role == 'user' else f'j{index}',
                        'model': [{'role': role, 'content': text, 'timestamp': NOW - 900000 + index * 60000, 'messageTarget': {'entryId': str(index + 1), 'messageIndex': 0}}]})
    ids = [entry['id'] for entry in entries]
    return {'entries': entries, 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': len(ids), 'firstId': ids[0] if ids else None, 'lastId': ids[-1] if ids else None, 'hasEarlier': False, 'hasLater': False}}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def send(self, status, body, kind='application/json', headers=()):
        raw = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(raw)))
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(raw)

    def answer(self, data, status=200):
        self.send(status, {'data': data, 'meta': {'requestId': str(uuid.uuid4()), 'contractVersion': '1', 'epoch': EPOCH, 'cursor': '1'}})

    def refuse(self, status, code, message='No.'):
        self.send(status, {'error': {'code': code, 'message': message, 'retryable': False, 'requestId': str(uuid.uuid4())}})

    def changed(self, data, status=200):
        streams['version'] += 1
        if state['lose'] > 0:
            state['lose'] -= 1
            return self.refuse(503, 'unavailable', 'Could not connect to Botroom. Check again.')
        return self.answer(data, status)

    def do_GET(self):
        url = urlparse(self.path)
        path, query = unquote(url.path), parse_qs(url.query)
        host = (self.headers.get('Host') or '').split(':')[0]
        with lock:
            if path == '/__posts':
                return self.answer(posts)
            if path == '/__web':
                return self.answer([{'path': item} for item in web])
            if path == '/__notes':
                return self.answer(state['notes'])
            if path == '/__pages':
                return self.answer(state['pages'])
            if host == 'localhost':
                return self.page_host(path)
            if 'Mozilla' in (self.headers.get('User-Agent') or ''):
                web.append(path)
            if path == '/api/pages/open':
                key = query.get('page', [''])[0]
                opened.append(key)
                return self.send(302, b'', headers=[('Location', f'http://localhost:{args.port}/_open?g=once-{len(opened)}')])
            if path == '/api/v1/pages':
                return self.answer({'pages': state['pages'], 'expiryDays': 30, 'networkAllowed': False, 'pagesHost': 'localhost'})
            if path.endswith('/library') and path.startswith('/api/v1/bots/'):
                return self.answer({'artifacts': state['library'] if '/planner/' in path else []})
            if path.startswith('/api/v1/resources/artifact:'):
                held = FILES.get(path.split(':')[1].split('/')[0])
                if not held:
                    return self.refuse(404, 'not_found', 'Resource not found.')
                return self.send(200, held[1], 'application/octet-stream', [('Content-Disposition', 'attachment')])
            if path.endswith('/html-card'):
                dark = query.get('theme', ['dark'])[0] == 'dark'
                colors = ('#0A0A0A', '#F2F2F2', '#151515') if dark else ('#FAFAFA', '#0F0F0F', '#FFFFFF')
                body = f"<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><style>body{{font:16px/1.5 -apple-system,sans-serif;margin:0;padding:20px;background:{colors[0]};color:{colors[1]}}}div{{background:{colors[2]};padding:14px 16px;border-radius:14px;margin:0 0 10px}}</style><h1>Train times</h1><div>08:14 · York to Whitby</div><div>10:02 · York to Whitby</div><p id=s>Scripts off</p><script>document.getElementById('s').textContent='Scripts on';{PROBE}</script>"
                return self.send(200, body.encode(), 'text/html; charset=utf-8', [('Content-Security-Policy', CARD_POLICY)])
            if '/knowledge' in path:
                return self.knowledge(path, query)
            if path == '/__bots':
                return self.answer([full(bot) for bot in state['bots']])
            if path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read', 'bot.create'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if path == '/api/v1/state':
                return self.answer({'bots': [listed(bot) for bot in state['bots']], 'chats': chats(), 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': 0}})
            if path == '/api/v1/attention':
                return self.answer({'context': 'library-fixture', 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []})
            if path == '/api/v1/workspace':
                chat = query.get('chat', [None])[0]
                if chat and not any(bot['chat'] == chat for bot in state['bots']):
                    return self.refuse(404, 'not_found', 'Chat not found.')
                return self.answer(workspace(chat))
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
                    event = {'type': 'settings.changed', 'epoch': EPOCH, 'cursor': str(seen + 1), 'resources': {}, 'data': {'key': 'names'}}
                    self.wfile.write(f'event: settings.changed\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': profile fixture\n\n')
                self.wfile.flush()
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def page_host(self, path):
        if path.startswith('/_open'):
            return self.send(302, b'', headers=[('Location', '/'), ('Set-Cookie', 'botroom_page=fixture; Path=/; HttpOnly; SameSite=Lax')])
        if path == '/_c/token/index.html':
            body = f"<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><style>{STYLE}</style><h1>Weekend plan</h1><p>Saturday: the train at 08:14.</p><p>Sunday: the beach, then home.</p><script>{PROBE}</script>"
            return self.send(200, body.encode(), 'text/html; charset=utf-8', [('Content-Security-Policy', PAGE_POLICY)])
        if path == '/':
            if 'botroom_page=fixture' not in (self.headers.get('Cookie') or ''):
                return self.send(200, f"<script>location.replace('http://127.0.0.1:{args.port}/api/pages/open?page={PAGE_ID}')</script>".encode(), 'text/html')
            body = f"<!doctype html><meta name=viewport content='width=device-width,initial-scale=1'><style>{STYLE}body{{padding:0}}header{{padding:8px 14px;border-bottom:1px solid #8885;font-size:13px}}iframe{{border:0;width:100%;height:80vh}}</style><header>Planner · Weekend plan · v2</header><iframe sandbox='allow-scripts' src='/_c/token/index.html'></iframe>"
            return self.send(200, body.encode(), 'text/html; charset=utf-8', [('X-Frame-Options', 'DENY')])
        return self.send(404, b'Not found.', 'text/plain')

    def knowledge(self, path, query):
        if path.endswith('/export'):
            return self.answer({'version': 1, 'notes': [json.dumps(item) for item in state['notes']]})
        if '/notes/' in path:
            held = next((item for item in state['notes'] if item['id'] == path.split('/')[-1]), None)
            return self.answer(held) if held else self.refuse(400, 'invalid_input', 'Knowledge not found in this bot scope.')
        words = query.get('q', [''])[0].lower().split()
        return self.answer({'notes': [item for item in state['notes'] if all(word in f'{item["title"]} {item["body"]} {" ".join(item["tags"])}'.lower() for word in words)]})

    def remember(self, path, data):
        if path.endswith('/rebuild') or path.endswith('/restore'):
            return self.changed({'indexed': len(state['notes'])})
        if path.endswith('/notes'):
            change = data['note']
            held = next((item for item in state['notes'] if item['id'] == data.get('id')), None)
            if data.get('id') and (not held or held['revision'] != data['expectedRevision']):
                return self.refuse(400, 'invalid_input', 'Knowledge revision changed or is no longer active.')
            if any(item['title'].lower() == change['title'].strip().lower() and item is not held for item in state['notes']):
                return self.refuse(400, 'invalid_input', 'Existing knowledge; read and extend with its revision, or retain a distinctly titled contradiction.')
            if held:
                held.update(change, revision=held['revision'] + 1, scope='private')
                return self.changed(held)
            made = note(str(uuid.uuid4()), change['title'].strip(), change['body'], change['type'], change['tags'])
            state['notes'].insert(0, made)
            return self.changed(made)
        key = path.split('/')[-2]
        held = next((item for item in state['notes'] if item['id'] == key), None)
        if not held or held['revision'] != data['expectedRevision']:
            return self.refuse(400, 'invalid_input', 'Knowledge revision changed.')
        if path.endswith('/forget'):
            state['notes'].remove(held)
            return self.changed({'id': key, 'revision': held['revision'] + 1, 'status': 'superseded' if data.get('replacement') else 'forgotten'})
        payload = {'kind': 'knowledge', 'id': key, 'expectedRevision': held['revision'], 'scope': 'workspace-shared', 'content': {'title': held['title'], 'body': held['body']}}
        state['cards'].append({'id': f'share-{key}', 'chatId': 'chat-planner', 'status': 'pending', 'created': NOW, 'deadline': NOW + DAY, 'fingerprint': 'x', 'payload': payload})
        return self.changed({'id': f'share-{key}', 'chatId': 'chat-planner', 'requestKey': data['requestId'], 'fingerprint': 'x', 'revision': 1, 'status': 'pending', 'deadline': NOW + DAY, 'created': NOW, 'payload': payload})

    def publish(self, path, data):
        key, action = path.split('/')[4:6]
        held = next(item for item in state['pages'] if item['id'] == key)
        if data['context'] != 'library-fixture':
            return self.refuse(409, 'stale_cursor', 'Account session changed. Refresh before changing a page.')
        if action == 'visibility':
            held['visibility'] = data['visibility']
        elif action == 'keep':
            held.update(keep=data['keep'], expiresAt=None if data['keep'] else NOW + 30 * DAY)
        else:
            held.update(removed=NOW, removedReason='deleted')
        return self.changed({'page': held})

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        with lock:
            if path == '/__reset':
                state.clear()
                state.update(fresh(data.get('empty', False), data.get('mine', True), data.get('people', True)))
                state['lose'] = data.get('lose', 0)
                state['delay'] = data.get('delay', 0)
                state['refuse'] = data.get('refuse')
                posts.clear()
                web.clear()
                opened.clear()
                streams['version'] += 1
                return self.answer({'ok': True})
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': []})
            posts.append({'path': path, 'body': data})
            if state['delay']:
                time.sleep(state['delay'])
            if state['refuse']:
                return self.refuse(400, 'invalid_input', state['refuse'])
            if '/knowledge/' in path:
                return self.remember(path, data) if find('planner')['mine'] else self.refuse(403, 'operation_denied', 'Only this bot’s owner can change it.')
            if path.startswith('/api/v1/pages/'):
                return self.publish(path, data)
            if path.startswith('/api/v1/library/'):
                state['library'] = [item for item in state['library'] if item['id'] != path.split('/')[4]]
                return self.changed({'id': path.split('/')[4], 'removed': True})
        return self.refuse(403, 'forbidden')


print(f'Synthetic memory and library fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
