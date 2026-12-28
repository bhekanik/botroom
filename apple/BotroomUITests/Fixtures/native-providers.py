"""Synthetic account for provider, model list, voice, web search, tools, Home Assistant and job search settings. It calls no provider, and it keeps the last four characters of a key."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs
import argparse
import base64
import json
import threading
import time
import uuid

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=36013)
args = parser.parse_args()
ORIGIN = f'http://127.0.0.1:{args.port}'

BOTS = [{'id': key, 'name': name, 'face': {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1}}
        for key, name, body, color in (('butler', 'ButlerBot', 'blob', 'teal'), ('notes', 'NotesBot', 'pebble', 'indigo'))]
SUBSCRIPTION = [('gpt-5.5', 'GPT-5.5', True, False), ('gpt-5.5-mini', 'GPT-5.5 mini', True, False), ('gpt-4.1', 'GPT-4.1', False, True), ('gpt-4o', 'GPT-4o', False, True)]
LAB_MODELS = [('google/gemini-3.5-flash', 'Gemini 3.5 Flash', 'Google', 'fast', 52, 214, 0.3, 2.5), ('anthropic/claude-haiku-5.5', 'Claude Haiku 5.5', 'Anthropic', 'fast', 50, 160, 1, 5),
              ('anthropic/claude-sonnet-5.5', 'Claude Sonnet 5.5', 'Anthropic', 'strongest', 61.6, 71.2, 3, 15), ('x-ai/grok-5', 'Grok 5', 'xAI', 'strongest', 60, 80, 3, 15)]
MORE_MODELS = [('mistralai/mistral-large-3', 'Mistral Large 3', 'Mistral', False), ('deepseek/deepseek-v4', 'DeepSeek V4', 'DeepSeek', False), ('google/gemini-3.5-preview', 'Gemini 3.5 Preview', 'Google', True)]
lock = threading.Lock()
posts = []


def fresh(**options):
    return {'owner': options.get('owner', True), 'storage': options.get('storage', True), 'household': options.get('household', False), 'lose': options.get('lose', False),
            'refuse': options.get('refuse', False), 'slow': options.get('slow', 0), 'audit': 10,
            'openrouter': {'last4': 'k3y9', 'updated': 1, 'fetched': 1} if options.get('connected', False) else None, 'enabled': {},
            'picker': {'show': [], 'hide': []}, 'picker_log': [], 'picker_revision': 3, 'ranking': 'measured', 'ranking_revision': 5, 'ranking_key': None,
            'custom': [{'id': 'custom-home', 'name': 'Home gateway', 'baseUrl': 'https://ai.home.example/v1', 'reachVia': '100.64.0.7', 'filter': [], 'fetched': 1, 'key': 'a1b2',
                        'models': {'qwen3-next-80b': True, 'llama-4-70b': False}}],
            'subscription': options.get('subscription', True), 'flow': None, 'search': 'tv99' if options.get('search', False) else None, 'home': None, 'vault': None, 'expiry': 30,
            'voice': {'ttsEngine': 'browser', 'ttsFallback': None, 'sttProvider': 'groq', 'sttFallback': None, 'speed': 1, 'language': 'auto'},
            'voice_keys': {}, 'voice_config': {'self-stt': {}}, 'check': options.get('check', True)}


state = fresh()


def models():
    rows = [{'provider': 'openai', 'id': key, 'name': name, 'curated': curated, 'older': older, 'contextWindow': 400000, 'input': ['text', 'image'],
             'visible': (key not in state['picker']['hide']) if curated else key in state['picker']['show']} for key, name, curated, older in SUBSCRIPTION]
    for provider in state['custom']:
        rows += [{'provider': provider['id'], 'id': key, 'name': key, 'custom': True, 'group': provider['name']} for key, on in provider['models'].items() if on]
    for row in rows:
        for key, value in {'payPerUse': False, 'overCap': False, 'needsSignIn': False, 'custom': False, 'visible': True, 'older': False, 'curated': False}.items():
            row.setdefault(key, value)
    return rows


def background():
    return {'chosen': None, 'inherited': False, 'skip': None, 'revision': 0, 'model': {'provider': 'openai', 'id': 'gpt-5.5-mini', 'name': 'GPT-5.5 mini'}}


def workspace():
    return {'bots': BOTS, 'chats': chats(), 'groups': [], 'viewer': {'owner': state['owner'], 'ownerName': 'Alex'}, 'policyCards': [], 'approvals': [], 'jobs': [], 'models': models(),
            'workers': [{'id': 'linuxbox', 'name': 'LinuxBox', 'online': True, 'revoked': False, 'tools': {'offered': ['gog', 'gh'], 'on': ['gog'], 'revision': 1}, 'inventory': {'capabilities': ['tool:gog', 'tool:gh']}}],
            'localTools': [{'id': 'ms_todo', 'name': 'Microsoft To Do', 'available': True, 'permissions': 'Reads', 'description': 'Reads your lists on a paired computer.'}],
            'outsideTools': [{'id': 'job_search', 'name': 'Job search', 'sends': '', 'service': 'Firecrawl', 'allowed': True, 'usingHouseholdKey': state['household']}],
            'connectorChecks': [{'workerId': 'linuxbox', 'computer': 'LinuxBox', 'email': 'alex@example.com', 'service': 'drive', 'label': 'Google Drive', 'code': 'api_off', 'message': 'The Drive API is off for this project.',
                                 'fix': 'Turn it on in the Google Cloud console, then ask again.', 'link': 'https://console.cloud.google.com/apis', 'checked': 1}] if state['check'] else [],
            'viewSettings': {'nerdView': False}, 'doctorSettings': None,
            'modelSettings': {'picker': {**state['picker'], 'revision': state['picker_revision']}, 'ranking': {'value': state['ranking'], 'revision': state['ranking_revision']},
                              'jobs': {'new_bot': {'source': 'default', 'chosen': None, 'model': {'provider': 'openai', 'id': 'gpt-5.5', 'name': 'GPT-5.5'}, 'unavailable': False, 'elsewhere': None, 'revision': 0},
                                       'dream': {'source': 'automatic', 'chosen': None, 'model': None, 'unavailable': False, 'elsewhere': None, 'revision': 0}}},
            'backgroundModels': {'subscription': True, 'dream': background(), 'understanding': background()},
            'modelFallback': {'models': [], 'revision': 0, 'limit': 4, 'maxAttempts': 3, 'maxTries': 6, 'sameModel': {'enabled': True, 'revision': 0}}}


def chats():
    return [{'id': f'chat-{bot["id"]}', 'botId': bot['id'], 'title': bot['name'], 'archived': False, 'busy': False, 'canSend': True, 'preview': ''} for bot in BOTS]


def openrouter():
    saved = state['openrouter']
    on = lambda key, default: state['enabled'].get(key, default)
    entry = lambda key, name, lab: {'id': key, 'name': name, 'lab': lab, 'provider': 'openrouter', 'payPerUse': True, 'input': ['text'], 'created': 1, 'contextWindow': 1000000}
    listed = None if not saved and not state['household'] else {
        'ranking': 'measured' if state['ranking'] == 'measured' and state['ranking_key'] else 'curated',
        'curated': [{**entry(key, name, lab), 'tier': tier, 'hidden': False, 'enabled': on(key, True), 'intelligence': score, 'tokensPerSecond': speed, 'price': {'input': low, 'output': high}}
                    for key, name, lab, tier, score, speed, low, high in LAB_MODELS],
        'others': [{**entry(key, name, lab), 'hidden': hidden, 'enabled': on(key, False), 'price': {'input': 0.5, 'output': 1.5}} for key, name, lab, hidden in MORE_MODELS]}
    key = {'connected': bool(state['ranking_key']), 'storage': state['storage'], **({'readable': True, 'last4': state['ranking_key']} if state['ranking_key'] else {})}
    return {'connected': bool(saved), **({'readable': True, 'last4': saved['last4'], 'updated': saved['updated']} if saved else {}), 'usingHouseholdKey': state['household'] and not saved,
            'storage': state['storage'], 'monthlyCapMicros': None, 'spend': {'amountMicros': 0, 'reservedMicros': 0, 'currency': 'USD', 'from': 0}, 'models': listed, 'modelsError': None,
            'fetched': saved['fetched'] if saved else None,
            'rankings': {'mode': state['ranking'], 'revision': state['ranking_revision'], 'error': None, 'fetched': 1764547200000, 'models': 212, **({'key': key} if state['owner'] else {})}}


def custom(provider):
    listed = [{'id': key, 'enabled': on, 'manual': False, 'vision': False, 'contextWindow': None} for key, on in provider['models'].items()]
    return {'id': provider['id'], 'name': provider['name'], 'mine': True, 'filter': provider['filter'], 'fetched': provider['fetched'], 'baseUrl': provider['baseUrl'], 'reachVia': provider['reachVia'] or None,
            'keyless': provider['key'] == 'lama', 'key': {'last4': provider['key'], 'readable': True, 'updated': 1}, 'models': listed}


def subscription():
    return {'provider': 'openai', 'method': 'chatgpt', 'connected': state['subscription'], 'expired': False, 'usingHouseholdSignIn': False, 'flow': state['flow']}


def voice():
    chosen = state['voice']
    keys = {name: {'connected': True, 'readable': True, 'last4': last4} for name, last4 in state['voice_keys'].items()}
    keys.setdefault('groq', {'connected': False, 'readable': False, 'last4': None, **({'usingHouseholdKey': True} if state['household'] else {})})

    def row(key, kind, label, **extra):
        credential = extra.get('credential')
        ready = extra.get('builtIn') or credential in state['voice_keys'] or (credential == 'groq' and state['household']) or state['voice_config'].get(key, {}).get('baseUrl')
        default = key == (chosen['ttsEngine'] if kind == 'tts' else chosen['sttProvider'])
        return {'id': key, 'kind': kind, 'label': label, 'price': 'Free, runs on this device.', 'privacy': {'status': 'dpa', 'note': 'Kept for 30 days.'}, 'ownerOnly': False, 'selfHosted': False, 'builtIn': False,
                'optionalCredential': False, 'deprecation': None, 'caveat': None, 'languages': None, 'credential': None, 'credentialLabel': None, 'tokenHelp': None, 'fields': [],
                'setup': {'steps': [], 'cost': 'Free.'}, 'state': 'ready' if ready else 'not-set-up', 'reason': None if ready else 'Add a key.', 'config': state['voice_config'].get(key, {}),
                'isDefault': default, 'isFallback': key == (chosen['ttsFallback'] if kind == 'tts' else chosen['sttFallback']), **extra}

    providers = [
        row('browser', 'tts', 'Browser voice', builtIn=True, privacy={'status': 'no-processor', 'note': 'Speech stays on this device.'}),
        row('deepgram', 'tts', 'Deepgram Aura', credential='deepgram', credentialLabel='Deepgram API key', price='$30 per 1M characters.',
            setup={'steps': ['Sign in to Deepgram.', 'Create a key with Member access.', 'Copy the key and paste it here.'], 'cost': '$200 of free credit, then per character.', 'keysUrl': 'https://console.deepgram.com'},
            fields=[{'name': 'voice', 'label': 'Voice', 'type': 'select', 'default': 'aura-2-thalia-en', 'options': [{'value': 'aura-2-thalia-en', 'label': 'Thalia'}, {'value': 'aura-2-orion-en', 'label': 'Orion'}]}]),
        row('kokoro', 'tts', 'Kokoro or other OpenAI-compatible server', credential='kokoro', optionalCredential=True, selfHosted=True, price='Free (you run the server).', tokenHelp='Bearer token, only if your server asks for one',
            privacy={'status': 'no-processor', 'note': 'Synthesised on a machine you run. No processor.'},
            setup={'steps': ['Start Kokoro-FastAPI on a computer you control: docker run -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest', 'Enter an address Botroom’s server can reach.'], 'cost': 'Free.'},
            fields=[{'name': 'baseUrl', 'label': 'Server address', 'type': 'url', 'help': 'An https address on your private network.'}, {'name': 'reachVia', 'label': 'Reach it through an IP address', 'type': 'ip'}]),
        row('groq', 'stt', 'Groq Whisper (large v3 turbo)', credential='groq', credentialLabel='Groq API key', price='$0.04 per hour.', languages='About 99 languages.',
            setup={'steps': ['Sign in to Groq and open API keys.', 'Create a key and copy it. It starts gsk_.'], 'cost': 'A free tier, then $0.04 per hour.', 'keysUrl': 'https://console.groq.com/keys'}),
        row('google', 'stt', 'Google Cloud Speech', credential='google-cloud', credentialLabel='Service-account key', price='$0.016 per minute.', setup={'steps': ['Create a service account.'], 'cost': 'Per minute.'}),
    ]
    by_id = {p['id']: p for p in providers}
    stt = by_id[chosen['sttProvider']]
    tts = by_id[chosen['ttsEngine']]
    return {'storage': state['storage'], 'premiumAllowed': True, **chosen, 'voice': 'aura-2-thalia-en', 'autoRead': False, 'voices': [], 'providers': providers, 'keys': keys,
            'callEngine': 'call-auto', 'callFallback': None,
            'languages': [{'value': 'auto', 'label': 'Automatic'}, {'value': 'en', 'label': 'English'}, {'value': 'zu', 'label': 'isiZulu'}],
            'ready': {'call': {'provider': 'call-auto', 'ok': True, 'state': 'ready', 'reason': None},
                      'stt': {'provider': stt['id'], 'ok': stt['state'] == 'ready', 'state': stt['state'], 'reason': stt['reason']}, 'tts': {'provider': tts['id'], 'ok': True, 'state': tts['state'], 'reason': None}},
            'limits': {'maxRecordingSeconds': 120, 'maxSpeakChars': 1800}, 'cap': {'capMicros': 5000000 if state['voice_keys'] else None, 'spentMicros': 1230000 if state['voice_keys'] else 0, 'state': 'ok'}}


def search():
    return {'allowed': True, 'provider': 'tavily', 'label': 'Tavily', 'price': '1,000 searches a month free, then $0.008 each.', 'connected': bool(state['search']), 'readable': True if state['search'] else None,
            'last4': state['search'], 'usingHouseholdKey': state['household'] and not state['search'], 'storage': state['storage'], 'budget': {'spentMicros': 120000, 'capMicros': None, 'state': 'ok'},
            'setup': {'steps': ['Sign in to Tavily.', 'Copy your API key. It starts tvly-.'], 'cost': 'Free for 1,000 searches a month.', 'keysUrl': 'https://app.tavily.com', 'linkLabel': 'Get a Tavily key'}}


def home():
    saved = state['home']
    return {'storage': state['storage'], 'connected': bool(saved), 'url': saved and saved['url'], 'host': saved and urlparse(saved['url']).netloc, 'readable': True if saved else None, 'last4': saved and saved['last4'],
            'setup': {'docsUrl': 'https://www.home-assistant.io/docs/authentication/', 'steps': ['Open your profile in Home Assistant and choose Security.', 'Under Long-lived access tokens, choose Create token and name it Botroom.']}}


def vault():
    saved = state['vault']
    secret = saved and {'id': 's1', 'name': 'firecrawl_api_key', 'label': 'Firecrawl API key', 'purpose': '', 'fields': [{'name': 'value', 'label': 'Value', 'secret': True}], 'use': {'hosts': ['api.firecrawl.dev'], 'commands': []},
                        'allBots': True, 'botIds': [], 'botNames': [], 'readable': True, 'created': 1, 'updated': saved, 'lastUsed': None}
    return {'available': state['storage'], 'secrets': [secret] if secret else [], 'bots': [], 'audit': []}


def usage():
    return {'month': '2026-12', 'currentMonth': '2026-12', 'days': [], 'bots': [], 'jobs': [], 'runs': [], 'budgets': [], 'fixed': [], 'owner': state['owner']}


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *unused):
        pass

    def raw(self, status, body, kind='application/json', headers=()):
        self.send_response(status)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def answer(self, data, status=200):
        self.raw(status, json.dumps({'data': data, 'meta': {'requestId': 'providers-fixture', 'contractVersion': '1', 'epoch': 'providers-fixture', 'cursor': '1'}}).encode())

    def refuse(self, status, code, message='No.'):
        self.raw(status, json.dumps({'error': {'code': code, 'message': message, 'retryable': False, 'requestId': 'providers-fixture'}}).encode())

    def do_GET(self):
        url = urlparse(self.path)
        path = url.path
        with lock:
            pages = {'/__posts': lambda: posts, '/api/v1/capabilities': lambda: {'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}},
                     '/api/v1/state': lambda: {'bots': BOTS, 'chats': chats(), 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': 0}},
                     '/api/v1/attention': lambda: {'context': 'providers-fixture', 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []},
                     '/api/v1/workspace': workspace, '/api/v1/providers/openrouter': openrouter, '/api/v1/providers/custom': lambda: {'providers': [custom(p) for p in state['custom']], 'limit': 5, 'storage': state['storage']},
                     '/api/v1/providers/subscription': subscription, '/api/v1/voice': voice, '/api/v1/web-search': search, '/api/v1/home-assistant': home, '/api/v1/vault': vault,
                     '/api/v1/page-settings': lambda: {'expiryDays': state['expiry']},
                     '/api/v1/managed-connections': lambda: {'available': True, 'notice': '', 'apps': [{'id': 'googledrive', 'name': 'Drive', 'connections': [{'id': 'c', 'label': 'Alex', 'state': 'ready', 'reconnecting': False}]}]}}
            if path in pages:
                return self.answer(pages[path]())
            if path == '/authorize':
                back = f'http://127.0.0.1:1455/auth/callback?code=fixture-code&state={parse_qs(url.query)["state"][0]}&client_id=fixture-client'
                return self.raw(200, f'<!doctype html><meta name=viewport content="width=device-width"><title>Fixture</title><h1>Fixture sign-in</h1><script>setTimeout(()=>location.href="{back}",1500)</script>'.encode(), 'text/html')
            if path.endswith('/transcript'):
                return self.answer({'entries': [], 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': 0, 'firstId': None, 'lastId': None, 'hasEarlier': False, 'hasLater': False}})
            if path != '/api/v1/events':
                return self.refuse(404, 'not_found')
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Connection', 'close')
        self.end_headers()
        try:
            while True:
                self.wfile.write(b': providers fixture\n\n')
                self.wfile.flush()
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        path = urlparse(self.path).path
        raw = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        if path.startswith('/api/v1/voice/transcribe'):
            return self.answer({'text': 'This is a fixture.', 'seconds': 1.2, 'provider': 'groq', 'cap': 'ok'})
        data = json.loads(raw or b'{}')
        with lock:
            if path == '/__reset':
                state.clear()
                state.update(fresh(**data))
                posts.clear()
                return self.answer({'ok': True})
            if path.endswith('/message-interactions/read'):
                return self.answer({'messages': []})
            shown = {key: ('set' if key in ('key', 'token', 'values', 'value') and not isinstance(value, dict) else value) for key, value in data.items()}
            posts.append({'path': path, 'body': shown})
            slow, lose = state['slow'], state['lose']
            if state['refuse']:
                state['refuse'] = False
                return self.refuse(400, 'invalid_input', 'OpenRouter didn’t accept that key. Check it at openrouter.ai/keys and try again.')
        if slow:
            time.sleep(slow)
        with lock:
            reply = self.change(path, data)
            if lose:
                state['lose'] = False
                return self.refuse(503, 'unavailable', 'Try again.')
        if reply is not None:
            reply()

    def change(self, path, data):
        state['audit'] += 1
        audit = state['audit']
        ok = lambda data: lambda: self.answer(data)
        no = lambda status, code, words: lambda: self.refuse(status, code, words)
        provider = next((p for p in state['custom'] if path.startswith(f'/api/v1/providers/custom/{p["id"]}/')), None)
        if path.startswith('/api/v1/model-settings/'):
            job = path.split('/')[4]
            if not state['owner']:
                return no(403, 'forbidden', 'Only the workspace owner can change which models are used.')
            if data.get('expectedRevision') != state[f'{job}_revision']:
                return no(409, 'conflict', 'A newer edit exists; reopen Settings to load it.')
            if job == 'picker':
                state['picker'] = state['picker_log'].pop() if path.endswith('/undo') else (state['picker_log'].append(state['picker']) or data['value'])
            else:
                state['ranking'] = ('curated' if state['ranking'] == 'measured' else 'measured') if path.endswith('/undo') else data['value']
            state[f'{job}_revision'] = audit
            return ok({'revision': audit})
        if path == '/api/v1/providers/openrouter/key':
            state['openrouter'] = {'last4': data['key'][-4:], 'updated': audit, 'fetched': audit}
        elif path == '/api/v1/providers/openrouter/key/remove':
            state['openrouter'] = None
        elif path == '/api/v1/providers/openrouter/refresh':
            state['openrouter']['fetched'] = audit
        elif path == '/api/v1/providers/openrouter/models/enabled':
            state['enabled'][data['id']] = data['enabled']
        elif path == '/api/v1/providers/openrouter/rankings/key':
            state['ranking_key'] = data['key'][-4:]
        elif path == '/api/v1/providers/openrouter/rankings/key/remove':
            state['ranking_key'] = None
        if path.startswith('/api/v1/providers/openrouter'):
            return ok(openrouter())
        if path == '/api/v1/providers/custom/test':
            return ok({'count': 3, 'models': ['qwen3:8b', 'llama4', 'gemma3'], 'url': data['baseUrl'] + '/models'})
        if path == '/api/v1/providers/custom':
            made = {'id': f'custom-{audit}', 'name': data['name'], 'baseUrl': data['baseUrl'], 'reachVia': data.get('reachVia'), 'filter': [], 'fetched': audit, 'key': data['key'][-4:], 'models': {'qwen3:8b': True, 'llama4': True}}
            state['custom'].append(made)
            return lambda: self.answer(custom(made), 201)
        if provider:
            action = path.split('/')[6:]
            if action == ['remove']:
                state['custom'].remove(provider)
                return ok({'providers': [custom(p) for p in state['custom']], 'limit': 5, 'storage': True})
            if action == ['refresh']:
                provider['fetched'] = audit
            elif action == ['filter']:
                provider['filter'] = [part for part in data['filter'].replace(',', ' ').split() if part]
            elif action == ['models']:
                provider['models'][data['model']] = True
            elif action == ['models', 'enabled']:
                provider['models'][data['model']] = data['enabled']
            return ok(custom(provider))
        if path == '/api/v1/providers/subscription/flows':
            state['flow'] = {'id': str(uuid.uuid4()), 'status': 'pending', 'expires': 0, 'url': f'{ORIGIN}/authorize?state=fixture-state', 'prompt': {'id': 'p1', 'message': '', 'placeholder': 'http://127.0.0.1:1455/auth/callback?...'}}
            return ok({'provider': 'openai', 'method': 'chatgpt', 'flow': state['flow']})
        if path.endswith('/cancel') and 'subscription' in path:
            state['flow'] = {'id': state['flow']['id'], 'status': 'cancelled', 'expires': 0}
            return ok({'provider': 'openai', 'method': 'chatgpt', 'flow': state['flow']})
        if path.endswith('/respond'):
            if not data['value'].startswith('http://127.0.0.1:1455/auth/callback?') or 'code=fixture-code' not in data['value']:
                return no(400, 'invalid_input', 'Expected the ChatGPT callback URL with code, state and client_id.')
            state['flow'] = {'id': state['flow']['id'], 'status': 'completed', 'expires': 0}
            state['subscription'] = True
            return ok({'submitted': True})
        if path.startswith('/api/v1/providers/subscription/'):
            if path.endswith('sign-out'):
                state['subscription'] = False
                state['flow'] = None
            return ok({'connected': state['subscription'], 'models': []})
        if path == '/api/v1/voice/settings':
            state['voice'].update({key: value for key, value in data.items() if key in state['voice']})
            return ok(voice())
        if path == '/api/v1/voice/keys':
            state['voice_keys'][data['provider']] = data['key'][-4:]
            return ok(voice())
        if path == '/api/v1/voice/keys/remove':
            state['voice_keys'].pop(data['provider'], None)
            return ok(voice())
        if path == '/api/v1/voice/providers':
            state['voice_config'].setdefault(data['provider'], {}).update(data['config'])
            return ok(voice())
        if path == '/api/v1/voice/providers/remove':
            state['voice_config'].pop(data['provider'], None)
            return ok(voice())
        if path == '/api/v1/voice/speak':
            return lambda: self.raw(200, base64.b64decode(SILENCE), 'audio/wav')
        if path == '/api/v1/web-search/key':
            state['search'] = data['key'][-4:]
            return ok(search())
        if path == '/api/v1/web-search/key/remove':
            state['search'] = None
            return ok(search())
        if path == '/api/v1/home-assistant/connect':
            state['home'] = {'url': data['url'], 'last4': data['token'][-4:]}
            return ok(home())
        if path == '/api/v1/home-assistant/remove':
            state['home'] = None
            return ok(home())
        if path.startswith('/api/v1/vault/secrets'):
            state['vault'] = None if path.endswith('/delete') else audit
            return ok(vault())
        if path == '/api/v1/page-settings':
            state['expiry'] = data['expiryDays']
            return ok({'expiryDays': state['expiry']})
        if path == '/api/v1/connectors/check':
            return ok({**data, 'code': 'api_off', 'checked': 1})
        return no(403, 'forbidden', 'No.')


SILENCE = base64.b64encode(b'RIFF' + (36 + 1600).to_bytes(4, 'little') + b'WAVEfmt ' + (16).to_bytes(4, 'little') + (1).to_bytes(2, 'little') * 2 + (8000).to_bytes(4, 'little')
                           + (16000).to_bytes(4, 'little') + (2).to_bytes(2, 'little') + (16).to_bytes(2, 'little') + b'data' + (1600).to_bytes(4, 'little') + bytes(1600)).decode()

print(f'Synthetic providers fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
