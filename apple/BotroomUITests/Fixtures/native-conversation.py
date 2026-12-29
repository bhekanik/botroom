"""Synthetic account for the conversation's own records, files, cards, links, search and groups. It holds no real data and can lose or refuse one change."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse
import argparse
import datetime
import hashlib
import json
import math
import struct
import threading
import time
import uuid
import wave

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=36015)
parser.add_argument('--recording')
args = parser.parse_args()

EPOCH = '00000000-0000-4000-8000-000000000001'
CONTEXT = 'conversation-fixture'
NOW = int(time.time() * 1000)
MINUTE = 60_000
DAY = 86_400_000
PAGE = '0123456789abcdef0123456789abcdef'
FACES = {'planner': ('Planner', 'squircle', 'teal'), 'chef': ('Chef', 'cloud', 'green'), 'garden': ('Garden', 'clover', 'violet')}
FILE_LINKED, FILE_READY, FILE_GONE = (f'{n}0000000-0000-4000-8000-000000000000' for n in (1, 2, 3))
CARD_HTML = '<!doctype html>\n<h1>Weekend</h1>\n<p>Saturday: the train at 08:14.</p>\n<p>Sunday: the beach, then home.</p>'
CARD_POLICY = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts"
MODELS = [{'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5', 'curated': True, 'visible': True, 'older': False}]
lock = threading.Lock()
state = {}
posts = []
streams = {'version': 0}


def user(number, text, at, attachments=None):
    return {'id': number, 'kind': 'botroom.input', 'conversationId': 2, 'journalEntryId': f'message-{number}', 'data': {'runId': f'run-{number}', **({'attachments': attachments} if attachments else {})},
            'model': [{'role': 'user', 'content': text, 'timestamp': at, 'messageTarget': {'entryId': str(number), 'messageIndex': 0}}]}


def said(number, text, at, calls=()):
    return {'id': number, 'kind': 'pi.assistant', 'conversationId': 2, 'journalEntryId': f'reply-{number}',
            'model': [{'role': 'assistant', 'content': [*([{'type': 'text', 'text': text}] if text else []), *calls], 'timestamp': at, 'messageTarget': {'entryId': str(number), 'messageIndex': 0}}]}


def answered(number, call, tool, text, at):
    return {'id': number, 'kind': 'pi.tool-result', 'conversationId': 2, 'data': {'diagnostics': []},
            'model': [{'role': 'toolResult', 'toolCallId': call, 'toolName': tool, 'isError': False, 'timestamp': at, 'content': [{'type': 'text', 'text': text}] if text else [],
                       'messageTarget': {'entryId': str(number), 'messageIndex': 0}}]}


def call(key, name, **arguments):
    return {'type': 'toolCall', 'id': key, 'name': name, 'arguments': arguments}


def conversation():
    base = NOW - 60 * MINUTE
    rows = []
    for index in range(1, 41):
        rows.append(user(index, f'Question {index} about the garden plan', base - (41 - index) * MINUTE) if index % 2 else said(index, f'Answer {index}. The beds are ready for planting.', base - (41 - index) * MINUTE))
    rows += [
        user(41, 'I have two children, and call yourself Planner from now on.', base + MINUTE,
             [{'id': FILE_LINKED, 'name': 'lease.txt', 'mime': 'text/plain', 'bytes': 2048, 'status': state['files'][FILE_LINKED]}]),
        said(42, '', base + 2 * MINUTE, [call('rename-1', 'rename_self')]),
        answered(43, 'rename-1', 'rename_self', '', base + 3 * MINUTE),
        said(44, f'Done. See [the first answer](http://127.0.0.1:{args.port}/b/planner/c/chat-planner?card=received-2) and [Chef](http://127.0.0.1:{args.port}/b/chef).', base + 4 * MINUTE),
        user(45, 'Draw the weekend.', base + 10 * MINUTE),
        said(46, state['weekend'], base + 11 * MINUTE, [call('card-1', 'show_html', title='Weekend', html=CARD_HTML)]),
        answered(47, 'card-1', 'show_html', json.dumps({'shown': True, 'title': 'Weekend', 'bytes': len(CARD_HTML)}), base + 12 * MINUTE),
    ]
    for index, text in enumerate(state['sent']):
        rows.append(user(100 + 2 * index, text, NOW + index * 2000))
        rows.append(said(101 + 2 * index, 'Noted. I will keep Saturday free.', NOW + index * 2000 + 1000))
    return rows


def saved_row():
    return {'id': 'a1', 'text': 'Has two children', 'category': 'family', 'sensitive': False, 'pinned': False, 'origin': 'chat', 'botId': 'planner', 'chatId': 'chat-planner', 'entryId': '41',
            'created': NOW - 59 * MINUTE + 5000, 'confirmed': NOW, 'revision': 3, 'removed': False, 'forgotten': False, 'quote': 'I have two children', 'earlier': []}


def fresh(options):
    state.clear()
    state.update({
        'saved': saved_row(), 'files': {FILE_LINKED: 'linked', FILE_READY: 'ready', FILE_GONE: 'deleted'}, 'pages': [], 'sent': [], 'library': [], 'timezone': 'Asia/Tokyo', 'next': 20,
        'audit': [{'id': 8, 'setting': 'name:planner', 'actor': 'bot', 'created': NOW - 60 * MINUTE + 2 * MINUTE + 30_000,
                   'beforeValue': json.dumps({'name': 'Butler', 'aliases': []}), 'afterValue': json.dumps({'name': 'Planner', 'aliases': [{'name': 'Butler', 'since': NOW - 58 * MINUTE}]})},
                  {'id': 5, 'setting': 'timezone', 'actor': 'bot', 'created': NOW - 3 * 3600_000, 'beforeValue': '"Europe/London"', 'afterValue': '"Asia/Tokyo"'}],
        'weekend': options.get('weekend', 'Here is the weekend.'),
        'lose': options.get('lose', 0), 'refuse': options.get('refuse'), 'unread': 2, 'waiting': bool(options.get('waiting')), 'card': bool(options.get('waiting')), 'autoRead': bool(options.get('autoRead')),
        'speed': 1, 'group': [{'id': 'm1', 'kind': 'person', 'at': NOW - 20 * MINUTE, 'body': 'Could we make lunch easy on Saturday?', 'authorName': 'Sam', 'author': 'sam', 'you': False, 'addressed': ['chef']},
                              {'id': 'b1', 'kind': 'bot', 'at': NOW - 19 * MINUTE, 'body': 'A tray of roast vegetables would work. Both can be prepared in the morning.', 'botId': 'chef', 'chatId': 'thread-chef', 'runId': 'run-g1', 'failed': None, 'failure': None}]})
    posts.clear()
    streams['version'] += 1


def face(body, color):
    return {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1}


def moment(at):
    return datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')


def bots(full=False):
    rows = []
    for index, (key, (name, body, color)) in enumerate(FACES.items()):
        row = {'id': key, 'name': name, 'face': face(body, color),
               'roster': {'pinned': False, 'pinOrder': None, 'revision': 0, 'signal': None, 'lastMessageAt': NOW - index * 600_000, 'lastMessageId': f'{key}-1'},
               'activity': {'state': 'idle', 'label': '', 'since': moment(NOW - index * 600_000), 'needsYou': 0, 'chatId': None}}
        if full:
            row |= {'faceCustom': True, 'provider': 'openai', 'model': 'gpt-5.5', 'created': '2026-11-01T09:00:00.000Z', 'formerNames': ['Butler'] if key == 'planner' else [], 'instructions': 'Plans the week.',
                    'access': {'mine': True, 'owner': 'Alex Morgan', 'limited': False, 'groupOnly': False, 'sharedWith': []}}
        else:
            row['notificationsMuted'] = False
        rows.append(row)
    return rows


def chats(full=False, group=False):
    rows = []
    for key in FACES:
        row = {'id': f'chat-{key}', 'botId': key, 'title': FACES[key][0], 'busy': False, 'preview': 'Here is the weekend.', 'lastRunId': 'run-45', 'lastRunStatus': 'completed', 'runStarted': NOW - 50 * MINUTE}
        rows.append(row | (detail(row['id'], 'desk', None) if full else {'canSend': True, 'archived': False}))
    if group:
        rows.append({'id': 'thread-chef', 'botId': 'chef', 'title': 'Group · Weekend', 'busy': False, 'preview': None, 'lastRunId': 'run-g1', 'lastRunStatus': 'completed', 'runStarted': NOW - 20 * MINUTE} | detail('thread-chef', 'group', 'weekend'))
    return rows


def detail(chat, kind, group):
    return {'parentId': None, 'rootId': chat, 'lineage': '[]', 'created': '2026-11-01T09:00:00.000Z', 'kind': kind, 'groupId': group, 'modelAttempts': [], 'retry': None, 'doctor': None, 'requestedModel': None,
            'lifecycle': {'chatId': chat, 'revision': 1, 'resolved': False, 'pinned': False, 'excluded': False},
            'titleState': {'chatId': chat, 'revision': 1, 'messageRevision': 1, 'manual': True, 'pinned': False, 'automatic': False, 'status': 'idle'}, 'titleHistory': [], 'acknowledgement': None,
            'runDeadline': NOW, 'lastRunCost': None, 'lastRunUsage': None, 'pendingTeammateTask': False, 'access': {'mine': True, 'owner': 'Alex Morgan', 'canSend': group is None},
            'conversationModel': {'override': None, 'effective': {'provider': 'openai', 'model': 'gpt-5.5'}, 'revision': 0}}


def groups():
    return [{'id': 'weekend', 'name': 'Weekend', 'owner': 'Alex Morgan', 'archived': False, 'archivedAt': None, 'closing': None, 'closeError': None, 'persistent': True, 'revision': 1, 'people': [{'key': 'me', 'name': 'Alex Morgan', 'you': True}, {'key': 'sam', 'name': 'Sam', 'you': False}],
             'bots': ['chef', 'garden'], 'preview': 'Chef: A tray of roast vegetables would work.', 'unread': state['unread'], 'created': NOW - DAY, 'lastActivity': NOW - 19 * MINUTE, 'lastMessageId': 4, 'botReplyAt': NOW - 19 * MINUTE, 'mine': True}]


def card():
    return {'id': 'p1', 'chatId': 'thread-chef', 'created': NOW - 18 * MINUTE, 'deadline': NOW + DAY, 'requestKey': 'call-1', 'fingerprint': 'fp1', 'revision': 1, 'status': 'pending' if state['card'] else 'denied',
            'payload': {'kind': 'tool', 'tool': 'gmail_send', 'intent': 'Send the shopping list', 'review': {'write': True, 'reason': 'sends an email'},
                        'args': {'from': 'alex@mail.example', 'to': ['shop@example.com'], 'subject': 'Saturday', 'body': 'Carrots and a chicken, please.'}, 'labels': {'confidentiality': 'private', 'sources': []}}}


def workspace(chat):
    planner = chat == 'chat-planner'
    audit = [row for row in state['audit'] if row['setting'] == 'timezone' or planner]
    files = [{'id': key, 'chatId': 'chat-planner', 'name': name, 'mime': mime, 'bytes': 2048, 'status': state['files'][key], 'expires': NOW + 28 * DAY, 'truncated': False, 'characters': 2048}
             for key, name, mime in ((FILE_LINKED, 'lease.txt', 'text/plain'), (FILE_READY, 'garden-plan.png', 'image/png'), (FILE_GONE, 'old-notes.txt', 'text/plain'))] if planner else []
    return {'bots': bots(True), 'chats': chats(True, chat == 'thread-chef'), 'groups': groups(), 'viewer': {'owner': True, 'ownerName': 'Alex Morgan'}, 'workers': [],
            'policyCards': [card()] if chat == 'thread-chef' else [], 'approvals': [], 'jobs': [], 'models': MODELS, 'attachments': files,
            'people': [{'key': 'me', 'name': 'Alex Morgan', 'email': 'design@example.com', 'you': True}, {'key': 'sam', 'name': 'Sam', 'email': 'sam@example.com', 'you': False}],
            'preferred': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'viewSettings': {'nerdView': False}, 'settings': {'timezone': state['timezone']}, 'preferenceAudit': audit,
            'aboutYou': about(chat), 'attention': {'context': CONTEXT, 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []},
            'modelSettings': {'picker': {'show': [], 'hide': [], 'revision': 0}, 'ranking': {'value': 'measured', 'revision': 0},
                              'jobs': {'new_bot': {'source': 'default', 'chosen': None, 'model': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'unavailable': False, 'revision': 0}}}}


def about(chat):
    if not chat:
        return None
    return {'used': False, 'reason': 'group', 'saved': []} if chat == 'thread-chef' else {'used': True, 'reason': None, 'saved': [state['saved']] if chat == 'chat-planner' else []}


def attention(chat=None):
    items = [{'chatId': 'thread-chef', 'kind': 'input', 'target': 'policy-p1', 'at': NOW - 18 * MINUTE}] if state['card'] else []
    received = [{'eventId': 2, 'chatId': 'chat-planner', 'kind': 'reply', 'messageKey': '[2,0]', 'at': NOW - 60 * MINUTE}] if chat == 'chat-planner' else []
    return {'context': CONTEXT, 'chats': [], 'items': items, 'unread': [], 'received': received}


def transcript(chat, query):
    rows = conversation() if chat == 'chat-planner' else []
    total = len(rows)
    size = 20
    first = max(0, total - size)
    if 'before' in query:
        at = next((i for i, row in enumerate(rows) if str(row['id']) == query['before'][0]), 0)
        rows, first = rows[max(0, at - size):at], max(0, at - size)
    elif 'after' in query:
        at = next((i for i, row in enumerate(rows) if str(row['id']) == query['after'][0]), total - 1) + 1
        rows, first = rows[at:], at
    elif 'entry' in query:
        at = next((i for i, row in enumerate(rows) if str(row['id']) == query['entry'][0]), 0)
        first = max(0, at - 5)
        rows = rows[first:first + size]
    else:
        rows = rows[first:]
    last = first + len(rows)
    receipts = [{'id': 2, 'chatId': chat, 'messageKey': '[2,0]', 'kind': 'reply', 'timestamp': NOW - 60 * MINUTE}] if any(row['id'] == 2 for row in rows) else []
    return {'entries': rows, 'receipts': receipts, 'docs': {}, 'window': {'start': first, 'total': total, 'firstId': rows[0]['id'] if rows else None, 'lastId': rows[-1]['id'] if rows else None,
                                                                    'hasEarlier': first > 0, 'hasLater': last < total}}


def group_page(windowed):
    items = state['group']
    status = [{'botId': 'chef', 'chatId': 'thread-chef', 'state': 'waiting', 'target': 'policy-p1', 'askerName': 'Alex', 'forYou': True},
              {'botId': 'garden', 'chatId': 'thread-garden', 'state': 'working', 'askerName': 'Sam', 'forYou': False}] if state['waiting'] and state['card'] else []
    page = {'group': {'id': 'weekend', 'name': 'Weekend', 'revision': 1}, 'items': items, 'status': status, 'queued': [{'botId': 'garden', 'askerName': 'Alex'}] if status else [], 'retry': [], 'readThrough': len(items)}
    if windowed:
        page['window'] = {'start': 0, 'total': len(items), 'firstId': items[0]['id'], 'lastId': items[-1]['id'], 'hasEarlier': False, 'hasLater': False}
    return page


def voice():
    key = {'connected': True, 'readable': True, 'last4': '1234', 'householdCanUse': True}
    return {'storage': True, 'premiumAllowed': True, 'ttsEngine': 'browser', 'ttsFallback': None, 'voice': 'aura-2-thalia-en', 'speed': state['speed'], 'autoRead': state['autoRead'], 'sttProvider': 'groq', 'sttFallback': None, 'language': 'auto',
            'callEngine': 'call-auto', 'callFallback': None,
            'voices': [{'id': 'aura-2-thalia-en', 'label': 'Thalia'}], 'languages': [{'value': 'auto', 'label': 'Detect automatically'}], 'keys': {'groq': key},
            'providers': [voice_provider('browser', 'tts', 'Browser voice', 'Free, runs on this device.', 'no-processor', None, None),
                          voice_provider('groq', 'stt', 'Groq Whisper', '$0.04 per hour of audio, at least 10 s per request.', 'dpa', 'groq', 'Groq API key')],
            'ready': {'call': {'provider': 'call-auto', 'ok': True, 'state': 'ready', 'reason': None},
                      'stt': {'provider': 'groq', 'ok': True, 'state': 'ready', 'reason': None}, 'tts': {'provider': 'browser', 'ok': True, 'state': 'ready', 'reason': None}},
            'limits': {'minAudioBytes': 1200, 'maxAudioBytes': 25_000_000, 'maxRecordingSeconds': 120, 'maxSpeakBytes': 8000, 'maxSpeakChars': 1800, 'maxTranscriptChars': 20000, 'maxProviderJsonBytes': 1_000_000},
            'cap': {'capMicros': None, 'spentMicros': 0, 'state': 'ok'}, 'unknownHolds': []}


def voice_provider(key, kind, label, price, privacy, credential, credential_label):
    return {'id': key, 'kind': kind, 'label': label, 'price': price, 'privacy': {'status': privacy, 'note': 'Speech stays on this device.'}, 'ownerOnly': False, 'selfHosted': False, 'builtIn': credential is None,
            'optionalCredential': False, 'deprecation': None, 'caveat': None, 'languages': None, 'credential': credential, 'credentialLabel': credential_label, 'tokenHelp': None, 'fields': [],
            'setup': {'steps': ['Nothing to set up.'], 'cost': 'Free.'}, 'state': 'ready', 'reason': None, 'config': {}, 'isDefault': True, 'isFallback': False}


RECORDS = [('artifact', 'planner', 'chat-planner', 'Garden budget.csv for the spring beds', 'artifact:f1'), ('knowledge', 'planner', None, 'The spring beds need compost in March.', 'knowledge:k1@1'),
           ('work_item', 'planner', 'chat-planner', 'Order seeds for the spring beds', 'work:w1')]


def search(query):
    words = query.get('q', [''])[0].lower().split()
    return [{'kind': kind, 'botId': bot, 'botName': FACES[bot][0], 'chatId': chat, 'date': '2026-11-30T10:00:00.000Z', 'role': None, 'snippet': text, 'citation': citation, 'anchor': None, 'compactionId': None}
            for kind, bot, chat, text, citation in RECORDS if words and all(word in text.lower() for word in words)]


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
        self.send(status, {'error': {'code': code, 'message': message, 'retryable': False, 'requestId': str(uuid.uuid4()), 'outcome': 'unknown' if status >= 500 else 'not_accepted'}})

    def changed(self, data, status=200):
        streams['version'] += 1
        if state['lose'] > 0:
            state['lose'] -= 1
            return self.refuse(503, 'unavailable', 'Could not connect to Botroom. Check again.')
        return self.answer(data, status)

    def do_GET(self):
        url = urlparse(self.path)
        path, query = unquote(url.path), parse_qs(url.query)
        with lock:
            if path == '/__posts':
                return self.answer(posts)
            if path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read', 'search.read', 'chat.submit'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if path == '/api/v1/state':
                return self.answer({'bots': bots(), 'chats': chats(), 'selected': None, 'activityPosition': {'epoch': EPOCH, 'cursor': str(streams['version'] + 1)},
                                    'settings': {'timezone': state['timezone']}, 'view': None, 'attention': {'count': 1 if state['card'] else 0}})
            if path == '/api/v1/attention':
                return self.answer(attention(query.get('chat', [None])[0]))
            if path == '/api/v1/workspace':
                return self.answer(workspace(query.get('chat', [None])[0]))
            if path == '/api/v1/search':
                return self.answer({'query': query.get('q', [''])[0], 'results': search(query)})
            if path == '/api/v1/voice':
                return self.answer(voice())
            if path == '/api/v1/about-you':
                return self.answer({'enabled': True, 'name': 'Alex Morgan', 'categories': ['basics', 'family', 'health', 'other'], 'sensitiveCategories': ['health'],
                                    'limits': {'text': 300, 'quote': 1000, 'entries': 300}, 'entries': [state['saved']]})
            if path == '/api/v1/pages':
                return self.answer({'pages': state['pages'], 'expiryDays': 30, 'networkAllowed': False, 'pagesHost': None})
            if path.endswith('/library'):
                return self.answer({'artifacts': state['library']})
            if '/knowledge' in path:
                return self.answer({'notes': []})
            if path.endswith('/html-card'):
                return self.send(200, CARD_HTML.encode(), 'text/html; charset=utf-8', [('Content-Security-Policy', CARD_POLICY)])
            if path.startswith('/api/v1/resources/attachment:'):
                return self.send(200, b'The lease starts in May.', 'application/octet-stream', [('Content-Security-Policy', "default-src 'none'; sandbox")])
            if path == '/api/v1/groups/weekend/transcript':
                return self.answer(group_page(bool(query)))
            if path.endswith('/transcript'):
                return self.answer(transcript(path.split('/')[4], query))
            if path.startswith('/api/v1/operations/'):
                return self.refuse(404, 'not_found')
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
                    for kind, resources in (('chat.updated', {'chatId': 'chat-planner'}), ('settings.changed', {}), ('group.updated', {}), ('transcript.appended', {'chatId': 'chat-planner'})):
                        event = {'type': kind, 'epoch': EPOCH, 'cursor': str(seen + 1), 'resources': resources}
                        self.wfile.write(f'id: {EPOCH}:{seen + 1}\nevent: {kind}\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': conversation fixture\n\n')
                self.wfile.flush()
                time.sleep(0.3)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def undo(self, body):
        row = next((row for row in state['audit'] if row['id'] == body['id']), None)
        newest = max((item['id'] for item in state['audit'] if row and item['setting'] == row['setting']), default=0)
        if not row or body['expectedRevision'] != newest:
            return self.refuse(400, 'invalid_input', 'A newer edit exists; undo cannot overwrite it.')
        state['next'] += 1
        state['audit'].insert(0, {'id': state['next'], 'setting': row['setting'], 'actor': 'undo', 'created': NOW, 'beforeValue': row['afterValue'], 'afterValue': row['beforeValue']})
        if row['setting'] == 'timezone':
            state['timezone'] = json.loads(row['beforeValue'])
        reply = {'setting': row['setting'], 'before': json.loads(row['afterValue']), 'after': json.loads(row['beforeValue']), 'revision': state['next'], 'auditId': state['next']}
        if row['setting'].startswith('name:'):
            reply['bot'] = {'id': 'planner', 'name': reply['after']['name'], 'formerNames': []}
        return self.changed(reply)

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        raw = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        if path.endswith('/voice/transcribe'):
            return self.answer({'text': 'bring a salad', 'seconds': 2.0, 'provider': 'groq', 'cap': 'ok'})
        body = json.loads(raw or b'{}')
        with lock:
            if path == '/__reset':
                fresh(body)
                return self.answer({'ok': True})
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': [{'target': target, 'revision': 0, 'reactions': []} for target in body.get('targets', [])]})
            if path == '/api/v1/attention/receipts':
                return self.answer({'saved': True})
            if path == '/api/v1/search/events':
                return self.answer({'recorded': True})
            posts.append({'path': path, 'body': body})
            if state['refuse']:
                words, state['refuse'] = state['refuse'], None
                return self.refuse(400, 'invalid_input', words)
            if path == '/api/v1/preferences/undo':
                return self.undo(body)
            if path.startswith('/api/v1/about-you/entries/'):
                saved = state['saved']
                if body['expectedRevision'] != saved['revision']:
                    return self.refuse(400, 'invalid_input', 'This changed since you opened it. Reopen About you and try again.')
                saved.update(removed=path.endswith('/remove'), revision=saved['revision'] + 1)
                return self.changed(saved)
            if path.startswith('/api/v1/chats/chat-planner/attachments/') and path.endswith('/delete'):
                key = path.split('/')[6]
                state['files'][key] = 'deleted'
                return self.changed({'attachmentId': key, 'resourceId': f'attachment:{key}', 'chatId': 'chat-planner', 'name': 'lease.txt', 'mime': 'text/plain', 'bytes': 2048, 'status': 'deleted', 'expires': NOW + 28 * DAY,
                                     'truncated': False, 'characters': 2048})
            if path == '/api/v1/chats/chat-planner/pages':
                state['pages'].append({'id': PAGE, 'botId': 'planner', 'botName': 'Planner', 'chatId': 'chat-planner', 'title': 'Weekend', 'visibility': 'owner', 'version': 1, 'keep': False, 'expiresAt': NOW + 5 * DAY,
                                       'created': NOW, 'updated': NOW, 'removed': None, 'removedReason': None, 'link': f'http://127.0.0.1:{args.port}/p/{PAGE}/', 'fromCall': body['callId'], 'scriptsOff': False})
                return self.changed({'page': state['pages'][-1]})
            if path == '/api/v1/chats/chat-planner/library':
                state['library'].append({'id': 'a1', 'jobId': 'saved:a1', 'name': body['name'], 'bytes': len(body['text']), 'created': NOW, 'chatId': 'chat-planner', 'kind': 'saved',
                                         'hash': hashlib.sha256(body['text'].encode()).hexdigest(), 'mine': True})
                return self.changed({'id': 'a1', 'name': body['name'], 'replayed': False}, 201)
            if path.endswith('/messages') and '/chats/' in path:
                if 'planner' in path:
                    state['sent'].append(body['text'])
                return self.changed({'operationId': body['operationId'], 'operation': 'chat.submit', 'chatId': path.split('/')[4], 'admission': 'accepted', 'execution': 'succeeded',
                                     'native': {'kind': 'run', 'runId': f'run-{98 + 2 * len(state["sent"])}', 'submissionId': 1}}, 202)
            if path == '/api/v1/groups/weekend/read':
                state['unread'] = 0
                return self.changed({})
            if path == '/api/v1/groups/weekend/messages':
                state['group'].append({'id': f'm{len(state["group"]) + 1}', 'kind': 'person', 'at': NOW, 'body': body['content'], 'authorName': 'Alex Morgan', 'author': 'me', 'you': True, 'addressed': body['addressed']})
                return self.changed({'id': len(state['group']), 'addressed': body['addressed']}, 202)
            if path.startswith('/api/v1/policy-cards/'):
                state['card'] = False
                return self.changed(card())
            if path == '/api/v1/voice/settings':
                state.update({key: value for key, value in body.items() if key in ('autoRead', 'speed')})
                return self.changed(voice())
            if path == '/api/v1/settings/timezone':
                state['next'] += 1
                state['audit'].insert(0, {'id': state['next'], 'setting': 'timezone', 'actor': 'human', 'created': NOW, 'beforeValue': json.dumps(state['timezone']), 'afterValue': json.dumps(body['timezone'])})
                before, state['timezone'] = state['timezone'], body['timezone']
                return self.changed({'timezone': body['timezone'], 'setting': 'timezone', 'before': before, 'after': body['timezone'], 'revision': state['next'], 'auditId': state['next']})
        return self.refuse(403, 'forbidden')


def record(path):
    with wave.open(path, 'wb') as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(44100)
        out.writeframes(b''.join(struct.pack('<h', int(9000 * math.sin(i * 2 * math.pi * 220 / 44100) * (0.35 + 0.65 * abs(math.sin(i / 5000))))) for i in range(44100 * 20)))


if args.recording:
    record(args.recording)
fresh({})
print(f'Synthetic conversation fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
