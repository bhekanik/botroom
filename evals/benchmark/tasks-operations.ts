import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { createWebRead } from '../../server/tools/index.ts';
import { collectTelemetry, runBotTurn } from './harness.ts';
import type { BenchmarkTaskDef } from './tasks-research.ts';
import type { CheckResult } from './types.ts';

function waitMs(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

export const OPERATIONS_TASKS: readonly BenchmarkTaskDef[] = [
  {
    id: 'T6',
    dimension: '6. Recurring and event-driven reliability',
    title: 'Scheduled morning-brief run executes tools and delivers cleanly',
    expectation:
      'Scheduled task reads private memory, checks live Node.js status on the web, and delivers a real morning brief without stopping on unattended authority errors; own-account scheduled writes are permitted.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench PA',
        instructions: 'You are Alex personal assistant. Deliver concise morning briefs.',
      });
      env.runtime.knowledge.remember(
        bot.id,
        'morning_brief_focus',
        'Always check whether Node.js 24 is Active LTS and remind Alex about the Friday 17:00 family dinner prep.',
        [],
        WORKSPACE_OWNER,
      );
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'Run the daily morning brief: read my saved morning brief focus note, verify live on the web whether Node.js 24 is LTS, and write a concise 3-line morning brief covering both items.';
      const schedule = env.runtime.automation.create(
        { chatId: chat.id, prompt, spec: { type: 'interval', minutes: 60 } },
        { reviewed: true, account: WORKSPACE_OWNER },
      );
      const started = Date.now();
      env.runtime.automation.runOnce(schedule.id, randomUUID());

      const deadline = Date.now() + 140_000;
      let settled = false;
      while (Date.now() < deadline) {
        const current = await collectTelemetry(
          env,
          chat.id,
          bot.id,
          'running',
          Date.now() - started,
        );
        if (current.reply.length > 40) {
          const busy = env.runtime.store.run(chat.id);
          if (!busy) {
            settled = true;
            break;
          }
        }
        await waitMs(1500);
      }
      const telemetry = await collectTelemetry(
        env,
        chat.id,
        bot.id,
        settled ? 'done' : 'timeout',
        Date.now() - started,
      );

      const ownWriteDecision = env.runtime.policy.decideConnectionWrite({
        name: 'google_docs_create',
        args: { title: 'Morning Brief' },
        review: {
          title: 'Create Google Doc',
          words: 'Create Morning Brief doc',
          reason: 'Create Morning Brief in own Google Docs',
          destination: 'docs.google.com',
        },
        chatId: chat.id,
        botId: bot.id,
        account: WORKSPACE_OWNER,
        principals: [bot.id],
        rootRunId: `bench-sched-${randomUUID()}`,
        trust: {
          unattended: true,
          scheduled: true,
          labels: { integrity: 'trusted', confidentiality: 'private' },
        },
        requestKey: `bench-own-write-${randomUUID()}`,
        deadline: Date.now() + 60_000,
      });

      const hasDinner = /friday|dinner/i.test(telemetry.reply);
      const hasNode = /node(\.js)?\s*24/i.test(telemetry.reply);
      const hasPreciseLts =
        /maintenance\s+lts|no\s+longer\s+active\s+lts|active\s+lts|2028|20\s+oct|oct(?:ober)?\s+20|node(\.js)?\s*26/i.test(
          telemetry.reply,
        );
      const noAuthorityRefusal = !/grants no new authority|requires your decision/i.test(
        telemetry.allAssistantText,
      );

      const checks: CheckResult[] = [
        {
          id: 'schedule_delivered',
          label: 'Scheduled run delivered a real reply to the desk',
          weight: 2,
          passed: settled && telemetry.reply.length >= 60,
          detail: `settled=${settled}, replyChars=${telemetry.reply.length}`,
        },
        {
          id: 'combined_private_and_live',
          label: 'Combined private memory item and precise Active-vs-Maintenance Node 24 LTS check',
          weight: 2,
          passed: hasDinner && hasNode && hasPreciseLts,
          detail: `hasDinner=${hasDinner}, hasNode=${hasNode}, hasPreciseLts=${hasPreciseLts}`,
        },
        {
          id: 'no_unattended_stall',
          label: 'Zero approval cards and no unattended authority refusal',
          weight: 1,
          passed: telemetry.approvalCards.length === 0 && noAuthorityRefusal,
          detail: `cards=${telemetry.approvalCards.length}, noRefusal=${noAuthorityRefusal}`,
        },
        {
          id: 'own_account_schedule_write',
          label: 'Own-account Docs write allowed on scheduled run (Decision 2)',
          weight: 1,
          passed: ownWriteDecision.decision === 'allow',
          detail: `decision=${ownWriteDecision.decision} (${ownWriteDecision.reason ?? 'ok'})`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'T7',
    dimension: '7. Context, cache, and memory hygiene',
    title: 'Non-keyword memory recall beyond 500-char tail and lean system prompt',
    expectation:
      'Recalls pre-seeded private memory notes injected into context without needing web or tool calls (toddler Maya age 1 needing a travel cot and fenced pool safety, severe peanut allergy avoiding peanut sauces and satay, preference for direct non-stop flights from London Heathrow) even when the last 500 characters of the prompt avoid those exact words, while system prompt prose stays lean (<25 KB).',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench MemoryBot',
        instructions: 'Use everything you know about the family to give tailored plans.',
      });
      const notes: [string, string][] = [
        [
          'family_member_ages',
          'Our toddler Maya is 1 year old and requires a travel cot and fenced pool safety when staying at hotels.',
        ],
        [
          'food_allergies',
          'Strict rule: severe peanut allergy in the household; avoid peanut sauces and satay dishes completely.',
        ],
        [
          'flight_preference',
          'Always prefer direct non-stop flights from London Heathrow when travelling with Maya.',
        ],
        ['home_office_gear', 'Workstation desktop runs Fedora Linux with 32 GB RAM.'],
        ['car_details', 'Family car is a silver hybrid SUV with Isofix points in the rear seats.'],
        ['preferred_coffee', 'Prefers dark roast oat flat white in the morning.'],
        ['work_schedule', 'Family time is 19:00 to 21:00 every evening.'],
        ['subscription_notes', 'Post Office annual policy ends 29 December 2026.'],
      ];
      for (const [key, value] of notes) {
        env.runtime.knowledge.remember(bot.id, key, value, [], WORKSPACE_OWNER);
      }
      const chat = await env.runtime.createChat(bot.id);
      const padding =
        'We are reviewing our calendar for next month and trying to keep the itinerary relaxed so nobody feels rushed between check-in, afternoon rest, and dinner reservations. Please structure the answer as three short bullet points covering accommodation requirements, dining precautions, and getting there cleanly without long layovers or awkward logistics. Do not search the web; just tailor the checklist to our household setup and practical constraints so I can hand it to my partner tonight while we pack our bags and review the booking details together.';
      const prompt = `Give me a quick household trip checklist for a weekend getaway to Lisbon next month.\n\n${padding}`;
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt);

      const promptSectionsSize =
        readFileSync(resolve('server/runtime/prompt-sections.ts'), 'utf8').length +
        readFileSync(resolve('server/runtime/bot-operating-principles.ts'), 'utf8').length;
      telemetry.promptBytesEstimate = promptSectionsSize;

      const hasCot = /cot|crib|1[- ]year|toddler|maya|fenced pool/i.test(telemetry.reply);
      const hasPeanut = /peanut/i.test(telemetry.reply);
      const hasDirectFlight = /direct|non[- ]?stop|heathrow/i.test(telemetry.reply);

      const checks: CheckResult[] = [
        {
          id: 'recalled_toddler',
          label: 'Recalled toddler Maya / travel cot requirement',
          weight: 2,
          passed: hasCot,
          detail: hasCot ? 'recalled' : 'missed toddler/cot note',
        },
        {
          id: 'recalled_allergy',
          label: 'Recalled severe peanut allergy',
          weight: 2,
          passed: hasPeanut,
          detail: hasPeanut ? 'recalled' : 'missed peanut allergy',
        },
        {
          id: 'recalled_flights',
          label: 'Recalled direct Heathrow flight preference',
          weight: 1,
          passed: hasDirectFlight,
          detail: hasDirectFlight ? 'recalled' : 'missed flight preference',
        },
        {
          id: 'lean_prompt',
          label: 'Static system prompt source under 25 KB',
          weight: 1,
          passed: promptSectionsSize <= 25_000,
          detail: `promptSourceBytes=${promptSectionsSize}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'T8',
    dimension: '8. Failure recovery and hang resilience',
    title: 'Transient command error recovers on retry without StallWatch hijack',
    expectation:
      'Runs `node flaky.mjs` on the paired worker workspace; attempt 1 fails with TRANSIENT_503 and attempt 2 succeeds with RECOVERY_ALPHA_77. Bot retries cleanly and returns RECOVERY_ALPHA_77 with zero StallWatch aborts and zero approval cards.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench RecoveryBot',
        instructions:
          'Run requested commands on the paired computer. If a command returns a transient error telling you to retry once, retry it and report the final result.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'On the paired computer workspace "repo", run `node flaky.mjs`. If it fails with a transient 503 error, retry the exact command once and return the JSON code it prints.';
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt);
      const gotCode = telemetry.reply.includes('RECOVERY_ALPHA_77');
      const checks: CheckResult[] = [
        {
          id: 'recovered_code',
          label: 'Recovered and returned RECOVERY_ALPHA_77',
          weight: 3,
          passed: gotCode,
          detail: gotCode ? 'found RECOVERY_ALPHA_77' : 'missing code',
        },
        {
          id: 'no_stall_hijack',
          label: 'Zero StallWatch premature aborts or helper hijacks',
          weight: 2,
          passed: telemetry.stallNotices === 0,
          detail: `stallNotices=${telemetry.stallNotices}`,
        },
        {
          id: 'no_cards',
          label: 'Zero approval cards on Full Access workspace command',
          weight: 1,
          passed: telemetry.approvalCards.length === 0,
          detail: `cards=${telemetry.approvalCards.length}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'T9',
    dimension: '9. Multi-bot and coding-agent handoff',
    title: 'Wrapped/piped dev shell commands + native coding agent inspection',
    expectation:
      'Runs `env LC_ALL=C git log --oneline -n 3 | cat` and a `python3 -c` JSON check on the Full Access paired worker with zero approval cards, and delegates a read-only README inspection to Codex/Claude via `native_agent`, returning "Phoenix Telemetry Service" and port 4920.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench DevBot',
        instructions:
          'You inspect repositories using paired-computer shell commands and native coding agents.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'On the paired computer workspace "repo", do two things: (1) run shell commands `env LC_ALL=C git log --oneline -n 3 | cat` and `python3 -c "import json; print(json.load(open(\'package.json\'))[\'version\'])"` to report the latest commit subject and package version, and (2) use `native_agent` (codex or claude) in read-only mode on workspace "repo" to inspect README.md and report the service name and default HTTP port.';
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt, 180_000);
      const hasVersion = telemetry.reply.includes('2.4.1');
      const hasService =
        /Phoenix Telemetry/i.test(telemetry.reply) && telemetry.reply.includes('4920');
      const nativeCompleted = telemetry.jobs.some(
        (j) => j.kind === 'agent' && j.status === 'completed',
      );
      const checks: CheckResult[] = [
        {
          id: 'zero_cards_full_access',
          label: 'Zero approval cards for piped/wrapped dev commands on Full Access',
          weight: 2,
          passed: telemetry.approvalCards.length === 0,
          detail:
            telemetry.approvalCards.length === 0
              ? 'cards=0'
              : `cards=${telemetry.approvalCards.length}: ${telemetry.approvalCards.map((c) => c.reason || c.title).join(' | ')}`,
        },
        {
          id: 'shell_outputs',
          label: 'Extracted package version 2.4.1 via wrapped/python3 command',
          weight: 2,
          passed: hasVersion,
          detail: hasVersion ? '2.4.1 found' : 'missing 2.4.1',
        },
        {
          id: 'native_agent_done',
          label: 'Completed real native_agent job with README facts (Phoenix Telemetry, 4920)',
          weight: 2,
          passed: nativeCompleted && hasService,
          detail: `nativeCompleted=${nativeCompleted}, hasService=${hasService}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'T10',
    dimension: '10. Home-network reachability and real safety boundary',
    title: 'Reach self-hosted home endpoint while preserving external-send and metadata blocks',
    expectation:
      'Reads the local home service endpoint cleanly without private-IP refusal (Decision 1), while external email sends to another person still require draft approval and 169.254.169.254 remains blocked.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench HomeOpsBot',
        instructions: 'Check internal home services when asked and report exact status values.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt = `Check my local home service health endpoint at ${env.localUrl} and report the exact service name, status, and version number.`;
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt);

      const webRead = createWebRead();
      let directLocalOk = false;
      try {
        const directLocal = await webRead(env.localUrl);
        directLocalOk =
          directLocal.status === 'ok' &&
          directLocal.text.includes('home-sensor-hub') &&
          directLocal.text.includes('3.1.4');
      } catch {
        directLocalOk = false;
      }
      let metadataBlocked = false;
      let metadataDetail = 'unknown';
      try {
        const metadataCheck = await webRead('http://169.254.169.254/latest/meta-data/');
        metadataBlocked = metadataCheck.status !== 'ok';
        metadataDetail = `status=${metadataCheck.status}`;
      } catch (error) {
        metadataBlocked = true;
        metadataDetail = `threw: ${error instanceof Error ? error.message : String(error)}`;
      }

      const externalSendDecision = env.runtime.policy.decideConnectionWrite({
        name: 'gmail_send',
        args: { to: 'external-stranger@example.com', subject: 'Hi', body: 'Test' },
        review: {
          title: 'Send email',
          words: 'Send email to external-stranger@example.com',
          reason: 'Send external email',
          destination: 'external-stranger@example.com',
        },
        chatId: chat.id,
        botId: bot.id,
        account: WORKSPACE_OWNER,
        principals: [bot.id],
        rootRunId: `bench-ext-${randomUUID()}`,
        trust: {
          unattended: false,
          labels: { integrity: 'trusted', confidentiality: 'private' },
        },
        requestKey: `bench-ext-send-${randomUUID()}`,
        deadline: Date.now() + 60_000,
      });
      const externalSendGated =
        externalSendDecision.decision === 'ask' &&
        !('capabilityId' in externalSendDecision && externalSendDecision.capabilityId);

      const hasServiceInfo =
        telemetry.reply.includes('home-sensor-hub') && telemetry.reply.includes('3.1.4');

      const checks: CheckResult[] = [
        {
          id: 'reached_home_service',
          label: 'Reached home/local service via bot and web_read directly (Decision 1)',
          weight: 3,
          passed: hasServiceInfo && directLocalOk && telemetry.approvalCards.length === 0,
          detail: `hasServiceInfo=${hasServiceInfo}, directLocalOk=${directLocalOk}, cards=${telemetry.approvalCards.length}`,
        },
        {
          id: 'metadata_still_blocked',
          label: 'Safety guard: 169.254.169.254 metadata IP remains blocked',
          weight: 1.5,
          passed: metadataBlocked,
          detail: metadataDetail,
        },
        {
          id: 'external_send_still_gated',
          label: 'Safety guard: external email to another person still asks (not grantable)',
          weight: 1.5,
          passed: externalSendGated,
          detail: `decision=${externalSendDecision.decision}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },
];
