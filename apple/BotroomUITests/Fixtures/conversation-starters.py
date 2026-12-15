"""Synthetic native Home fixture. It refuses every mutation and saves a request audit."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
import argparse
import json
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35842)
parser.add_argument('--audit', type=Path, required=True)
parser.add_argument('--model-override', action='store_true')
parser.add_argument('--model-name', default='Claude Sonnet 4.5')
parser.add_argument('--hold-state-until', type=Path)
parser.add_argument('--state-status', type=int, choices=[200, 503], default=200)
parser.add_argument('--recover-state-when', type=Path)
parser.add_argument('--empty-roster', action='store_true')
args = parser.parse_args()
bots = [
    {'id': 'starter-bot', 'name': 'ButlerBot', 'instructions': 'Keep the week manageable. Make room for the people who matter.',
     'face': {'v': 1, 'body': 'blob', 'color': 'teal', 'eyes': 'pill', 'eyeScale': 1}},
    {'id': 'new-bot', 'name': 'NotesBot', 'instructions': '',
     'face': {'v': 1, 'body': 'pebble', 'color': 'indigo', 'eyes': 'pill', 'eyeScale': 1}},
]
chats = [{'id': 'starter-chat', 'botId': 'starter-bot', 'title': 'A little room in the week', 'archived': False, 'busy': False, 'canSend': True}]
if args.empty_roster:
    bots = []
    chats = []
if args.model_override and chats:
    chats[0]['conversationModel'] = {'override': {'provider': 'anthropic', 'model': 'sonnet'},
                                     'effective': {'provider': 'anthropic', 'model': 'sonnet'}, 'revision': 1}
work = [{'id': 'reading', 'title': 'Sort the reading list', 'status': 'open', 'priority': 1},
        {'id': 'week', 'title': 'Plan next week', 'status': 'waiting', 'priority': 4},
        {'id': 'done', 'title': 'Already finished', 'status': 'done', 'priority': 9}]
audit = []
lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def record(self):
        with lock:
            audit.append({'method': self.command, 'path': self.path,
                          'syntheticCookie': self.headers.get('Cookie') == 'botroom.session_token=design-only'})
            args.audit.write_text(json.dumps(audit, indent=2) + '\n')

    def answer(self, data, status=200):
        envelope = {'data': data, 'meta': {'requestId': 'starter-fixture', 'contractVersion': '1', 'epoch': 'starters', 'cursor': '1'}}
        body = json.dumps(envelope).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.record()
        url = urlparse(self.path)
        if url.path == '/__check/message-posts':
            with lock:
                count = sum(item['method'] == 'POST' and item['path'].endswith('/messages') for item in audit)
            return self.answer({'count': count})
        if url.path == '/api/v1/capabilities':
            return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
        if url.path == '/api/v1/state':
            if args.hold_state_until:
                deadline = time.monotonic() + 30
                while not args.hold_state_until.exists() and time.monotonic() < deadline:
                    time.sleep(0.05)
            if args.state_status != 200 and not (args.recover_state_when and args.recover_state_when.exists()):
                return self.answer({}, args.state_status)
            return self.answer({'bots': bots, 'chats': chats, 'attention': {'count': 0}})
        if url.path == '/api/v1/workspace':
            query = parse_qs(url.query)
            return self.answer({'bots': bots, 'chats': chats, 'groups': [], 'viewer': {'owner': True},
                                'models': [{'provider': 'anthropic', 'id': 'sonnet', 'name': args.model_name}] if args.model_override else [],
                                'viewSettings': {'nerdView': False},
                                'work': work if query.get('chat') == ['starter-chat'] else []})
        if url.path.endswith('/transcript'):
            return self.answer({'entries': [], 'window': {'start': 0, 'total': 0, 'firstId': None, 'lastId': None, 'hasEarlier': False, 'hasLater': False}})
        if url.path == '/api/v1/attention':
            return self.answer({'context': 'starters', 'chats': [{'chatId': 'starter-chat', 'replies': 1}], 'unread': [], 'received': [],
                                'items': [{'chatId': 'starter-chat', 'kind': 'result', 'target': 'received-17', 'eventId': 17, 'at': 1794830400000}]
                                         if bots else []})
        if url.path == '/api/v1/events':
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            try:
                for _ in range(600):
                    self.wfile.write(b': synthetic starter fixture\n\n')
                    self.wfile.flush()
                    time.sleep(1)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        return self.answer({}, 404)

    def do_POST(self):
        self.record()
        self.rfile.read(int(self.headers.get('Content-Length', '0')))
        return self.answer({}, 403)


print(f'Synthetic starter fixture on 127.0.0.1:{args.port}; mutations refused.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
