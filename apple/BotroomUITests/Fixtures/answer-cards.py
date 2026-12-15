"""Synthetic account for answering decision cards in the apps. It holds no real data and refuses everything it does not know."""
from datetime import datetime, time as clock, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo
import argparse
import copy
import hashlib
import json
import threading
import time

parser = argparse.ArgumentParser()
parser.add_argument('--port', type=int, default=35851)
parser.add_argument('--scenario', default='send-pending')
parser.add_argument('--audit', default=None)
args = parser.parse_args()

ZONE = ZoneInfo('Europe/London')
TODAY = (datetime.now(ZONE) - timedelta(hours=11)).date()


def at(hour, minute, days=0):
    return int(datetime.combine(TODAY - timedelta(days=days), clock(hour, minute), ZONE).timestamp() * 1000)


def ago(minutes):
    return int((time.time() - minutes * 60) * 1000)


FACES = {
    'butler': ('ButlerBot', 'blob', 'teal'), 'dev': ('DevBot', 'squircle', 'indigo'), 'pa': ('PA', 'drop', 'tangerine'),
    'chef': ('Chef', 'cloud', 'green'), 'jobs': ('Job Finder', 'pebble', 'magenta'),
}
BOTS = [{'id': key, 'name': name, 'face': {'v': 1, 'body': body, 'color': color, 'eyes': 'pill', 'eyeScale': 1}, 'access': {'mine': True}} for key, (name, body, color) in FACES.items()]
TITLES = {'butler': 'Invoices', 'dev': 'Invoice fix', 'pa': 'Council tax', 'chef': 'Dinner', 'jobs': 'Berlin'}
CHATS = [{'id': f'chat-{key}', 'botId': key, 'title': TITLES[key], 'archived': False, 'busy': False, 'canSend': True, 'preview': ''} for key in FACES]

LONG = ' '.join(['The details are in my last email and the invoice is attached to the November record.'] * 14)
SEND_ARGS = {'from': 'alex@mail.example', 'to': ['sam@example.com'], 'subject': 'Invoice 1042 for November',
             'body': 'Hi Sam, invoice 1042 is due on 12 December. The details are in my last email. Thanks, Alex'}


def send_card(status='pending', body=None, created=None):
    arguments = dict(SEND_ARGS)
    if body:
        arguments['body'] = body
    return {'id': 'p-send', 'chatId': 'chat-butler', 'created': created or at(10, 42), 'deadline': ago(-360), 'fingerprint': 'fp-send', 'revision': 1, 'status': status,
            'payload': {'kind': 'tool', 'tool': 'gmail_send', 'intent': 'Send the invoice to Sam', 'args': arguments, 'review': {'write': True, 'reason': 'sends an email'},
                        'labels': {'confidentiality': 'private', 'sources': [{'name': 'Mail'}]}}}


def shell_card(status='pending', granted=False, created=None, card_id='p-shell', offer=None):
    payload = {'kind': 'job', 'jobId': 'job-1', 'intent': 'Look up today’s exchange rate',
               'input': {'kind': 'shell', 'command': 'curl -q https://api.example.com/rates/latest', 'cwd': '~/code/invoices', 'workerId': 'w1'},
               'computer': {'id': 'w1', 'name': 'Workbox'}, 'review': {'reason': 'reads from the network', 'flagged': []},
               'labels': {'confidentiality': 'private', 'sources': []},
               'capabilityOffer': {'sink': 'net.read', 'scope': {'hosts': ['api.example.com'], 'methods': ['GET', 'HEAD']}, 'dataClass': 'private', 'expiries': ['30d', '90d']}}
    if offer:
        payload['capabilityOffer'] = offer
    if granted:
        payload.update({'granted': True, 'grantedExpiresAt': (created or at(10, 38)) + 30 * 86_400_000, 'capabilityIds': ['cap-1']})
    return {'id': card_id, 'chatId': 'chat-dev', 'created': created or at(10, 38), 'deadline': ago(-360), 'fingerprint': f'fp-{card_id}', 'revision': 1, 'status': status, 'payload': payload}


def question_card(status='pending', questions=None, step=0, answers=None, revision=0):
    asked = questions or [{'question': 'Which email should I reply from?', 'options': ['alex@mail.example', 'alex@work.example', 'Ask me each time']},
                          {'question': 'What should the reply say about the date?', 'options': []}]
    return {'id': 'q1', 'chatId': 'chat-pa', 'fingerprint': 'fp-q1', 'revision': revision, 'step': step, 'status': status, 'created': at(10, 42),
            'questions': asked, 'question': asked[step] if step < len(asked) else None, 'answers': answers or [], 'delivery': None}


def setting_card(status='pending', zone=None):
    return {'id': 's1', 'chatId': 'chat-pa', 'setting': 'timezone', 'status': status, 'schedule': {'prompt': 'Remind me to check the council tax balance', 'time': '08:00'},
            'suggestedTimezone': 'Africa/Johannesburg', 'timezoneAtRequest': 'Europe/London', 'timezone': zone, 'proposalId': None, 'scheduleId': None}


def schedule_card(status='pending', passed=False, watch=False):
    spec = {'type': 'weekly', 'days': [1, 2, 3, 4, 5], 'time': '08:30', 'timezone': 'Europe/London'}
    if watch:
        spec = {'type': 'arrival_watch', 'everyMinutes': 60, 'label': 'alex@mail.example', 'source': {'tool': 'mail_search', 'args': {'query': {'from': 'the council'}}},
                'standing': ['mail_label']}
    if passed:
        spec = {'type': 'once', 'at': at(8, 0, days=1)}
    due = [] if passed or watch or status != 'pending' else [at(8, 30, days=-day) for day in (1, 2, 3)]
    return {'id': 'sp1', 'chatId': 'chat-pa', 'prompt': 'Send me the day’s plan with the weather and anything due', 'spec': spec, 'status': status, 'occurrences': due}


def change_card(status='pending', can_decide=True):
    def plan(time):
        return {'prompt': 'Send me the day’s plan', 'enabled': True, 'spec': {'type': 'daily', 'time': time, 'timezone': 'Europe/London'}}
    digest = {'prompt': 'Weekly digest of the council tax emails', 'enabled': True, 'spec': {'type': 'weekly', 'days': [5], 'time': '17:00', 'timezone': 'Europe/London'}}
    return {'id': 'sc1', 'chatId': 'chat-pa', 'botId': 'pa', 'status': status, 'note': 'You asked for later mornings and no digest.', 'created': at(10, 43), 'decided': None,
            'canDecide': can_decide, 'changes': [{'scheduleId': 'a', 'action': 'edit', 'revision': 1, 'before': plan('08:00'), 'after': plan('09:00')},
                                                 {'scheduleId': 'b', 'action': 'pause', 'revision': 1, 'before': digest, 'after': {**digest, 'enabled': False}}]}


SKILL_BODY = """Read the whole bill before you answer.

1. Find the account number and the tax year.
2. Compare the band with the last bill.
3. List each instalment with its date.

Say which numbers changed. Never pay anything.
"""
SKILL_FILES = [{'path': 'references/bands.md', 'text': 'A to H'}, {'path': 'references/dates.md', 'text': 'April to January'}]


def skill_card(status='pending', updates=False):
    before = {'name': 'Council tax bills', 'description': 'Use it when a council tax bill arrives by email.', 'files': SKILL_FILES[:1], 'version': 1,
              'body': SKILL_BODY.replace('2. Compare the band with the last bill.\n', '').replace('Never pay anything.', 'Ask before you pay.')}
    return {'id': 'sk1', 'chatId': 'chat-pa', 'botId': 'pa', 'account': 'owner', 'status': status, 'name': 'Council tax bills', 'body': SKILL_BODY, 'files': SKILL_FILES,
            'description': 'Use it when a council tax bill or a reminder arrives by email.', 'scope': {'all': False, 'bots': {'pa': True}}, 'skillId': None,
            'created': at(10, 43), 'decided': None, 'expiresAt': at(10, 43, days=-14), 'updates': before if updates else None}


def review_card(payload, status='pending'):
    payload = copy.deepcopy(payload)
    return {'id': 'p-review', 'chatId': 'chat-pa', 'created': at(10, 43), 'deadline': ago(-360), 'fingerprint': 'fp-review', 'revision': 1, 'status': status,
            'payload': payload if payload['kind'] in ('access', 'narrowing', 'secret_fill') else {**payload, 'principals': ['pa']}}


KNOWLEDGE = {'kind': 'knowledge', 'id': 'note-1', 'expectedRevision': 2, 'scope': 'workspace-shared', 'effect': {'action': 'memory', 'resource': 'knowledge_share'},
             'content': {'title': 'Bin days', 'body': 'General waste goes out on Thursday. Recycling goes out every second Monday.', 'type': 'fact', 'tags': ['home']}}
RULE = {'kind': 'rule', 'rule': {'scope': 'global', 'botId': 'pa', 'action': 'file_write', 'decision': 'deny', 'workspaceId': 'household', 'pathPrefix': 'council-tax'},
        'notice': 'Policy does not create worker capabilities, credentials or host grants.'}
PREFERENCE = {'kind': 'preference', 'effect': {'action': 'preference', 'resource': 'responsibility'},
              'change': {'botId': 'pa', 'chatId': 'chat-pa', 'setting': 'responsibility', 'value': 'Keep household letters short and list the dates first.', 'expectedRevision': 4}}
SHEET_ROWS = [['Month', 'Amount', 'Due'], ['April', '182.40', '1 April'], ['May', '182.00', '1 May'], ['June', '182.00', ''], ['July', '182.00', '1 July']]
SHEET = {'kind': 'job', 'jobId': 'job-sheet', 'effect': {'action': 'connector_write', 'resource': 'sheet_create'},
         'input': {'kind': 'connector', 'cli': 'gog', 'operation': 'sheet_create', 'account': 'alex@mail.example', 'workerId': 'w1',
                   'params': {'title': 'Council tax 2026', 'spreadsheet': '1SyntheticSheetForFixtures0000'},
                   'preview': {'summary': 'Create the spreadsheet “Council tax 2026” with a header and 10 rows', 'done': 'Created the spreadsheet “Council tax 2026”',
                               'route': 'Google (alex@mail.example) via gog on Workbox', 'more': 18,
                               'changes': [{'cell': f"{'header' if r == 0 else f'row {r}'} · {'ABC'[c]}", 'before': '', 'after': value} for r, row in enumerate(SHEET_ROWS) for c, value in enumerate(row)]}}}
TASK = {'kind': 'task', 'rootRunId': 'run-1', 'account': 'owner', 'botId': 'pa', 'intent': 'Write to the council about the band', 'marked': False,
        'lines': [{'sink': 'net.send', 'recipients': ['council@example.org'], 'origin': 'proposed'}]}


GOAL = {**TASK, 'intent': 'Watch the council site and draft the appeal', 'lines': [{'sink': 'net.read', 'hosts': ['council.example.org'], 'origin': 'named'}],
        'goal': {'workItemId': 'goal-1', 'title': 'Council tax appeal', 'doneWhen': 'The appeal is drafted and you have read it', 'endsInDays': 7, 'spendLimitMicros': 5_000_000}}
LATE = {**TASK, 'marked': True, 'lines': [
    {'sink': 'net.read', 'hosts': ['council.example.org'], 'origin': 'named'},
    {'sink': 'net.read', 'hosts': ['bands.example.net'], 'address': 'https://bands.example.net/search?band=C&year=2026', 'origin': 'outside'},
    {'sink': 'net.send', 'hosts': ['forms.example.org'], 'methods': ['POST', 'PUT', 'PATCH'], 'origin': 'proposed'},
    {'sink': 'net.send', 'recipients': ['council@example.org', 'sam@example.com'], 'origin': 'named'}]}
ACCESS = {'kind': 'access', 'access': {'kind': 'worker_file', 'workerId': 'w1', 'workspaceId': 'household', 'action': 'write', 'botId': 'pa'}, 'chatId': 'chat-pa',
          'preview': 'Grant only typed write in configured workspace household on Workbox to this bot. This can expose/replace regular files in that owner-configured workspace unless '
                     'policy denies them; it is not a vault/secret-isolation boundary. No command/native/login grant; file policy and path guards still apply.'}
BUDGET = {'kind': 'access', 'access': {'kind': 'cloud_budget', 'minutes': 600, 'botId': 'pa'}, 'chatId': 'chat-pa', 'before': 300,
          'preview': 'Change each bot owner’s monthly computer limit to 600 minutes within the configured 1200-minute ceiling. This cannot enable cloud, add credentials or allocate a computer.'}
FILL = {'kind': 'secret_fill', 'cloudJobId': 'cj-1', 'botId': 'pa', 'account': 'owner', 'credential': 'council_login', 'host': 'council.example.org', 'target': 'Password', 'label': 'Council login',
        'review': {'reason': 'Filling a saved secret into a page always needs your approval.'}}
NARROW = {'kind': 'narrowing', 'action': 'write', 'path': 'council-tax',
          'question': 'Which exact configured workspace and relative folder should this bot stop accessing? This answer only adds Deny; it cannot grant access.'}
READ_OFFER = {'sink': 'net.read', 'scope': {'hosts': ['council.example.org'], 'methods': ['GET', 'HEAD']}, 'dataClass': 'private', 'expiry': '90d', 'expiries': ['30d', '90d']}
PUBLIC_OFFER = {**READ_OFFER, 'scope': {'hosts': ['rates.example.com'], 'methods': ['GET', 'HEAD'], 'pathPrefix': '/v1/', 'allowQuery': True}, 'dataClass': 'public', 'expiries': ['30d', '90d', 'none']}
SEND_OFFER = {'sink': 'net.send', 'scope': {'recipients': ['sam@example.com'], 'hosts': ['forms.example.org'], 'methods': ['POST'], 'maxBytes': 65536}, 'dataClass': 'private', 'expiry': '30d', 'expiries': ['30d', '90d']}
WILD_OFFER = {**READ_OFFER, 'scope': {'hosts': ['*.example.org'], 'methods': ['GET', 'HEAD']}}
REACH = {'kind': 'tool', 'grantOnly': True, 'egressHost': 'council.example.org', 'tool': 'cloud_action', 'args': {'action': {'type': 'browse', 'op': 'open', 'url': 'https://council.example.org/'}},
         'account': 'owner', 'botId': 'pa', 'capabilityOffer': READ_OFFER,
         'review': {'reason': 'The bot’s computer cannot reach this site yet.', 'flagged': [], 'destination': 'council.example.org', 'words': 'reach council.example.org', 'title': 'Reach council.example.org'}}


def credential_card(kind='new', status='pending'):
    return {'id': 'k1', 'chatId': 'chat-pa', 'botId': 'pa', 'kind': kind, 'status': status, 'name': 'council_login', 'label': 'Council login', 'purpose': 'Sign in to read this year’s council tax bill.',
            'fields': [{'name': 'username', 'label': 'User name', 'secret': False}, {'name': 'password', 'label': 'Password', 'secret': True, 'hint': '8 characters or more'}],
            'use': {'hosts': ['council.example.org'], 'commands': []}, 'howTo': {'url': 'https://council.example.org/help', 'steps': ['Open My account', 'Choose Sign-in details']},
            'retention': 'until_removed', 'fingerprint': 'fp-k1', 'created': at(10, 43), 'deadline': None, 'delivery': None}


def settled(payload, **more):
    return review_card({**payload, **more}, 'applied')


def live_goal(**state):
    return settled({**GOAL, 'goal': {**GOAL['goal'], 'endsAt': ago(-60 * 24 * 7), 'spentMicros': 1_200_000, 'state': 'working', 'endReason': None, **state}}, granted=True, capabilityIds=['cap-1'], live=True)


def messages(bot, ask, reply, after=None, start=40, after_at=(10, 46)):
    out = [('user', ask, at(10, start)), ('assistant', reply, at(10, start + 1))]
    if after:
        out.append(('assistant', after, at(*after_at)))
    return out


SEND_ASK = 'Send the invoice to Sam.'
SEND_REPLY = 'I wrote the email to Sam with the November invoice. It needs your OK before it goes.'
SHELL_ASK = 'Check today’s exchange rate for the invoice.'
SHELL_REPLY = 'I need to look up the rate. That needs your OK.'


def scenario(name):
    s = {'policy': [], 'credentials': [], 'skills': [], 'jobs': [], 'questions': [], 'settings': [], 'schedules': [], 'changes': [], 'transcripts': {}, 'attention': [], 'received': 0, 'results': 0}
    if name in ('empty', 'send-none'):
        if name == 'send-none':
            s['transcripts']['chat-butler'] = messages('butler', SEND_ASK, SEND_REPLY)
    elif name == 'send-pending':
        s['policy'] = [send_card()]
        s['attention'] = [('chat-butler', 'input', 'policy-p-send', ago(2), 'Send to sam@example.com', 1)]
        s['transcripts']['chat-butler'] = messages('butler', SEND_ASK, SEND_REPLY)
    elif name == 'send-long':
        s['policy'] = [send_card(body=LONG)]
        s['attention'] = [('chat-butler', 'input', 'policy-p-send', ago(2), 'Send to sam@example.com', 1)]
        s['transcripts']['chat-butler'] = messages('butler', SEND_ASK, SEND_REPLY)
    elif name == 'shell-pending':
        s['policy'] = [shell_card(), shell_card(card_id='p-shell-2', created=at(10, 39))]
        s['policy'][1]['payload'].pop('capabilityOffer')
        s['jobs'] = [{'id': 'job-1', 'chatId': 'chat-dev', 'botId': 'dev', 'status': 'waiting_approval', 'created': at(10, 38)}]
        s['attention'] = [('chat-dev', 'input', 'policy-p-shell', ago(6), None, 2), ('chat-dev', 'input', 'policy-p-shell-2', ago(5), None, 3)]
        s['transcripts']['chat-dev'] = messages('dev', SHELL_ASK, SHELL_REPLY, start=35)
    elif name == 'allowed-once':
        s['policy'] = [send_card('approved')]
        s['transcripts']['chat-butler'] = messages('butler', SEND_ASK, SEND_REPLY, 'Sent. Sam has invoice 1042.')
    elif name == 'grant-settled':
        s['policy'] = [shell_card('approved', granted=True)]
        s['transcripts']['chat-dev'] = messages('dev', SHELL_ASK, SHELL_REPLY, 'Today’s rate is 1.27.', start=35)
    elif name == 'denied':
        s['policy'] = [send_card('denied', created=at(10, 44))]
        s['transcripts']['chat-butler'] = messages('butler', SEND_ASK, SEND_REPLY, 'I haven’t sent it. Tell me what to change.')
    elif name == 'expired':
        s['policy'] = [send_card('expired', created=at(10, 52))]
        s['transcripts']['chat-butler'] = messages('butler', SEND_ASK, SEND_REPLY, 'That timed out, so I didn’t send it. Want me to ask again?', after_at=(10, 53))
    elif name in ASKS:
        key, rows, target = ASKS[name]
        s[key] = rows()
        s['jobs'] = [{'id': 'job-1', 'chatId': 'chat-pa', 'botId': 'pa', 'status': 'waiting_approval', 'created': at(10, 43)}]
        if name in JOB_STATUS:
            s['jobs'] = [{'id': 'job-sheet', 'chatId': 'chat-pa', 'workerId': 'w1', 'status': JOB_STATUS[name], 'reason': '', 'created': at(10, 43), 'result': {'exitCode': 1}}]
        if target:
            s['attention'] = [('chat-pa', 'input', target, ago(2), None, 1)]
        s['transcripts']['chat-pa'] = messages('pa', 'Help me stay on top of the council tax.', 'I can do that. I need one thing from you first.')
    return s


def pa_shell(offer):
    card = shell_card(offer=copy.deepcopy(offer), created=at(10, 43))
    return {**card, 'chatId': 'chat-pa'}


ASKS = {
    'question-pending': ('questions', lambda: [question_card()], 'intent-q1'),
    'question-step': ('questions', lambda: [question_card(step=1, revision=1, answers=['alex@mail.example'])], 'intent-q1'),
    'question-settled': ('questions', lambda: [question_card('answered', step=2, revision=2, answers=['alex@mail.example', 'Friday'])], None),
    'question-expired': ('questions', lambda: [question_card('expired')], None),
    'setting-pending': ('settings', lambda: [setting_card()], 'setting-s1'),
    'schedule-pending': ('schedules', lambda: [schedule_card()], 'schedule-sp1'),
    'schedule-watch': ('schedules', lambda: [schedule_card(watch=True)], 'schedule-sp1'),
    'schedule-passed': ('schedules', lambda: [schedule_card(passed=True)], None),
    'change-pending': ('changes', lambda: [change_card()], 'schedule-change-sc1'),
    'change-waiting': ('changes', lambda: [change_card(can_decide=False)], 'schedule-change-sc1'),
    'change-stale': ('changes', lambda: [change_card('stale')], None),
    'skill-pending': ('skills', lambda: [skill_card()], 'skill-sk1'),
    'skill-update': ('skills', lambda: [skill_card(updates=True)], 'skill-sk1'),
    'skill-saved': ('skills', lambda: [skill_card('approved')], None),
    'skill-lapsed': ('skills', lambda: [skill_card('expired')], None),
    'knowledge-pending': ('policy', lambda: [review_card(KNOWLEDGE)], 'policy-p-review'),
    'rule-pending': ('policy', lambda: [review_card(RULE)], 'policy-p-review'),
    'preference-pending': ('policy', lambda: [review_card(PREFERENCE)], 'policy-p-review'),
    'preference-denied': ('policy', lambda: [review_card(PREFERENCE, 'denied')], None),
    'sheet-pending': ('policy', lambda: [review_card(SHEET)], 'policy-p-review'),
    'sheet-check': ('policy', lambda: [review_card(SHEET, 'applied')], None),
    'sheet-failed': ('policy', lambda: [review_card(SHEET, 'applied')], None),
    'plan-pending': ('policy', lambda: [review_card(TASK)], 'policy-p-review'),
    'plan-late': ('policy', lambda: [review_card(LATE)], 'policy-p-review'),
    'plan-unknown': ('policy', lambda: [review_card({**TASK, 'standing': True})], 'policy-p-review'),
    'plan-granted': ('policy', lambda: [settled(TASK, granted=True, capabilityIds=['cap-1'], live=True)], None),
    'goal-pending': ('policy', lambda: [review_card(GOAL)], 'policy-p-review'),
    'goal-working': ('policy', lambda: [live_goal()], None),
    'goal-limit': ('policy', lambda: [live_goal(state='limit')], None),
    'access-pending': ('policy', lambda: [review_card(ACCESS)], 'policy-p-review'),
    'budget-pending': ('policy', lambda: [review_card(BUDGET)], 'policy-p-review'),
    'fill-pending': ('policy', lambda: [review_card(FILL)], 'policy-p-review'),
    'narrow-pending': ('policy', lambda: [review_card(NARROW)], 'policy-p-review'),
    'reach-pending': ('policy', lambda: [review_card(REACH)], 'policy-p-review'),
    'reach-granted': ('policy', lambda: [settled(REACH, granted=True, capabilityIds=['cap-1'], grantedExpiresAt=at(10, 43) + 90 * 86_400_000)], None),
    'grant-read': ('policy', lambda: [pa_shell(READ_OFFER)], 'policy-p-shell'),
    'grant-public': ('policy', lambda: [pa_shell(PUBLIC_OFFER)], 'policy-p-shell'),
    'grant-send': ('policy', lambda: [pa_shell(SEND_OFFER)], 'policy-p-shell'),
    'grant-unknown': ('policy', lambda: [pa_shell(WILD_OFFER)], 'policy-p-shell'),
    'credential-pending': ('credentials', lambda: [credential_card()], 'credential-k1'),
    'credential-grant': ('credentials', lambda: [credential_card('grant')], 'credential-k1'),
    'credential-saved': ('credentials', lambda: [credential_card(status='saved')], None),
    'credential-unknown': ('credentials', lambda: [credential_card('passkey')], 'credential-k1'),
}
JOB_STATUS = {'sheet-check': 'needs_review', 'sheet-failed': 'failed'}


def without_secrets(body):
    if 'values' not in body:
        return body
    return {**body, 'values': {name: hashlib.sha256(value.encode()).hexdigest() for name, value in body['values'].items()}}


lock = threading.Lock()
state = scenario(args.scenario)
control = {'delay': 0.0, 'changed': False, 'stream_down': False, 'timezone': 'Europe/London', 'lose_reply': False, 'drop': False, 'expired': False, 'refuse': ''}
posts = []
revision = 1


def attention_items():
    items = []
    for chat, kind, target, when, crossing, event in state['attention']:
        item = {'chatId': chat, 'kind': kind, 'target': target, 'at': when, 'eventId': event}
        if crossing:
            item['crossing'] = crossing
        items.append(item)
    return items


def attention_body():
    chats = {}
    for chat, kind, *_ in state['attention']:
        row = chats.setdefault(chat, {'chatId': chat, 'botId': chat.replace('chat-', ''), 'unread': 0, 'replies': 0, 'failures': 0, 'pending': 0, 'actionable': 0})
        if kind == 'input':
            row['pending'] += 1
            row['actionable'] += 1
        if kind == 'result':
            row['replies'] = state['results']
    count = sum(1 for item in state['attention'] if item[1] == 'input')
    return {'context': 'cards-fixture', 'count': count, 'chats': list(chats.values()), 'received': [], 'unread': [], 'items': attention_items()}


def transcript_entries(chat):
    out = []
    for index, (role, text, stamp) in enumerate(state['transcripts'].get(chat, [])):
        out.append({'id': index + 1, 'kind': 'botroom.input' if role == 'user' else 'pi.assistant', 'journalEntryId': f'j{index}' if role != 'user' else None,
                    'model': [{'role': role, 'content': text, 'timestamp': stamp, 'messageTarget': {'entryId': str(index + 1), 'messageIndex': 0}}]})
    return out


ASK_PATHS = {('skill-drafts', 'approve'): 'skills', ('skill-drafts', 'reject'): 'skills', ('questions', 'answer'): 'questions', ('setting-cards', 'answer'): 'settings', ('setting-cards', 'cancel'): 'settings',
             ('schedule-proposals', 'decision'): 'schedules', ('schedule-changes', 'decision'): 'changes'}


def move_ask(card, change):
    card.update(change)
    if card['status'] != 'pending':
        state['attention'] = []


def decide_skill(action, card, data):
    if control['expired']:
        move_ask(card, {'status': 'expired'})
    elif control['changed']:
        move_ask(card, {'status': 'rejected'})
    if card['status'] != 'pending' or data.get('chatId') != card['chatId']:
        return None
    move_ask(card, {'status': 'approved' if action == 'approve' else 'rejected', 'decided': ago(0)})
    return card


def decide_ask(kind, action, card, data):
    if kind == 'skills':
        return decide_skill(action, card, data)
    if card['status'] != 'pending' or control['changed']:
        if control['changed'] and kind == 'questions':
            card['revision'] += 1
        elif control['changed']:
            move_ask(card, {'status': 'answered', 'timezone': 'Europe/Paris'} if kind == 'settings' else {'status': 'stale' if kind == 'changes' else 'denied', 'occurrences': []})
        return None
    if kind == 'questions':
        if data.get('fingerprint') != card['fingerprint'] or data.get('expectedRevision') != card['revision']:
            return None
        step, answers, status = card['step'], list(card['answers']), 'pending'
        if data.get('action') == 'answer':
            answers = answers[:step] + [data.get('answer', '').strip()] + answers[step + 1:]
            step += 1
            status = 'answered' if step == len(card['questions']) else 'pending'
        elif data.get('action') == 'back':
            step = max(0, step - 1)
        else:
            status = 'cancelled'
        move_ask(card, {'step': step, 'answers': answers, 'status': status, 'revision': card['revision'] + 1,
                        'question': card['questions'][step] if step < len(card['questions']) else None})
        return card
    if kind == 'settings':
        if action == 'cancel':
            move_ask(card, {'status': 'cancelled'})
            return {'cancelled': True}
        control['timezone'] = data['timezone']
        move_ask(card, {'status': 'answered', 'timezone': data['timezone'], 'proposalId': 'sp9'})
        return {**card, 'currentTimezone': data['timezone']}
    approved = bool(data.get('approved'))
    if kind == 'schedules':
        move_ask(card, {'status': 'approved' if approved else 'denied', 'occurrences': []})
        return {'schedule': None, 'approved': approved}
    move_ask(card, {'status': 'applied' if approved else 'denied'})
    return card


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *unused):
        pass

    def answer(self, data, status=200):
        body = json.dumps({'data': data, 'meta': {'requestId': 'cards-fixture', 'contractVersion': '1', 'epoch': 'cards-fixture', 'cursor': str(revision)}}).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def refuse(self, status, code, message='No.'):
        body = json.dumps({'error': {'code': code, 'message': message, 'retryable': False, 'requestId': 'cards-fixture'}}).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        url = urlparse(self.path)
        query = parse_qs(url.query)
        with lock:
            if url.path == '/api/v1/capabilities':
                return self.answer({'contractVersion': '1', 'operations': ['state.read'], 'limits': {'messageCharacters': 32000, 'attachmentCount': 4}})
            if url.path == '/api/v1/state':
                chats = copy.deepcopy(CHATS)
                return self.answer({'bots': BOTS, 'chats': chats, 'settings': {'timezone': control['timezone']}, 'attention': {'count': attention_body()['count']}})
            if url.path == '/api/v1/workspace':
                return self.answer({'bots': BOTS, 'chats': CHATS, 'groups': [], 'viewer': {'owner': True}, 'workers': [{'id': 'w1', 'name': 'Workbox'}],
                                    'policyCards': state['policy'], 'credentialRequests': state['credentials'], 'approvals': [], 'intentQuestions': state['questions'],
                                    'settingCards': [{**card, 'currentTimezone': control['timezone']} for card in state['settings']],
                                    'skillProposals': state['skills'], 'scheduleProposals': state['schedules'], 'scheduleChanges': state['changes'], 'schedules': [], 'settings': {'timezone': control['timezone']}, 'attention': attention_body(), 'jobs': state['jobs']})
            if url.path == '/api/v1/trust':
                return self.answer({'capabilities': []})
            if url.path.endswith('/transcript'):
                chat = url.path.split('/')[-2]
                entries = transcript_entries(chat)
                return self.answer({'entries': entries, 'receipts': [], 'docs': {}, 'window': {'start': 0, 'total': len(entries), 'firstId': 1 if entries else None,
                                    'lastId': len(entries) if entries else None, 'hasEarlier': False, 'hasLater': False}})
            if url.path == '/api/v1/attention':
                return self.answer(attention_body())
            if url.path == '/api/v1/events':
                if control['stream_down']:
                    return self.refuse(503, 'unavailable')
            else:
                return self.refuse(404, 'not_found')
        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.end_headers()
        seen = revision
        try:
            while not control['stream_down']:
                if seen != revision:
                    seen = revision
                    for kind, chat in (('attention.changed', 'chat-butler'), ('chat.updated', 'chat-butler'), ('chat.updated', 'chat-pa')):
                        event = {'type': kind, 'epoch': 'cards-fixture', 'cursor': str(seen), 'resources': {'chatId': chat}}
                        self.wfile.write(f'id: cards-fixture:{seen}\ndata: {json.dumps(event)}\n\n'.encode())
                else:
                    self.wfile.write(b': cards fixture\n\n')
                self.wfile.flush()
                time.sleep(0.2)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        global revision
        try:
            data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))) or b'{}')
        except ValueError:
            return self.refuse(400, 'invalid_input')
        if self.path == '/__stream':
            with lock:
                control['stream_down'] = bool(data.get('down', False))
            return self.answer({'ok': True})
        if self.path == '/__scenario':
            with lock:
                state.clear()
                state.update(scenario(data.get('name', '')))
                control.update({'delay': float(data.get('delay', 0)), 'changed': bool(data.get('changed', False)), 'stream_down': False,
                                'timezone': 'Europe/London', 'lose_reply': bool(data.get('loseReply', False)), 'expired': bool(data.get('expired', False)),
                                'drop': bool(data.get('drop', False)), 'refuse': str(data.get('refuse', ''))})
                posts.clear()
                if args.audit:
                    open(args.audit, 'w').write('[]')
                revision += 1
            return self.answer({'ok': True})
        if data.get('values') and not self.path.startswith('/api/v1/credential-requests/'):
            return self.refuse(400, 'invalid_input', 'A secret went to the wrong place.')
        with lock:
            posts.append({'path': self.path, 'body': without_secrets(data)})
            if self.path == '/api/v1/settings/timezone':
                before, control['timezone'] = control['timezone'], data['timezone']
                if control['lose_reply']:
                    return self.refuse(503, 'unavailable')
                return self.answer({'timezone': data['timezone'], 'setting': 'timezone', 'before': before, 'after': data['timezone'], 'revision': 1, 'auditId': 1})
            if args.audit:
                open(args.audit, 'w').write(json.dumps(posts, indent=2))
            if control['drop'] and self.path.startswith(('/api/v1/policy-cards/', '/api/v1/credential-requests/')):
                control['drop'] = False
                return self.refuse(503, 'unavailable')
            if control['refuse'] and self.path.startswith(('/api/v1/policy-cards/', '/api/v1/credential-requests/')):
                words, control['refuse'] = control['refuse'], ''
                return self.refuse(400, 'invalid_input', words)
        if self.path.startswith('/api/v1/credential-requests/'):
            time.sleep(control['delay'])
            with lock:
                card = next((c for c in state['credentials'] if c['id'] == self.path.split('/')[-2]), None)
                revision += 1
                if not card or card['status'] != 'pending' or data.get('fingerprint') != card['fingerprint'] or data.get('chatId') != card['chatId'] or control['changed']:
                    if card and control['changed']:
                        card['fingerprint'] += '-b'
                    return self.refuse(400, 'invalid_input', 'This credential request is stale, expired, stopped or already answered.')
                move_ask(card, {'status': 'cancelled' if data.get('action') == 'cancel' else 'saved'})
                if control['lose_reply']:
                    return self.refuse(503, 'unavailable')
                return self.answer({k: card[k] for k in ('id', 'status', 'name')})
        if self.path.startswith('/api/v1/goals/'):
            with lock:
                goal = state['policy'][0]['payload']['goal']
                goal.update({'state': 'ended', 'endReason': 'stopped'} if data.get('action') == 'stop' else {'state': 'working', 'spendLimitMicros': goal['spendLimitMicros'] + 5_000_000})
                revision += 1
                if control['lose_reply']:
                    return self.refuse(503, 'unavailable')
                return self.answer({k: goal[k] for k in ('workItemId', 'state', 'spentMicros', 'spendLimitMicros', 'endsAt')})
        if self.path.startswith('/api/v1/policy-cards/') and self.path.endswith(('/decision', '/narrow')):
            card_id = self.path.split('/')[-2]
            time.sleep(control['delay'])
            with lock:
                card = next((c for c in state['policy'] if c['id'] == card_id), None)
                if not card:
                    return self.refuse(404, 'not_found')
                if control['expired']:
                    card['status'] = 'expired'
                    state['attention'] = []
                    revision += 1
                    return self.refuse(400, 'invalid_input', 'Review is stale, settled, expired or cancelled.')
                if control['changed'] or data.get('fingerprint') != card['fingerprint'] or card['status'] != 'pending':
                    if control['changed']:
                        card['fingerprint'] = card['fingerprint'] + '-b'
                        card['revision'] += 1
                    return self.refuse(400, 'invalid_input', 'Review is stale, settled, expired or cancelled.')
                narrowing = self.path.endswith('/narrow')
                if narrowing != (card['payload']['kind'] == 'narrowing') or (narrowing and not (data.get('workspaceId') and data.get('path'))):
                    return self.refuse(400, 'invalid_input', 'This question needs its exact typed answer, not an approval decision.')
                if data.get('grant') and data.get('expiry') not in (card['payload'].get('capabilityOffer') or {}).get('expiries', []):
                    return self.refuse(400, 'invalid_input', 'Choose an expiry this grant allows.')
                if card['payload'].get('grantOnly') and data.get('decision') == 'allow' and not data.get('grant'):
                    return self.refuse(400, 'invalid_input', 'This computer can reach a site only through a grant.')
                card['status'] = 'applied' if narrowing else 'approved' if data.get('decision') == 'allow' else 'denied'
                allowed = card['status'] == 'approved'
                if allowed and data.get('grant'):
                    days = {'30d': 30, '90d': 90}.get(data['expiry'])
                    card['payload'].update({'granted': True, 'capabilityIds': ['cap-1'], 'grantedExpiresAt': card['created'] + days * 86_400_000 if days else None})
                if allowed and card['payload']['kind'] == 'task':
                    card['payload'].update({'granted': True, 'capabilityIds': ['cap-1'], 'live': True, 'grantedExpiresAt': card['created'] + 30 * 86_400_000})
                    if 'goal' in card['payload']:
                        card['payload']['goal'].update({**data['goal'], 'state': 'working', 'spentMicros': 0, 'endsAt': ago(-60 * 24 * data['goal']['endsInDays']), 'endReason': None})
                state['attention'] = [item for item in state['attention'] if item[2] != f'policy-{card_id}']
                revision += 1
                if control['lose_reply']:
                    return self.refuse(503, 'unavailable')
                return self.answer({**{k: card[k] for k in ('id', 'chatId', 'fingerprint', 'revision', 'status', 'created', 'deadline')}, 'requestKey': 'k', 'payload': card['payload']})
        parts = self.path.split('/')
        kind = ASK_PATHS.get((parts[-3], parts[-1])) if len(parts) > 3 else None
        if kind:
            time.sleep(control['delay'])
            with lock:
                card = next((c for c in state[kind] if c['id'] == parts[-2]), None)
                receipt = decide_ask(kind, parts[-1], card, data) if card else None
                revision += 1
                if receipt is None:
                    return self.refuse(400, 'invalid_input', 'This card was already answered or changed.')
                if control['lose_reply']:
                    return self.refuse(503, 'unavailable')
                return self.answer(receipt)
        if self.path.startswith('/api/v1/trust/capabilities/') and self.path.endswith('/revoke'):
            with lock:
                for card in state['policy']:
                    if card['payload'].get('live'):
                        card['payload']['live'] = False
                revision += 1
                if control['lose_reply']:
                    return self.refuse(503, 'unavailable')
            return self.answer({'capabilities': []})
        if self.path.endswith('/messages'):
            return self.answer({'operationId': data.get('operationId', '00000000-0000-4000-8000-000000000000'), 'operation': 'chat.submit', 'execution': 'queued', 'native': {}}, 202)
        if self.path == '/api/v1/attention/receipts':
            return self.answer({'saved': True})
        if self.path == '/api/v1/attention/read-through':
            with lock:
                state['attention'] = [item for item in state['attention'] if item[1] != 'result']
            return self.answer({'saved': True, 'marked': 1})
        if self.path.endswith('/message-interactions/read'):
            return self.answer({'messages': [{'target': target, 'revision': 0, 'reactions': []} for target in data.get('targets', [])]})
        return self.refuse(403, 'forbidden')


print(f'Synthetic answer-cards fixture on 127.0.0.1:{args.port} ({args.scenario}).', flush=True)
ThreadingHTTPServer(('127.0.0.1', args.port), Handler).serve_forever()
