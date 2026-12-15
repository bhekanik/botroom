import '../src/lib/zod-config';
import '../src/index.css';
import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WorkspaceContext, type WorkspaceValue } from '../src/workspace-context';
import { DecisionCard } from '../src/decision-cards';
import { Button } from '../src/components/ui/button';
import { TooltipProvider } from '../src/components/ui/tooltip';
import { botActivity } from '../src/live/bot-activity';
import { parseState } from '../src/data/schema';
import { Group, Row } from '../src/forms';
import { Section } from '../src/panel/rows';

const dark = new URLSearchParams(location.search).get('theme') !== 'light';
document.documentElement.classList.toggle('dark', dark);
const snapshot = parseState({
  bots: [
    { id: 'pa', name: 'PA', provider: 'openai', model: 'fixture', created: '2026-11-16T09:00:00Z' },
  ],
  chats: [],
  models: [],
  settings: {},
  attention: { context: 'fixture', chats: [], received: [], unread: [], items: [] },
});
const noop = () => {};
const workspace: WorkspaceValue = {
  state: snapshot,
  bot: snapshot.bots[0] ?? null,
  botId: 'pa',
  chat: null,
  chatId: 'pa-desk',
  groupId: null,
  home: false,
  narrow: false,
  loadingChat: false,
  settled: true,
  error: null,
  faces: new Map(),
  activity: (id) => botActivity(snapshot, id, 'pa-desk'),
  sending: null,
  setSending: noop,
  openGroup: noop,
  openNewGroup: noop,
  refresh: async () => {},
  openBot: noop,
  openDesk: async () => 'pa-desk',
  openChat: noop,
  openNewBot: noop,
  openHome: noop,
  card: undefined,
};
type Arrival = 'invoice' | 'newsletter' | 'repeat';
type Watch = 'pending' | 'active' | 'paused' | 'declined';
const ADDRESS = 'owner@example.test';
const SYNTHETIC = { invoice: 'a17', newsletter: 'b19' };
const client = new QueryClient();

function useInboxPreview() {
  const [watch, setWatch] = useState<Watch>('pending');
  const inbox = useRef<{ cursor: number | null; items: string[] }>({ cursor: null, items: [] });
  const [handoff, setHandoff] = useState(false);
  const [checks, setChecks] = useState(0);
  const [busy, setBusy] = useState(false);
  const tick = async (input: Arrival | null) => {
    if ((input !== null && watch !== 'active') || busy) return;
    setBusy(true);
    try {
      const id = input === null || input === 'repeat' ? null : SYNTHETIC[input];
      const { cursor, items } = inbox.current;
      if (id && !items.includes(id)) items.push(id);
      const fresh = cursor === null ? [] : items.slice(cursor);
      inbox.current.cursor = items.length;
      if (fresh.includes('a17')) setHandoff(true);
      if (input === null) setWatch('active');
      else setChecks((previous) => previous + 1);
    } finally {
      setBusy(false);
    }
  };
  return { watch, setWatch, handoff, checks, busy, tick };
}

function WatchStatus({ watch, handoff }: { watch: Watch; handoff: boolean }) {
  return (
    <div aria-live="polite" className="space-y-3">
      {(watch === 'active' || watch === 'paused') && (
        <p>I’ll watch {ADDRESS}. You can pause it in Work.</p>
      )}
      {watch === 'declined' && <p>No inbox watch started.</p>}
      {handoff && (
        <p>
          The supplier invoice came in. Accounting matched it to yesterday’s purchase order. The
          expense is ready for your review.
        </p>
      )}
    </div>
  );
}

function WorkPreview({
  watch,
  handoff,
  busy,
  setWatch,
}: {
  watch: Watch;
  handoff: boolean;
  busy: boolean;
  setWatch: (watch: Watch) => void;
}) {
  return (
    <aside aria-label="Work" className="min-w-0 space-y-5">
      <Section title="Open work">
        <Group>
          <Row
            label="Supplier expense"
            help={
              handoff
                ? 'Invoice matched to PO-8041. Ready for review.'
                : 'Waiting for the supplier invoice since yesterday.'
            }
            below={
              <>
                <p className="mt-1 text-sm text-muted-foreground">Accounting</p>
              </>
            }
          />
        </Group>
      </Section>
      <Section title="Watches">
        <Group>
          <Row
            label="Gmail inbox"
            help={
              watch === 'pending'
                ? 'Not started'
                : watch === 'declined'
                  ? 'Declined'
                  : `${watch === 'paused' ? 'Paused' : 'Every 5 minutes'} · ${ADDRESS}`
            }
          >
            {watch === 'active' || watch === 'paused' ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => setWatch(watch === 'active' ? 'paused' : 'active')}
              >
                {watch === 'active' ? 'Pause' : 'Resume'}
              </Button>
            ) : undefined}
          </Row>
        </Group>
      </Section>
    </aside>
  );
}

function Preview() {
  const { watch, setWatch, handoff, checks, busy, tick } = useInboxPreview();
  return (
    <main className="min-h-dvh bg-background px-4 py-5 text-foreground sm:px-8">
      <div className="mx-auto max-w-[960px]">
        <header className="mb-6 flex items-center justify-between gap-2 border-b border-border pb-3">
          <h1 className="font-medium">
            PA{' '}
            <span className="ml-1 text-sm font-normal text-muted-foreground">
              · Fixture preview
            </span>
          </h1>
          <a
            className="text-sm underline underline-offset-3"
            href={dark ? '?theme=light' : '?theme=dark'}
          >
            {dark ? 'Light theme' : 'Dark theme'}
          </a>
        </header>
        <div className="grid gap-7 md:grid-cols-[minmax(0,2fr)_minmax(220px,1fr)]">
          <section aria-label="Conversation" className="min-w-0 space-y-3">
            <p className="ml-auto w-fit max-w-full rounded-[18px] bg-bot-bubble px-4 py-2.5 text-bot-bubble-foreground">
              Watch my emails.
            </p>
            {watch === 'pending' && (
              <DecisionCard
                id="fixture-watch"
                botId="pa"
                eyebrow="PA wants to watch your inbox"
                title="Watch this inbox?"
                time="09:12"
                actions={[
                  {
                    label: 'Not now',
                    tone: 'secondary',
                    disabled: busy,
                    onClick: () => setWatch('declined'),
                  },
                  {
                    label: 'Start watching',
                    tone: 'primary',
                    disabled: busy,
                    onClick: () => void tick(null),
                  },
                ]}
              >
                <p className="break-words text-foreground">Gmail · {ADDRESS} · every 5 minutes</p>
                <p>
                  I’ll pick up work when a reply arrives and loop in the right bot. I’ll ask when I
                  need your decision.
                </p>
                <p className="text-sm text-muted-foreground">
                  Existing permissions still apply. This watch does not give me permission to send
                  email.
                </p>
              </DecisionCard>
            )}
            <WatchStatus watch={watch} handoff={handoff} />
          </section>
          <WorkPreview watch={watch} handoff={handoff} busy={busy} setWatch={setWatch} />
        </div>
        <section
          aria-label="Fixture controls"
          className="mt-7 flex flex-wrap items-center gap-2 border-t border-border pt-4"
        >
          <Button
            variant="outline"
            disabled={watch !== 'active' || busy}
            onClick={() => void tick('newsletter')}
          >
            Sample newsletter
          </Button>
          <Button
            variant="outline"
            disabled={watch !== 'active' || busy}
            onClick={() => void tick('invoice')}
          >
            Sample invoice
          </Button>
          <Button
            variant="outline"
            disabled={watch !== 'active' || busy}
            onClick={() => void tick('repeat')}
          >
            Check again
          </Button>
          <span className="text-sm text-muted-foreground">
            Fixture checks: {checks}. Nothing touches Gmail.
          </span>
        </section>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <TooltipProvider>
      <WorkspaceContext.Provider value={workspace}>
        <Preview />
      </WorkspaceContext.Provider>
    </TooltipProvider>
  </QueryClientProvider>,
);
