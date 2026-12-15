"""Synthetic account for Safety, Keys and passwords and the Trust tab. It keeps a policy revision, can lose or refuse a reply, and writes only a hash of a secret to its record."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse
import argparse
import hashlib
import json
import threading
import time
import uuid

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=36011)
args = parser.parse_args()

EPOCH = '00000000-0000-4000-8000-000000000001'
DAY = 86400000
NOW = int(time.time() * 1000)
lock = threading.Lock()
posts = []
streams = {'version': 0}
MODELS = [{'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5', 'tier': 'strongest', 'contextWindow': 400000, 'input': ['text'], 'payPerUse': False, 'overCap': False,
           'needsSignIn': False, 'custom': False, 'visible': True, 'older': False}]
CATALOG = {
    'inspect': ('allow', ['resource']), 'preference': ('allow', ['resource']), 'memory': ('allow', ['resource']), 'bot_create': ('allow', []), 'delegate': ('allow', ['resource']),
    'schedule': ('allow', []), 'file_read': ('allow', ['workspaceId', 'path', 'pathPrefix']), 'file_list': ('allow', ['workspaceId', 'path', 'pathPrefix']),
    'file_write': ('ask', ['workspaceId', 'path', 'pathPrefix']), 'command': ('allow', ['workspaceId', 'resource']), 'native': ('allow', ['workspaceId', 'resource']),
    'cloud': ('allow', ['resource']), 'shell': ('allow', []), 'computer_run': ('allow', ['program', 'command', 'hostPath']), 'web_read': ('allow', ['resource']),
    'connector_write': ('ask', ['resource']), 'connector_create': ('allow', ['resource']), 'home_control': ('allow', ['resource']),
}
COMMAND = 'mxr search "council tax" --limit 20'


def face(body, color):
    return {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1}


def capability(key, bot, sink, scope, data='private', expires=62, used=None, **more):
    return {'id': key, 'account': 'owner', 'botId': bot, 'sink': sink, 'scope': scope, 'dataClass': data, 'createdAt': NOW - 20 * DAY,
            'expiresAt': None if expires is None else NOW + expires * DAY, 'revokedAt': None, 'createdBy': 'owner', 'lastUsedAt': used, **more}


def secret(name, label, bots=(), every=False, fields=None, hosts=(), commands=(), used=None, readable=True, purpose=''):
    return {'id': f'id-{name}', 'name': name, 'label': label, 'purpose': purpose, 'fields': fields or [{'name': 'value', 'label': label, 'secret': True}],
            'use': {'hosts': list(hosts), 'commands': list(commands)}, 'botIds': list(bots), 'allBots': every, 'created': NOW - 40 * DAY, 'updated': NOW - 3 * DAY, 'lastUsed': used, 'readable': readable}


def fresh(data):
    owner = data.get('owner', True)
    empty = data.get('empty', False)
    rules = [] if empty else [
        {'id': 'rule-1', 'created': NOW, 'rule': {'scope': 'bot', 'botId': 'planner', 'action': 'file_write', 'decision': 'allow', 'workspaceId': 'household', 'pathPrefix': 'council-tax'}},
        {'id': 'rule-2', 'created': NOW, 'rule': {'scope': 'global', 'action': 'connector_write', 'decision': 'deny', 'resource': 'calendar'}},
        {'id': 'rule-3', 'created': NOW, 'rule': {'scope': 'bot', 'botId': 'planner', 'action': 'computer_run', 'decision': 'allow', 'command': 'mxr search', 'exact': True}},
        {'id': 'rule-4', 'created': NOW, 'rule': {'scope': 'bot', 'botId': 'notes', 'action': 'computer_run', 'decision': 'allow', 'hosts': ['wiki.example.org'], 'methods': ['GET', 'HEAD'], 'account': 'owner'}},
    ]
    capabilities = [] if empty else [
        capability('cap-read', 'planner', 'net.read', {'hosts': ['council.example.org'], 'methods': ['GET', 'HEAD'], 'pathPrefix': '/bins'}, used=NOW - 2 * 3600000),
        capability('cap-send', 'notes', 'net.send', {'recipients': ['sam@example.com'], 'hosts': ['forms.example.org'], 'methods': ['POST'], 'maxBytes': 65536}, expires=12),
        capability('cap-public', 'planner', 'net.read', {'hosts': ['api.github.com'], 'methods': ['GET', 'HEAD']}, data='public', expires=None, used=NOW - 60 * DAY),
        capability('cap-lights', '*', 'net.send', {'hosts': ['home.example.org'], 'methods': ['POST'], 'pathPrefix': '/api/services/light/'}, expires=30, words='control lights'),
        capability('cap-sam', 'sambot', 'net.read', {'hosts': ['news.example.org'], 'methods': ['GET', 'HEAD']}),
        capability('cap-strange', 'notes', 'net.read', {'hosts': ['maps.example.org'], 'methods': ['GET', 'HEAD'], 'region': 'uk'}),
    ]
    secrets = [] if empty else [
        secret('github_token', 'GitHub token', bots=['planner'], hosts=['api.github.com'], commands=['gh'], used=NOW - 3 * 3600000),
        secret('council_login', 'Council login', every=True, hosts=['council.example.org'],
               fields=[{'name': 'username', 'label': 'Username', 'secret': False}, {'name': 'password', 'label': 'Password', 'secret': True}]),
        secret('old_key', 'Old key', bots=['gone'], readable=False),
        secret('firecrawl_api_key', 'Firecrawl', every=True),
    ]
    return {'owner': owner, 'empty': empty, 'revision': 12, 'review': True, 'rules': rules, 'capabilities': capabilities, 'secrets': secrets, 'audit': [], 'vaultAudit': [], 'next': 100,
            'files': [] if empty else [{'workerId': 'w1', 'botId': 'planner', 'workspaceId': 'household', 'action': 'file_read'}, {'workerId': 'w1', 'botId': 'notes', 'workspaceId': 'notes', 'action': 'file_write'}],
            'lose': data.get('lose', 0), 'refuse': data.get('refuse'), 'delay': data.get('delay', 0), 'trustOff': data.get('trustOff', False), 'available': data.get('available', True),
            'nerd': data.get('nerd', False), 'card': data.get('card'), 'standing': None, 'remembered': False, 'cardStatus': 'pending'}


state = fresh({})
BOTS = [('planner', 'Planner', face('squircle', 'teal'), True), ('notes', 'Notes', face('pebble', 'indigo'), True), ('sambot', 'SamBot', face('drop', 'amber'), False)]


def bots():
    return [{'id': key, 'name': name, 'face': look, 'faceCustom': True, 'owned': mine, 'provider': 'openai', 'model': 'gpt-5.5', 'created': '2026-11-01T09:00:00.000Z', 'notificationsMuted': False,
             'formerNames': [], 'instructions': f'{name} plans the week.', 'roster': {'pinned': False, 'revision': 0, 'lastMessageAt': NOW - 600000 * (index + 1), 'lastMessageId': f'{key}-1'},
             'activity': {'state': 'idle', 'label': '', 'since': None, 'needsYou': 0, 'chatId': f'chat-{key}'},
             'access': {'mine': mine, 'owner': 'Alex Morgan' if mine else 'Sam Rivera', 'limited': False, 'groupOnly': False, 'sharedWith': []}} for index, (key, name, look, mine) in enumerate(BOTS)]


def chats():
    return [{'id': f'chat-{key}', 'botId': key, 'title': name, 'archived': False, 'busy': False, 'canSend': True, 'preview': 'Here is the plan.',
             'conversationModel': {'override': None, 'effective': {'provider': 'openai', 'model': 'gpt-5.5'}, 'revision': 0}} for key, name, _, _ in BOTS]


def policy():
    return {'revision': state['revision'], 'autoReview': state['review'], 'catalog': {name: {'default': entry[0], 'fields': entry[1]} for name, entry in CATALOG.items()}, 'rules': state['rules'],
            'audit': state['audit'] if state['owner'] else []}


def command_card():
    if not state['card']:
        return []
    rule = {'scope': 'bot', 'botId': 'planner', 'action': 'computer_run', 'decision': 'allow', 'command': COMMAND, 'exact': True}
    if state['card'] == 'wide':
        rule = {**rule, 'exact': False}
    payload = {'kind': 'job', 'jobId': 'j1', 'intent': 'Find the council tax bill', 'input': {'kind': 'shell', 'command': COMMAND, 'workerId': 'w1'}, 'computer': {'id': 'w1', 'name': 'Workbox', 'access': 'full'},
               'review': {'reason': 'mxr isn’t on the list of plain commands', 'flagged': []}, 'rememberRule': rule, 'labels': {'confidentiality': 'private', 'sources': []}}
    if state['remembered']:
        payload['remembered'] = True
    return [{'id': 'c1', 'chatId': 'chat-planner', 'status': state['cardStatus'], 'created': NOW, 'deadline': NOW + DAY, 'fingerprint': 'f1', 'revision': state['revision'], 'payload': payload}]


def workspace(chat):
    planner = chat == 'chat-planner'
    return {'bots': bots(), 'chats': chats(), 'groups': [], 'viewer': {'owner': state['owner'], 'ownerName': 'Alex Morgan'},
            'workers': [{'id': 'w1', 'name': 'Workbox', 'revoked': 0, 'access': 'full', 'online': True, 'inventory': {'capabilities': ['exec:general']}},
                        {'id': 'w2', 'name': 'LinuxBox', 'revoked': 0, 'access': 'ask', 'online': False, 'inventory': {'capabilities': []}}],
            'jobs': [{'id': 'j1', 'botId': 'planner', 'chatId': 'chat-planner', 'status': 'running'}] if state['card'] else [],
            'policyCards': command_card() if planner else [], 'approvals': [], 'models': MODELS,
            'people': [{'key': 'me', 'name': 'Alex Morgan', 'email': 'design@example.com', 'you': True}], 'preferred': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'},
            'viewSettings': {'nerdView': state['nerd']}, 'settings': {'timezone': 'Europe/London'}, 'preferenceAudit': [], 'policy': policy(), 'access': {'fileGrants': state['files']},
            'botComputers': {'planner': {'state': 'stopped', 'host': 'Workbox'}, 'notes': {'state': 'none', 'host': None}},
            'computerAudit': [{'id': 7, 'created': NOW - 5 * DAY, 'event': 'access_changed', 'workerName': 'Workbox', 'botId': None, 'jobId': None, 'command': None, 'decision': 'full', 'reason': '', 'exitCode': None, 'actor': 'owner'}],
            'secrets': [{key: value for key, value in row.items() if key != 'id'} for row in state['secrets']],
            'trust': {'enabled': True, 'labels': {'integrity': 'untrusted', 'confidentiality': 'private', 'sources': [{'kind': 'mail', 'id': str(n), 'name': 'Mail', 'at': NOW} for n in range(3)]
                      + [{'kind': 'web', 'id': 'w', 'name': 'council.example.org', 'at': NOW}]} if planner and not state['empty'] else None, 'capabilities': [], 'flags': {}},
            'modelSettings': {'jobs': {'new_bot': {'source': 'default', 'chosen': None, 'model': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'unavailable': False, 'elsewhere': None, 'revision': 0}}}}


def trust():
    crossings = [] if state['empty'] else [
        {'id': 31, 'kind': 'egress', 'createdAt': NOW - 2 * 3600000, 'botId': 'planner', 'botName': 'Planner', 'text': 'Read from council.example.org', 'destination': 'council.example.org', 'dataClass': 'private',
         'decision': 'allowed', 'capabilityId': 'cap-read', 'jobId': 'j0', 'command': None, 'sources': [{'kind': 'mail', 'id': '1', 'name': 'Mail'}, {'kind': 'mail', 'id': '2', 'name': 'Mail'}]},
        {'id': 12, 'kind': 'command', 'createdAt': NOW - 5 * 3600000, 'botId': 'planner', 'botName': 'Planner', 'text': 'git -C ~/notes status', 'destination': None, 'dataClass': None, 'decision': 'allowed',
         'capabilityId': None, 'jobId': 'j0', 'command': 'git -C ~/notes status', 'sources': []},
        {'id': 30, 'kind': 'egress', 'createdAt': NOW - DAY, 'botId': 'notes', 'botName': 'Notes', 'text': 'Send to sam@example.com', 'destination': 'sam@example.com', 'dataClass': 'private', 'decision': 'denied',
         'capabilityId': None, 'jobId': None, 'command': None, 'sources': []},
    ]
    live = [row for row in state['capabilities']]
    return {'capabilities': live, 'audit': crossings,
            'status': [{'botId': key, 'botName': name, 'privateData': {'reads': 4 if key == 'planner' and not state['empty'] else 0, 'lastAt': NOW - 2 * 3600000 if key == 'planner' else None},
                        'untrustedContent': {'reads': 1 if key == 'planner' and not state['empty'] else 0, 'lastAt': NOW - 3600000 if key == 'planner' else None},
                        'egress': [{'id': row['id'], 'sink': row['sink'], 'accountWide': row['botId'] == '*', 'destination': ', '.join(row['scope'].get('recipients', []) + row['scope'].get('hosts', [])),
                                    **({'words': row['words']} if 'words' in row else {})} for row in live if row['botId'] in (key, '*')]} for key, name, _, mine in BOTS if mine],
            'metrics': {'shown': 20, 'allowed': 16, 'denied': 3, 'granted': 5, 'expired': 1, 'window': {'days': 30, 'since': NOW - 30 * DAY, 'until': NOW},
                        'cardsPerMarkedReply': {'cards': 3, 'markedReplies': 41, 'rate': 0.073, 'target': 0.1, 'untied': 0},
                        'approval': [{'kind': 'shell', 'allowed': 9, 'denied': 1, 'rate': 0.9}, {'kind': 'connector', 'allowed': 7, 'denied': 2, 'rate': 0.78}],
                        'falsePositives': {'count': 1, 'reversedDenials': 1, 'revokedGrants': 0, 'decided': 19, 'rate': 0.05, 'target': 0.05},
                        'dwell': {'measured': 17, 'medianMs': 4200, 'underFloor': 2, 'floorMs': 1500, 'shareUnderFloor': 0.12, 'withoutDwell': 2},
                        'repeatAsks': {'count': 1, 'shown': 20, 'cardIds': ['pc-19']}, 'notes': ['Native approvals are not counted.']},
            'standing': [] if state['empty'] else [{'id': 'st-1', 'watchId': 'w', 'botId': 'planner', 'tool': 'mail_label', 'words': 'Labelled 3 emails “Bills”', 'undoable': state['standing'] is None,
                                                   'undoneAt': state['standing'], 'created': NOW - 6 * 3600000}],
            'pageAudit': [] if state['empty'] else [{'id': 4, 'kind': 'page', 'createdAt': NOW - 2 * DAY, 'botId': 'planner', 'pageId': 'p1', 'event': 'visibility', 'actor': 'owner', 'version': 2, 'detail': 'household'}],
            'computerActions': [] if state['empty'] else [{'id': 9, 'at': NOW - 3 * 3600000, 'jobId': 'j7', 'computerId': 'pc', 'profile': 'p', 'botId': 'planner', 'host': 'council.example.org', 'hostId': 'h', 'actor': 'bot',
                                                          'op': 'browse.open', 'target': None, 'url': 'https://council.example.org/bins', 'decision': 'allowed', 'outcome': 'ok', 'reason': None, 'revision': 1}]}


def vault():
    names = {key: name for key, name, _, _ in BOTS}
    base = [] if state['empty'] else [{'id': 1, 'created': NOW - 3 * DAY, 'event': 'used', 'name': 'github_token', 'botId': 'planner', 'botName': 'Planner', 'chatId': 'chat-planner', 'jobId': None, 'detail': 'api.github.com'}]
    return {'available': state['available'], 'bots': [{'id': key, 'name': name} for key, name, _, mine in BOTS if mine],
            'secrets': [{**row, 'botNames': [names.get(key, 'A deleted bot') for key in row['botIds']]} for row in state['secrets']], 'audit': state['vaultAudit'] + base}


def hashed(values):
    return {key: hashlib.sha256(value.encode()).hexdigest() for key, value in values.items()}


def stamp(event, name):
    state['next'] += 1
    state['vaultAudit'].insert(0, {'id': state['next'], 'created': int(time.time() * 1000), 'event': event, 'name': name, 'botId': None, 'botName': None, 'chatId': None, 'jobId': None, 'detail': ''})


def mutate(event, payload):
    state['revision'] += 1
    state['next'] += 1
    state['audit'].insert(0, {'id': state['next'], 'revision': state['revision'], 'event': event, 'payload': json.dumps(payload), 'created': int(time.time() * 1000)})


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
        self.send(status, {'data': data, 'meta': {'requestId': str(uuid.uuid4()), 'contractVersion': '1', 'epoch': EPOCH, 'cursor': '1'}})

    def refuse(self, status, message='No.', code='invalid_input'):
        self.send(status, {'error': {'code': code, 'message': message, 'retryable': False, 'requestId': str(uuid.uuid4())}})

    def changed(self, data, status=200):
        streams['version'] += 1
        if state['lose'] > 0:
            state['lose'] -= 1
            return self.refuse(503, 'Could not connect to Botroom. Check again.', 'unavailable')
        return self.answer(data, status)

    def do_GET(self):
        url = urlparse(self.path)
        path, query = unquote(url.path), parse_qs(url.query)
        with lock:
            if path == '/__posts':
                return self.answer(posts)
            if path == '/__state':
                return self.answer({key: state[key] for key in ('rules', 'capabilities', 'secrets', 'files', 'review', 'revision', 'standing', 'remembered')})
            if path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if path == '/api/v1/state':
                return self.answer({'bots': bots(), 'chats': chats(), 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': 0}})
            if path == '/api/v1/attention':
                return self.answer({'context': 'safety-fixture', 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []})
            if path == '/api/v1/workspace':
                return self.answer(workspace(query.get('chat', [None])[0]))
            if path == '/api/v1/trust':
                return self.refuse(503, 'Trust is unavailable.', 'unavailable') if state['trustOff'] else self.answer(trust())
            if path == '/api/v1/trust/computers':
                return self.answer({'computers': [{'id': 'w1', 'name': 'Workbox', 'online': True, 'boundaries': ['hard', 'approval-only'], 'verifiedAt': NOW - 12 * 60000}]})
            if path == '/api/v1/vault':
                return self.answer(vault())
            if path.endswith('/transcript'):
                entries = [{'id': 1, 'kind': 'botroom.input', 'journalEntryId': None, 'model': [{'role': 'user', 'content': 'When is the council tax due?', 'timestamp': NOW - 900000, 'messageTarget': {'entryId': '1', 'messageIndex': 0}}]},
                           {'id': 2, 'kind': 'pi.assistant', 'journalEntryId': 'j1', 'model': [{'role': 'assistant', 'content': 'I will look for the bill.', 'timestamp': NOW - 800000, 'messageTarget': {'entryId': '2', 'messageIndex': 0}}]}]
                return self.answer({'entries': entries, 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': 2, 'firstId': 1, 'lastId': 2, 'hasEarlier': False, 'hasLater': False}})
            if path != '/api/v1/events':
                return self.refuse(404, 'Not found.', 'not_found')
            seen = streams['version']
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        try:
            while True:
                if streams['version'] != seen:
                    seen = streams['version']
                    for kind in ('settings.changed', 'attention.changed'):
                        event = {'type': kind, 'epoch': EPOCH, 'cursor': str(seen + 1), 'resources': {}, 'data': {'key': 'safety'}}
                        self.wfile.write(f'event: {kind}\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': safety fixture\n\n')
                self.wfile.flush()
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def grants(self, path, data):
        if path.endswith('/revoke'):
            key = path.split('/')[5]
            held = next((row for row in state['capabilities'] if row['id'] == key), None)
            if not held:
                return self.refuse(404, 'Capability not found.', 'not_found')
            if held['botId'] == '*':
                return self.refuse(403, 'Only this capability’s owner can revoke it.', 'operation_denied')
            state['capabilities'].remove(held)
            return self.changed({'capabilities': state['capabilities']})
        if data['botId'] == '*':
            return self.refuse(403, 'Only this bot’s owner can grant a capability.', 'operation_denied')
        same = next((row for row in state['capabilities'] if row['sink'] == data['sink'] and row['scope'] == data['scope'] and row['dataClass'] == data['dataClass'] and row['botId'] in (data['botId'], '*')), None)
        if same:
            return self.changed({'capability': same}, 201)
        made = capability(f'cap-{uuid.uuid4()}', data['botId'], data['sink'], data['scope'], data['dataClass'])
        made['expiresAt'] = data['expiresAt']
        state['capabilities'].append(made)
        return self.changed({'capability': made}, 201)

    def rules(self, path, data):
        if data['expectedRevision'] != state['revision']:
            return self.refuse(400, 'Policy revision changed. Refresh before editing.')
        if path.endswith('/auto-review'):
            if not state['owner']:
                return self.refuse(403, 'Only the workspace owner can change auto-review.', 'operation_denied')
            state['review'] = data['enabled']
            mutate('auto_review_changed', data)
            return self.changed(policy())
        if path.endswith('/revoke'):
            state['rules'] = [row for row in state['rules'] if row['id'] != path.split('/')[5]]
            mutate('rule_revoked', {})
            return self.changed(policy())
        rule = data['rule']
        if not state['owner'] and rule.get('botId') not in ('planner', 'notes'):
            return self.refuse(403, 'Only the workspace owner can change rules for every bot or for bots you don’t own.', 'operation_denied')
        if rule['action'].startswith('file_') and not (rule.get('workspaceId') and (rule.get('path') or rule.get('pathPrefix'))):
            return self.refuse(400, 'File rules require a workspace and exact path or directory prefix.')
        key = data.get('id') or str(uuid.uuid4())
        state['rules'] = [row for row in state['rules'] if row['id'] != key] + [{'id': key, 'rule': rule, 'created': NOW}]
        mutate('rule_saved', {'id': key})
        return self.changed({**policy(), 'savedRuleId': key})

    def secrets(self, path, data):
        parts = path.split('/')
        if len(parts) == 5:
            if any(row['name'] == data['name'] for row in state['secrets']):
                return self.refuse(400, f'You already have a secret named “{data["name"]}”. Choose another name, or use Replace on that one.')
            state['secrets'].append(secret(data['name'], data['label'], data['botIds'], data['allBots'], data.get('fields'), data['use']['hosts'], data['use']['commands'], purpose=data['purpose']))
            stamp('saved', data['name'])
            return self.changed(vault())
        name, action = parts[5], parts[6]
        held = next((row for row in state['secrets'] if row['name'] == name), None)
        if not held:
            return self.refuse(404, 'Secret not found.', 'not_found')
        if action == 'delete':
            state['secrets'].remove(held)
            stamp('deleted', name)
        elif action == 'replace':
            held['readable'] = True
            stamp('replaced', name)
        else:
            known = [key for key, _, _, mine in BOTS if mine]
            if any(key not in known for key in data['botIds']):
                return self.refuse(400, 'Choose bots from the workspace.')
            held.update(botIds=data['botIds'], allBots=data['allBots'], use=data['use'])
            stamp('scope_changed', name)
        return self.changed(vault())

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        with lock:
            if path == '/__reset':
                state.clear()
                state.update(fresh(data))
                posts.clear()
                streams['version'] += 1
                return self.answer({'ok': True})
            if path == '/__change':
                for row in state['secrets']:
                    if row['name'] == data.get('secret'):
                        row.update(botIds=data['botIds'])
                if data.get('policy'):
                    mutate('rule_saved', {})
                streams['version'] += 1
                return self.answer({'ok': True})
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': []})
            posts.append({'path': path, 'body': {**data, 'values': hashed(data['values'])} if 'values' in data else data})
            if state['delay']:
                time.sleep(state['delay'])
            if state['refuse']:
                return self.refuse(400, state['refuse'])
            if path.startswith('/api/v1/trust/capabilities'):
                return self.grants(path, data)
            if path == '/api/v1/policy/test':
                return self.answer({'decision': 'ask', 'reason': 'Default Ask; every lineage principal needs authority.', 'ruleId': None, 'revision': state['revision']})
            if path.startswith('/api/v1/policy/'):
                return self.rules(path, data)
            if path.endswith('/access-grants/revoke'):
                if data['expectedRevision'] != state['revision']:
                    return self.refuse(400, 'Policy revision changed. Refresh before editing.')
                state['files'] = [row for row in state['files'] if (row['botId'], row['workspaceId'], row['action']) != (data['botId'], data['workspaceId'], data['action'])]
                mutate('file_grant_revoked', {})
                return self.changed({'fileGrants': state['files'], 'cloudBudget': {'enabled': False, 'limitMinutes': 0, 'configuredCeilingMinutes': 0, 'period': '2026-12'}})
            if path.startswith('/api/v1/vault/secrets'):
                return self.secrets(path, data)
            if path.startswith('/api/v1/standing-actions/'):
                state['standing'] = int(time.time() * 1000)
                return self.changed({'action': {'id': 'st-1', 'watchId': 'w', 'botId': 'planner', 'tool': 'mail_label', 'words': 'Labelled', 'undoable': False, 'undoneAt': state['standing'], 'created': NOW}})
            if path.endswith('/decision'):
                state['cardStatus'] = 'approved' if data['decision'] == 'allow' else 'denied'
                state['remembered'] = data.get('remember') is True and data['decision'] == 'allow'
                card = command_card()[0]
                return self.changed(card)
        return self.refuse(403, 'No.', 'forbidden')


print(f'Synthetic Safety fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
