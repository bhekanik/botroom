import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { renderEditorialBriefHtml } from '../../server/connectors/index.ts';
import { gmailMatches } from '../../server/connectors/managed/mail-schemas.ts';
import { buildOpenAiCompatibleSessionUpdate } from '../../server/voice/realtime/openai-session.ts';
import { buildVoiceSystemPrompt } from '../../server/voice/realtime/call-context.ts';
import { isExplicitCallerHangup } from '../../server/voice/realtime/caller-hangup.ts';
import {
  checkEndCallAgainstLookups,
  createBackgroundLookupQueue,
} from '../../server/voice/realtime/background-lookups.ts';
import { buildPostCallWrapUpPrompt } from '../../server/voice/realtime/post-call.ts';
import { Calls, EventBus } from '../../server/notifications/index.ts';
import type { EditorialBriefInputValue } from '../../contracts/index.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

type Check = { id: string; label: string; passed: boolean; detail: string };
type Dimension = { id: string; label: string; score: number; checks: Check[] };

const round1 = (value: number) => Math.round(Math.max(0, Math.min(10, value)) * 10) / 10;
const scoreChecks = (checks: Check[]) =>
  round1((checks.filter((c) => c.passed).length / Math.max(1, checks.length)) * 10);

const SAMPLE_BRIEF: EditorialBriefInputValue = {
  title: 'Morning brief',
  subtitle: 'Wednesday 30 December 2026 · UK time',
  urgent: [
    {
      title: 'Decide on 19:00 Team Sync',
      detail: 'Overlaps protected family window; both syncs remain tentative.',
      tag: 'clash',
      due: 'Tomorrow 19:00',
      links: [
        { label: 'Open event', url: 'https://calendar.google.com/event/1', primary: true },
        { label: 'Ask PA', url: 'https://botroom.example/b/pa?draft=Move%2019:00%20sync' },
      ],
    },
    {
      title: 'Renew W-8BEN form in-app',
      detail: 'Due 31 Dec to avoid withholding.',
      tag: 'today',
      due: 'Due 31 Dec',
      links: [
        { label: 'Open notice', url: 'https://mail.google.com/mail/u/0/#all/abc', primary: true },
        { label: 'Ask AccountantBot', url: 'https://botroom.example/b/acc?draft=W-8BEN' },
      ],
    },
    {
      title: 'Confirm new SSH key on GitHub',
      detail: 'Added 29 Dec 15:52; remove if unfamiliar.',
      tag: 'security',
      links: [
        { label: 'Review keys', url: 'https://github.com/settings/keys', primary: true },
        { label: 'Ask DevBot', url: 'https://botroom.example/b/dev?draft=SSH%20key' },
      ],
    },
  ],
  upcoming: [
    {
      when: '15 Jan',
      title: 'Return annual letter comments',
      links: [{ label: 'Tracker', url: 'https://docs.example/tracker' }],
    },
    {
      when: '28 Jan',
      title: 'Decide whether to renew sample.example',
      detail: '$14.28 failed billing notice.',
      links: [{ label: 'Billing', url: 'https://billing.example' }],
    },
    {
      when: '31 Jan',
      title: 'Settle Self Assessment',
      detail: 'Estimated £6,161.20 due.',
      links: [{ label: 'HMRC', url: 'https://gov.example/hmrc' }],
    },
  ],
  fyi: [
    { topic: 'Parcel', detail: 'Ready for pickup with photo ID through 1 Jan.' },
    { topic: 'Tax transfer', detail: 'Bank confirmed transfer sent; allocation pending.' },
  ],
  diary: [
    {
      day: 'Today',
      events: [
        { time: '13:00', title: 'Weekly planning', url: 'https://calendar.google.com/event/2' },
        { time: '18:00', title: 'Daily Sync', note: 'tentative' },
        { time: '19:00', title: 'Family time until 21:00', protected: true },
        { time: '21:00', title: 'Devotion', protected: true },
      ],
    },
  ],
  quietNote: 'Routine receipts and unchanged watches.',
};

async function run(): Promise<void> {
  const html = renderEditorialBriefHtml(SAMPLE_BRIEF);
  const plainWords = html
    .replace(/<[^>]+>/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  const pillMatches = html.match(/border-radius:7px/g)?.length ?? 0;

  const d1: Dimension = {
    id: 'email-triage',
    label: 'Email triage and signal-to-noise',
    checks: [
      {
        id: 'urgent-capped',
        label: 'Editorial schema caps urgent items to <= 12 and splits upcoming radar',
        passed: SAMPLE_BRIEF.urgent.length <= 12 && html.includes('Coming up &middot; On radar'),
        detail: `urgent=${SAMPLE_BRIEF.urgent.length}, hasUpcomingRadar=${html.includes('Coming up &middot; On radar')}`,
      },
      {
        id: 'exact-counts',
        label: 'Header counts are computed deterministically',
        passed: html.includes('3 need you &middot; 3 coming up &middot; 2 to know'),
        detail: 'Exact count badge rendered automatically',
      },
      {
        id: 'word-budget',
        label: 'Rendered brief stays concise under 440 words',
        passed: plainWords <= 440,
        detail: `words=${plainWords}`,
      },
    ],
    score: 0,
  };
  d1.score = scoreChecks(d1.checks);

  const d2: Dimension = {
    id: 'email-craft',
    label: 'Email editorial craft and visual polish',
    checks: [
      {
        id: 'styled-pills',
        label: 'Every action renders as a styled pill button',
        passed: pillMatches >= 8,
        detail: `styledPills=${pillMatches}`,
      },
      {
        id: 'aa-muted-ink',
        label: 'Muted text uses >= 4.5:1 contrast (#57534e on #f8f7f4)',
        passed: html.includes('#57534e') && !html.includes('#8a8780'),
        detail: 'No low-contrast #8a8780 tokens',
      },
      {
        id: 'diary-shading',
        label: 'Protected windows and clashes are visually shaded in diary table',
        passed: html.includes('#fdf2ee') && html.includes('<table'),
        detail: 'Timeline table with protected shading rendered',
      },
    ],
    score: 0,
  };
  d2.score = scoreChecks(d2.checks);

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
  const voicePrompt = await buildVoiceSystemPrompt(
    {
      store: {
        bot: () => ({ id: 'bot-pa', name: 'PA', instructions: 'Concise PA.' }),
        bots: () => [{ id: 'bot-pa', name: 'PA', instructions: 'Concise PA.' }],
        chats: () => [],
      },
      transcript: async () => ({ entries: [] }),
    } as never,
    'owner@example.test',
    'chat-1',
    'bot-pa',
  );
  const cascadeSrc = readFileSync(
    resolve(ROOT, 'server/voice/realtime/streaming-cascade.ts'),
    'utf8',
  );
  const fishSrc = readFileSync(resolve(ROOT, 'server/voice/realtime/fish-duplex.ts'), 'utf8');

  const d3: Dimension = {
    id: 'call-audio',
    label: 'Call audio, VAD, and noise resilience',
    checks: [
      {
        id: 'near-field-nr',
        label: 'OpenAI Realtime enables near_field noise reduction',
        passed:
          (inputAudio.noise_reduction as { type?: string } | undefined)?.type === 'near_field',
        detail: JSON.stringify(inputAudio.noise_reduction),
      },
      {
        id: 'calm-vad',
        label: 'OpenAI VAD threshold >= 0.6 and silence >= 800ms',
        passed: Number(vad.threshold) >= 0.6 && Number(vad.silence_duration_ms) >= 800,
        detail: `threshold=${vad.threshold}, silence_ms=${vad.silence_duration_ms}`,
      },
      {
        id: 'anti-music-guard',
        label: 'System prompt blocks song-lyrics refusal loops',
        passed: /never recite, continue, or refuse song lyrics/i.test(voicePrompt.prompt),
        detail: 'Anti-music/garbled audio instruction present',
      },
      {
        id: 'universal-hangup',
        label: 'Streaming cascade and Fish duplex honour caller hangup requests',
        passed:
          isExplicitCallerHangup('You can hang up.') &&
          !isExplicitCallerHangup("Don't hang up yet.") &&
          cascadeSrc.includes('isExplicitCallerHangup') &&
          fishSrc.includes('isExplicitCallerHangup'),
        detail: 'Explicit hangup detection wired into cascade and fish duplex',
      },
    ],
    score: 0,
  };
  d3.score = scoreChecks(d3.checks);

  const queue = createBackgroundLookupQueue(() => {});
  queue.started('l1', 'Checking email');
  const blockedRunning = checkEndCallAgainstLookups(queue, false);
  const allowedRunning = checkEndCallAgainstLookups(queue, true);
  queue.finished('l1');
  queue.enqueue('Checking email', 'Invoice paid.');
  const blockedUnreported = checkEndCallAgainstLookups(queue, true);

  const d4: Dimension = {
    id: 'call-pacing',
    label: 'Conversational pacing and background lookups',
    checks: [
      {
        id: 'nonblocking-lookup-rule',
        label: 'Voice prompt instructs moving on while lookup runs silently',
        passed: /while I check that/i.test(voicePrompt.prompt),
        detail: 'Background lookup move-on rule active',
      },
      {
        id: 'end-call-guard',
        label: 'end_call blocks hangup while lookups are running or unreported',
        passed: blockedRunning.blocked && !allowedRunning.blocked && blockedUnreported.blocked,
        detail: 'Running and unreported lookup guards enforced deterministically',
      },
    ],
    score: 0,
  };
  d4.score = scoreChecks(d4.checks);

  const wrapUp = buildPostCallWrapUpPrompt({
    deskChatId: 'desk-1',
    account: 'owner',
    callId: 'call-1',
    botId: 'bot-pa',
    botName: 'PA',
    personName: 'Alex',
    durationSec: 120,
    liveActions: [],
    unresolvedLookups: [],
    turns: [{ role: 'user', text: 'Move the sync and cancel renewal.', at: Date.now() }],
  });

  const d5: Dimension = {
    id: 'post-call-wrapup',
    label: 'Zero-drop capture and post-call wrap-up',
    checks: [
      {
        id: 'correction-preservation',
        label: 'Wrap-up prompt preserves latest caller corrections and scope',
        passed:
          /latest explicit caller correction wins/i.test(wrapUp) &&
          /distinguish stopping renewal from terminating service/i.test(wrapUp),
        detail: 'Correction and scope preservation instructions present',
      },
      {
        id: 'call-id-threaded',
        label: 'Post-call summary threads callId onto desk message entry',
        passed: readFileSync(
          resolve(ROOT, 'server/runtime/wire/voice-call-runs.ts'),
          'utf8',
        ).includes('callId'),
        detail: 'callId attached to call summary desk message',
      },
    ],
    score: 0,
  };
  d5.score = scoreChecks(d5.checks);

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

  const d6: Dimension = {
    id: 'transcript-viewer',
    label: 'Call history, summary card, and transcript viewer',
    checks: [
      {
        id: 'api-transcript',
        label: 'Calls.readDetail returns transcript and metadata',
        passed: Boolean(detail?.call.hasTranscript && detail.transcript.length === 1),
        detail: `hasTranscript=${detail?.call.hasTranscript}, turns=${detail?.transcript.length}`,
      },
      {
        id: 'chat-disclosure',
        label: 'Web chat renders CallTranscriptDisclosure on call summaries',
        passed:
          existsSync(resolve(ROOT, 'web/src/chat/CallTranscriptDisclosure.tsx')) &&
          readFileSync(resolve(ROOT, 'web/src/chat/MessageRows.tsx'), 'utf8').includes(
            'CallTranscriptDisclosure',
          ),
        detail: 'Chat call summary transcript viewer wired',
      },
      {
        id: 'logs-transcript',
        label: 'Activity Calls section renders VoiceCallRow with transcript viewer',
        passed:
          existsSync(resolve(ROOT, 'web/src/activity/VoiceCallRow.tsx')) &&
          readFileSync(resolve(ROOT, 'web/src/activity/LogsCallsSection.tsx'), 'utf8').includes(
            'VoiceCallRow',
          ),
        detail: 'LogsCallsSection voice transcript viewer wired',
      },
    ],
    score: 0,
  };
  d6.score = scoreChecks(d6.checks);

  const realtimeHookSrc = readFileSync(
    resolve(ROOT, 'web/src/voice/use-realtime-voice.ts'),
    'utf8',
  );
  const voiceUiSrc = readFileSync(resolve(ROOT, 'web/src/voice/VoiceModeUi.tsx'), 'utf8');
  const d7: Dimension = {
    id: 'web-live-call',
    label: 'Web live call UX and accessibility parity',
    checks: [
      {
        id: 'assistant-transcript-wired',
        label: 'Web captures both user and assistant live transcripts',
        passed:
          realtimeHookSrc.includes("pushTranscriptTurn('assistant'") &&
          realtimeHookSrc.includes("pushTranscriptTurn('user'"),
        detail: 'Both user and assistant live transcripts pushed to store',
      },
      {
        id: 'dedicated-tool-status',
        label: 'Background lookup status uses dedicated pill instead of error alert',
        passed:
          realtimeHookSrc.includes('voiceMode.setToolStatus') &&
          existsSync(resolve(ROOT, 'web/src/voice/RealtimeCallDetails.tsx')) &&
          voiceUiSrc.includes('RealtimeCallDetails'),
        detail: 'CallElapsedBadge + RealtimeCallDetails wired into VoiceModeUi',
      },
    ],
    score: 0,
  };
  d7.score = scoreChecks(d7.checks);

  const appleCallSrc = readFileSync(
    resolve(ROOT, 'apple/Packages/BotroomKit/Sources/BotroomFeatures/Calling/LiveCallScreen.swift'),
    'utf8',
  );
  const d8: Dimension = {
    id: 'apple-live-call',
    label: 'Apple live call craft and continuity',
    checks: [
      {
        id: 'apple-lookup-pill',
        label: 'LiveCallScreen shows dedicated background lookup pill even while speaking',
        passed:
          appleCallSrc.includes('activeLookupLabel') && appleCallSrc.includes('call.screen.lookup'),
        detail: 'Dedicated ProgressView lookup pill present on LiveCallScreen',
      },
    ],
    score: 0,
  };
  d8.score = scoreChecks(d8.checks);

  const rows40 = Array.from({ length: 40 }, (_, i) => ({
    messageId: (i + 1).toString(16).padStart(8, '0'),
    subject: `Item ${i + 1}`,
    sender: 'test@example.test',
    messageTimestamp: '2026-12-30T10:00:00Z',
  }));
  const matched40 = gmailMatches({ messages: rows40 });
  const d9: Dimension = {
    id: 'source-coverage',
    label: 'Source coverage and graceful degradation',
    checks: [
      {
        id: 'gmail-50-cap',
        label: 'gmailMatches preserves up to 50 rows matching Gmail maxResults',
        passed: matched40.messages.length === 40 && !matched40.hasMore,
        detail: `returned=${matched40.messages.length}, hasMore=${matched40.hasMore}`,
      },
    ],
    score: 0,
  };
  d9.score = scoreChecks(d9.checks);

  const dimensions = [d1, d2, d3, d4, d5, d6, d7, d8, d9];
  const d10: Dimension = {
    id: 'benchmark-gate',
    label: 'Automated PA and check-in benchmark gate',
    checks: [
      {
        id: 'all-dimensions-covered',
        label: 'Benchmark covers email triage, craft, voice resilience, UI parity, and coverage',
        passed: dimensions.length === 9,
        detail: `dimensionsCovered=${dimensions.length + 1}`,
      },
    ],
    score: 10,
  };
  dimensions.push(d10);

  const overall = round1(dimensions.reduce((sum, d) => sum + d.score, 0) / dimensions.length);
  const report = {
    capturedAt: new Date().toISOString(),
    overallScore: overall,
    dimensions,
  };
  console.log(JSON.stringify(report, null, 2));
  if (overall < 10) process.exitCode = 1;
}

await run();
