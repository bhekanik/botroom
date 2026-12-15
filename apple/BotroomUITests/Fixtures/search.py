"""Synthetic account for search in the apps. One long conversation, a waiting card far above its newest page, and records of every kind."""
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import argparse
import json
import re
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35911)
args = parser.parse_args()

NOW = int(time.time() * 1000)
HOUR = 3_600_000
TOTAL = 240
PAGE = 60
CARD_AT = 90
FACES = {'pa': ('PA', 'drop', 'tangerine'), 'jobs': ('Job Finder', 'pebble', 'magenta'), 'chef': ('Chef', 'cloud', 'green'), 'dev': ('DevBot', 'squircle', 'indigo')}
BOTS = [{'id': key, 'name': name, 'face': {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1},
         'activity': {'state': 'working', 'label': 'Reading six listings'} if key == 'jobs' else {'state': 'idle', 'label': 'Idle'}}
        for key, (name, body, color) in FACES.items()]
CHATS = [{'id': f'chat-{key}', 'botId': key, 'title': 'Admin' if key == 'pa' else 'Berlin', 'archived': False, 'busy': False, 'canSend': True, 'preview': 'Done.'} for key in FACES]
ASKS = ['Can you check the water bill?', 'Remind me about the school run.', 'What is left for the passport form?', 'Move the dentist to Thursday.',
        'Did the landlord reply?', 'Find a plumber near home.']
REPLIES = ['The water bill is £41.20 and is paid by direct debit on the 12th.', 'I set a reminder for 08:10 on school days.',
           'The passport form needs one photo and a countersignature.', 'The dentist is now on Thursday at 15:30.',
           'The landlord has not replied yet. I will look again tomorrow morning.', 'I found three plumbers. The nearest has good reviews and is free on Friday.']
SPECIAL = {41: 'Send my CV to the Berlin studio before Friday.',
           42: 'I sent your CV to the Berlin studio on Monday. They asked for two references and a short cover note. Their closing date is Friday at noon.',
           202: 'Your CV now has the new project at the top.'}


def stamp(index):
    return NOW - (TOTAL - index + 1) * HOUR


def text(index):
    return SPECIAL.get(index) or (ASKS if index % 2 else REPLIES)[index // 2 % 6]


def entry(index):
    asked = index % 2 == 1
    return {'id': index, 'kind': 'botroom.input' if asked else 'pi.assistant', 'data': {'runId': f'run-{index}'} if asked else {},
            'journalEntryId': f'{"message" if asked else "reply"}-{index}',
            'model': [{'role': 'user' if asked else 'assistant', 'content': text(index), 'timestamp': stamp(index),
                       'messageTarget': {'entryId': str(index), 'messageIndex': 0}}]}


def page(first, last):
    first, last = max(1, first), min(TOTAL, last)
    rows = [entry(index) for index in range(first, last + 1)]
    return {'entries': rows, 'receipts': [], 'docs': {}, 'window': {'start': first - 1, 'total': TOTAL, 'firstId': first if rows else None,
            'lastId': last if rows else None, 'hasEarlier': first > 1, 'hasLater': last < TOTAL}}


CARD = {'id': 'p-old', 'chatId': 'chat-pa', 'created': stamp(CARD_AT) + 60_000, 'deadline': NOW + 24 * HOUR, 'fingerprint': 'fp-old', 'revision': 1, 'status': 'pending',
        'payload': {'kind': 'tool', 'tool': 'gmail_send', 'intent': 'Send the deposit letter', 'review': {'write': True, 'reason': 'sends an email'},
                    'args': {'from': 'alex@mail.example', 'to': ['landlord@example.com'], 'subject': 'Deposit', 'body': 'Please confirm the deposit scheme reference.'},
                    'labels': {'confidentiality': 'private', 'sources': []}}}
ATTENTION = {'context': 'search-fixture', 'count': 1, 'received': [], 'unread': [],
             'chats': [{'chatId': 'chat-pa', 'botId': 'pa', 'unread': 0, 'replies': 0, 'failures': 0, 'pending': 1, 'actionable': 1}],
             'items': [{'chatId': 'chat-pa', 'kind': 'input', 'target': 'policy-p-old', 'at': CARD['created'], 'eventId': 1, 'crossing': 'Send to landlord@example.com'}]}
RECORDS = [
    ('decision', 'pa', 'chat-pa', 'Send the CV to jobs@studio.example. approved', 'journal:decision-policy-p9', 'entry-decision-policy-p9', 60),
    ('work_item', 'jobs', 'chat-jobs', 'CV for the Berlin studio. Next: wait for the reply from the studio.', 'work:w1', None, 30),
    ('artifact', 'jobs', 'chat-jobs', 'CV-Berlin-2026.pdf', 'artifact:a1', None, 28),
    ('knowledge', 'pa', None, 'Alex keeps the CV to two pages and sends PDFs, not Word files.', 'knowledge:k1@2', None, 400),
    ('constraint', 'pa', None, 'Never send a CV without asking first.', 'constraint:c1', None, 500),
]


def iso(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')


def row(kind, bot, chat, snippet, citation, anchor, at):
    return {'kind': kind, 'botId': bot, 'botName': FACES[bot][0], 'chatId': chat, 'date': iso(at), 'role': None, 'snippet': snippet,
            'citation': citation, 'anchor': anchor, 'compactionId': None}


def search(query):
    words = [word for word in re.findall(r'\w+', query.get('q', [''])[0].lower()) if len(word) >= 2]
    kinds = set(filter(None, query.get('kinds', [''])[0].split(',')))
    bot = query.get('bot', [None])[0]
    found = [row('message', 'pa', 'chat-pa', text(index), f'journal:{index}', f'entry-{entry(index)["journalEntryId"]}', stamp(index)) for index in (42, 41, 202)
             if any(word in text(index).lower() for word in words)]
    found += [row(kind, owner, chat, words_, citation, anchor, NOW - hours * HOUR) for kind, owner, chat, words_, citation, anchor, hours in RECORDS
              if any(word in words_.lower() for word in words)]
    found = [item for item in found if (not kinds or item['kind'] in kinds) and (not bot or item['botId'] == bot)]
    return found[:int(query.get('limit', ['6'])[0])]


lock = threading.Lock()
events = []
control = {'mode': 'ok'}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def write(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def answer(self, data, status=200):
        self.write(status, {'data': data, 'meta': {'requestId': 'search-fixture', 'contractVersion': '1', 'epoch': 'search-fixture', 'cursor': '1'}})

    def refuse(self, status, code):
        self.write(status, {'error': {'code': code, 'message': 'No.', 'retryable': False, 'requestId': 'search-fixture'}})

    def do_GET(self):
        url = urlparse(self.path)
        query = parse_qs(url.query)
        if url.path == '/__events':
            with lock:
                return self.answer(list(events))
        if url.path == '/api/v1/capabilities':
            return self.answer({'contractVersion': '1', 'operations': ['state.read', 'search.read', 'search.event'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
        if url.path == '/api/v1/state':
            return self.answer({'bots': BOTS, 'chats': CHATS, 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': ATTENTION['count']}})
        if url.path == '/api/v1/workspace':
            return self.answer({'bots': BOTS, 'chats': CHATS, 'groups': [], 'viewer': {'owner': True}, 'workers': [], 'policyCards': [CARD], 'approvals': [], 'jobs': [],
                                'settings': {'timezone': 'Europe/London'}, 'attention': ATTENTION, 'viewSettings': {'nerdView': False},
                                'people': [{'key': 'u1', 'name': 'Alex', 'email': 'alex@mail.example', 'you': True}, {'key': 'u2', 'name': 'Sam', 'email': 'sam@example.com', 'you': False}]})
        if url.path == '/api/v1/search':
            if control['mode'] == 'rebuilding':
                return self.refuse(503, 'unavailable')
            if control['mode'] == 'failing':
                return self.refuse(500, 'internal')
            return self.answer({'query': query.get('q', [''])[0], 'results': search(query)})
        if url.path.endswith('/library'):
            return self.answer({'artifacts': [{'id': 'a1', 'name': 'CV-Berlin-2026.pdf', 'jobId': 'j', 'bytes': 10, 'created': NOW, 'chatId': 'chat-jobs', 'kind': 'file', 'hash': 'h'}]})
        if url.path.endswith('/transcript'):
            if url.path.split('/')[-2] != 'chat-pa':
                return self.answer({'entries': [], 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': 0, 'firstId': None, 'lastId': None, 'hasEarlier': False, 'hasLater': False}})
            if 'before' in query:
                at = int(query['before'][0])
                return self.answer(page(at - PAGE, at - 1))
            if 'after' in query:
                at = int(query['after'][0])
                return self.answer(page(at + 1, at + PAGE))
            if 'journal' in query:
                if 'limit' in query:
                    return self.refuse(400, 'invalid_input')
                number = query['journal'][0].split('-')[-1]
                if not number.isdigit():
                    return self.refuse(404, 'not_found')
                return self.answer(page(int(number) - 15, int(number) + 45))
            if 'entry' in query:
                at = int(query['entry'][0])
                return self.answer(page(at - 15, at + 45))
            return self.answer(page(TOTAL - PAGE + 1, TOTAL))
        if url.path == '/api/v1/attention':
            return self.answer(ATTENTION)
        if url.path != '/api/v1/events':
            return self.refuse(404, 'not_found')
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        try:
            while True:
                self.wfile.write(b': search fixture\n\n')
                self.wfile.flush()
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        if self.path == '/__reset':
            with lock:
                events.clear()
                control['mode'] = body.get('mode', 'ok')
            return self.answer({'ok': True})
        if self.path == '/api/v1/search/events':
            with lock:
                events.append(body)
            return self.answer({'recorded': True})
        if self.path == '/api/v1/attention/receipts':
            return self.answer({'saved': True})
        if self.path.endswith('/message-interactions/read'):
            return self.answer({'messages': [{'target': target, 'revision': 0, 'reactions': []} for target in body.get('targets', [])]})
        return self.refuse(403, 'forbidden')


print(f'Synthetic search fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
