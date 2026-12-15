"""Synthetic account for About you and Usage & limits. It keeps revisions, refuses stale ones and can lose one reply."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import argparse
import calendar
import json
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35951)
args = parser.parse_args()

BOTS = [{'id': key, 'name': name, 'face': {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1}}
        for key, name, body, color in (('butler', 'ButlerBot', 'blob', 'teal'), ('notes', 'NotesBot', 'pebble', 'indigo'), ('dev', 'DevBot', 'bean', 'tangerine'))]
CHATS = [{'id': f'chat-{bot["id"]}', 'botId': bot['id'], 'title': title, 'archived': False, 'busy': False, 'canSend': True, 'preview': ''}
         for bot, title in zip(BOTS, ('Dinner plans', 'Notes', ''))]
MODELS = [{'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, {'provider': 'openrouter', 'id': 'anthropic/claude-sonnet-5.5', 'name': 'Claude Sonnet 5.5'}]
CATEGORIES = ['basics', 'family', 'relationships', 'health', 'faith', 'finances', 'work', 'home', 'food', 'interests', 'preferences', 'other']
SENSITIVE = ['health', 'faith', 'finances', 'relationships']
CURRENT, TODAY = '2026-12', 18
DAY = 86_400_000
lock = threading.Lock()
posts = []
state = {}


def entry(key, text, category, **extra):
    return {'id': key, 'text': text, 'category': category, 'sensitive': category in SENSITIVE, 'pinned': False, 'origin': 'manual', 'botId': None, 'chatId': None,
            'entryId': None, 'created': 1_795_000_000_000, 'confirmed': 1_795_000_000_000, 'revision': 1, 'removed': False, 'forgotten': False, 'quote': None, 'earlier': [], **extra}


def fresh():
    return {'owner': True, 'empty': False, 'lose_reply': False, 'stale': False, 'enabled': True, 'next': 1, 'caps': {'openrouter': 40_000_000, 'web_search': 5_000_000}, 'fixed': [],
            'entries': [entry('food', 'I’m vegetarian', 'food', origin='chat', botId='butler', chatId='chat-butler', quote='I don’t eat meat, so nothing with chicken please'),
                        entry('family', 'My daughter starts school in September and I do the morning run on Tuesdays and Thursdays', 'family', pinned=True, origin='dream', botId='notes',
                              quote='I take her on Tuesdays and Thursdays', earlier=[{'text': 'My daughter starts school soon', 'changedAt': 1_794_000_000_000}]),
                        entry('health', 'I’m allergic to penicillin', 'health')]}


def days(month):
    year, number = map(int, month.split('-'))
    count = calendar.monthrange(year, number)[1]
    rows = []
    for index in range(1, count + 1):
        past = month != CURRENT or index <= TODAY
        wave = (index * 7 + number * 3) % 11
        fixed = sum(cost['monthlyMicros'] // count for cost in state['fixed']) if past and month == CURRENT else 0
        live = past and not state['empty']
        rows.append({'day': f'{month}-{index:02}',
                     'money': {'openrouter': wave * 310_000 if live else 0, 'speech': (index % 4) * 90_000 if live else 0, 'web_search': (index % 5) * 60_000 if live else 0,
                               'cloud_computer': 0, 'manual': fixed},
                     'tokens': {'subscription_model': wave * 420_000 if live else 0, 'openrouter': wave * 90_000 if live else 0, 'native_agent': (index % 3) * 350_000 if live else 0,
                                'local_model': 0, 'custom_model': 0},
                     'seconds': {'cloud_computer': 0, 'worker_computer': (index % 6) * 900 if live else 0}})
    return rows


def limit(source, spent):
    cap = state['caps'].get(source)
    return {'capMicros': cap, 'spentMicros': spent, 'state': 'ok' if cap is None else 'reached' if spent >= cap else 'warning' if spent >= cap * 0.8 else 'ok'}


def usage(month):
    rows, now = days(month), days(CURRENT)
    total = lambda kind, source, source_rows=rows: sum(row[kind][source] for row in source_rows)
    money = sum(sum(row['money'].values()) for row in rows)
    tokens = sum(sum(row['tokens'].values()) for row in rows)
    seconds = sum(sum(row['seconds'].values()) for row in rows)
    events = 0 if state['empty'] else 120
    year, number = map(int, month.split('-'))
    previous = f'{year - (number == 1)}-{(number - 2) % 12 + 1:02}'
    totals = {'moneyMicros': money, 'tokens': tokens, 'computerSeconds': seconds, 'events': events}
    before = {'moneyMicros': int(money * 0.8), 'tokens': int(tokens * 1.1), 'computerSeconds': seconds, 'events': 100}
    metered = {source: total('money', source, now) for source in ('openrouter', 'speech', 'web_search')}
    use = lambda key, amount, tok, sec, model: {'botId': key, 'amountMicros': amount, 'tokens': tok, 'seconds': sec, 'events': 9, 'model': model}
    job = lambda name, amount, tok, sec=0, **extra: {'job': name, 'amountMicros': amount, 'tokens': tok, 'seconds': sec, 'events': 4, 'unreported': 0, **extra}
    return {'month': month, 'currentMonth': CURRENT, 'timezone': 'Europe/London', 'from': 0, 'to': 1, 'today': f'{CURRENT}-{TODAY}' if month == CURRENT else None,
            'previousMonth': previous, 'comparedTo': 'same_time_last_month' if month == CURRENT else 'last_month', 'owner': state['owner'],
            'totals': totals, 'previous': before, 'workspace': {**totals, 'moneyMicros': money * 2, 'events': events * 2} if state['owner'] else None, 'householdUse': [],
            'budgets': [{'source': source, **limit(source, metered[source])} for source in ('openrouter', 'speech', 'web_search')],
            'overall': limit('overall', sum(metered.values())), 'fixed': state['fixed'] if state['owner'] else [],
            'plans': [{'id': 'chatgpt', 'label': 'ChatGPT', 'tokens': total('tokens', 'subscription_model'), 'previousTokens': 20_000_000, 'unreported': 0},
                      {'id': 'codex', 'label': 'Codex', 'tokens': total('tokens', 'native_agent'), 'previousTokens': 4_000_000, 'unreported': 0},
                      {'id': 'claude', 'label': 'Claude Code', 'tokens': 0, 'previousTokens': 0, 'unreported': 0 if state['empty'] else 2}],
            'daily': rows,
            'bots': [] if state['empty'] else [use('dev', 14_300_000, 21_000_000, 7_400, 'anthropic/claude-sonnet-5.5'), use('butler', 6_100_000, 12_400_000, 0, 'gpt-5.5'),
                                               use('notes', 0, 2_300_000, 0, 'gpt-5.5'), use('gone-1', 400_000, 90_000, 0, None), use('gone-2', 100_000, 20_000, 0, None)],
            'jobs': [] if state['empty'] else [job('conversation', 15_200_000, 24_000_000), job('naming', 120_000, 300_000, routes=['openai', 'openrouter']),
                                               job('coding_agents', 0, 6_300_000), job('computer_time', 0, 0, seconds), job('voice', 2_000_000, 0), job('web_search', 2_100_000, 0)],
            'topRuns': [] if state['empty'] else [{'runId': f'run-{n}', 'at': 1_796_000_000_000 - n * DAY, 'botId': ('dev', 'butler', 'gone-1')[n % 3], 'chatId': ('chat-dev', 'chat-butler', 'x')[n % 3],
                                                   'kind': 'conversation', 'model': 'gpt-5.5', 'amountMicros': 2_400_000 - n * 250_000, 'tokens': 3_100_000 - n * 200_000, 'metered': True} for n in range(7)]}


def about():
    return {'enabled': state['enabled'], 'name': 'Alex', 'categories': CATEGORIES, 'sensitiveCategories': SENSITIVE, 'limits': {'text': 300, 'quote': 1000, 'entries': 300},
            'entries': sorted(state['entries'], key=lambda row: not row['pinned'])}


def workspace():
    return {'bots': BOTS, 'chats': CHATS, 'groups': [], 'viewer': {'owner': state['owner']}, 'workers': [], 'policyCards': [], 'approvals': [], 'jobs': [], 'models': MODELS,
            'viewSettings': {'nerdView': False}}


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

    def answer(self, data):
        self.send(200, {'data': data, 'meta': {'requestId': 'about-usage', 'contractVersion': '1', 'epoch': 'about-usage', 'cursor': '1'}})

    def refuse(self, status, code, message='No.'):
        self.send(status, {'error': {'code': code, 'message': message, 'retryable': False, 'requestId': 'about-usage'}})

    def saved(self, data):
        if state['lose_reply']:
            state['lose_reply'] = False
            return self.refuse(503, 'unavailable', 'Try again.')
        return self.answer(data)

    def do_GET(self):
        url = urlparse(self.path)
        with lock:
            if url.path == '/__posts':
                return self.answer(posts)
            if url.path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if url.path == '/api/v1/state':
                return self.answer({'bots': BOTS, 'chats': CHATS, 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': 0}})
            if url.path == '/api/v1/attention':
                return self.answer({'context': 'about-usage', 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []})
            if url.path == '/api/v1/workspace':
                return self.answer(workspace())
            if url.path == '/api/v1/about-you':
                return self.answer(about())
            if url.path == '/api/v1/about-you/export':
                return self.answer({'markdown': '# About Alex\n\n' + '\n'.join(f'- {row["text"]}' for row in state['entries'])})
            if url.path == '/api/v1/usage':
                return self.answer(usage(parse_qs(url.query).get('month', [CURRENT])[0]))
            if url.path.endswith('/transcript'):
                return self.answer({'entries': [], 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': 0, 'firstId': None, 'lastId': None, 'hasEarlier': False, 'hasLater': False}})
            if url.path != '/api/v1/events':
                return self.refuse(404, 'not_found')
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        try:
            while True:
                self.wfile.write(b': about-usage fixture\n\n')
                self.wfile.flush()
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def about_change(self, parts, data):
        if parts == ['setting']:
            state['enabled'] = data['enabled']
            return self.saved(about())
        if parts == ['entries']:
            row = entry(f'added-{state["next"]}', data['text'], data['category'])
            state['next'] += 1
            state['entries'].append(row)
            return self.saved(row)
        row = next((row for row in state['entries'] if row['id'] == parts[1]), None)
        if row is None:
            return self.refuse(400, 'invalid_input', 'That isn’t in About you any more.')
        if state['stale']:
            state['stale'] = False
            row['revision'] += 1
        if data.get('expectedRevision') != row['revision']:
            return self.refuse(400, 'invalid_input', 'This changed since you opened it. Reopen About you and try again.')
        if parts[2] == 'forget':
            state['entries'].remove(row)
            return self.saved({**row, 'forgotten': True, 'removed': True, 'text': ''})
        if 'text' in data and data['text'] != row['text']:
            row['earlier'].insert(0, {'text': row['text'], 'changedAt': 1_796_000_000_000})
            row['quote'] = None
        row.update({key: data[key] for key in ('text', 'category', 'pinned') if key in data})
        row['revision'] += 1
        return self.saved(row)

    def do_POST(self):
        path = urlparse(self.path).path
        data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        with lock:
            if path == '/__reset':
                state.clear()
                state.update({**fresh(), **data})
                posts.clear()
                return self.answer({'ok': True})
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': []})
            posts.append({'path': path, 'body': data})
            if path.startswith('/api/v1/about-you/'):
                return self.about_change(path.split('/')[4:], data)
            if path == '/api/v1/budgets':
                state['caps'][data['source']] = None if data['monthlyUsd'] is None else round(data['monthlyUsd'] * 1_000_000)
                return self.saved(usage(CURRENT))
            if path.startswith('/api/v1/fixed-costs'):
                if not state['owner']:
                    return self.refuse(403, 'forbidden', 'Only the workspace owner can add fixed costs.')
                if path.endswith('/remove'):
                    state['fixed'] = [cost for cost in state['fixed'] if cost['id'] != path.split('/')[4]]
                else:
                    state['fixed'].append({'id': f'fixed-{state["next"]}', 'name': data['name'], 'monthlyMicros': round(data['monthlyUsd'] * 1_000_000), 'startsAt': 0, 'endsAt': None})
                    state['next'] += 1
                return self.saved(usage(CURRENT))
        return self.refuse(403, 'forbidden')


state.update(fresh())
print(f'Synthetic About you and usage fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
