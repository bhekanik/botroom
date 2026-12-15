"""Synthetic account for groups in the apps. It holds no real data and refuses everything it does not know."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse
import argparse
import json
import socket
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35931)
args = parser.parse_args()


def bot(key, name, body, color, mine=True, shared=()):
    return {'id': key, 'name': name, 'face': {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1},
            'access': {'mine': mine, 'owner': None if mine else 'Naledi', 'limited': not mine, 'groupOnly': False, 'sharedWith': [{'key': k, 'name': 'Naledi'} for k in shared]}}


BOTS = [bot('chef', 'Chef', 'blob', 'teal', shared=['account:naledi']), bot('pa', 'PA', 'pebble', 'indigo'), bot('gardener', 'Gardener', 'blob', 'amber', mine=False)]
NAMES = {'owner': 'Alex Morgan', 'account:naledi': 'Naledi Dube', 'account:sam': 'Sam Okoro'}
MODELS = [{'provider': 'openai', 'id': key, 'name': name, 'tier': tier, 'payPerUse': False, 'overCap': False, 'needsSignIn': False, 'custom': False, 'visible': True, 'older': False, 'contextWindow': 400000}
          for key, name, tier in (('gpt-5.5', 'GPT-5.5', 'strongest'), ('gpt-5.5-mini', 'GPT-5.5 mini', 'fast'))]
META = {'requestId': '2b6a8c8c-3725-4a97-a915-b93a070f21bf', 'contractVersion': '1', 'epoch': 'groups-fixture'}
OPENED = int(time.time() * 1000) - 7_200_000
lock = threading.Lock()
revision = 1
world = {}


def line(body, author=None, bot_id=None, kind=None, **extra):
    world['count'] += 1
    count = world['count']
    item = {'id': f'm{count}', 'kind': kind or ('bot' if bot_id else 'person'), 'at': OPENED + count * 60_000, 'body': body, 'waitingOn': [], 'you': author == 'owner', 'addressed': []}
    if author:
        item.update({'author': author, 'authorName': NAMES[author]})
    if bot_id:
        item.update({'botId': bot_id, 'chatId': f'chat-{bot_id}', 'runId': f'run-{count}'})
    return {**item, **extra}


def group(key, name, people, bots, mine=True, persistent=False, archived=False, closing=None):
    return {'id': key, 'name': name, 'mine': mine, 'owner': 'owner' if mine else 'account:naledi', 'archived': archived, 'archivedAt': OPENED if archived else None, 'persistent': persistent, 'revision': 1,
            'people': people, 'bots': bots, 'closing': closing, 'closeError': None, 'unread': 0, 'created': OPENED, 'lastActivity': OPENED, 'lastMessageId': 0, 'botReplyAt': None, 'items': [], 'retry': []}


def reset(control):
    world.clear()
    world.update({'control': control, 'count': 0, 'groups': {}, 'operations': {}, 'posts': [], 'people': ['account:naledi', 'account:sam']})
    if control.get('empty'):
        return
    weekend = group('weekend', 'Weekend', ['owner', 'account:naledi'], ['chef', 'pa'],
                    closing={'at': int(time.time() * 1000) + 40 * 3_600_000, 'reason': 'quiet'} if control.get('closing') else None, archived=bool(control.get('archived')))
    weekend['items'] = [
        line('Alex Morgan started this group', kind='system'),
        line('Could we make lunch easy on Saturday?', 'account:naledi', addressed=['chef']),
        line('Something we can prepare in the morning.', 'owner', addressed=['chef']),
        line('A tray of roast vegetables and lemon chicken would work. Both can be prepared in the morning.', bot_id='chef', windowed=True, waitingOn=['Naledi Dube']),
        line('@PA put it in the calendar.', 'owner', addressed=['pa']),
    ]
    failed = line('', bot_id='pa', failed='The provider is overloaded', failure={'kind': 'overloaded', 'text': 'The provider is overloaded. Try again in a moment.'})
    weekend['items'].append(failed)
    weekend['retry'] = [{'botId': 'pa', 'chatId': 'chat-pa', 'runId': failed['runId'], 'canRetry': not control.get('someoneElse'), 'failedModels': [{'provider': 'openai', 'id': 'gpt-5.5'}]}]
    world['groups']['weekend'] = weekend
    if control.get('theirs'):
        world['groups']['book'] = group('book', 'Book club', ['owner', 'account:naledi'], ['chef'], mine=False, persistent=True)


reset({})


def person(key):
    return {'key': key, 'name': NAMES[key], 'you': key == 'owner'}


def summary(value):
    last = next((item for item in reversed(value['items']) if item['body']), None)
    shown = {key: value[key] for key in value if key not in ('items', 'retry')}
    return {**shown, 'people': [person(key) for key in value['people']], 'preview': last['body'] if last else ''}


def workspace():
    people = [{**person(key), 'email': f'{NAMES[key].split()[0].lower()}@example.com'} for key in ['owner', *world['people']]]
    return {'bots': BOTS, 'chats': [], 'groups': [summary(value) for value in world['groups'].values()], 'people': people, 'viewer': {'owner': True}, 'workers': [], 'policyCards': [], 'approvals': [], 'jobs': [],
            'attention': attention(), 'models': MODELS, 'modelFallback': {'models': [], 'revision': 0, 'limit': 5, 'maxAttempts': 3}}


def attention():
    return {'context': 'groups-fixture', 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def raw(self, body, status=200):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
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
        path = unquote(urlparse(self.path).path)
        with lock:
            if path == '/__audit':
                return self.raw(json.dumps({'posts': world['posts'], 'groups': [{'id': g['id'], 'name': g['name'], 'bots': g['bots'], 'people': g['people'], 'persistent': g['persistent'], 'archived': g['archived'],
                                                                                'messages': [i['body'] for i in g['items'] if i['you']]} for g in world['groups'].values()]}).encode())
            if path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000}})
            if path == '/api/v1/state':
                return self.answer({'bots': BOTS, 'chats': [], 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': attention()['count']}})
            if path == '/api/v1/workspace':
                return self.refuse(503, 'unavailable', 'Botroom is restarting.') if world['control'].get('unreadable') else self.answer(workspace())
            if path == '/api/v1/attention':
                return self.answer(attention())
            if path.startswith('/api/v1/groups/'):
                parts = path.split('/')
                value = world['groups'].get(parts[4])
                if not value:
                    return self.refuse(404, 'not_found', 'Group not found.')
                if parts[5] == 'transcript':
                    ids = [item['id'] for item in value['items']]
                    return self.answer({'group': {'id': value['id'], 'name': value['name'], 'revision': value['revision']}, 'items': value['items'], 'status': value.get('status', []), 'queued': [], 'retry': value['retry'], 'readThrough': world['count'],
                                        'window': {'start': 0, 'total': len(ids), 'firstId': ids[0] if ids else None, 'lastId': ids[-1] if ids else None, 'hasEarlier': False, 'hasLater': False}})
                if parts[5] == 'windows':
                    shown = [{'id': i['id'], 'kind': i['kind'], 'at': i['at'], 'author': i.get('authorName') or '', 'text': i['body'], 'toBot': 'chef' in i['addressed']} for i in value['items'][:3]]
                    left = [{'id': 'old1', 'kind': 'person', 'at': OPENED - 90_000_000, 'author': 'Naledi Dube', 'text': 'Last weekend we had the picnic by the river and everyone liked the lemon cake.', 'toBot': False}]
                    return self.answer({'runId': parts[6], 'botId': 'chef', 'botName': 'Chef', 'askedBy': 'Alex Morgan', 'total': 6, 'shown': shown, 'leftOut': left, 'leftOutCount': 3,
                                        'memory': {'allowed': [{'id': 'n1', 'title': 'Saturday lunch is at one'}], 'withheld': ['About you', 'Constraints', 'Recent-work briefs', 'Open work and watches']}})
            if path != '/api/v1/events':
                return self.refuse(404, 'not_found')
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        seen = revision
        try:
            while True:
                if seen != revision:
                    seen = revision
                    for kind in ('group.updated', 'transcript.appended'):
                        event = {'type': kind, 'epoch': 'groups-fixture', 'cursor': str(seen), 'resources': {}}
                        self.wfile.write(f'id: groups-fixture:{seen}\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': groups fixture\n\n')
                self.wfile.flush()
                time.sleep(0.2)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def land(self, path, data):
        operation = data['operationId']
        if operation in world['operations']:
            return world['operations'][operation], 200
        result = self.apply(path, data)
        world['operations'][operation] = result
        return result, 201 if path == '/api/v1/groups' else 202 if path.endswith(('/retry', '/messages')) else 200

    def apply(self, path, data):
        if path == '/api/v1/groups':
            key = f"made-{len(world['groups']) + 1}"
            value = group(key, data.get('name', ''), ['owner', *data['people']], list(data['botIds']), persistent=data['persistent'])
            value['items'] = [line('Alex Morgan started this group', kind='system')]
            if data.get('message'):
                value['items'].append(line(data['message']['content'], 'owner', addressed=data['message'].get('addressed', [])))
            world['groups'][key] = value
            return {'id': key}
        parts = path.split('/')
        value = world['groups'][parts[4]]
        name = {b['id']: b['name'] for b in BOTS}
        value['revision'] += 1
        action = parts[5]
        if action == 'members':
            if 'botId' in data:
                value['bots'] = [b for b in value['bots'] if b != data['botId']] + ([data['botId']] if data['add'] else [])
                value['items'].append(line(f"Alex Morgan {'added' if data['add'] else 'removed'} {name[data['botId']]}", kind='system'))
            else:
                value['people'] = [p for p in value['people'] if p != data['person']]
                value['items'].append(line(f"Alex Morgan removed {NAMES[data['person']]}", kind='system'))
        elif action == 'settings':
            value['name'] = data.get('name', value['name'])
            if 'persistent' in data:
                value.update({'persistent': data['persistent'], 'closing': None})
                value['items'].append(line(f"Alex Morgan {'kept this group' if data['persistent'] else 'turned off Keep'}", kind='system'))
        elif action == 'leave':
            del world['groups'][parts[4]]
        elif action == 'restore':
            value.update({'archived': False, 'archivedAt': None})
            value['items'].append(line('Alex Morgan restored this group', kind='system'))
        elif action == 'retry':
            value['retry'] = []
            value['items'].append(line('Saturday, 13:00, lunch. It is in the calendar.', bot_id=data['botId'], windowed=True))
            return {'id': 7}
        elif action == 'messages':
            value['items'].append(line(data['content'], 'owner', addressed=data.get('addressed', [])))
            return {'id': world['count'], 'addressed': data.get('addressed', [])}
        return {'ok': True}

    def do_POST(self):
        global revision
        body = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        path = unquote(urlparse(self.path).path)
        data = json.loads(body or b'{}')
        with lock:
            if path == '/__scenario':
                reset(data)
                revision += 1
                return self.answer({'ok': True})
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': [{'target': target, 'revision': 0, 'reactions': []} for target in data.get('targets', [])]})
            if path.startswith('/api/v1/attention/') or path.endswith('/read'):
                return self.answer({'ok': True, 'saved': True, 'marked': 0})
            if not path.startswith('/api/v1/groups') or 'operationId' not in data:
                return self.refuse(403, 'forbidden')
            kind = path.split('/')[-1]
            world['posts'].append({'kind': kind, **data})
            control = world['control']
            if control.get('refuse', {}).get(kind):
                return self.refuse(400, 'invalid_input', control['refuse'][kind])
            parts = path.split('/')
            if len(parts) > 4 and parts[4] not in world['groups'] and data['operationId'] not in world['operations']:
                return self.refuse(404, 'not_found', 'Group not found.')
            result, status = self.land(path, data)
            revision += 1
            if kind in control.get('lose', []):
                control['lose'].remove(kind)
                return self.drop()
        return self.answer(result, status)


print(f'Synthetic groups fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
