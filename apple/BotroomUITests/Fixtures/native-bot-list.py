"""Synthetic account for the bot list: every kind of waiting row, the landing it opens at, Mark all as read and the summary. It holds no real data and records every post."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse
import argparse
import datetime
import json
import threading
import time
import uuid

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=36019)
parser.add_argument('--minimum-build', type=int)
parser.add_argument('--onboarding', choices=['token', 'tailscale', 'sign-in'])
args = parser.parse_args()

EPOCH = '00000000-0000-4000-8000-000000000001'
CONTEXT = 'bot-list-fixture'
NOW = int(time.time() * 1000)
MINUTE = 60_000
HOUR = 60 * MINUTE
BOTS = {'pa': ('PA', 'squircle', 'teal'), 'news': ('News', 'clover', 'blue'), 'budget': ('Budget', 'cloud', 'amber'),
        'chef': ('Chef', 'blob', 'green'), 'calm': ('Calm', 'squircle', 'violet')}
lock = threading.Lock()
state = {}
posts = []
chat_attention = threading.Event()
streams = {'version': 0}


def fresh(options):
    chat_attention.set()
    if options.get('holdChatAttention'):
        chat_attention.clear()
    state.clear()
    state['replyIds'] = options.get('replyIds', [12, 40])
    state.update({'card': True, 'handoff': True, 'failed': True, 'unread': True, 'asked': True, 'decision': True, 'clubUnread': 2,
                  'refuse': options.get('refuse'), 'calm': bool(options.get('calm'))})
    if state['calm']:
        state.update({'card': False, 'handoff': False, 'failed': False, 'unread': False, 'asked': False, 'decision': False, 'clubUnread': 0})
    posts.clear()
    streams['version'] += 1


def waiting(label, chat, card, count=1):
    return {'label': label, 'count': count, 'chatId': chat, 'card': card}


def signals():
    rows = {key: (None, None) for key in BOTS}
    if state['card']:
        rows['pa'] = ('approval', waiting('Needs your approval · 2 waiting', 'chat-pa', 'policy-p-old', 2))
    if state['unread']:
        rows['news'] = ('reply', None)
    if state['failed']:
        rows['budget'] = ('failure', waiting('Couldn’t finish · the provider was busy', 'chat-budget', 'work-status'))
    if state['handoff']:
        rows['chef'] = ('approval', waiting('Needs your approval', 'handoff-chef', 'policy-p-hand'))
    return rows


def group_signals():
    return {'weekend': ('input', waiting('Chef asks you', 'thread-chef', 'thread-chef:4:0')) if state['asked'] else (None, None),
            'kitchen': ('approval', waiting('Chef needs your approval', 'thread-kitchen', None)) if state['decision'] else (None, None),
            'club': ('reply', None) if state['clubUnread'] else (None, None)}


def count():
    return sum(row['count'] for _, row in [*signals().values(), *group_signals().values()] if row)


def moment(at):
    return datetime.datetime.fromtimestamp(at / 1000, datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')


def face(body, color):
    return {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1}


PREVIEWS = {'pa': 'Your lease letter is ready to go.', 'news': 'Three stories worth your time.', 'budget': 'October is done.',
            'chef': 'Soup on Friday then.', 'calm': 'Nothing on until Monday.'}


def bots(full=False):
    rows = []
    for index, (key, (name, body, color)) in enumerate(BOTS.items()):
        signal, wait = signals()[key]
        row = {'id': key, 'name': name, 'face': face(body, color),
               'roster': {'pinned': key == 'pa', 'pinOrder': 1 if key == 'pa' else None, 'revision': 0, 'signal': signal, 'waiting': wait, 'lastMessageAt': NOW - index * 22 * MINUTE, 'lastMessageId': f'{key}-1'},
               'activity': {'state': 'needs-you' if signal == 'approval' else 'failed' if signal == 'failure' else 'idle', 'label': (wait or {}).get('label', ''), 'since': moment(NOW - 9 * MINUTE),
                            'needsYou': (wait or {}).get('count', 0) if signal == 'approval' else 0, 'chatId': (wait or {}).get('chatId')}}
        if full:
            row |= {'faceCustom': True, 'provider': 'openai', 'model': 'gpt-5.5', 'created': '2026-11-01T09:00:00.000Z', 'formerNames': [], 'instructions': 'Helps.',
                    'access': {'mine': True, 'owner': 'Alex Morgan', 'limited': False, 'groupOnly': False, 'sharedWith': []}}
        else:
            row['notificationsMuted'] = False
        rows.append(row)
    return rows


def chat_row(chat, bot, kind, group=None, **more):
    return {'id': chat, 'botId': bot, 'title': BOTS[bot][0], 'busy': False, 'canSend': group is None, 'archived': False, 'kind': kind, 'groupId': group, 'preview': PREVIEWS[bot] if kind == 'desk' else None,
            'lastRunId': f'run-{chat}', 'lastRunStatus': 'completed', 'runStarted': NOW - HOUR} | more


def chats():
    return [chat_row(f'chat-{key}', key, 'desk', lastRunStatus='failed' if key == 'budget' and state['failed'] else 'completed') for key in BOTS] + [
        chat_row('handoff-chef', 'chef', None, title='From teammate: check the tiles'),
        chat_row('thread-chef', 'chef', 'group', 'weekend'), chat_row('thread-kitchen', 'chef', 'group', 'kitchen')]


def groups():
    def row(key, name, preview, unread, archived=False):
        signal, wait = group_signals()[key]
        return {'id': key, 'name': name, 'owner': 'Alex Morgan', 'archived': archived, 'archivedAt': None, 'closing': None, 'closeError': None, 'persistent': key == 'weekend', 'revision': 1,
                'people': [{'key': 'me', 'name': 'Alex Morgan', 'you': True}, {'key': 'sam', 'name': 'Sam', 'you': False}], 'bots': ['chef', 'news'], 'preview': preview, 'unread': unread,
                'created': NOW - 24 * HOUR, 'lastActivity': NOW - 19 * MINUTE, 'lastMessageId': 7, 'botReplyAt': NOW - 19 * MINUTE, 'mine': True, 'roster': {'signal': signal, 'waiting': wait}}
    return [row('weekend', 'Weekend at Mum’s', 'Chef: two quotes came back.', 0), row('kitchen', 'Kitchen', 'Sam: the blue ones', 0), row('club', 'Film club', 'Sam: Friday works', state['clubUnread'])]


def attention(chat=None):
    items = []
    if state['card']:
        items += [{'chatId': 'chat-pa', 'kind': 'input', 'target': 'policy-p-new', 'at': NOW - MINUTE}, {'chatId': 'chat-pa', 'kind': 'input', 'target': 'policy-p-old', 'at': NOW - 3 * HOUR}]
    if state['handoff']:
        items.append({'chatId': 'handoff-chef', 'kind': 'input', 'target': 'policy-p-hand', 'at': NOW - 30 * MINUTE})
    if state['failed']:
        items.append({'chatId': 'chat-budget', 'kind': 'failure', 'target': 'work-status', 'at': NOW - 20 * MINUTE})
    if state['asked']:
        items.append({'chatId': 'thread-chef', 'kind': 'escalation', 'target': 'escalation-1', 'groupId': 'weekend', 'reply': 'thread-chef:4:0', 'at': NOW - 10 * MINUTE})
    if state['decision']:
        items.append({'chatId': 'thread-kitchen', 'kind': 'input', 'target': 'policy-p-kitchen', 'at': NOW - 8 * MINUTE})
    unread = [{'eventId': key, 'chatId': 'chat-news', 'kind': 'reply', 'messageKey': f'[{key},0]',
               'at': NOW - (60 if key == 12 else 20) * MINUTE} for key in state['replyIds']] if state['unread'] else []
    items += [{'chatId': row['chatId'], 'kind': 'result', 'messageKey': row['messageKey'], 'target': f"received-{row['eventId']}", 'eventId': row['eventId'], 'at': row['at']} for row in unread]
    here = unread if chat == 'chat-news' else []
    counted = [{'chatId': 'chat-news', 'botId': 'news', 'unread': len(unread), 'replies': len(unread), 'failures': 0, 'pending': 0, 'actionable': 0}] if unread else []
    return {'context': CONTEXT, 'chats': counted, 'items': items, 'unread': here, 'received': here}


def entry(number, text, at, mine=False):
    role = 'user' if mine else 'assistant'
    content = text if mine else [{'type': 'text', 'text': text}]
    return {'id': number, 'kind': 'botroom.input' if mine else 'pi.assistant', 'conversationId': 2, 'journalEntryId': f'{"message" if mine else "reply"}-{number}', 'data': {'runId': f'run-{number}'} if mine else {},
            'model': [{'role': role, 'content': content, 'timestamp': at, 'messageTarget': {'entryId': str(number), 'messageIndex': 0}}]}


def conversation(chat):
    if chat not in ('chat-pa', 'chat-news', 'chat-budget'):
        return [entry(1, 'Hello', NOW - 2 * HOUR, True), entry(2, 'Hello. I am here.', NOW - 2 * HOUR + 1000)]
    base = NOW - 4 * HOUR
    return [entry(index, f'Question {index} about the plan' if index % 2 else f'Answer {index}. The plan is ready, and this is the part to read first.', base + index * 5 * MINUTE, index % 2 == 1) for index in range(1, 45)]


def transcript(chat, query):
    rows = conversation(chat)
    total, size = len(rows), 20
    first = max(0, total - size)
    place = lambda key: next((i for i, row in enumerate(rows) if str(row['id']) == query[key][0]), 0)
    if 'before' in query:
        at = place('before')
        rows, first = rows[max(0, at - size):at], max(0, at - size)
    elif 'after' in query:
        at = place('after') + 1
        rows, first = rows[at:], at
    elif 'entry' in query:
        first = max(0, place('entry') - 5)
        rows = rows[first:first + size]
    elif 'at' in query:
        first = max(0, total // 4 - 5)
        rows = rows[first:first + size]
    else:
        rows = rows[first:]
    last = first + len(rows)
    receipts = [{'id': row['id'], 'chatId': chat, 'messageKey': f"[{row['id']},0]", 'kind': 'reply', 'timestamp': NOW} for row in rows if chat == 'chat-news' and row['id'] in state['replyIds']]
    return {'entries': rows, 'receipts': receipts, 'docs': {}, 'window': {'start': first, 'total': total, 'firstId': rows[0]['id'] if rows else None, 'lastId': rows[-1]['id'] if rows else None,
                                                                    'hasEarlier': first > 0, 'hasLater': last < total}}


def policy(key, chat, at, to, subject):
    return {'id': key, 'chatId': chat, 'created': at, 'deadline': NOW + 24 * HOUR, 'requestKey': key, 'fingerprint': f'fp-{key}', 'revision': 1, 'status': 'pending',
            'payload': {'kind': 'tool', 'tool': 'gmail_send', 'intent': subject, 'review': {'write': True, 'reason': 'sends an email'},
                        'args': {'from': 'alex@mail.example', 'to': [to], 'subject': subject, 'body': 'Please see the details below.'}, 'labels': {'confidentiality': 'private', 'sources': []}}}


def cards(chat):
    if chat == 'chat-pa' and state['card']:
        return [policy('p-old', chat, NOW - 3 * HOUR, 'landlord@example.com', 'The lease'), policy('p-new', chat, NOW - MINUTE, 'bank@example.com', 'The deposit')]
    if chat == 'handoff-chef' and state['handoff']:
        return [policy('p-hand', chat, NOW - 30 * MINUTE, 'tiles@example.com', 'The tiles')]
    if chat == 'thread-kitchen' and state['decision']:
        return [policy('p-kitchen', chat, NOW - 8 * MINUTE, 'oven@example.com', 'The oven')]
    return []


def workspace(chat):
    return {'bots': bots(True), 'chats': [row | {'parentId': None, 'access': {'mine': True, 'owner': 'Alex Morgan', 'canSend': True}} for row in chats()], 'groups': groups(), 'viewer': {'owner': True, 'ownerName': 'Alex Morgan'},
            'workers': [], 'policyCards': cards(chat), 'approvals': [], 'jobs': [], 'models': [{'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5', 'curated': True, 'visible': True, 'older': False}], 'attachments': [],
            'people': [{'key': 'me', 'name': 'Alex Morgan', 'email': 'design@example.com', 'you': True}, {'key': 'sam', 'name': 'Sam', 'email': 'sam@example.com', 'you': False}],
            'preferred': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'viewSettings': {'nerdView': False}, 'settings': {'timezone': 'Europe/London'}, 'preferenceAudit': [],
            'aboutYou': None, 'attention': attention(chat) | {'count': count(), 'unread': [], 'received': []}}


def group_page(group, windowed):
    long = group == 'weekend'
    items = [{'id': f'm{index}', 'kind': 'person', 'at': NOW - 5 * HOUR + index * MINUTE, 'body': f'Thought {index} about the weekend.', 'authorName': 'Sam', 'author': 'sam', 'you': False, 'addressed': []} for index in range(1, 30 if long else 3)]
    if long:
        items.insert(8, {'id': 'thread-chef:4:0', 'kind': 'bot', 'at': NOW - 5 * HOUR + 8 * MINUTE + 1, 'body': '@Alex the two quotes disagree. Which one stands?', 'botId': 'chef', 'chatId': 'thread-chef', 'runId': 'run-g1',
                         'failed': None, 'failure': None, 'waitingOn': ['Alex Morgan']})
    status = [{'botId': 'chef', 'chatId': 'thread-kitchen', 'state': 'waiting', 'target': 'policy-p-kitchen', 'askerName': 'Alex', 'forYou': True}] if group == 'kitchen' and state['decision'] else []
    page = {'group': {'id': group, 'name': next(row['name'] for row in groups() if row['id'] == group), 'revision': 1}, 'items': items, 'status': status, 'queued': [], 'retry': [], 'readThrough': len(items)}
    if windowed:
        page['window'] = {'start': 0, 'total': len(items), 'firstId': items[0]['id'], 'lastId': items[-1]['id'], 'hasEarlier': False, 'hasLater': False}
    return page


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def send(self, status, body, session=False):
        raw = json.dumps(body).encode()
        self.send_response(status)
        if session:
            self.send_header('Set-Cookie', 'botroom.session_token=design-only; Path=/; HttpOnly; SameSite=Strict')
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def answer(self, data, status=200):
        self.send(status, {'data': data, 'meta': {'requestId': str(uuid.uuid4()), 'contractVersion': '1', 'epoch': EPOCH, 'cursor': '1'}})

    def refuse(self, status, code, message='No.'):
        self.send(status, {'error': {'code': code, 'message': message, 'retryable': False, 'requestId': str(uuid.uuid4()), 'outcome': 'not_accepted'}})

    def changed(self, data, status=200):
        streams['version'] += 1
        return self.answer(data, status)

    def do_GET(self):
        url = urlparse(self.path)
        path, query = unquote(url.path), parse_qs(url.query)
        if path == '/api/v1/attention' and query.get('chat') == ['chat-news']:
            if not chat_attention.wait(timeout=30):
                return self.refuse(503, 'unavailable', 'The test did not release chat attention.')
        with lock:
            if path == '/__posts':
                return self.answer(posts)
            if path == '/__count':
                return self.answer({'count': count()})
            if path == '/api/access' and args.onboarding:
                return self.send(200, {'setup': False, 'setupRequired': args.onboarding != 'sign-in',
                                       'setupMode': 'disabled' if args.onboarding == 'sign-in' else args.onboarding})
            if path == '/api/v1/outside-services' and args.onboarding == 'sign-in':
                service = {'id': 'travel', 'name': 'Travel service', 'purpose': 'Planning',
                           'receives': 'Travel dates and destinations', 'dpa': {}, 'privacy': {},
                           'group': 'models', 'accounts': 'everyone', 'allowed': True, 'state': 'on'}
                return self.answer({'checked': '2026-12-20', 'groups': [], 'runsOn': [],
                                    'services': [service], 'technologies': []})
            if path == '/api/v1/capabilities':
                capabilities = {'contractVersion': '1', 'operations': ['state.read', 'chat.submit'],
                                'limits': {'messageCharacters': 32000, 'attachmentCount': 4}}
                if args.minimum_build is not None:
                    capabilities['clients'] = {'apple': {'minimumBuild': args.minimum_build}}
                return self.answer(capabilities)
            if path == '/api/v1/state':
                return self.answer({'bots': bots(), 'chats': chats(), 'selected': None, 'activityPosition': {'epoch': EPOCH, 'cursor': str(streams['version'] + 1)}, 'settings': {'timezone': 'Europe/London'},
                                    'view': None, 'attention': {'count': count()}})
            if path == '/api/v1/attention':
                return self.answer(attention(query.get('chat', [None])[0]))
            if path == '/api/v1/workspace':
                return self.answer(workspace(query.get('chat', [None])[0]))
            if path.startswith('/api/v1/groups/') and path.endswith('/transcript'):
                return self.answer(group_page(path.split('/')[4], bool(query)))
            if path.endswith('/transcript'):
                return self.answer(transcript(path.split('/')[4], query))
            if path.endswith('/requests'):
                return self.answer({'requests': [], 'nextOffset': None, 'available': True})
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
                    for kind in ('attention.changed', 'group.updated'):
                        event = {'type': kind, 'epoch': EPOCH, 'cursor': str(seen + 1), 'resources': {}}
                        self.wfile.write(f'id: {EPOCH}:{seen + 1}\nevent: {kind}\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': bot list fixture\n\n')
                self.wfile.flush()
                time.sleep(0.3)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        with lock:
            if path == '/api/auth/sign-in/email':
                if args.onboarding != 'sign-in' or body.get('email') != 'owner@example.com' or body.get('password') != 'correct-horse-battery':
                    return self.send(401, {'message': 'Check the fixture login.'})
                return self.send(200, {'user': {'id': 'test-owner', 'email': 'owner@example.com', 'name': 'Alex'}}, session=True)
            if path == '/api/auth/sign-out':
                return self.send(200, {'success': True})
            if path == '/__release-attention':
                held = not chat_attention.is_set()
                chat_attention.set()
                return self.answer({'held': held})
            if path == '/__reset':
                fresh(body)
                return self.answer({'ok': True})
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': [{'target': target, 'revision': 0, 'reactions': []} for target in body.get('targets', [])]})
            posts.append({'path': path, 'body': body})
            if state['refuse'] and path.endswith(state['refuse']):
                state['refuse'] = None
                return self.refuse(503, 'unavailable', 'Could not connect to Botroom.')
            if path == '/api/v1/attention/receipts':
                return self.answer({'saved': True})
            if path == '/api/v1/attention/read-through':
                state['unread'] = False
                if any(mark['groupId'] == 'club' and mark['through'] >= 7 for mark in body.get('groups', [])):
                    state['clubUnread'] = 0
                return self.changed({'saved': True, 'marked': 2})
            if path == '/api/v1/attention/seen':
                if body['chatId'] == 'chat-budget':
                    state['failed'] = False
                return self.changed({'saved': True})
            if path.startswith('/api/v1/groups/') and path.endswith('/read'):
                if 'club' in path:
                    state['clubUnread'] = 0
                return self.changed({})
            if path.startswith('/api/v1/policy-cards/'):
                for key, flag in (('p-old', 'card'), ('p-new', 'card'), ('p-hand', 'handoff'), ('p-kitchen', 'decision')):
                    if f'/{key}/' in f'{path}/':
                        state[flag] = False
                return self.changed({'id': 'p', 'status': 'denied'})
        return self.refuse(403, 'forbidden')


fresh({})
print(f'Synthetic bot list on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
