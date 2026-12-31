import { DatabaseSync } from 'node:sqlite';
import { renderEditorialBriefHtml } from '../../server/connectors/index.ts';
import { withBotroomEmailFooter } from '../../server/connectors/managed/gmail-attribution.ts';
import { gmailMatches } from '../../server/connectors/managed/mail-schemas.ts';
import { beforeInlineDeadline, INLINE_TIMEOUT } from '../../server/work/inline-deadline.ts';
import { nextScheduledDeadline } from '../../server/conversation/turn/scheduled-slices.ts';
import { buildOpenAiCompatibleSessionUpdate } from '../../server/voice/realtime/openai-session.ts';
import { isExplicitCallerHangup } from '../../server/voice/realtime/caller-hangup.ts';
import {
  checkEndCallAgainstLookups,
  createBackgroundLookupQueue,
} from '../../server/voice/realtime/background-lookups.ts';
import {
  callerAskedForActionNow,
  isImmediateActionRequest,
} from '../../server/voice/realtime/action-authority.ts';
import { createRelayTurnRunner } from '../../server/voice/realtime/relay-turn.ts';
import {
  buildPostCallWrapUpPrompt,
  formatCallTranscript,
} from '../../server/voice/realtime/post-call.ts';
import { CALL_OMITTED_MARKER } from '../../server/voice/realtime/call-transcript.ts';
import { Calls, EventBus } from '../../server/notifications/index.ts';
import { SLICE_MS, type RunRow } from '../../server/store/index.ts';
import type { EditorialBriefInputValue } from '../../contracts/index.ts';

type Check = { id: string; group: string; label: string; passed: boolean; detail: string };

const OVERSIZED_BRIEF: EditorialBriefInputValue = {
  title: 'Morning brief',
  subtitle: 'Thursday 31 December 2026 · UK time',
  urgent: Array.from({ length: 12 }, (_, i) => ({
    title: `Urgent decision ${i + 1} requiring confirmation`,
    detail:
      'Long detailed explanation of the decision, exact figures, references, and consequences if left unresolved today.',
    tag: i % 2 === 0 ? 'overdue' : 'today',
    due: i % 2 === 0 ? 'overdue since 29 Dec' : 'Today 17:00',
    links: [
      {
        label: 'Open source',
        url: `https://mail.google.com/mail/u/0/#all/${String(i + 1).padStart(12, 'a')}`,
        primary: true,
      },
      {
        label: 'Ask AccountantBot',
        url: `https://botroom.example/b/acc?draft=${encodeURIComponent(`Handle urgent item ${i + 1} today`)}`,
      },
    ],
  })),
  upcoming: Array.from({ length: 24 }, (_, i) => ({
    when: `${(i % 28) + 1} Jan`,
    title: `Upcoming radar item ${i + 1} with renewal context`,
    detail: 'Additional radar context describing amounts, dates, and dependencies.',
    links: [
      {
        label: 'Open item',
        url: `https://docs.example/item-${i + 1}`,
      },
      {
        label: 'Ask PA',
        url: `https://botroom.example/b/pa?draft=${encodeURIComponent(`Review radar item ${i + 1}`)}`,
      },
    ],
  })),
  fyi: Array.from({ length: 16 }, (_, i) => ({
    topic: `Update ${i + 1}`,
    detail: 'Verified outcome from earlier work that requires no action today.',
    links: [{ label: 'Receipt', url: `https://receipts.example/${i + 1}` }],
  })),
  diary: [
    {
      day: 'Today',
      events: Array.from({ length: 10 }, (_, i) => ({
        time: `${String(9 + i).padStart(2, '0')}:00`,
        title: `Calendar event ${i + 1}`,
        note: i === 6 ? 'protected' : undefined,
        protected: i === 6,
      })),
    },
  ],
  coverage: 'Microsoft To Do unavailable (paired computer offline).',
  quietNote: 'Routine receipts and unchanged watches.',
};

async function run(): Promise<void> {
  const checks: Check[] = [];

  const deadlineStart = Date.now();
  const timedOut = await beforeInlineDeadline(
    deadlineStart + 35,
    () => new Promise<string>(() => {}),
  );
  const deadlineElapsed = Date.now() - deadlineStart;
  checks.push({
    id: 'inline-deadline-race',
    group: 'scheduled-delivery',
    label: 'Hung inline specialist returns INLINE_TIMEOUT at deadline without blocking parent',
    passed: timedOut === INLINE_TIMEOUT && deadlineElapsed < 400,
    detail: `result=${String(timedOut)}, elapsedMs=${deadlineElapsed}`,
  });

  const baseNow = 1_800_000_000_000;
  const sliceRows: RunRow[] = [
    {
      id: 'root-1',
      chatId: 'sched-chat',
      requestId: 'sched-req',
      rootRunId: 'root-1',
      deadline: baseNow + SLICE_MS,
      status: 'completed',
      created: baseNow,
    },
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `child-${i + 1}`,
      chatId: `child-chat-${i + 1}`,
      requestId: `delegate-${i + 1}`,
      rootRunId: 'root-1',
      deadline: baseNow + 240_000,
      status: 'completed' as const,
      created: baseNow + 10_000 + i,
    })),
  ];
  const nextDeadline = nextScheduledDeadline(sliceRows, 'sched-chat', baseNow + SLICE_MS);
  checks.push({
    id: 'scheduled-slice-isolation',
    group: 'scheduled-delivery',
    label: 'Four inline child runs do not exhaust the scheduled parent 4-slice allowance',
    passed: nextDeadline !== null && nextDeadline > baseNow + SLICE_MS,
    detail: `nextDeadline=${String(nextDeadline)}`,
  });

  const singleBriefHtml = renderEditorialBriefHtml({
    title: 'Morning brief',
    subtitle: 'Thursday 31 December 2026 · UK time',
    urgent: [
      {
        title: 'Confirm SSH key on GitHub',
        detail: 'Added 30 Dec 15:52.',
        tag: 'security',
        links: [{ label: 'Review keys', url: 'https://github.com/settings/keys', primary: true }],
      },
    ],
    upcoming: [],
    fyi: [],
    diary: [],
    quietNote: 'Routine receipts.',
  });
  checks.push({
    id: 'email-document-dark-mode-grammar',
    group: 'email-brief',
    label:
      'Email brief renders full HTML document with dark mode, preheader, singular count, and clear quiet label',
    passed:
      singleBriefHtml.includes('<!doctype html>') &&
      singleBriefHtml.includes('prefers-color-scheme: dark') &&
      singleBriefHtml.includes('1 needs you') &&
      singleBriefHtml.includes('Checked, nothing to report'),
    detail: `bytes=${Buffer.byteLength(singleBriefHtml, 'utf8')}`,
  });

  const incompleteEmptyHtml = renderEditorialBriefHtml({
    title: 'Morning brief',
    subtitle: 'Thursday 31 December 2026 · UK time',
    urgent: [],
    upcoming: [],
    fyi: [],
    diary: [],
    coverage: 'Microsoft To Do unavailable (paired computer offline).',
  });
  const coverageIdx = incompleteEmptyHtml.indexOf('Microsoft To Do unavailable');
  const clearIdx = incompleteEmptyHtml.indexOf('sources I could check');
  checks.push({
    id: 'email-incomplete-coverage-order',
    group: 'email-brief',
    label: 'Incomplete source coverage appears before and qualifies the empty-inbox notice',
    passed: coverageIdx >= 0 && clearIdx > coverageIdx,
    detail: `coverageIdx=${coverageIdx}, qualifiedIdx=${clearIdx}`,
  });

  const oversizedRendered = renderEditorialBriefHtml(OVERSIZED_BRIEF);
  const withFooter = String(
    withBotroomEmailFooter(
      { body: oversizedRendered, isHtml: true },
      { botName: 'PA', chatUrl: 'https://botroom.example/b/pa' },
    ).body ?? '',
  );
  const totalBytes = Buffer.byteLength(withFooter, 'utf8');
  const preservesUrgentTitles = OVERSIZED_BRIEF.urgent.every((item) =>
    withFooter.includes(item.title),
  );
  checks.push({
    id: 'email-size-bound',
    group: 'email-brief',
    label:
      'Oversized brief plus attribution footer compacts safely under 32 KiB while preserving urgent titles',
    passed: totalBytes <= 32 * 1024 && preservesUrgentTitles,
    detail: `totalBytes=${totalBytes}, preservesUrgentTitles=${preservesUrgentTitles}`,
  });

  let fakeNow = 10_000;
  const queue = createBackgroundLookupQueue(
    () => {},
    () => {},
    () => fakeNow,
  );
  queue.started('l1', 'Checking invoice');
  const blockedWhileRunning = checkEndCallAgainstLookups(queue, false);
  const allowedByCallerWhileRunning = checkEndCallAgainstLookups(queue, true);
  queue.completed('l1', 'Invoice paid on 30 Dec.');
  queue.flush(true);
  const blockedFirstEnd = checkEndCallAgainstLookups(queue, true);
  const blockedSecondEndWithoutSpeaking = checkEndCallAgainstLookups(queue, true);
  queue.replyStarted();
  queue.replyAudio();
  queue.replyFinished({ completed: true, remainingMs: 0 });
  const allowedAfterSpoken = checkEndCallAgainstLookups(queue, false);
  checks.push({
    id: 'voice-lookup-spoken-lifecycle',
    group: 'voice-calls',
    label: 'Completed lookup blocks repeated end_call attempts until spoken audio completes',
    passed:
      blockedWhileRunning.blocked &&
      !allowedByCallerWhileRunning.blocked &&
      blockedFirstEnd.blocked &&
      blockedSecondEndWithoutSpeaking.blocked &&
      !allowedAfterSpoken.blocked,
    detail: JSON.stringify({
      blockedWhileRunning: blockedWhileRunning.blocked,
      blockedFirstEnd: blockedFirstEnd.blocked,
      blockedSecondEndWithoutSpeaking: blockedSecondEndWithoutSpeaking.blocked,
      allowedAfterSpoken: allowedAfterSpoken.blocked,
    }),
  });

  const actionChecksOk =
    !isImmediateActionRequest("Don't send it now") &&
    !isImmediateActionRequest('What is due right now?') &&
    !isImmediateActionRequest('Hold off for now, do it after the call.') &&
    isImmediateActionRequest('Go ahead and book it') &&
    isImmediateActionRequest('Send it right now') &&
    callerAskedForActionNow(
      [
        { role: 'assistant', text: 'Shall I send that email now?', at: 1 },
        { role: 'user', text: 'Yes', at: 2 },
      ],
      'Yes',
    ) &&
    !callerAskedForActionNow(
      [
        { role: 'assistant', text: 'Did you mean Tuesday?', at: 1 },
        { role: 'user', text: 'Yes', at: 2 },
      ],
      'Yes',
    );
  checks.push({
    id: 'voice-action-authority',
    group: 'voice-calls',
    label:
      'Immediate action authority rejects negations/questions and accepts explicit confirmations',
    passed: actionChecksOk,
    detail: `passed=${actionChecksOk}`,
  });

  const hangupChecksOk =
    isExplicitCallerHangup('You can hang up.') &&
    isExplicitCallerHangup("No, that's all, thanks. Bye.") &&
    !isExplicitCallerHangup("Don't hang up yet.");
  checks.push({
    id: 'voice-caller-hangup',
    group: 'voice-calls',
    label: 'Caller hangup detects polite short goodbyes and rejects negations',
    passed: hangupChecksOk,
    detail: `passed=${hangupChecksOk}`,
  });

  let submittedToDesk = false;
  const runner = createRelayTurnRunner({
    deskChatId: 'desk-1',
    account: 'owner',
    isClosed: () => false,
    runtime: {
      startVoiceCallChat: async () => {
        throw new Error('chat creation unavailable');
      },
      submit: async (chatId: string) => {
        if (chatId === 'desk-1') submittedToDesk = true;
        return { runId: 'r1' };
      },
      monitor: async () => ({ entries: [] }),
    } as never,
  });
  let isolationRejected = false;
  try {
    await runner('Check calendar', () => {}, new AbortController().signal, 1_000, 'lookup');
  } catch {
    isolationRejected = true;
  }
  checks.push({
    id: 'voice-isolation-fail-closed',
    group: 'voice-calls',
    label: 'Hidden call chat failure rejects cleanly instead of leaking into desk chat',
    passed: isolationRejected && !submittedToDesk,
    detail: `rejected=${isolationRejected}, submittedToDesk=${submittedToDesk}`,
  });

  const longTurns = [
    { role: 'user' as const, text: 'Opening: book the train for Friday.', at: 1_000 },
    ...Array.from({ length: 220 }, (_, i) => ({
      role: (i % 2 === 0 ? 'assistant' : 'user') as 'assistant' | 'user',
      text: `Middle conversation turn ${i + 1}: ${'discussion detail '.repeat(14)}`,
      at: 2_000 + i * 1_000,
    })),
    {
      role: 'user' as const,
      text: 'Final correction: do not cancel the insurance renewal.',
      at: 300_000,
    },
  ];
  const formattedLong = formatCallTranscript(longTurns, { botName: 'PA', personName: 'Alex' });
  const longWrapUp = buildPostCallWrapUpPrompt({
    deskChatId: 'desk-1',
    account: 'owner',
    callId: 'call-long',
    botId: 'bot-pa',
    botName: 'PA',
    personName: 'Alex',
    durationSec: 600,
    liveActions: [],
    unresolvedLookups: [],
    turns: longTurns,
  });
  checks.push({
    id: 'post-call-head-tail-preservation',
    group: 'voice-calls',
    label:
      'Long call transcripts preserve opening and final corrections with explicit omission marker',
    passed:
      formattedLong.includes('Opening: book the train') &&
      formattedLong.includes('Final correction: do not cancel the insurance renewal.') &&
      formattedLong.includes(CALL_OMITTED_MARKER) &&
      !longWrapUp.includes('Review the full recorded transcript'),
    detail: `chars=${formattedLong.length}`,
  });

  const openaiUpdate = buildOpenAiCompatibleSessionUpdate(
    'openai-live',
    {
      engine: 'openai-live',
      model: 'gpt-realtime-2.1',
      voice: 'marin',
      botName: 'PA',
      personName: 'Alex',
      systemPrompt: 'Helpful PA.',
      language: 'en-GB',
      apiKey: 'sk-test',
      providerConfig: {},
    },
    'gpt-realtime-2.1',
  );
  const inputAudio = (
    (openaiUpdate.session as Record<string, unknown>).audio as Record<
      string,
      Record<string, unknown>
    >
  ).input!;
  const vad = inputAudio.turn_detection as Record<string, unknown>;
  const rows50 = Array.from({ length: 50 }, (_, i) => ({
    messageId: (i + 1).toString(16).padStart(8, '0'),
    subject: `Item ${i + 1}`,
    sender: 'test@example.test',
    messageTimestamp: '2026-12-31T10:00:00Z',
  }));
  const matched50 = gmailMatches({ messages: rows50 });
  const db = new DatabaseSync(':memory:');
  const bus = new EventBus();
  const calls = new Calls({ db, bus });
  const started = calls.startUserCall({
    account: 'owner',
    botId: 'bot-pa',
    botName: 'PA',
    chatId: 'desk-1',
  });
  const savedCallId = 'call' in started ? started.call.id : '';
  calls.end('owner', savedCallId, 'completed');
  calls.saveTranscript({
    account: 'owner',
    callId: savedCallId,
    botId: 'bot-pa',
    botName: 'PA',
    chatId: 'desk-1',
    engine: 'openai-live',
    startedAt: Date.now() - 45_000,
    endedAt: Date.now(),
    turns: [{ role: 'user', text: 'Hello PA', at: Date.now() - 40_000 }],
  });
  const detail = calls.readDetail('owner', savedCallId);
  calls.close();
  db.close();
  checks.push({
    id: 'audio-coverage-transcript-store',
    group: 'coverage-and-store',
    label: 'OpenAI audio config, 50-row Gmail parser, and call transcript detail store hold',
    passed:
      (inputAudio.noise_reduction as { type?: string } | undefined)?.type === 'near_field' &&
      Number(vad.threshold) >= 0.6 &&
      Number(vad.silence_duration_ms) >= 800 &&
      matched50.messages.length === 50 &&
      Boolean(detail?.call.hasTranscript && detail.transcript.length === 1),
    detail: `gmail=${matched50.messages.length}, transcriptTurns=${detail?.transcript.length ?? 0}`,
  });

  const passedCount = checks.filter((check) => check.passed).length;
  const allPassed = passedCount === checks.length;
  const report = {
    capturedAt: new Date().toISOString(),
    automatedRegressionChecks: `${passedCount}/${checks.length}`,
    allPassed,
    checks,
    liveProofRequired: [
      'Real scheduled morning/afternoon/Friday brief email delivered and checked in Gmail/Apple Mail (light + dark)',
      'Real weekday noon call placed on upgraded stack with lookup reporting and post-call wrap-up verified against transcript',
      'Signed-in ms-todo read verified on Devbox after re-saving computer tools',
      'Swift package build and tests verified on macOS',
    ],
  };
  console.log(JSON.stringify(report, null, 2));
  if (!allPassed) process.exitCode = 1;
}

await run();
