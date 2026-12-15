"""Synthetic account for choosing models in the apps. It keeps one revision per setting and refuses a stale one."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse
import argparse
import copy
import json
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35871)
args = parser.parse_args()

BOTS = [{'id': key, 'name': name, 'face': {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1}}
        for key, name, body, color in (('butler', 'ButlerBot', 'blob', 'teal'), ('notes', 'NotesBot', 'pebble', 'indigo'))]
MODELS = [
    {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5', 'tier': 'strongest', 'contextWindow': 400000, 'input': ['text', 'image']},
    {'provider': 'openai', 'id': 'gpt-5.5-mini', 'name': 'GPT-5.5 mini', 'tier': 'fast', 'contextWindow': 400000, 'input': ['text', 'image']},
    {'provider': 'openai', 'id': 'gpt-4.1', 'name': 'GPT-4.1', 'visible': False, 'older': True, 'contextWindow': 1047576},
    {'provider': 'openrouter', 'id': 'anthropic/claude-sonnet-5.5', 'name': 'Claude Sonnet 5.5', 'payPerUse': True, 'lab': 'Anthropic', 'input': ['text', 'image'],
     'contextWindow': 1000000, 'intelligence': 61.6, 'tokensPerSecond': 71.2, 'price': {'input': 3, 'output': 15, 'cacheRead': 0.3}},
    {'provider': 'openrouter', 'id': 'google/gemini-3.5-flash', 'name': 'Gemini 3.5 Flash', 'payPerUse': True, 'lab': 'Google', 'input': ['text', 'image'],
     'contextWindow': 1048576, 'intelligence': 52.1, 'tokensPerSecond': 214, 'price': {'input': 0.3, 'output': 2.5, 'cacheRead': 0.03}, 'overCap': True},
    {'provider': 'custom-home', 'id': 'qwen3-next-80b', 'name': 'Qwen3 Next 80B', 'custom': True, 'group': 'Home server', 'contextWindow': 262144},
]
for model in MODELS:
    for key, value in {'payPerUse': False, 'overCap': False, 'needsSignIn': False, 'custom': False, 'visible': True, 'older': False}.items():
        model.setdefault(key, value)

lock = threading.Lock()
audit = 0
posts = []


def fresh():
    return {'owner': True, 'lose_reply': False, 'revisions': {}, 'new_bot': [None], 'dream': [None], 'understanding': [None],
            'fallback': [[]], 'same': [True],
            'chat': [{'provider': 'openai', 'model': 'gpt-5.5-mini'}]}


state = fresh()


def named(ref):
    found = ref and next((m for m in MODELS if (m['provider'], m['id']) == (ref['provider'], ref['model'])), None)
    return {'provider': found['provider'], 'id': found['id'], 'name': found['name']} if found else None


def revision(key):
    return state['revisions'].get(key, 0)


def background(job):
    chosen = state[job][-1]
    automatic = {'provider': 'openai', 'model': 'gpt-5.5-mini'} if job == 'dream' else None
    return {'chosen': chosen, 'inherited': False, 'skip': None, 'revision': revision(job), 'model': named(chosen or automatic)}


def fallback():
    rows = [{**ref, 'name': named(ref)['name'], 'payPerUse': ref['provider'] == 'openrouter', 'available': True} for ref in state['fallback'][-1]]
    return {'models': rows, 'revision': revision('fallback'), 'limit': 4, 'maxAttempts': 3, 'maxTries': 6,
            'sameModel': {'enabled': state['same'][-1], 'revision': revision('same')}}


def chats():
    override = state['chat'][-1]
    default = {'provider': 'openai', 'model': 'gpt-5.5'}
    return [{'id': 'chat-butler', 'botId': 'butler', 'title': 'ButlerBot', 'archived': False, 'busy': False, 'canSend': True, 'preview': '',
             'conversationModel': {'override': override, 'effective': override or default, 'revision': revision('chat')}},
            {'id': 'chat-notes', 'botId': 'notes', 'title': 'NotesBot', 'archived': False, 'busy': False, 'canSend': True, 'preview': '',
             'conversationModel': {'override': None, 'effective': default, 'revision': 0}}]


def workspace():
    chosen = state['new_bot'][-1]
    return {'bots': BOTS, 'chats': chats(), 'groups': [], 'viewer': {'owner': state['owner']}, 'workers': [], 'policyCards': [], 'approvals': [], 'jobs': [],
            'models': MODELS, 'viewSettings': {'nerdView': False}, 'doctorSettings': {'enabled': True, 'revision': 1} if state['owner'] else None,
            'modelSettings': {'picker': {'show': [], 'hide': [], 'revision': 0}, 'ranking': {'value': 'measured', 'revision': 0},
                              'jobs': {'new_bot': {'source': 'setting' if chosen else 'default', 'chosen': chosen, 'model': named(chosen or {'provider': 'openai', 'model': 'gpt-5.5'}),
                                                   'unavailable': False, 'elsewhere': None, 'revision': revision('new_bot')},
                                       'dream': {'source': 'automatic', 'chosen': None, 'model': None, 'unavailable': False, 'elsewhere': None, 'revision': 0}}},
            'backgroundModels': {'subscription': True, **{job: background(job) for job in ('dream', 'understanding')}},
            'modelFallback': fallback()}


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
        self.send(status, {'data': data, 'meta': {'requestId': 'models-fixture', 'contractVersion': '1', 'epoch': 'models-fixture', 'cursor': '1'}})

    def refuse(self, status, code, message='No.'):
        self.send(status, {'error': {'code': code, 'message': message, 'retryable': False, 'requestId': 'models-fixture'}})

    def do_GET(self):
        path = urlparse(self.path).path
        with lock:
            if path == '/__posts':
                return self.answer(posts)
            if path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if path == '/api/v1/state':
                return self.answer({'bots': BOTS, 'chats': chats(), 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': 0}})
            if path == '/api/v1/attention':
                return self.answer({'context': 'models-fixture', 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []})
            if path == '/api/v1/workspace':
                return self.answer(workspace())
            if path.endswith('/transcript'):
                return self.answer({'entries': [], 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': 0, 'firstId': None, 'lastId': None, 'hasEarlier': False, 'hasLater': False}})
            if path != '/api/v1/events':
                return self.refuse(404, 'not_found')
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        try:
            while True:
                self.wfile.write(b': models fixture\n\n')
                self.wfile.flush()
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def change(self, key, value, data, undo=False):
        global audit
        if data.get('expectedRevision') != revision(key):
            return self.refuse(409, 'conflict', 'A newer edit exists; reopen Settings to load it.')
        if undo:
            state[key].pop()
        else:
            state[key].append(copy.deepcopy(value))
        audit += 1
        state['revisions'][key] = audit
        if state['lose_reply']:
            state['lose_reply'] = False
            return self.refuse(503, 'unavailable', 'Try again.')
        if key in ('fallback', 'same'):
            return self.answer({**fallback(), 'auditId': audit})
        if key == 'chat':
            return self.answer({'setting': 'chat_model', 'before': None, 'after': value, 'revision': audit, 'auditId': audit})
        return self.answer({'ok': True} if undo and key != 'new_bot' else {'revision': audit})

    def do_POST(self):
        path = urlparse(self.path).path
        data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        with lock:
            if path == '/__reset':
                state.clear()
                state.update(fresh())
                state.update({'owner': data.get('owner', True), 'lose_reply': data.get('loseReply', False)})
                posts.clear()
                return self.answer({'ok': True})
            posts.append({'path': path, 'body': data})
            undo = path.endswith('/undo')
            parts = path.removesuffix('/undo').split('/')
            area = parts[3] if len(parts) > 3 else ''
            if area == 'model-settings':
                if not state['owner']:
                    return self.refuse(403, 'forbidden', 'Only the workspace owner can change which models are used.')
                return self.change(parts[4], data.get('value'), data, undo)
            if area == 'background-models':
                return self.change(parts[4], data.get('value'), data, undo)
            if path == '/api/v1/model-fallback/same-model':
                return self.change('same', data['sameModel'], data)
            if area == 'model-fallback':
                return self.change('fallback', data.get('models'), data, undo)
            if area == 'preferences':
                return self.change('chat', data.get('value'), data, undo)
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': []})
        return self.refuse(403, 'forbidden')


print(f'Synthetic models fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
