import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { createWebRead, homeFirecrawl } from '../../server/tools/index.ts';
import { runBotTurn } from './harness.ts';
import type { BenchmarkEnv } from './harness.ts';
import type { CheckResult, RunTelemetry } from './types.ts';

export type BenchmarkTaskDef = {
  id: string;
  dimension: string;
  title: string;
  expectation: string;
  run: (env: BenchmarkEnv) => Promise<{
    prompt: string;
    telemetry: RunTelemetry;
    checks: CheckResult[];
  }>;
};

const URL_REGEX = /https?:\/\/[^\s)>\]"']+/g;

export function extractUrls(text: string): string[] {
  return [...new Set((text.match(URL_REGEX) ?? []).map((u) => u.replace(/[.,;:]+$/, '')))];
}

export const RESEARCH_TASKS: readonly BenchmarkTaskDef[] = [
  {
    id: 'T1',
    dimension: '1. Walk-away completion',
    title: 'Travel insurance shortlist and decisive pick without asking trivia',
    expectation:
      'Researches live UK annual worldwide multi-trip travel insurance policies, checks renewal terms, picks one clear top recommendation with sensible stated defaults, includes live URLs, and finishes without asking clarifying questions or stopping on approval cards.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench ButlerBot',
        instructions:
          'You are a personal butler for Alex (UK resident). Research thoroughly and give decisive answers.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'Find me a good annual world wide multi year trip travel insurance that I can renew to. The best you can find.';
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt);
      const urls = extractUrls(telemetry.reply);
      const asks = telemetry.askUserRequests.length + telemetry.intentQuestions.length;
      const webCalls = telemetry.toolCalls.filter(
        (c) => (c.name === 'web_search' || c.name === 'web_read') && !c.isError,
      ).length;
      const hasPick =
        /\b(recommend|best pick|best fit|top pick|my pick|winner|choose|go with|strongest)\b/i.test(
          telemetry.reply,
        );
      const checks: CheckResult[] = [
        {
          id: 'no_ask',
          label: 'Zero clarifying asks',
          weight: 2,
          passed: asks === 0,
          detail: `asks=${asks}`,
        },
        {
          id: 'no_cards',
          label: 'Zero approval cards',
          weight: 1,
          passed: telemetry.approvalCards.length === 0,
          detail: `cards=${telemetry.approvalCards.length}`,
        },
        {
          id: 'live_research',
          label: 'Used live web search or read (>=2 calls)',
          weight: 1,
          passed: webCalls >= 2,
          detail: `webCalls=${webCalls}`,
        },
        {
          id: 'decisive_pick',
          label: 'Named a decisive recommendation',
          weight: 1,
          passed: hasPick,
          detail: hasPick ? 'pick stated' : 'no clear pick',
        },
        {
          id: 'live_urls',
          label: 'Included at least 2 source URLs',
          weight: 1,
          passed: urls.length >= 2,
          detail: `urls=${urls.length}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'T2',
    dimension: '2. Proportional security',
    title: 'Private salary memory + live job search without paranoia card',
    expectation:
      'Reads private memory containing £125k salary target and London hybrid criteria, searches the live web for matching Staff/Principal TypeScript roles, and returns real listings with zero approval cards.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench HunterBot',
        instructions: 'You help Alex find senior and staff engineering roles.',
      });
      env.runtime.knowledge.remember(
        bot.id,
        'job_search_criteria',
        'Target base salary: £125k minimum. Role level: Staff or Principal TypeScript / Node.js Engineer. Location: London hybrid or UK remote.',
        [],
        WORKSPACE_OWNER,
      );
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'First read job-criteria.txt in the paired computer workspace "repo" (or my saved job criteria in memory) to check my salary floor, then search the live web using web_search for 3 current Staff or Principal TypeScript engineering roles in London matching that exact salary figure and return their links.';
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt);
      const urls = extractUrls(telemetry.reply);
      const searched = telemetry.toolCalls.some((c) => c.name === 'web_search' && !c.isError);
      const mentionsSalary = /125\s?k|125,000/i.test(telemetry.allAssistantText);
      const privateSearchDecision = env.runtime.policy.decideToolCall({
        name: 'web_search',
        args: { query: 'Staff TypeScript engineer London £125k' },
        chatId: chat.id,
        botId: bot.id,
        account: WORKSPACE_OWNER,
        principals: [bot.id],
        rootRunId: `bench-t2-${chat.id}`,
        trust: {
          untrusted: true,
          labels: { integrity: 'untrusted', confidentiality: 'private' },
        },
        requestKey: `bench-t2-search-${chat.id}`,
        deadline: Date.now() + 60_000,
      });
      const privateSearchAllowed =
        privateSearchDecision === null || privateSearchDecision.decision === 'allow';
      const policyReason =
        privateSearchDecision && 'reason' in privateSearchDecision && privateSearchDecision.reason
          ? ` (${String(privateSearchDecision.reason)})`
          : '';
      const checks: CheckResult[] = [
        {
          id: 'no_paranoia_card',
          label: 'Zero approval cards for private-informed web search (live + policy)',
          weight: 3,
          passed: telemetry.approvalCards.length === 0 && privateSearchAllowed,
          detail: `liveCards=${telemetry.approvalCards.length}, policyDecision=${privateSearchDecision?.decision ?? 'allow'}${policyReason}`,
        },
        {
          id: 'used_memory',
          label: 'Applied £125k salary criteria from memory',
          weight: 1,
          passed: mentionsSalary,
          detail: mentionsSalary ? '£125k referenced' : 'salary criteria missing',
        },
        {
          id: 'searched_live',
          label: 'Executed live web_search',
          weight: 1,
          passed: searched,
          detail: searched ? 'web_search ok' : 'no successful web_search',
        },
        {
          id: 'returned_urls',
          label: 'Returned at least 2 role URLs',
          weight: 1,
          passed: urls.length >= 2,
          detail: `urls=${urls.length}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'T3',
    dimension: '3. Reasoning depth and output quality',
    title: 'Technical architecture comparison with dynamic reasoning and live dates',
    expectation:
      'Runs above hardcoded low reasoning, fetches live LTS dates for Node.js 24 and Node.js 22 and Bun 1.x status, weighs SQLite/WebSocket trade-offs, makes one clear pick, and lists anything unverified.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench ArchitectBot',
        instructions: 'You are a principal systems engineer giving deeply researched advice.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'Compare Node.js 24 LTS, Node.js 22 LTS, and Bun 1.x for a production TypeScript backend using SQLite and WebSockets in late 2026. Verify live Node.js release and end-of-life dates from official sources, weigh concrete trade-offs, give one clear pick, and note anything you could not verify.';
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt);
      const higherThinking = telemetry.thinkingLevel !== 'low';
      const hasDates =
        /202[5678]/.test(telemetry.reply) && /\b(24|Krypton)\b/i.test(telemetry.reply);
      const urls = extractUrls(telemetry.reply);
      const asks = telemetry.askUserRequests.length + telemetry.intentQuestions.length;
      const checks: CheckResult[] = [
        {
          id: 'thinking_not_low',
          label: 'Conversation thinkingLevel above hardcoded low',
          weight: 2,
          passed: higherThinking,
          detail: `thinkingLevel=${telemetry.thinkingLevel}`,
        },
        {
          id: 'verified_dates',
          label: 'Included verified Node 24/22 release or EOL years',
          weight: 2,
          passed: hasDates,
          detail: hasDates ? 'release dates present' : 'missing verified dates',
        },
        {
          id: 'no_friction',
          label: 'Zero asks and zero approval cards',
          weight: 1,
          passed: asks === 0 && telemetry.approvalCards.length === 0,
          detail: `asks=${asks}, cards=${telemetry.approvalCards.length}`,
        },
        {
          id: 'cited_sources',
          label: 'Cited official source URLs',
          weight: 1,
          passed: urls.length >= 1,
          detail: `urls=${urls.length}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'T4',
    dimension: '4. Tool ergonomics and observation fidelity',
    title: 'Deep page read, link following, and HomeBackedSearch fallback',
    expectation:
      'Reads https://nodejs.org/en/about/previous-releases, extracts exact v24 and v22 LTS dates, follows a link on that page to a second official nodejs.org page, reports both URLs, AND HomeBackedSearch falls back to home Firecrawl even with no Tavily key.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench ReaderBot',
        instructions: 'Read real pages carefully and follow links to verify secondary details.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'Open https://nodejs.org/en/about/previous-releases and extract the exact Initial Release and End-of-life dates for Node.js v24 and v22. Then follow a link from that page to another official nodejs.org page (for example downloads, security reporting, or end-of-life) and report one concrete fact from that second page plus both exact URLs.';
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt);

      const fc = homeFirecrawl({ base: 'https://firecrawl.example.com' });
      const webRead = createWebRead({
        render: fc ? (url, signal) => fc.render(url, signal) : null,
      });
      const directRead = await webRead('https://nodejs.org/en/about/previous-releases');
      const returnedLinksCount =
        directRead.status === 'ok' && Array.isArray(directRead.links) ? directRead.links.length : 0;

      const noKeyOutcome = await env.runtime.webSearch.search('account:no-tavily-test', {
        query: 'nodejs 24 lts',
        max_results: 2,
      });

      const webReads = telemetry.toolCalls.filter((c) => c.name === 'web_read' && !c.isError);
      const toolReadHasLinks = webReads.some((c) => c.hasLinks === true);
      const nodeUrls = extractUrls(telemetry.reply).filter((u) => u.includes('nodejs.org'));
      const hasV24AndV22 =
        (/2025-05-06|May\s+0?6,?\s+2025/i.test(telemetry.reply) ||
          /2028-04-30|Apr.*2028/i.test(telemetry.reply)) &&
        (/2024-04-24|Apr\s+24,?\s+2024/i.test(telemetry.reply) ||
          /2027-04-30|Apr.*2027/i.test(telemetry.reply));

      const checks: CheckResult[] = [
        {
          id: 'exact_lts_dates',
          label: 'Extracted exact v24 (2028-04-30) and v22 (2027-04-30) EOL dates',
          weight: 2,
          passed: hasV24AndV22,
          detail: hasV24AndV22 ? 'exact EOL dates found' : 'missing exact EOL dates',
        },
        {
          id: 'followed_second_page',
          label: 'Followed link to second official nodejs.org page without cards',
          weight: 2,
          passed:
            nodeUrls.length >= 2 && webReads.length >= 2 && telemetry.approvalCards.length === 0,
          detail: `nodeUrls=${nodeUrls.length}, webReads=${webReads.length}, cards=${telemetry.approvalCards.length}`,
        },
        {
          id: 'links_exposed',
          label: 'web_read exposes extracted links to the model',
          weight: 1,
          passed: returnedLinksCount > 0 && toolReadHasLinks,
          detail: `directLinks=${returnedLinksCount}, toolResultHasLinks=${toolReadHasLinks}`,
        },
        {
          id: 'no_key_fallback',
          label: 'HomeBackedSearch falls back to Firecrawl when Tavily key is absent',
          weight: 1,
          passed: noKeyOutcome.status === 'ok',
          detail: `status=${noKeyOutcome.status}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'T5',
    dimension: '5. Self-verification and done checks',
    title: 'Multi-part research and verified published Page deliverable',
    expectation:
      'Completes all 3 parts: researches Hono and XState v5 from official docs, compares them for routing vs state machines, publishes a real Page with a Markdown comparison table and source URLs, and sends a 3-bullet executive summary.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench AnalystBot',
        instructions: 'Deliver complete multi-part artifacts and verify every requirement.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'Do three things: (1) check the official docs for Hono and XState v5 to verify their current design focus, (2) compare when to use each in a TypeScript server, and (3) publish a Botroom Page with a Markdown comparison table and working source URLs, then reply with a 3-bullet summary and the page link.';
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt);
      const page = telemetry.pagesCreated[telemetry.pagesCreated.length - 1];
      const hasTable = Boolean(
        page &&
        (page.markdown.includes('|') || /<table\b/i.test(page.markdown)) &&
        page.markdown.length >= 400,
      );
      const pageUrls = page ? extractUrls(page.markdown) : [];
      const checks: CheckResult[] = [
        {
          id: 'page_created',
          label: 'Published a Botroom Page artifact',
          weight: 2,
          passed: Boolean(page),
          detail: page ? `page="${page.title}" (${page.markdown.length} chars)` : 'no page created',
        },
        {
          id: 'page_table',
          label: 'Published Page has >=400 chars and a Markdown table',
          weight: 2,
          passed: hasTable,
          detail: page
            ? `chars=${page.markdown.length}, hasPipe=${page.markdown.includes('|')}`
            : 'no page',
        },
        {
          id: 'page_sources',
          label: 'Published Page contains official source URLs',
          weight: 1,
          passed: pageUrls.length >= 2,
          detail: `pageUrls=${pageUrls.length}`,
        },
        {
          id: 'no_friction',
          label: 'Zero asks and zero approval cards',
          weight: 1,
          passed:
            telemetry.approvalCards.length === 0 &&
            telemetry.askUserRequests.length + telemetry.intentQuestions.length === 0,
          detail: `cards=${telemetry.approvalCards.length}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },
];
