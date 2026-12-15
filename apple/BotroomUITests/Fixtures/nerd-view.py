"""Synthetic account Nerd view. Only its local setting and measured receipts can change."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse
import argparse
import json
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35846)
parser.add_argument('--audit', type=Path, required=True)
parser.add_argument('--fail-first-save', action='store_true')
args = parser.parse_args()
lock = threading.Lock()
audit = []
nerd = False
revision = 1
saves = 0
bots = [{'id': 'nerd-bot', 'name': 'ButlerBot', 'face': {'v': 1, 'body': 'blob', 'color': 'teal', 'eyes': 'pill', 'eyeScale': 1}}]
chats = [{'id': 'nerd-chat', 'botId': 'nerd-bot', 'title': 'A little room in the week', 'archived': False, 'busy': False, 'canSend': True}]
entries = []
for run in range(40):
    at = run * 4
    stamp = 1794800000000 + run * 20000
    entries += [
        {'id': at, 'kind': 'botroom.input', 'data': {'runId': f'run-{run}'}, 'model': [
            {'role': 'user', 'content': 'Please read the next page and keep the result brief.', 'timestamp': stamp,
             'messageTarget': {'entryId': str(at), 'messageIndex': 0}}]},
        {'id': at + 1, 'kind': 'pi.assistant', 'model': [
            {'role': 'assistant', 'content': [{'type': 'toolCall', 'id': f'call-{run}', 'name': 'web_read'}]}]},
        {'id': at + 2, 'model': [{'role': 'toolResult', 'toolCallId': f'call-{run}', 'content': 'Synthetic page result'}]},
        {'id': at + 3, 'journalEntryId': f'reply-run-{run}', 'model': [
            {'role': 'assistant', 'content': 'A little room in the day.\n\nKeep the morning light and leave Sunday completely open. '
             'There is time for coffee, a walk, and a late lunch. The details stay one tap away. ' * 3,
             'timestamp': stamp + 16000, 'messageTarget': {'entryId': str(at + 3), 'messageIndex': 0}}]},
    ]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def record(self):
        with lock:
            audit.append({'method': self.command, 'path': self.path,
                          'syntheticCookie': self.headers.get('Cookie') == 'botroom.session_token=design-only'})
            args.audit.write_text(json.dumps(audit, indent=2) + '\n')

    def answer(self, data, status=200):
        body = json.dumps({'data': data, 'meta': {'requestId': 'nerd-fixture', 'contractVersion': '1',
                                                'epoch': 'nerd-fixture', 'cursor': str(revision)}}).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.record()
        url = urlparse(self.path)
        if url.path == '/api/v1/capabilities':
            return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
        if url.path == '/api/v1/state':
            return self.answer({'bots': bots, 'chats': chats, 'attention': {'count': 0}})
        if url.path == '/api/v1/workspace':
            return self.answer({'bots': bots, 'chats': chats, 'groups': [], 'viewer': {'owner': True}, 'viewSettings': {'nerdView': nerd}, 'work': []})
        if url.path.endswith('/transcript'):
            query = parse_qs(url.query)
            limit = min(200, max(1, int(query.get('limit', ['100'])[0])))
            if 'before' in query:
                end = max(0, min(len(entries), int(query['before'][0])))
                start = max(0, end - limit)
            else:
                if 'entry' in query:
                    start = max(0, int(query['entry'][0]) - limit // 4)
                elif 'after' in query:
                    start = min(len(entries), int(query['after'][0]) + 1)
                else:
                    start = max(0, len(entries) - limit)
                end = min(len(entries), start + limit)
            selected = entries[start:end]
            if query.get('view') != ['all']:
                selected = [entry for entry in selected if entry['id'] % 4 in [0, 3]]
            return self.answer({'entries': selected, 'receipts': [], 'docs': {}, 'window': {'start': start, 'total': len(entries),
                'firstId': start if start < end else None, 'lastId': end - 1 if start < end else None,
                'hasEarlier': start > 0, 'hasLater': end < len(entries)}})
        if url.path.endswith('/details'):
            run_id = url.path.split('/')[-2]
            return self.answer({'runId': run_id, 'chatId': 'nerd-chat', 'startedAt': 1794800000000, 'steps': [{'id': 'read', 'name': 'web_read', 'label': 'Read a page', 'status': 'done'}],
                                'approvals': [], 'read': [], 'sent': [], 'cost': None})
        if url.path == '/api/v1/attention':
            return self.answer({'context': 'nerd-fixture', 'chats': [], 'items': [], 'unread': [], 'received': []})
        if url.path == '/api/v1/events':
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            seen = revision
            try:
                for _ in range(600):
                    if seen != revision:
                        seen = revision
                        event = {'type': 'settings.changed', 'epoch': 'nerd-fixture', 'cursor': str(seen), 'resources': {}, 'data': {'key': 'view'}}
                        self.wfile.write(f'id: nerd-fixture:{seen}\ndata: {json.dumps(event)}\n\n'.encode())
                    else:
                        self.wfile.write(b': synthetic account fixture\n\n')
                    self.wfile.flush()
                    time.sleep(0.2)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return
        return self.answer({}, 404)

    def do_POST(self):
        global nerd, revision, saves
        self.record()
        try:
            data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))))
        except (ValueError, TypeError):
            return self.answer({}, 400)
        if self.path == '/api/v1/settings/view' and self.headers.get('Origin') == f'http://127.0.0.1:{args.port}' and type(data.get('nerdView')) is bool:
            saves += 1
            if args.fail_first_save and saves == 1:
                return self.answer({}, 503)
            with lock:
                nerd = data['nerdView']
                revision += 1
            return self.answer({'nerdView': nerd})
        if self.path.endswith('/message-interactions/read'):
            return self.answer({'messages': [{'target': target, 'revision': 0, 'reactions': []} for target in data.get('targets', [])]})
        if self.path == '/api/v1/attention/receipts':
            return self.answer({'saved': True})
        return self.answer({}, 403)


print(f'Synthetic Nerd view fixture on 127.0.0.1:{args.port}; message mutations refused.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
