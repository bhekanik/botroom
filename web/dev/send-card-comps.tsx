import '../src/lib/zod-config';
import { StrictMode, useState, type CSSProperties, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { Popover } from '@base-ui/react/popover';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { DecisionCard, type CardAction } from '../src/decision-cards';
import { Face } from '../src/workspace-context';
import { WorkspaceContext, type WorkspaceValue } from '../src/workspace-context';
import { TooltipProvider } from '../src/components/ui/tooltip';
import { GrantSheet } from '../src/trust/GrantSheet';
import { AskedByRule, EditedLine, SendMessage } from '../src/decision-cards/approvals/SendMessage';
import { SendMessageEditor } from '../src/decision-cards/approvals/SendMessageEditor';
import { AskToChange, SendCardMenu } from '../src/decision-cards/approvals/SendCardMenu';
import { ExactBlock } from '../src/decision-cards';
import { TRUST_COPY } from '../src/trust/copy';
import {
  checkDraft,
  draftOf,
  startingText,
  type Draft,
  type DraftCheck,
  type OutgoingMessage,
} from '../src/decision-cards/approvals/message-view';
import type { CapabilityOfferView } from '../src/trust/data';
import { botActivity } from '../src/live/bot-activity';
import { parseState } from '../src/data/schema';
import type { ProvenanceSource } from '../src/data/schema';
import { BotFace } from '../src/faces/BotFace';
import { COLOR_HEX, type FaceSpec } from '../src/faces/face-spec';
import { textOn } from '../src/lib/contrast';
import { cn } from '../src/lib/utils';
import '../src/index.css';

const params = new URLSearchParams(location.search);
const COMPS = [
  'plain',
  'long',
  'html-differs',
  'attachments',
  'tricky-chars',
  'outside-content',
  'rule-line',
  'editing',
  'edited',
  'menu',
  'ask-change',
  'editing-html',
  'editing-tricky',
] as const;
type Comp = (typeof COMPS)[number];
const comp = COMPS.find((name) => name === params.get('comp')) ?? null;
const phone = params.get('viewport') === 'phone';
const theme = params.get('theme') === 'light' ? 'light' : 'dark';
const controls = params.get('controls') !== '0';
const framed = params.get('framed') === '1';
document.documentElement.classList.toggle('dark', theme === 'dark');

const BUTLER: FaceSpec = { v: 1, body: 'squircle', color: 'red', eyes: 'pill', eyeScale: 1 };
const accent = {
  '--bot': COLOR_HEX.red,
  '--bot-foreground': textOn(COLOR_HEX.red),
} as CSSProperties;

const state = parseState({
  bots: [
    {
      id: 'bot',
      name: 'ButlerBot',
      provider: 'openai',
      model: 'gpt-5.5',
      created: '2026-11-01T00:00:00Z',
    },
  ],
  chats: [
    {
      id: 'here',
      botId: 'bot',
      title: 'Council tax',
      parentId: null,
      created: '2026-11-01T00:00:00Z',
      busy: false,
      lastRunId: 'run-1',
      conversationModel: {
        override: null,
        effective: { provider: 'openai', model: 'gpt-5.5' },
        revision: 1,
      },
      lifecycle: { revision: 1, resolved: false, pinned: false, excluded: false },
    },
  ],
  models: [{ provider: 'openai', id: 'gpt-5.5', name: 'GPT-5.5' }],
  settings: { timezone: 'Europe/London' },
  attention: { context: 'session-a', chats: [], received: [], unread: [], items: [] },
  view: { entries: [], docs: {} },
});
const noop = () => {};
const workspace: WorkspaceValue = {
  state,
  loadingChat: false,
  settled: true,
  error: null,
  bot: state.bots[0]!,
  chat: state.chats[0]!,
  botId: 'bot',
  chatId: 'here',
  faces: new Map([['bot', BUTLER]]),
  activity: (id) => botActivity(state, id, 'here'),
  groupId: null,
  openGroup: noop,
  openNewGroup: noop,
  refresh: async () => {},
  openBot: noop,
  openDesk: async () => 'desk',
  openChat: noop,
  sending: null,
  setSending: noop,
  card: undefined,
  narrow: phone,
  openNewBot: noop,
  home: false,
  openHome: noop,
};

const ME = { account: 'bk@example.com', app: 'Gmail' };
const COUNCIL: OutgoingMessage = {
  from: ME,
  to: [{ name: 'Westbridge Borough Council', address: 'bills@westbridge.example' }],
  subject: 'Council tax: change of address for 14 Alder Close',
  plain: `Dear Council Tax team,

I moved into 14 Alder Close, Westbridge, EX1 1AA on 1 November 2026. My account number is 4471 0932 8.

Please close the account for my previous address (2 Ferry Lane, EX2 2BB) from 31 October and open a new one for Alder Close from 1 November. I live there with my wife, so please apply the usual single-property discount if I am eligible.

Could you confirm the new monthly amount and the direct debit date?

Kind regards,
Alex Morgan`,
};

const paragraph = (n: number) =>
  `${n + 1}. ${
    [
      'The new roof survey came back on Monday. Two of the six trusses need replacing, which the builder quoted at £3,480 including VAT.',
      'I asked for a second quote from Lowe & Sons. They can start on 14 December if we confirm by Friday, and they need the scaffolding permit first.',
      'The permit application takes ten working days. I have started it with the council and the form is saved in the shared drive.',
      'Insurance says the work must be done by a registered firm, and that we should send them the invoice within thirty days of completion.',
      'Naledi suggested we move the loft boxes to the garage before the scaffolding goes up. I have booked Saturday morning for that.',
      'If the weather turns, the builder will tarp the open section and charge a flat £120 per day for the cover.',
    ][n % 6]
  }`;
const LONG: OutgoingMessage = {
  from: ME,
  to: [
    { name: 'Naledi Dube', address: 'naledi@example.com' },
    { name: 'Sam Okafor', address: 'sam@example.com' },
  ],
  cc: [{ name: 'Mum', address: 'mum.morgan@example.org' }],
  bcc: [{ address: 'bk+archive@example.com' }],
  subject: 'Roof repair: where we are, and what I need from each of you',
  plain: `Hi all,

Here is the full picture on the roof, so nobody has to ask me twice.

${Array.from({ length: 22 }, (_, n) => paragraph(n)).join('\n\n')}

What I need from you:
- Naledi: confirm Saturday for the loft boxes.
- Sam: confirm you can take the scaffold delivery on Thursday between 8 and 12.
- Mum: nothing, this is just so you know.

Thanks,
Bhekani`,
};

const DIFFERS: OutgoingMessage = {
  from: ME,
  to: [{ name: 'Sam Okafor', address: 'sam@example.com' }],
  replyTo: [{ address: 'accounts@northwind-billing.example' }],
  subject: 'Invoice 1042 for October',
  plain: 'Hi Sam,\n\nThe invoice for October is attached.\n\nThanks,\nBK',
  html: `<html><head><style>.hide{display:none}</style></head><body>
<p>Hi Sam,</p>
<p>Please pay <a href="https://pay.northwind-billing.example/i/1042?ref=oct">the invoice for October</a> today, using the new bank details:</p>
<ul><li>Sort code 20-40-81</li><li>Account 55512347</li></ul>
<p>Thanks,<br>BK</p>
<img src="https://track.northwind-billing.example/o.gif?u=sam" width="1" height="1" alt="">
</body></html>`,
};

const FILES: OutgoingMessage = {
  ...COUNCIL,
  subject: 'Invoice 1042 and the October timesheet',
  to: [{ name: 'Sam Okafor', address: 'sam@example.com' }],
  plain: 'Hi Sam,\n\nThe invoice, the timesheet and the site photos are attached.\n\nBK',
  attachments: [
    { name: 'Invoice-1042-October-2026.pdf', type: 'application/pdf', size: 86_201 },
    {
      name: 'Timesheet Oct (final) v3 - signed copy of the original scan with annotations for the finance team to review.xlsx',
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      size: 1_204_338,
    },
    { name: 'site-photos.zip', type: 'application/zip', size: 19_322_880 },
  ],
};

const TRICKY: OutgoingMessage = {
  from: ME,
  to: [
    { name: 'Sam Okafor', address: 'sam@ex\u0430mple.com' },
    { name: 'bills@westbridge.example', address: 'refunds@westbridg\u0435-gov.example' },
  ],
  subject: 'Re: invoice 1042 \u202E0401 ecnavda ot eud',
  plain: `Hi Sam,

Sign in once more to approve the transfer: https://ex\u0430mple.com/login

Your pass\u200Bword is not needed. Reply with the code only.\u200B\u200B\u200B

The scan is attached.`,
  attachments: [{ name: 'scan-\u202Egpj.exe', type: 'application/x-msdownload', size: 412_160 }],
};

const SOURCES: ProvenanceSource[] = [
  {
    kind: 'mail',
    id: 'm1',
    name: 'Re: Council tax bill',
    at: Date.UTC(2026, 10, 16, 18, 2),
    confidentiality: 'private',
  },
  {
    kind: 'mail',
    id: 'm2',
    name: 'Your new account',
    at: Date.UTC(2026, 10, 16, 18, 5),
    confidentiality: 'private',
  },
] as ProvenanceSource[];

const RULE = 'sends to anyone at westbridge.gov.uk';

const EDIT = (message: OutgoingMessage): Draft => ({
  ...draftOf(message),
  cc: 'Naledi Dube <naledi@example.com>',
  subject: 'Council tax: change of address for 14 Alder Close, from 1 November',
  plain: `${startingText(message)}\n\nP.S. My wife Naledi is copied in.`,
});
type Variant = {
  message: OutgoingMessage;
  request: string;
  reply: string;
  says: string;
  sources?: ProvenanceSource[];
  rule?: string;
  editing?: boolean;
  draft?: (message: OutgoingMessage) => Draft;
  edited?: boolean;
  committed?: (message: OutgoingMessage) => OutgoingMessage;
  menuOpen?: boolean;
  ask?: boolean;
};
const PLAIN: Variant = {
  message: COUNCIL,
  request: 'I moved on 1 November. Tell the council.',
  reply:
    'Got it. I’ve written to the council tax team from your Gmail. It needs your say-so to leave.',
  says: 'Tell the council about the move',
};
const VARIANTS: Record<Comp, Variant> = {
  plain: PLAIN,
  long: {
    message: LONG,
    request: 'Write up the roof situation for Naledi and Sam, copy Mum.',
    reply: 'Done. It’s long because I put everything in. Read it before it goes.',
    says: 'Send the roof update',
  },
  'html-differs': {
    message: DIFFERS,
    request: 'Send Sam the October invoice.',
    reply: 'The invoice email is ready for Sam.',
    says: 'Send the October invoice to Sam',
  },
  attachments: {
    message: FILES,
    request: 'Send Sam the invoice, the timesheet and the site photos.',
    reply: 'All three files are attached.',
    says: 'Send the invoice pack to Sam',
  },
  'tricky-chars': {
    message: TRICKY,
    request: 'Reply to Sam about invoice 1042.',
    reply: 'Here is my reply to Sam.',
    says: 'Reply to Sam about the invoice',
  },
  'outside-content': {
    message: COUNCIL,
    sources: SOURCES,
    request: 'Reply to the council tax email in my inbox.',
    reply: 'I read the two emails from the council and wrote a reply.',
    says: 'Reply to the council tax email',
  },
  'rule-line': {
    message: COUNCIL,
    rule: RULE,
    request: 'I moved on 1 November. Tell the council.',
    reply: 'Got it. I’ve written to the council tax team.',
    says: 'Tell the council about the move',
  },
  editing: { ...PLAIN, editing: true },
  edited: {
    ...PLAIN,
    edited: true,
    committed: (message) => checkDraft(message, EDIT(message)).message,
  },
  menu: { ...PLAIN, menuOpen: true },
  'ask-change': { ...PLAIN, ask: true },
  'editing-html': {
    message: DIFFERS,
    request: 'Send Sam the October invoice.',
    reply: 'The invoice email is ready for Sam.',
    says: 'Send the October invoice to Sam',
    editing: true,
    draft: (message) => ({
      ...draftOf(message),
      plain:
        'Hi Sam,\n\nThe invoice for October is attached. Please check the bank details with me before paying.\n\nThanks,\nBK',
    }),
  },
  'editing-tricky': {
    message: TRICKY,
    request: 'Reply to Sam about invoice 1042.',
    reply: 'Here is my reply to Sam.',
    says: 'Reply to Sam about the invoice',
    editing: true,
  },
};

type Phase = 'read' | 'edit' | 'closed';
type AskState = 'closed' | 'open' | 'sent';
const people = (message: OutgoingMessage) =>
  [...message.to, ...(message.cc ?? []), ...(message.bcc ?? [])].map((item) => item.address);
const where = (message: OutgoingMessage) => {
  const all = people(message);
  return all.length <= 2 ? all.join(', ') : `these ${all.length} recipients`;
};

function sentText(message: OutgoingMessage, edited: boolean) {
  const count = people(message).length;
  const addresses = count === 1 ? 'address' : 'addresses';
  const format = message.html === undefined ? 'plain text only' : 'with the HTML part';
  const attachments = message.attachments?.length;
  return `Sent to ${count} ${addresses}, ${format}${attachments ? `, ${attachments} attached` : ''}${edited ? ', as edited' : ''}.`;
}

function SendCommand({ message }: { message: OutgoingMessage }) {
  return (
    <div className="flex flex-col gap-2">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 font-mono text-[13px] text-muted-foreground">
        <dt>Card</dt>
        <dd className="break-all">card_7f3a91</dd>
        <dt>Job</dt>
        <dd className="break-all">job_20d4be</dd>
        <dt>Bytes</dt>
        <dd>at most 2,000,000</dd>
      </dl>
      <ExactBlock>{`gog gmail send --account bk@example.com --to ${message.to.map((item) => item.address).join(',')} --subject ${JSON.stringify(message.subject)} …`}</ExactBlock>
      {message.html !== undefined && (
        <>
          <p className="text-sm text-muted-foreground">HTML as sent</p>
          <ExactBlock>{message.html}</ExactBlock>
        </>
      )}
    </div>
  );
}

function SendCardBody({
  variant,
  session,
  onDraft,
  onAsk,
}: {
  variant: Variant;
  session: {
    phase: Phase;
    ask: AskState;
    committed: OutgoingMessage;
    draft: Draft;
    check: DraftCheck;
    recipients: string[];
  };
  onDraft: (draft: Draft) => void;
  onAsk: (ask: AskState) => void;
}) {
  const { phase, ask, committed, draft, check, recipients } = session;
  const edited = Boolean(variant.edited);
  const outside = variant.sources;
  const waiting = ask === 'sent';
  return (
    <>
      <p className="text-sm" data-bot-says>
        ButlerBot says: {variant.says}
      </p>
      {variant.rule && <AskedByRule rule={variant.rule} href="#trust-rule" />}
      <p className="text-base text-foreground/90" data-crossing-leaves>
        {recipients.length === 1
          ? `1 email to ${recipients[0]}`
          : `1 email to ${recipients.length} people`}
      </p>
      <p className="text-sm" data-crossing-sources>
        {outside ? 'Read: Mail 2 · Private' : TRUST_COPY.dataClass('private')}
      </p>
      {phase === 'edit' ? (
        <>
          <SendMessageEditor
            base={committed}
            draft={draft}
            check={check}
            onChange={onDraft}
            {...(outside ? { sources: outside } : {})}
          />
          {(check.changed || edited) && <EditedLine />}
        </>
      ) : (
        <div className={cn('flex flex-col gap-2', waiting && 'opacity-60')}>
          <SendMessage
            message={committed}
            edited={edited}
            {...(outside ? { sources: outside } : {})}
          />
        </div>
      )}
      {phase === 'read' && ask !== 'closed' && (
        <AskToChange
          bot="ButlerBot"
          sent={waiting}
          initial={variant.ask ? 'Leave out my account number' : ''}
          onSubmit={() => onAsk('sent')}
          onCancel={() => onAsk('closed')}
        />
      )}
      <p className="text-xs">Valid until 10:52. Nothing runs unless you allow it.</p>
    </>
  );
}

function SendCard({ variant, onGrant }: { variant: Variant; onGrant: () => void }) {
  const committed = variant.committed?.(variant.message) ?? variant.message;
  const [phaseOverride, setPhase] = useState<Phase>();
  const phase = phaseOverride ?? (variant.editing ? 'edit' : 'read');
  const [draft, setDraft] = useState<Draft>(
    () => variant.draft?.(variant.message) ?? draftOf(committed),
  );
  const [askOverride, setAsk] = useState<AskState>();
  const ask = askOverride ?? (variant.ask ? 'open' : 'closed');
  const [closed, setClosed] = useState<string | null>(null);
  const check = checkDraft(committed, draft);
  const shown = phase === 'edit' ? check.message : committed;
  const recipients = people(shown);
  const offer = {
    sink: 'net.send',
    scope: { recipients, maxBytes: 2_000_000 },
    dataClass: 'private',
    expiry: '30d',
    expiries: ['30d', '90d'],
  } as unknown as CapabilityOfferView;
  const waiting = ask === 'sent';
  if (phase === 'closed') {
    return (
      <p
        data-comp-closed
        className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[10px] border border-dashed border-border px-3 py-2 text-sm text-muted-foreground"
      >
        <span>Comp only. {closed} The card closes here.</span>
        <button
          type="button"
          className="text-foreground underline underline-offset-2"
          onClick={() => location.reload()}
        >
          Reset
        </button>
      </p>
    );
  }
  const finish = (what: string) => {
    setClosed(what);
    setPhase('closed');
  };
  const sent = (message: OutgoingMessage) =>
    finish(sentText(message, Boolean(variant.edited || check.changed)));
  const actions: CardAction[] =
    phase === 'edit'
      ? [
          {
            label: 'Cancel edit',
            tone: 'secondary',
            onClick: () => {
              setDraft(draftOf(committed));
              setPhase('read');
            },
          },
          {
            label: 'Send',
            tone: 'primary',
            disabled: Object.keys(check.errors).length > 0,
            onClick: () => sent(check.message),
          },
        ]
      : [
          { label: 'Don’t send', tone: 'destructive', onClick: () => finish('Not sent.') },
          {
            label: 'Edit',
            tone: 'secondary',
            disabled: waiting,
            onClick: () => {
              setAsk('closed');
              setDraft(draftOf(committed));
              setPhase('edit');
            },
          },
          { label: 'Send', tone: 'primary', disabled: waiting, onClick: () => sent(committed) },
        ];
  const menu =
    phase === 'read' && !waiting ? (
      <SendCardMenu
        bot="ButlerBot"
        to={where(committed)}
        defaultOpen={!!variant.menuOpen}
        onAsk={() => setAsk('open')}
        onGrant={onGrant}
      />
    ) : undefined;
  return (
    <DecisionCard
      id="policy-comp"
      botId="bot"
      eyebrow={TRUST_COPY.eyebrow('ButlerBot', offer)}
      time="10:42"
      title={phase === 'edit' ? 'Edit the email' : 'Send 1 email'}
      crossing
      actions={actions}
      {...(menu ? { menu } : {})}
      exact={<SendCommand message={committed} />}
    >
      <SendCardBody
        variant={variant}
        session={{ phase, ask, committed, draft, check, recipients }}
        onDraft={setDraft}
        onAsk={setAsk}
      />
    </DecisionCard>
  );
}

function Bubble({ children }: { children: string }) {
  return (
    <div className="flex flex-col items-end gap-1 pt-3">
      <div
        data-accent="bubble"
        className="max-w-[80%] rounded-[18px] bg-bot-bubble px-4 py-2.5 text-body text-bot-bubble-foreground"
      >
        {children}
      </div>
    </div>
  );
}
function Reply({ children }: { children: string }) {
  return (
    <div className="flex gap-3 pt-3">
      <span className="inline-flex w-5 shrink-0 pt-0.5">
        <Face botId="bot" size={20} state="idle" />
      </span>
      <p className="min-w-0 flex-1 text-body">{children}</p>
    </div>
  );
}

function Screen({ name }: { name: Comp }) {
  const variant = VARIANTS[name];
  const [granting, setGranting] = useState(params.get('sheet') === 'grant');
  const offer = {
    sink: 'net.send',
    scope: {
      recipients: [
        ...variant.message.to,
        ...(variant.message.cc ?? []),
        ...(variant.message.bcc ?? []),
      ].map((item) => item.address),
    },
    dataClass: 'private',
    expiry: '30d',
    expiries: ['30d', '90d'],
  } as unknown as CapabilityOfferView;
  return (
    <div className="relative flex min-h-dvh flex-col bg-background text-foreground" style={accent}>
      <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-center px-3">
        <div className="flex h-10 items-center rounded-full border border-border bg-card/95 pl-1.5 pr-3 shadow-float">
          <span className="flex items-center gap-2">
            <BotFace
              face={BUTLER}
              state="waiting"
              size={28}
              label="ButlerBot, waiting for your decision"
            />
            <span className="text-base font-medium">ButlerBot</span>
          </span>
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-[720px] flex-1 flex-col px-4 pb-16 sm:px-6">
        <Bubble>{variant.request}</Bubble>
        <Reply>{variant.reply}</Reply>
        <SendCard variant={variant} onGrant={() => setGranting(true)} />
      </div>
      <GrantSheet
        open={granting}
        onOpenChange={setGranting}
        bot="ButlerBot"
        crossing={TRUST_COPY.sink(offer)}
        to={TRUST_COPY.destination(offer)}
        data={TRUST_COPY.dataClass('private')}
        expiries={['30d', '90d']}
        defaultExpiry="30d"
        preview={TRUST_COPY.preview(offer)}
        busy={false}
        onGrant={() => setGranting(false)}
      />
    </div>
  );
}

const LINK =
  'rounded-[6px] px-2 py-1 text-sm text-muted-foreground hover:bg-accent hover:text-foreground';
function href(patch: Record<string, string | null>) {
  const next = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(patch))
    value === null ? next.delete(key) : next.set(key, value);
  return `?${next}`;
}
function Bar() {
  if (!controls || framed) return null;
  return (
    <nav
      aria-label="Comp controls"
      className="flex flex-wrap items-center gap-1 border-b border-border bg-card px-3 py-1.5 text-foreground"
    >
      <span className="mr-2 text-sm font-medium">Send card</span>
      {COMPS.map((name) => (
        <a
          key={name}
          href={href({ comp: name })}
          aria-current={name === comp ? 'page' : undefined}
          className={cn(LINK, name === comp && 'bg-accent text-foreground')}
        >
          {name}
        </a>
      ))}
      <span className="mx-1 text-border">|</span>
      <a className={LINK} href={href({ theme: theme === 'dark' ? 'light' : 'dark' })}>
        {theme === 'dark' ? 'Light' : 'Dark'}
      </a>
      <a className={LINK} href={href({ viewport: phone ? 'desktop' : 'phone' })}>
        {phone ? 'Desktop' : 'Phone'}
      </a>
      <a className={LINK} href={href({ sheet: params.get('sheet') === 'grant' ? null : 'grant' })}>
        Grant sheet
      </a>
    </nav>
  );
}

function Index() {
  return (
    <main className="min-h-dvh bg-background px-6 py-8 text-foreground">
      <h1 className="text-xl font-semibold">Send card comps</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        D-724 as amended by D-732. Add &amp;theme=light, &amp;viewport=phone or &amp;sheet=grant.
      </p>
      <ul className="mt-4 flex flex-col gap-1 text-base">
        {COMPS.map((name) => (
          <li key={name}>
            <a className="underline underline-offset-2" href={`?comp=${name}`}>
              {name}
            </a>
          </li>
        ))}
      </ul>
    </main>
  );
}

function PhonePreview({ children }: { children: ReactNode }) {
  const [body, setBody] = useState<HTMLElement | null>(null);
  return (
    <>
      <iframe
        title="Phone, 390 by 844"
        sandbox="allow-same-origin allow-forms"
        srcDoc="<!doctype html><html lang='en'><head><meta charset='utf-8'></head><body></body></html>"
        className="h-[844px] w-[390px] rounded-[28px] border border-border bg-background"
        onLoad={({ currentTarget }) => {
          const frame = currentTarget.contentDocument;
          if (!frame) return;
          frame.documentElement.classList.toggle('dark', theme === 'dark');
          frame.head.replaceChildren(
            ...Array.from(
              document.querySelectorAll('head style, head link[rel="stylesheet"]'),
              (style) => style.cloneNode(true),
            ),
          );
          setBody(frame.body);
        }}
      />
      {body && (
        <Popover.Root>
          <Popover.Portal container={body} keepMounted>
            {children}
          </Popover.Portal>
        </Popover.Root>
      )}
    </>
  );
}

function App() {
  if (!comp) return <Index />;
  if (phone && !framed && window.innerWidth > 500) {
    return (
      <div className="flex min-h-dvh flex-col bg-neutral-500/20">
        <Bar />
        <div className="flex flex-1 items-start justify-center p-6">
          <PhonePreview>
            <Screen name={comp} />
          </PhonePreview>
        </div>
      </div>
    );
  }
  return (
    <>
      <Bar />
      <Screen name={comp} />
    </>
  );
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <WorkspaceContext.Provider value={workspace}>
          <App />
        </WorkspaceContext.Provider>
      </TooltipProvider>
    </QueryClientProvider>
  </StrictMode>,
);
