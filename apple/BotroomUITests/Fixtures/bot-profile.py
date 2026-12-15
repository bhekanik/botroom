"""Synthetic account for the bot profile and New bot. It keeps one revision per setting, refuses a stale one and can lose one reply."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse
import argparse
import copy
import json
import threading
import time
import uuid

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35921)
args = parser.parse_args()

MODELS = [
    {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5', 'tier': 'strongest', 'contextWindow': 400000, 'input': ['text', 'image']},
    {'provider': 'openai', 'id': 'gpt-5.5-mini', 'name': 'GPT-5.5 mini', 'tier': 'fast', 'contextWindow': 400000, 'input': ['text', 'image']},
    {'provider': 'openrouter', 'id': 'anthropic/claude-sonnet-5.5', 'name': 'Claude Sonnet 5.5', 'payPerUse': True, 'lab': 'Anthropic', 'input': ['text', 'image'],
     'contextWindow': 1000000, 'price': {'input': 3, 'output': 15, 'cacheRead': 0.3}},
]
for model in MODELS:
    for key, value in {'payPerUse': False, 'overCap': False, 'needsSignIn': False, 'custom': False, 'visible': True, 'older': False}.items():
        model.setdefault(key, value)

BODIES = ['blob', 'pebble', 'squircle', 'capsule', 'drop', 'shield', 'hexagon', 'diamond', 'star', 'cloud', 'heart', 'clover']
COLORS = ['ivory', 'graphite', 'red', 'tangerine', 'amber', 'green', 'teal', 'sky', 'indigo', 'violet', 'magenta']
lock = threading.Lock()
posts = []
streams = {'version': 0}
EPOCH = '00000000-0000-4000-8000-000000000001'
NOW = int(time.time() * 1000)


def seeded(bot_id):
    h = 0x811c9dc5
    for unit in bot_id:
        h = ((h ^ ord(unit)) * 0x01000193) & 0xffffffff
    return {'v': 1, 'body': BODIES[h % len(BODIES)], 'color': COLORS[(h >> 8) % len(COLORS)], 'eyes': 'pill', 'eyeScale': 1}


def made(bot_id, name, face=None, instructions='', chat=True, mine=True, shared=()):
    return {'id': bot_id, 'name': name, 'formerNames': [], 'instructions': instructions, 'provider': 'openai', 'model': 'gpt-5.5',
            'face': face or seeded(bot_id), 'faceCustom': face is not None, 'mine': mine, 'sharedWith': list(shared), 'muted': False,
            'chat': f'chat-{bot_id}' if chat else None, 'entries': [], 'created': '2026-11-01T09:00:00.000Z',
            'beat': {'paused': False, 'interval': 60, 'sibling': None, 'windows': [], 'last': None, 'runs': []}}


def face(body, color, eyes='pill'):
    return {'v': 1, 'body': body, 'color': color, 'eyes': eyes, 'eyeScale': 1}


def fresh(empty=False, mine=True, people=True):
    planner = made('planner', 'Planner', face('squircle', 'teal'), 'Plans the week.\n\nKeeps Saturday free and puts the long jobs first. Ask before it moves anything that another person booked.', mine=mine)
    planner['entries'] = [('user', 'Can you move the dentist to Thursday?'), ('assistant', 'Done. The dentist is on **Thursday at 10:30**, and I moved the school run note to match.')]
    notes = made('notes', 'Notes', face('pebble', 'indigo'), 'Writes down what Planner decides and asks Planner when a date is missing.')
    notes['entries'] = [('user', 'Note that the boiler service is booked.'), ('assistant', 'Noted.')]
    planner['beat'].update(interval=15, sibling=7, last=NOW - 1200000, runs=[
        {'id': 'run-old', 'botId': 'planner', 'account': 'me', 'dueAt': NOW - 1200000, 'trigger': 'periodic', 'status': 'delivered', 'verdict': 'notify',
         'summary': 'The 08:12 train moved to 08:40.', 'created': NOW - 1200000, 'finished': NOW - 1190000}])
    seeded_audit = [{'id': 7, 'setting': 'heartbeat:planner', 'actor': 'bot', 'created': NOW - 3600000, 'beforeValue': json.dumps({'intervalMinutes': 60}), 'afterValue': json.dumps({'intervalMinutes': 15})}]
    return {'bots': [] if empty else [planner, notes], 'audit': seeded_audit, 'quiet': {'windows': [], 'revision': 0}, 'next': 10, 'lose': 0, 'delay': 0, 'refuse': None,
            'people': [{'key': 'me', 'name': 'Alex Morgan', 'email': 'design@example.com', 'you': True}] + ([
                {'key': 'sam', 'name': 'Sam Rivera', 'email': 'sam@example.com', 'you': False},
                {'key': 'kit', 'name': 'Kit Okafor', 'email': None, 'you': False}] if people else [])}


state = fresh()


def find(bot_id):
    return next((bot for bot in state['bots'] if bot['id'] == bot_id), None)


def revision(key):
    return max([row['id'] for row in state['audit'] if row['setting'] == key], default=0)


def record(key, before, after, actor='human'):
    state['next'] += 1
    state['audit'].append({'id': state['next'], 'setting': key, 'actor': actor, 'created': NOW, 'beforeValue': json.dumps(before), 'afterValue': json.dumps(after)})
    return state['next']


def beat_view(bot):
    beat = bot['beat']
    view = {'botId': bot['id'], 'account': 'me', 'state': 'paused' if beat['paused'] else 'active', 'intervalMinutes': beat['interval'], 'morningTime': '08:00',
            'quietWindows': beat['windows'], 'botQuietWindows': [], 'reason': 'Checking often while a trip is planned', 'agenda': 'Watch the train times.\nTell Alex if the 08:12 changes.',
            'agendaRevision': 1, 'orientationDone': True, 'consecutiveSilent': 0, 'consecutiveFailures': 0, 'pausedByOwner': beat['paused'], 'updated': NOW}
    if not beat['paused']:
        view['nextBeatAt'] = NOW + 900000
    if beat['last']:
        view.update(lastBeatAt=beat['last'], lastOutcome='no_change', lastSummary='Nothing changed since the last check.')
    if beat['sibling']:
        view['siblingChangeId'] = beat['sibling']
    return view


def quiet_view():
    return {'account': 'me', 'windows': state['quiet']['windows'], 'revision': state['quiet']['revision']}


def place(bot):
    last = len(bot['entries'])
    return {'pinned': False, 'revision': 0, 'lastMessageAt': NOW - 600000 * (state['bots'].index(bot) + 1), 'lastMessageId': f'{bot["id"]}-{last}'}


def listed(bot):
    return {'id': bot['id'], 'name': bot['name'], 'face': bot['face'], 'faceCustom': bot['faceCustom'], 'owned': bot['mine'], 'provider': bot['provider'], 'model': bot['model'],
            'created': bot['created'], 'notificationsMuted': bot['muted'], 'roster': place(bot), 'activity': {'state': 'idle', 'label': '', 'since': None, 'needsYou': 0, 'chatId': bot['chat']}}


def full(bot):
    names = {person['key']: person['name'] for person in state['people']}
    return {**listed(bot), 'formerNames': bot['formerNames'], 'instructions': bot['instructions'],
            'access': {'mine': bot['mine'], 'owner': 'Alex Morgan' if bot['mine'] else 'Sam Rivera', 'limited': False, 'groupOnly': False,
                       'sharedWith': [{'key': key, 'name': names.get(key)} for key in bot['sharedWith']]}}


def chats():
    return [{'id': bot['chat'], 'botId': bot['id'], 'title': bot['name'], 'archived': False, 'busy': False, 'canSend': True,
             'preview': bot['entries'][-1][1].replace('*', '') if bot['entries'] else '', 'conversationModel': {'override': None, 'effective': {'provider': bot['provider'], 'model': bot['model']}, 'revision': 0}}
            for bot in state['bots'] if bot['chat']]


def workspace(chat):
    bot = next((bot for bot in state['bots'] if bot['chat'] == chat), None) if chat else None
    keys = {f'{setting}:{bot["id"]}' for setting in ('name', 'model', 'responsibility', 'face')} if bot else set()
    keys |= {f'heartbeat:{other["id"]}' for other in state['bots']}
    return {'bots': [full(bot) for bot in state['bots']], 'chats': chats(), 'groups': [], 'viewer': {'owner': True}, 'workers': [], 'policyCards': [], 'approvals': [], 'jobs': [],
            'models': MODELS, 'people': state['people'], 'preferred': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'viewSettings': {'nerdView': False},
            'preferenceAudit': [row for row in state['audit'] if row['setting'] in keys],
            'modelSettings': {'jobs': {'new_bot': {'source': 'default', 'chosen': None, 'model': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'unavailable': False, 'elsewhere': None, 'revision': 0}}}}


def transcript(bot):
    entries = []
    for index, (role, text) in enumerate(bot['entries']):
        entries.append({'id': index + 1, 'kind': 'botroom.input' if role == 'user' else 'pi.assistant', 'journalEntryId': None if role == 'user' else f'j{index}',
                        'model': [{'role': role, 'content': text, 'timestamp': NOW - 900000 + index * 60000, 'messageTarget': {'entryId': str(index + 1), 'messageIndex': 0}}]})
    ids = [entry['id'] for entry in entries]
    return {'entries': entries, 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': len(ids), 'firstId': ids[0] if ids else None, 'lastId': ids[-1] if ids else None, 'hasEarlier': False, 'hasLater': False}}


def mentions(bot, former):
    found = []
    for other in state['bots']:
        if former in other['instructions']:
            before = other['instructions']
            after = before.replace(former, bot['name'])
            found.append({'kind': 'responsibility', 'id': other['id'], 'botId': other['id'], 'label': f'{other["name"]}’s instructions', 'editable': other['mine'], 'before': before, 'after': after,
                          'count': before.count(former), 'lines': [{'before': a, 'after': b} for a, b in zip(before.split('\n'), after.split('\n')) if a != b]})
    return found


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
        self.send(status, {'error': {'code': code, 'message': message, 'retryable': False, 'requestId': str(uuid.uuid4())}})

    def changed(self, data, status=200):
        streams['version'] += 1
        if state['lose'] > 0:
            state['lose'] -= 1
            return self.refuse(503, 'unavailable', 'Could not connect to Botroom. Check again.')
        return self.answer(data, status)

    def do_GET(self):
        url = urlparse(self.path)
        path, query = url.path, parse_qs(url.query)
        with lock:
            if path == '/__posts':
                return self.answer(posts)
            if path == '/__bots':
                return self.answer([full(bot) for bot in state['bots']])
            if path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read', 'bot.create'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if path == '/api/v1/state':
                return self.answer({'bots': [listed(bot) for bot in state['bots']], 'chats': chats(), 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': 0}})
            if path == '/api/v1/attention':
                return self.answer({'context': 'profile-fixture', 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []})
            if path == '/api/v1/workspace':
                chat = query.get('chat', [None])[0]
                if chat and not any(bot['chat'] == chat for bot in state['bots']):
                    return self.refuse(404, 'not_found', 'Chat not found.')
                return self.answer(workspace(chat))
            parts = path.split('/')
            if len(parts) == 6 and parts[3] == 'bots' and parts[5] == 'heartbeat':
                bot = find(parts[4])
                if not bot or not bot['mine']:
                    return self.refuse(404, 'not_found', 'Bot not found.')
                return self.answer({'heartbeat': beat_view(bot), 'workspaceQuietHours': quiet_view(), 'recentRuns': bot['beat']['runs']})
            if path == '/api/v1/settings/quiet-hours':
                return self.answer(quiet_view())
            if path.endswith('/transcript'):
                bot = next((bot for bot in state['bots'] if bot['chat'] == parts[4]), None)
                return self.answer(transcript(bot)) if bot else self.refuse(404, 'not_found', 'Chat not found.')
            if path.endswith('/mentions'):
                bot = find(parts[4])
                return self.answer({'mentions': mentions(bot, query.get('name', [''])[0])}) if bot else self.refuse(404, 'not_found', 'Bot not found.')
            if path.endswith('/export'):
                bot = find(parts[4])
                return self.send(200, f'# {bot["name"]}\n'.encode(), 'text/markdown; charset=utf-8', [('Content-Disposition', f"attachment; filename=\"bot.md\"; filename*=UTF-8''{bot['name'].lower()}.md")])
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
                    event = {'type': 'settings.changed', 'epoch': EPOCH, 'cursor': str(seen + 1), 'resources': {}, 'data': {'key': 'names'}}
                    self.wfile.write(f'event: settings.changed\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': profile fixture\n\n')
                self.wfile.flush()
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def owned(self, bot):
        if not bot:
            return self.refuse(404, 'not_found', 'Bot not found.')
        if not bot['mine']:
            return self.refuse(403, 'operation_denied', 'Only this bot’s owner can change it.')
        return None

    def stale(self, key, data):
        return 'expectedRevision' in data and data['expectedRevision'] != revision(key)

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        with lock:
            if path == '/__reset':
                state.clear()
                state.update(fresh(data.get('empty', False), data.get('mine', True), data.get('people', True)))
                state['lose'] = data.get('lose', 0)
                state['delay'] = data.get('delay', 0)
                state['refuse'] = data.get('refuse')
                posts.clear()
                streams['version'] += 1
                return self.answer({'ok': True})
            if path == '/__web':
                bot = find(data['botId'])
                record(f'{data["setting"]}:{bot["id"]}', None, None)
                bot.update(data['set'])
                streams['version'] += 1
                return self.answer({'ok': True})
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': []})
            posts.append({'path': path, 'body': data})
            if state['delay']:
                time.sleep(state['delay'])
            if state['refuse']:
                return self.refuse(400, 'invalid_input', state['refuse'])
            if path == '/api/v1/bots':
                return self.create(data)
            if path == '/api/v1/desks':
                bot = find(data['botId'])
                bot['chat'] = bot['chat'] or f'chat-{bot["id"]}'
                return self.answer({'botId': bot['id'], 'chatId': bot['chat'], 'created': True})
            if path == '/api/v1/settings/quiet-hours':
                return self.quiet(data)
            if path == '/api/v1/preferences/change':
                return self.preference(data)
            if path == '/api/v1/preferences/undo':
                return self.undo(data)
            parts = path.split('/')
            if len(parts) > 5 and parts[3] == 'bots':
                bot = find(parts[4])
                action = '/'.join(parts[5:])
                if action == 'notifications':
                    bot['muted'] = data['muted']
                    return self.changed({'botId': bot['id'], 'muted': data['muted']})
                if self.owned(bot) is not None or not bot or not bot['mine']:
                    return None
                return self.act(bot, action, data)
        return self.refuse(403, 'forbidden')

    def quiet(self, data):
        held = state['quiet']
        if data.get('expectedRevision', held['revision']) != held['revision']:
            return self.refuse(400, 'invalid_input', 'Quiet hours changed while you were editing. Reload and try again.')
        held['windows'], held['revision'] = data['windows'], held['revision'] + 1
        return self.changed(quiet_view())

    def create(self, data):
        name = data['name'].strip()
        if any(bot['name'].lower() == name.lower() for bot in state['bots']):
            return self.refuse(400, 'invalid_input', f'A bot named "{name}" already exists. Open it from your bot list or choose another name.')
        bot = made(f'bot-{len(posts)}-{name.lower().replace(" ", "-")}', name, data.get('face'), data.get('instructions', ''), chat=False)
        bot['provider'], bot['model'] = data.get('provider', 'openai'), data.get('model', 'gpt-5.5')
        state['bots'].append(bot)
        return self.changed({key: value for key, value in full(bot).items() if key not in ('access', 'roster', 'notificationsMuted')}, 201)

    def preference(self, data):
        bot = find(data['botId'])
        if self.owned(bot) is not None or not bot or not bot['mine']:
            return None
        key = f'{data["setting"]}:{bot["id"]}'
        if self.stale(key, data):
            return self.refuse(400, 'invalid_input', 'Preference revision changed. Inspect again before saving.')
        if data['setting'] == 'model':
            before = {'provider': bot['provider'], 'model': bot['model']}
            bot['provider'], bot['model'] = data['value']['provider'], data['value']['model']
        else:
            before = bot['instructions']
            bot['instructions'] = data['value']
        audit = record(key, before, data['value'])
        return self.changed({'setting': key, 'before': before, 'after': data['value'], 'revision': audit, 'auditId': audit})

    def undo(self, data):
        row = next((row for row in state['audit'] if row['id'] == data['id']), None)
        if not row or revision(row['setting']) != data['expectedRevision']:
            return self.refuse(409, 'idempotency_conflict', 'A newer edit exists; undo cannot overwrite it.')
        setting, bot_id = row['setting'].split(':')
        bot, before = find(bot_id), json.loads(row['beforeValue'])
        if setting == 'name':
            bot['name'], bot['formerNames'] = before['name'], before['formerNames']
        elif setting == 'responsibility':
            bot['instructions'] = before
        elif setting == 'model':
            bot['provider'], bot['model'] = before['provider'], before['model']
        elif setting == 'heartbeat':
            bot['beat'].update(interval=before['intervalMinutes'], sibling=None)
        else:
            bot['face'], bot['faceCustom'] = (before or seeded(bot_id)), before is not None
        audit = record(row['setting'], None, before, 'undo' if setting == 'heartbeat' else 'human')
        return self.changed({'setting': row['setting'], 'before': None, 'after': before, 'revision': audit, 'auditId': audit})

    def act(self, bot, action, data):
        key = f'name:{bot["id"]}'
        if action == 'rename':
            if self.stale(key, data):
                return self.refuse(400, 'invalid_input', 'Preference revision changed. Inspect again before saving.')
            if any(other is not bot and other['name'].lower() == data['name'].lower() for other in state['bots']):
                return self.refuse(400, 'invalid_input', f'A bot named "{data["name"]}" already exists.')
            before = {'name': bot['name'], 'formerNames': list(bot['formerNames'])}
            former = bot['name']
            bot['name'] = data['name']
            bot['formerNames'] = [former] + [name for name in bot['formerNames'] if name != data['name']]
            audit = record(key, before, data['name'])
            return self.changed({'changed': True, 'auditId': audit, 'revision': audit, 'bot': {'id': bot['id'], 'name': bot['name'], 'formerNames': bot['formerNames']}, 'formerName': former, 'mentions': mentions(bot, former)})
        if action == 'names/release':
            before = {'name': bot['name'], 'formerNames': list(bot['formerNames'])}
            bot['formerNames'] = [name for name in bot['formerNames'] if name != data['name']]
            audit = record(key, before, data['name'])
            return self.changed({'auditId': audit, 'revision': audit, 'bot': {'id': bot['id'], 'name': bot['name'], 'formerNames': bot['formerNames']}})
        if action == 'mentions/apply':
            applied = []
            for item in data['items']:
                other = find(item['id'])
                before = other['instructions']
                other['instructions'] = before.replace(data['formerName'], bot['name'])
                audit = record(f'responsibility:{other["id"]}', before, other['instructions'])
                applied.append({'kind': item['kind'], 'id': item['id'], 'botId': other['id'], 'auditId': audit, 'revision': audit})
            return self.changed({'applied': applied, 'mentions': mentions(bot, data['formerName'])})
        if action == 'face':
            before = copy.deepcopy(bot['face']) if bot['faceCustom'] else None
            bot['face'], bot['faceCustom'] = (data['face'] or seeded(bot['id'])), data['face'] is not None
            audit = record(f'face:{bot["id"]}', before, data['face'])
            return self.changed({'face': bot['face'], 'faceCustom': bot['faceCustom'], 'auditId': audit, 'revision': audit})
        if action == 'heartbeat/pause':
            bot['beat'].update(paused=data['paused'], sibling=None)
            return self.changed({'heartbeat': beat_view(bot)})
        if action == 'heartbeat/run':
            beat = bot['beat']
            beat['last'] = NOW
            beat['runs'].insert(0, {'id': f'run-{len(posts)}', 'botId': bot['id'], 'account': 'me', 'dueAt': NOW, 'trigger': 'manual', 'status': 'delivered', 'verdict': 'no_change',
                                    'summary': None, 'created': NOW, 'finished': NOW})
            return self.changed({'ran': True, 'status': 'delivered', 'heartbeat': beat_view(bot)})
        if action == 'heartbeat/quiet-hours':
            bot['beat']['windows'] = data['quietWindows']
            return self.changed({'heartbeat': beat_view(bot)})
        if action == 'share':
            others = [key for key in bot['sharedWith'] if key != data['person']]
            bot['sharedWith'] = others + ([data['person']] if data['shared'] else [])
            return self.changed({'subject': 'bot', 'id': bot['id'], 'person': data['person'], 'shared': data['shared'], 'changed': True})
        if action == 'conversation/clear':
            bot['entries'] = []
            return self.changed({'botId': bot['id'], 'chatId': bot['chat'], 'runs': 1, 'chats': 0, 'attachments': 0, 'replayed': False})
        if action == 'delete':
            if data['confirmName'] != bot['name']:
                return self.refuse(400, 'invalid_input', 'Type the bot’s exact name to delete it.')
            state['bots'].remove(bot)
            return self.changed({'botId': bot['id'], 'name': bot['name'], 'chats': 1, 'computers': {}})
        return self.refuse(404, 'not_found')


print(f'Synthetic profile fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
