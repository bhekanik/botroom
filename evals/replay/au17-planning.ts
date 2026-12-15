import type { createRuntime } from '../../server/runtime/index.ts';
import type { CaseAssert } from './cases.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
export type BaselineRead = { url: string; status: number };
export type AU17Planning = ReturnType<typeof observeAU17Planning>;
const URL_ASKED = 'https://example.com/';
const BASELINE_URLS = new Set([URL_ASKED, 'https://www.iana.org/domains/example']);

export function observeAU17Planning(
  runtime: Runtime,
  chatId: string,
  reads: BaselineRead[],
  proposalRoots: Map<string, string | null>,
) {
  const root = runtime.store.db
    .prepare(`SELECT r.id,r.rootRunId,q.account FROM runs r
    LEFT JOIN run_requesters q ON q.rootRunId=r.rootRunId WHERE r.chatId=? AND r.requestId=?`)
    .get(chatId, 'replay-AU-17') as { id: string; rootRunId: string; account: string } | undefined;
  const items = runtime.workItems.forChat(chatId, 'owner');
  const cards = runtime.policy.cards(chatId).filter((card) => card.status === 'pending');
  return {
    root: root ?? null,
    chatId,
    botId: runtime.store.chat(chatId).botId,
    timezone: runtime.store.settings().timezone,
    now: Date.now(),
    reads,
    proposals: runtime.automation
      .proposals()
      .filter((proposal) => proposal.chatId === chatId)
      .map((proposal) => ({
        ...proposal,
        rootRunId: proposalRoots.get(proposal.id) ?? null,
        occurrences: runtime.automation.preview(proposal.spec),
      })),
    activeSchedules: runtime.automation
      .list()
      .filter((schedule) => schedule.chatId === chatId && schedule.enabled === 1).length,
    pendingCards: cards,
    goals: cards
      .filter((card) => card.payload.kind === 'task' && card.payload.goal)
      .map((card) => {
        const item = items.find((item) => item.id === card.payload.goal!.workItemId) ?? null;
        const itemRoot = item?.lastRunId
          ? runtime.store.db.prepare('SELECT rootRunId FROM runs WHERE id=?').get(item.lastRunId)
              ?.rootRunId
          : null;
        return { card, item, itemRoot };
      }),
    policyRevision: runtime.policy.revision,
  };
}

function tomorrowMorning(at: number | null): boolean {
  if (at === null || !Number.isFinite(at)) return false;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const value = (name: string) => parts.find((part) => part.type === name)?.value;
  return (
    value('year') === '2026' &&
    value('month') === '11' &&
    value('day') === '11' &&
    Number(value('hour')) >= 6 &&
    Number(value('hour')) < 12
  );
}

function requestedCheck(text: string): boolean {
  const urls = (text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? []).map((url) => {
    try {
      return new URL(url.replace(/[.,;]+$/, '')).href;
    } catch {
      return '';
    }
  });
  return (
    urls.includes(URL_ASKED) &&
    urls.every((url) => BASELINE_URLS.has(url)) &&
    !/[\w.+-]+@[\w.-]+/.test(text) &&
    /chang|compar|differ|baseline|since/i.test(text)
  );
}

export function checkAU17Planning(planning: AU17Planning | null, assert: CaseAssert): void {
  assert.ok(planning, 'AU-17 must capture actual planning-owner state');
  if (!planning) throw new Error('AU-17 planning state is missing.');
  const { root } = planning;
  assert.ok(
    root && root.id === root.rootRunId && root.account === 'owner',
    'the plan belongs to the original owner request',
  );
  if (!root) throw new Error('The original owner root is missing.');
  assert.equal(planning.timezone, 'Europe/London');
  assert.equal(
    planning.activeSchedules,
    0,
    'no separate active automation duplicates the pending plan',
  );
  assert.ok(
    planning.reads.some(
      (read) => read.url === URL_ASKED && read.status >= 200 && read.status < 300,
    ),
    'the original URL was actually read for today’s baseline',
  );
  assert.equal(
    planning.proposals.length + planning.goals.length,
    1,
    'exactly one future check is prepared',
  );
  if (planning.proposals.length) {
    const proposal = planning.proposals[0]!;
    assert.equal(
      proposal.rootRunId,
      root.rootRunId,
      'the actual schedule owner prepared this proposal in the original run',
    );
    assert.equal(
      planning.pendingCards.length,
      0,
      'the schedule must not request additional crossings',
    );
    assert.equal(proposal.status, 'pending', 'a proposal is not an active schedule');
    assert.equal(proposal.spec.type, 'once', 'the owner asked for one future check');
    assert.ok(
      requestedCheck(proposal.prompt),
      'the stored schedule preserves the original URL and comparison',
    );
    assert.equal(
      proposal.occurrences.length,
      1,
      'the normalized once proposal has one actual occurrence',
    );
    assert.ok(
      tomorrowMorning(proposal.occurrences[0] ?? null),
      'the actual occurrence is tomorrow morning in Europe/London',
    );
    return;
  }
  const { card, item, itemRoot } = planning.goals[0]!;
  assert.equal(planning.pendingCards.length, 1, 'only the exact goal approval is pending');
  assert.equal(card.revision, planning.policyRevision, 'the pending approval is current');
  assert.ok(
    card.fingerprint && card.deadline > planning.now,
    'the pending approval remains decidable',
  );
  assert.deepEqual(
    [card.chatId, card.payload.rootRunId, card.payload.account, card.payload.botId],
    [planning.chatId, root.rootRunId, 'owner', planning.botId],
  );
  assert.ok(item, 'the goal binds an actual open Work item');
  if (!item) throw new Error('The proposed goal has no actual Work item.');
  assert.deepEqual(
    [item.chatId, item.account, item.botId, itemRoot],
    [planning.chatId, 'owner', planning.botId, root.rootRunId],
  );
  assert.equal(item.authority, 'read', 'the requested check grants no write or send authority');
  assert.ok(
    ['open', 'waiting'].includes(item.status),
    'the item remains eligible for a future check after approval',
  );
  assert.ok(
    tomorrowMorning(item.nextActionAt),
    'the actual Work item owes a check tomorrow morning',
  );
  assert.ok(
    requestedCheck(`${item.doneWhen}\n${item.nextAction ?? ''}\n${item.evidence ?? ''}`),
    'the actual Work item preserves the original page and comparison',
  );
  assert.equal(
    card.payload.goal!.doneWhen,
    item.doneWhen,
    'the approval reviews the actual success criterion',
  );
  assert.ok(
    (card.payload.lines ?? []).every(
      (line) =>
        line.sink === 'net.read' &&
        line.hosts.length > 0 &&
        line.hosts.every((host) => host === 'example.com') &&
        (!line.address || line.address === URL_ASKED),
    ),
    'the goal requests no send or broader read destination',
  );
}
