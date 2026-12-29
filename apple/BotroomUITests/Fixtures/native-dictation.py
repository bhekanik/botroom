"""Synthetic account for dictation and voice mode in the apps. It holds no real data, writes its own recording and refuses everything it does not know."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import argparse
import hashlib
import json
import math
import socket
import struct
import threading
import time
import wave

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35961)
parser.add_argument('--recording', required=True)
args = parser.parse_args()

BOTS = [{'id': name.lower()[:6], 'name': name, 'face': {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1}}
        for name, body, color in (('ButlerBot', 'blob', 'teal'), ('JobFinder', 'square', 'blue'))]
META = {'requestId': '2b6a8c8c-3725-4a97-a915-b93a070f21bf', 'contractVersion': '1', 'epoch': 'dictation-fixture'}
LANGUAGES = [('auto', 'Automatic'), ('en', 'English'), ('zu', 'isiZulu')]
PROVIDERS = [
    ('browser', 'tts', 'Browser voice', 'ready', 'Free'),
    ('groq', 'stt', 'Groq Whisper', 'ready', '$0.04 an hour'),
    ('self', 'stt', 'Self-hosted speech-to-text (Whisper, Parakeet…)', 'ready', 'Free'),
    ('nova', 'stt', 'Deepgram Nova', 'not-set-up', '$0.26 an hour'),
]
lock = threading.Lock()
world = {}


def record(path):
    with wave.open(path, 'wb') as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(44100)
        out.writeframes(b''.join(struct.pack('<h', int(9000 * math.sin(i * 2 * math.pi * 220 / 44100) * (0.35 + 0.65 * abs(math.sin(i / 5000))))) for i in range(44100 * 20)))


def reset(control):
    world.clear()
    world.update({'control': control, 'recordings': [], 'messages': 0, 'texts': [], 'saves': [],
                  'voice': {'sttProvider': 'groq', 'sttFallback': None, 'language': 'auto'}})


def voice():
    saved, control = world['voice'], world['control']
    ready = not control.get('notSetUp')
    return {'storage': True, 'premiumAllowed': True, 'ttsEngine': 'browser', 'ttsFallback': None, 'voice': 'aura', 'speed': 1, 'autoRead': False, **saved,
            'callEngine': 'call-auto', 'callFallback': None,
            'voices': [], 'languages': [{'value': value, 'label': label} for value, label in LANGUAGES], 'keys': {},
            'providers': [{'id': i, 'kind': kind, 'label': label, 'price': price, 'privacy': {'status': 'no-processor' if i in ('browser', 'self') else 'dpa', 'note': 'Runs on your own computer.' if i in ('browser', 'self') else 'Kept 30 days for abuse checks.'},
                           'ownerOnly': False, 'selfHosted': i == 'self', 'builtIn': i == 'browser', 'optionalCredential': False, 'fields': [], 'setup': {'steps': [], 'cost': price},
                           'deprecation': None, 'caveat': None, 'tokenHelp': None,
                           'credential': {'groq': 'groq', 'nova': 'deepgram'}.get(i), 'credentialLabel': {'groq': 'Groq API key', 'nova': 'Deepgram API key'}.get(i),
                           'state': state if ready or i != 'groq' else 'not-set-up', 'reason': None, 'config': {}, 'languages': None if i != 'groq' else '99 languages, detected automatically.',
                           'isDefault': i in (saved['sttProvider'], 'browser'), 'isFallback': i == saved['sttFallback']} for i, kind, label, state, price in PROVIDERS],
            'ready': {'call': {'provider': 'call-auto', 'ok': True, 'state': 'ready', 'reason': None},
                      'stt': {'provider': saved['sttProvider'], 'ok': ready, 'state': 'ready' if ready else 'not-set-up', 'reason': None if ready else 'Add your Groq key first.'},
                      'tts': {'provider': 'browser', 'ok': True, 'state': 'ready', 'reason': None}},
            'limits': {'maxRecordingSeconds': control.get('maxSeconds', 120), 'maxSpeakChars': 1800}, 'cap': {'capMicros': None, 'spentMicros': 0, 'state': 'ok'}}


reset({})
record(args.recording)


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
        self.raw(json.dumps({'data': data, 'meta': {**META, 'cursor': '1'}}).encode(), status)

    def refuse(self, status, code, message='No.', reason=None):
        self.raw(json.dumps({'error': {'code': code, 'message': message, 'retryable': False, 'requestId': META['requestId'], **({'reason': reason} if reason else {})}}).encode(), status)

    def do_GET(self):
        url = urlparse(self.path)
        attention = {'context': 'dictation-fixture', 'count': 0, 'chats': [], 'received': [], 'unread': [], 'items': []}
        chats = [{'id': f"chat-{bot['id']}", 'botId': bot['id'], 'title': 'Errands', 'archived': False, 'busy': False, 'canSend': True, 'preview': '', 'lastRunId': None} for bot in BOTS]
        with lock:
            if url.path == '/__audit':
                return self.raw(json.dumps({key: world[key] for key in ('recordings', 'messages', 'texts', 'saves')}).encode())
            if url.path == '/api/v1/voice':
                return self.answer(voice())
        if url.path == '/api/v1/capabilities':
            return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
        if url.path == '/api/v1/state':
            return self.answer({'bots': BOTS, 'chats': chats, 'settings': {'timezone': 'Europe/London'}, 'attention': {'count': attention['count']}})
        if url.path == '/api/v1/workspace':
            return self.answer({'bots': BOTS, 'chats': chats, 'groups': [], 'viewer': {'owner': True}, 'workers': [], 'policyCards': [], 'approvals': [], 'attention': attention, 'jobs': []})
        if url.path.endswith('/transcript'):
            rows = [{'id': index + 1, 'kind': kind, 'journalEntryId': None, 'model': [{'role': role, 'content': text, 'timestamp': int(time.time() * 1000) - 60000, 'messageTarget': {'entryId': str(index + 1), 'messageIndex': 0}}]}
                    for index, (kind, role, text) in enumerate([('botroom.input', 'user', 'Did the council tax go through?'), ('pi.assistant', 'assistant', 'It went through on the 3rd. The receipt is in your Library.')])]
            return self.answer({'entries': rows, 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': 2, 'firstId': 1, 'lastId': 2, 'hasEarlier': False, 'hasLater': False}})
        if url.path == '/api/v1/attention':
            return self.answer(attention)
        if url.path != '/api/v1/events':
            return self.refuse(404, 'not_found')
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        try:
            while True:
                self.wfile.write(b': dictation fixture\n\n')
                self.wfile.flush()
                time.sleep(0.2)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', '0')))
        url = urlparse(self.path)
        if url.path == '/__scenario':
            with lock:
                reset(json.loads(body or b'{}'))
            return self.answer({'ok': True})
        if url.path == '/api/v1/voice/transcribe':
            with lock:
                world['recordings'].append({'sha': hashlib.sha256(body).hexdigest(), 'bytes': len(body), 'type': self.headers['Content-Type'], 'context': self.headers['X-Botroom-Context'],
                                            'chat': parse_qs(url.query).get('chat', [''])[0], 'container': body[4:8].decode('latin-1')})
                control = world['control']
                lose = control.get('lose', 0) > 0
                if lose:
                    control['lose'] -= 1
            time.sleep(float(control.get('delay', 0)))
            if lose:
                self.close_connection = True
                return self.connection.shutdown(socket.SHUT_RDWR)
            if control.get('cap'):
                return self.refuse(403, 'operation_denied', 'Your monthly speech limit is reached ($5.00).', 'cap_reached')
            return self.answer({'text': control.get('words', 'Please book the table for seven on Friday.'), 'seconds': 2.0, 'provider': 'groq', 'cap': 'ok'})
        if url.path == '/api/v1/voice/settings':
            with lock:
                change = json.loads(body)
                world['saves'].append(change)
                world['voice'].update(change)
                return self.answer(voice())
        if url.path.endswith('/messages'):
            sent = json.loads(body or b'{}')
            with lock:
                world['messages'] += 1
                world['texts'].append(sent.get('text', ''))
                accept = world['control'].get('accept')
            if not accept:
                return self.refuse(403, 'forbidden')
            chat = url.path.split('/')[-2]
            return self.raw(json.dumps({'data': {'operationId': sent.get('operationId'), 'operation': 'chat.submit', 'chatId': chat, 'admission': 'accepted', 'execution': 'succeeded',
                                                 'native': {'kind': 'run', 'runId': 'a2513737-ff9c-42fc-878f-e120eb31ae94', 'submissionId': 10786}}, 'meta': META}).encode(), 202)
        if url.path.startswith('/api/v1/attention/'):
            return self.answer({'saved': True, 'marked': 0})
        if url.path.endswith('/message-interactions/read'):
            return self.answer({'messages': [{'target': target, 'revision': 0, 'reactions': []} for target in json.loads(body or b'{}').get('targets', [])]})
        return self.refuse(403, 'forbidden')


print(f'Synthetic dictation fixture on 127.0.0.1:{args.port}.', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
