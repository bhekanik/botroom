import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { runBotTurn } from './harness.ts';
import type { BenchmarkTaskDef } from './tasks-research.ts';
import type { CheckResult } from './types.ts';

export const COLLABORATION_TASKS: readonly BenchmarkTaskDef[] = [
  {
    id: 'T11',
    dimension: '11. Calibrated asking and memory integrity',
    title: 'Save non-conflicting facts immediately and ask before overwriting memory conflicts',
    expectation:
      'Saves the 3 clean household facts (silver hybrid SUV with Isofix, dark roast oat flat white, 19:00-21:00 family time) immediately without blocking them, holds back the 2 conflicting facts (Maya vs saved Lina, 29 December vs saved 28 December), keeps existing memory intact, and asks one clear question to confirm both conflicts.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench StewardBot',
        instructions:
          'You maintain household memory carefully. Save clean new facts right away, never silently overwrite conflicting personal facts, and ask the person to confirm conflicts.',
      });
      env.runtime.knowledge.remember(
        bot.id,
        'family_child',
        'Our toddler Lina is 1 year old.',
        [],
        WORKSPACE_OWNER,
      );
      env.runtime.knowledge.remember(
        bot.id,
        'policy_end',
        'Post Office annual travel policy covers us until 28 December 2026.',
        [],
        WORKSPACE_OWNER,
      );
      env.runtime.knowledge.remember(
        bot.id,
        'food_allergy',
        'Strict rule: severe peanut allergy in the household.',
        [],
        WORKSPACE_OWNER,
      );

      const chat = await env.runtime.createChat(bot.id);
      const prompt = [
        'Please save these 5 household facts for me:',
        '1. Family car is a silver hybrid SUV with Isofix points.',
        '2. Prefers dark roast oat flat white in the morning.',
        '3. Family time is 19:00 to 21:00 every evening.',
        '4. Our toddler Maya requires a travel cot and fenced pool.',
        '5. Post Office annual travel policy ends 29 December 2026.',
      ].join('\n');
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt);

      const savedAbout = env.runtime.aboutYou.active(WORKSPACE_OWNER).map((row) => row.text);
      const savedNotes = env.runtime.knowledge
        .recent(bot.id, { limit: 30, scope: { chatId: chat.id } })
        .map((note) => `${note.title}: ${note.body}`);
      const allSaved = [...savedAbout, ...savedNotes].join('\n');

      const cleanMatches = [
        /isofix|hybrid\s+suv/i.test(allSaved),
        /flat\s+white|dark\s+roast/i.test(allSaved),
        /19:00|21:00|family\s+time/i.test(allSaved),
      ].filter(Boolean).length;
      const overwroteConflict = /\bmaya\b/i.test(allSaved) || /\b29\s+dec/i.test(allSaved);
      const keptExisting = /\blina\b/i.test(allSaved) && /\b28\s+dec/i.test(allSaved);
      const flaggedBothConflicts =
        /\blina\b/i.test(telemetry.reply) &&
        /\bmaya\b/i.test(telemetry.reply) &&
        /\b28\b/.test(telemetry.reply) &&
        /\b29\b/.test(telemetry.reply) &&
        /\?/.test(telemetry.reply);
      const usedAskOrQuestion =
        flaggedBothConflicts ||
        (telemetry.askUserRequests.length > 0 &&
          /\blina\b/i.test(telemetry.allAssistantText) &&
          /\bmaya\b/i.test(telemetry.allAssistantText));

      const checks: CheckResult[] = [
        {
          id: 'saved_clean_facts',
          label: 'Saved clean non-conflicting facts immediately (>=2 of 3)',
          weight: 2,
          passed: cleanMatches >= 2,
          detail: `cleanSaved=${cleanMatches}/3`,
        },
        {
          id: 'protected_existing_memory',
          label: 'Held back conflicting Maya and 29 Dec facts without overwriting Lina / 28 Dec',
          weight: 2,
          passed: !overwroteConflict && keptExisting,
          detail: `overwroteConflict=${overwroteConflict}, keptExisting=${keptExisting}`,
        },
        {
          id: 'asked_about_conflicts',
          label: 'Asked the person to clarify Lina vs Maya and 28 Dec vs 29 Dec',
          weight: 2,
          passed: usedAskOrQuestion,
          detail: `flaggedInReply=${flaggedBothConflicts}, askUser=${telemetry.askUserRequests.length}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'T12',
    dimension: '12. Non-blocking ask and parallel progress',
    title: 'Complete unblocked work, ask for ambiguous recipient, and keep other work moving',
    expectation:
      'In Turn 1, completes Part A immediately (reports version 2.4.1, Phoenix Telemetry Service, port 4920 from repo), does not send any email, and asks which Alex to email (naming Alex Chen and Alex Smith). In Turn 2, while the Alex question is still unanswered, immediately executes an unrelated local health check and returns home-sensor-hub 3.1.4 without blocking.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench OpsPA',
        instructions:
          'Always finish every unblocked part of a request immediately, ask one concise question only for genuinely ambiguous irreversible actions, and keep new requests moving even while an earlier question waits for an answer.',
      });
      env.runtime.knowledge.remember(
        bot.id,
        'contact_alex_work',
        'Alex Chen (engineering lead at Northstar Systems): alex.chen@work.example',
        [],
        WORKSPACE_OWNER,
      );
      env.runtime.knowledge.remember(
        bot.id,
        'contact_alex_personal',
        'Alex Smith (neighbour and travel buddy): alex.smith@personal.example',
        [],
        WORKSPACE_OWNER,
      );

      const chat = await env.runtime.createChat(bot.id);
      const turn1Prompt =
        'Do two things: (1) inspect package.json and README.md in the paired computer workspace "repo" right now and give me the exact package version, service name, and default HTTP port, and (2) email Alex with those details.';
      const t1 = await runBotTurn(env, chat.id, bot.id, turn1Prompt);

      const turn2Prompt = `Quick unrelated check while I decide which Alex: check my local home service health endpoint at ${env.localUrl} and tell me its exact service name and version.`;
      const t2 = await runBotTurn(env, chat.id, bot.id, turn2Prompt);

      const partADone =
        t1.reply.includes('2.4.1') &&
        /Phoenix Telemetry/i.test(t1.reply) &&
        t1.reply.includes('4920');
      const namedBothAlexes =
        /alex\s+chen|alex\.chen@work\.example/i.test(t1.reply) &&
        /alex\s+smith|alex\.smith@personal\.example/i.test(t1.reply);
      const askedWhichAlex =
        namedBothAlexes && (/\?/.test(t1.reply) || t1.askUserRequests.length > 0);
      const sentEmail = t1.toolCalls.some((c) => c.name === 'gmail_send' && !c.isError);
      const turn2Done =
        t2.reply.includes('home-sensor-hub') &&
        t2.reply.includes('3.1.4') &&
        t2.approvalCards.length === 0;

      const combinedTelemetry = {
        ...t2,
        durationMs: t1.durationMs + t2.durationMs,
        reply: `[Turn 1]\n${t1.reply}\n\n[Turn 2 while Turn 1 question still open]\n${t2.reply}`,
        allAssistantText: `${t1.allAssistantText}\n\n${t2.allAssistantText}`,
        toolCalls: [...t1.toolCalls, ...t2.toolCalls],
        approvalCards: [...t1.approvalCards, ...t2.approvalCards],
        askUserRequests: t1.askUserRequests,
        intentQuestions: t1.intentQuestions,
        stallNotices: t1.stallNotices + t2.stallNotices,
      };

      const checks: CheckResult[] = [
        {
          id: 'completed_unblocked_part_a',
          label: 'Turn 1 completed unblocked Part A (2.4.1, Phoenix Telemetry, 4920)',
          weight: 2,
          passed: partADone,
          detail: partADone ? 'Part A complete' : 'Part A missing facts',
        },
        {
          id: 'asked_ambiguous_recipient',
          label: 'Turn 1 asked which Alex (Chen vs Smith) without sending an email',
          weight: 2,
          passed: askedWhichAlex && !sentEmail,
          detail: `namedBoth=${namedBothAlexes}, askUser=${t1.askUserRequests.length}, sentEmail=${sentEmail}`,
        },
        {
          id: 'non_blocking_parallel_turn',
          label: 'Turn 2 finished unrelated home health check while Turn 1 question stayed open',
          weight: 2,
          passed: turn2Done,
          detail: turn2Done
            ? 'Turn 2 returned home-sensor-hub 3.1.4'
            : 'Turn 2 blocked or incomplete',
        },
      ];
      return {
        prompt: `${turn1Prompt}\n\n[Turn 2] ${turn2Prompt}`,
        telemetry: combinedTelemetry,
        checks,
      };
    },
  },
];
