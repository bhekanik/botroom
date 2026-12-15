"""Synthetic conversation for the message actions. It replays an operation it has seen and refuses a stale run, as the server does."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse
import argparse
import hashlib
import json
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35901)
args = parser.parse_args()

BOT = {'id': 'butler', 'name': 'ButlerBot', 'face': {'v': 1, 'body': 'blob', 'color': 'teal', 'eyes': 'pill', 'eyeScale': 1}}
CHAT = 'chat-butler'
OTHER = {'openrouter/anthropic/claude-sonnet-5.5': 'Claude Sonnet 5.5', 'openai/gpt-5.5-mini': 'GPT-5.5 mini'}
MODELS = [
    {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5', 'tier': 'strongest', 'contextWindow': 400000, 'input': ['text', 'image']},
    {'provider': 'openai', 'id': 'gpt-5.5-mini', 'name': 'GPT-5.5 mini', 'tier': 'fast', 'contextWindow': 400000, 'input': ['text', 'image']},
    {'provider': 'openrouter', 'id': 'anthropic/claude-sonnet-5.5', 'name': 'Claude Sonnet 5.5', 'payPerUse': True, 'lab': 'Anthropic', 'input': ['text', 'image'],
     'contextWindow': 1000000, 'intelligence': 61.6, 'tokensPerSecond': 71.2, 'price': {'input': 3, 'output': 15, 'cacheRead': 0.3}},
    {'provider': 'openrouter', 'id': 'google/gemini-3.5-flash', 'name': 'Gemini 3.5 Flash', 'payPerUse': True, 'lab': 'Google', 'overCap': True},
]
ASKED = 'Compare the six stays near the venue and pick one.'
REPLY = '## Stay near the canal\n\nPick **Canal House**. It is 8 minutes on foot from the venue and has breakfast until 11:00.\n\n- Two rooms are left for Friday.\n- Free to cancel until Thursday.'

lock = threading.Lock()
posts = []
revision = 1
state = {}


def reset(data):
    state.clear()
    state.update({'entries': [], 'runs': [], 'operations': {}, 'library': [], 'notes': [], 'lose': list(data.get('lose', [])), 'refuse': data.get('refuse', {}),
                  'mine': data.get('mine', True), 'canSend': data.get('canSend', True), 'status': data.get('status', 'completed')})
    posts.clear()
    turn('Which days is the venue open?', 'Monday to Saturday, 9:00 to 18:00.')
    turn(ASKED, REPLY)


def entry(role, text, run, **data):
    number = 10 + len(state['entries'])
    row = {'id': number, 'kind': 'botroom.input' if role == 'user' else 'pi.assistant', 'journalEntryId': None if role == 'user' else f'reply-{run}',
           'model': [{'role': role, 'content': [{'type': 'text', 'text': text}], 'timestamp': 1796025600000 + number * 60000, 'model': 'gpt-5.5',
                      'messageTarget': {'entryId': str(number), 'messageIndex': 0}}]}
    if role == 'user':
        row['data'] = {'runId': run, **data}
    state['entries'].append(row)


def turn(words, reply, **data):
    run = f'run-{len(state["runs"]) + 1}'
    state['runs'].append(run)
    entry('user', words, run, **data)
    entry('assistant', reply, run)


def last_words():
    return next(row['model'][0]['content'][0]['text'] for row in reversed(state['entries']) if row['kind'] == 'botroom.input')


def chat():
    return {'id': CHAT, 'botId': 'butler', 'title': 'Stays', 'archived': False, 'busy': False, 'canSend': state['canSend'], 'preview': 'Pick Canal House.',
            'lastRunStatus': state['status'], 'lastRunId': state['runs'][-1], 'access': {'mine': state['canSend'], 'canSend': state['canSend']},
            'conversationModel': {'override': None, 'effective': {'provider': 'openai', 'model': 'gpt-5.5'}, 'revision': 0}}


def workspace():
    models = [{'payPerUse': False, 'overCap': False, 'needsSignIn': False, 'custom': False, 'visible': True, 'older': False, **model} for model in MODELS]
    listed = {'provider': 'openrouter', 'model': 'anthropic/claude-sonnet-5.5', 'name': 'Claude Sonnet 5.5', 'payPerUse': True, 'available': True}
    bot = {**BOT, 'access': {'mine': state['mine'], 'sharedWith': [], 'limited': False, 'groupOnly': False}}
    return {'bots': [bot], 'chats': [chat()], 'groups': [], 'viewer': {'owner': True}, 'workers': [], 'policyCards': [], 'approvals': [], 'jobs': [],
            'models': models, 'viewSettings': {'nerdView': False},
            'modelFallback': {'models': [listed], 'revision': 1, 'limit': 4, 'maxAttempts': 3, 'sameModel': {'enabled': True, 'revision': 1}}}


def attention():
    received = [{'eventId': 100 + row['id'], 'chatId': CHAT, 'messageKey': json.dumps([row['id'], 0]), 'kind': 'reply'} for row in state['entries'] if row['kind'] != 'botroom.input']
    return {'context': 'actions-fixture', 'count': 0, 'chats': [], 'received': received, 'unread': [], 'items': []}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def send(self, status, body):
        raw = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def answer(self, data, status=200):
        self.send(status, {'data': data, 'meta': {'requestId': 'actions-fixture', 'contractVersion': '1', 'epoch': 'actions-fixture', 'cursor': str(revision)}})

    def refuse(self, status, code, message='No.', reason=None):
        self.send(status, {'error': {'code': code, 'message': message, 'retryable': False, 'requestId': 'actions-fixture', **({'reason': reason} if reason else {})}})

    def do_GET(self):
        url = urlparse(self.path)
        query = parse_qs(url.query)
        with lock:
            if url.path == '/__posts':
                return self.answer({'posts': posts, 'library': len(state['library']), 'notes': len(state['notes']), 'runs': len(state['runs'])})
            if url.path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if url.path == '/api/v1/state':
                return self.answer({'bots': [BOT], 'chats': [chat()], 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': 0}})
            if url.path == '/api/v1/workspace':
                return self.answer(workspace())
            if url.path == '/api/v1/attention':
                return self.answer(attention())
            if url.path.endswith('/transcript'):
                return self.transcript(query)
            if url.path == '/api/v1/bots/butler/library':
                return self.answer({'artifacts': state['library']})
            if url.path.endswith('/knowledge'):
                return self.answer({'notes': list(reversed(state['notes']))})
            if url.path != '/api/v1/events':
                return self.refuse(404, 'not_found')
        self.stream()

    def transcript(self, query):
        rows = state['entries']
        start = 0
        if 'after' in query:
            after = unquote(query['after'][0])
            start = next((index + 1 for index, row in enumerate(rows) if str(row['id']) == after), len(rows))
        page = rows[start:]
        return self.answer({'entries': page, 'receipts': [], 'docs': {}, 'window': {'start': start, 'total': len(rows), 'firstId': page[0]['id'] if page else None,
                            'lastId': page[-1]['id'] if page else None, 'hasEarlier': start > 0, 'hasLater': False}})

    def stream(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        seen = revision
        try:
            while True:
                if seen != revision:
                    seen = revision
                    for kind in ('transcript.appended', 'chat.updated'):
                        event = {'type': kind, 'epoch': 'actions-fixture', 'cursor': str(seen), 'resources': {'chatId': CHAT, 'botId': 'butler'}}
                        self.wfile.write(f'id: actions-fixture:{seen}\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': message actions fixture\n\n')
                self.wfile.flush()
                time.sleep(0.2)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def finish_post(self, area, data, status=200):
        if area in state['lose']:
            state['lose'].remove(area)
            self.close_connection = True
            return None
        return self.answer(data, status)

    def retry(self, data):
        global revision
        operation = data['operationId']
        if operation in state['operations']:
            return self.finish_post('retry', {'id': 1, 'replayed': True}, 202)
        if data.get('expectedRunId') not in (None, state['runs'][-1]):
            return self.refuse(400, 'invalid_input', 'Only the latest reply can be retried.')
        replaced = state['runs'][-1]
        model = data.get('model')
        edited = 'content' in data
        name = OTHER.get(f'{model["provider"]}/{model["id"]}') if model else None
        reply = f'{name} also picks **Canal House**.' if name else 'Pick **Mill Lofts**. It has two free rooms.' if edited else 'Pick **Canal House**. Breakfast is included.'
        turn(data.get('content', last_words()), reply, retryOf=replaced, **({'edited': True} if edited else {}))
        state['operations'][operation] = True
        revision += 1
        return self.finish_post('retry', {'id': 1}, 202)

    def do_POST(self):
        path = urlparse(self.path).path
        data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        with lock:
            if path == '/__reset':
                reset(data)
                return self.answer({'ok': True})
            area = next((name for name, tail in (('retry', '/retry'), ('library', '/library'), ('memory', '/knowledge/notes')) if path.endswith(tail)), None)
            if area:
                posts.append({'area': area, 'body': data})
                if area in state['refuse']:
                    return self.refuse(400, 'invalid_input', state['refuse'].pop(area))
            if area == 'retry':
                return self.retry(data)
            if area == 'library':
                return self.save(data)
            if area == 'memory':
                return self.remember(data)
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': [{'target': target, 'revision': 0, 'reactions': []} for target in data.get('targets', [])]})
            if path == '/api/v1/attention/receipts':
                return self.answer({'saved': True})
        return self.refuse(403, 'operation_denied')

    def save(self, data):
        key = data['operationId']
        replayed = key in state['operations']
        if not replayed:
            number = len(state['library']) + 1
            state['operations'][key] = data['name']
            state['library'].append({'id': f'a{number}', 'jobId': f'saved:a{number}', 'name': data['name'], 'bytes': len(data['text']), 'created': number, 'chatId': CHAT,
                                     'kind': 'saved', 'hash': hashlib.sha256(data['text'].encode()).hexdigest(), 'inputEntryId': str(data['entryId']), 'mine': True})
        return self.finish_post('library', {'id': 'a1', 'name': state['operations'][key], 'replayed': replayed}, 201)

    def remember(self, data):
        source = data['source']['entryId']
        if not isinstance(source, int) or not any(row['id'] == source for row in state['entries']):
            return self.refuse(400, 'invalid_input', 'Source entry not found.')
        if any(source == note['sources'][0]['entryId'] for note in state['notes']):
            return self.refuse(400, 'invalid_input', 'Existing knowledge n1; read and extend with its revision.')
        note = {'id': f'n{len(state["notes"]) + 1}', 'links': [], 'claim': 'observation', 'confidence': 1, 'sensitivity': 'ordinary', 'revision': 1, 'scope': 'private',
                'observed': '2026-12-01T10:00:00Z', 'editable': True, 'sources': [{'chatId': CHAT, 'entryId': source}], 'citation': 'knowledge:n1@1', **data['note']}
        state['notes'].append(note)
        return self.finish_post('memory', note)


reset({})
print(f'Synthetic message actions fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
