"""Synthetic account for attaching files in the apps. It holds no real data and refuses everything it does not know."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import argparse
import hashlib
import json
import socket
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35891)
args = parser.parse_args()

BOT = {'id': 'butler', 'name': 'ButlerBot', 'face': {'v': 1, 'body': 'blob', 'color': 'teal', 'eyes': 'pill', 'eyeScale': 1}}
CHAT = 'chat-butler'
RUN = 'a2513737-ff9c-42fc-878f-e120eb31ae94'
META = {'requestId': '2b6a8c8c-3725-4a97-a915-b93a070f21bf', 'contractVersion': '1', 'epoch': 'attachments-fixture'}
lock = threading.Lock()
revision = 1
world = {}


def reset(control):
    world.clear()
    world.update({'control': control, 'uploads': [], 'files': {}, 'deleted': [], 'submits': [], 'operations': {}, 'reads': [], 'entries': [
        ('user', 'What grows in a north-facing window?', []), ('assistant', 'Ferns, pothos and peace lilies all do well there. Show me yours and I can name it.', [])]})


reset({})


def entries():
    out = []
    for index, (role, text, files) in enumerate(world['entries']):
        entry = {'id': index + 1, 'kind': 'botroom.input' if role == 'user' else 'pi.assistant', 'journalEntryId': None if role == 'user' else f'j{index}',
                 'model': [{'role': role, 'content': text, 'timestamp': int(time.time() * 1000) - 60000, 'messageTarget': {'entryId': str(index + 1), 'messageIndex': 0}}]}
        if role == 'user':
            entry['data'] = {'runId': RUN, **({'attachments': files} if files else {})}
        out.append(entry)
    return out


def receipt(operation):
    return {'operationId': operation, 'operation': 'chat.submit', 'chatId': CHAT, 'admission': 'accepted', 'execution': 'succeeded', 'native': {'kind': 'run', 'runId': RUN, 'submissionId': 1}}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def raw(self, body, status=200, kind='application/json'):
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def answer(self, data, status=200):
        self.raw(json.dumps({'data': data, 'meta': {**META, 'cursor': str(revision)}}).encode(), status)

    def refuse(self, status, code, message='No.'):
        self.raw(json.dumps({'error': {'code': code, 'message': message, 'retryable': False, 'requestId': META['requestId']}}).encode(), status)

    def drop(self):
        self.close_connection = True
        self.connection.shutdown(socket.SHUT_RDWR)

    def do_GET(self):
        url = urlparse(self.path)
        attention = {'context': 'attachments-fixture', 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []}
        with lock:
            activity = {'state': 'thinking', 'chatId': CHAT} if world['control'].get('working') else None
            bot = {**BOT, **({'activity': activity} if activity else {})}
            chats = [{'id': CHAT, 'botId': 'butler', 'title': 'Plants', 'archived': False, 'busy': bool(activity), 'canSend': True, 'preview': '', 'lastRunId': RUN}]
            if url.path == '/__audit':
                return self.raw(json.dumps({key: world[key] for key in ('uploads', 'deleted', 'submits', 'reads')} | {'messages': len([1 for role, _, _ in world['entries'] if role == 'user']) - 1, 'files': list(world['files'])}).encode())
            if url.path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if url.path == '/api/v1/state':
                return self.answer({'bots': [bot], 'chats': chats, 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': attention['count']}})
            if url.path == '/api/v1/workspace':
                return self.answer({'bots': [bot], 'chats': chats, 'groups': [], 'viewer': {'owner': True}, 'workers': [], 'policyCards': [], 'approvals': [], 'attention': attention, 'jobs': []})
            if url.path.endswith('/transcript'):
                rows = entries()
                return self.answer({'entries': rows, 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': len(rows), 'firstId': 1, 'lastId': len(rows), 'hasEarlier': False, 'hasLater': False}})
            if url.path == '/api/v1/attention':
                return self.answer(attention)
            if url.path.startswith('/api/v1/operations/'):
                operation = url.path.split('/')[-1]
                world['reads'].append(operation)
                return self.answer(receipt(operation)) if operation in world['operations'] else self.refuse(404, 'not_found', 'Operation not found.')
            if url.path.startswith('/api/v1/resources/attachment:'):
                held = world['files'].get(url.path.split('attachment:')[1].split('/')[0])
                return self.raw(held['bytes'], kind=held['mime']) if held else self.refuse(404, 'not_found')
            if url.path != '/api/v1/events':
                return self.refuse(404, 'not_found')
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        seen = revision
        try:
            while True:
                if seen != revision:
                    seen = revision
                    for kind in ('chat.updated', 'transcript.appended'):
                        event = {'type': kind, 'epoch': 'attachments-fixture', 'cursor': str(seen), 'resources': {'chatId': CHAT}}
                        self.wfile.write(f'id: attachments-fixture:{seen}\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': attachments fixture\n\n')
                self.wfile.flush()
                time.sleep(0.2)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        global revision
        body = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        url = urlparse(self.path)
        if url.path == '/__scenario':
            with lock:
                reset(json.loads(body or b'{}'))
                for text, files in world['control'].get('sent', []):
                    world['entries'].append(('user', text, files))
                    world['entries'].append(('assistant', 'That is a fern. Keep the soil damp and out of direct sun.', []))
                revision += 1
            return self.answer({'ok': True})
        if url.path.endswith('/attachments'):
            query = {key: value[0] for key, value in parse_qs(url.query).items()}
            file = {'id': query['operationId'], 'name': query['name'], 'mime': self.headers['Content-Type'], 'bytes': len(body), 'sha': hashlib.sha256(body).hexdigest()}
            time.sleep(float(world['control'].get('uploadDelay', 0)))
            with lock:
                world['uploads'].append(file)
                if world['control'].get('refuseUpload') and file['name'] in world['control']['refuseUpload']:
                    return self.refuse(400, 'invalid_input', 'Private attachment storage reached 64 MiB. Delete unused files first.')
                known = world['files'].get(file['id'])
                if known and known['sha'] != file['sha']:
                    return self.refuse(400, 'invalid_input', 'Upload identity changed.')
                world['files'][file['id']] = {**file, 'bytes': body}
                if world['control'].get('loseUploads', 0) > 0:
                    world['control']['loseUploads'] -= 1
                    return self.drop()
            return self.answer({'attachmentId': file['id'], 'resourceId': f"attachment:{file['id']}", 'chatId': CHAT, 'name': file['name'], 'mime': file['mime'], 'bytes': len(body),
                                'status': 'ready', 'expires': int(time.time() * 1000) + 86_400_000, 'truncated': False}, 201)
        if url.path.endswith('/delete'):
            file = url.path.split('/')[-2]
            with lock:
                world['deleted'].append(file)
                world['files'].pop(file, None)
            return self.answer({'attachmentId': file, 'resourceId': f'attachment:{file}', 'chatId': CHAT, 'name': 'n', 'mime': 'text/plain', 'bytes': 0, 'status': 'deleted', 'expires': 0})
        data = json.loads(body or b'{}')
        if url.path.endswith('/messages'):
            with lock:
                world['submits'].append(data)
                if world['control'].get('dropSends', 0) > 0:
                    world['control']['dropSends'] -= 1
                    return self.drop()
                fresh = data['operationId'] not in world['operations']
                world['operations'][data['operationId']] = True
                if fresh:
                    files = [{key: world['files'][i][key] for key in ('id', 'name', 'mime')} | {'bytes': len(world['files'][i]['bytes']), 'status': 'linked'} for i in data.get('attachmentIds', [])]
                    world['entries'].append(('user', data['text'], files))
                    world['entries'].append(('assistant', 'That is a fern. Keep the soil damp and out of direct sun.', []))
                    revision += 1
                if world['control'].get('loseSends', 0) > 0:
                    world['control']['loseSends'] -= 1
                    return self.drop()
            return self.answer(receipt(data['operationId']), 202)
        if url.path.startswith('/api/v1/attention/'):
            return self.answer({'saved': True, 'marked': 0})
        if url.path.endswith('/message-interactions/read'):
            return self.answer({'messages': [{'target': target, 'revision': 0, 'reactions': []} for target in data.get('targets', [])]})
        return self.refuse(403, 'forbidden')


print(f'Synthetic attachments fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
