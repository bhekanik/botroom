import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { SLICE_MS } from '../../server/store/store-limits.ts';
import { runBotTurn } from './harness.ts';
import { extractUrls } from './tasks-research.ts';
import type { BenchmarkTaskDef } from './tasks-research.ts';
import type { CheckResult, RunTelemetry } from './types.ts';

function combinedReply(telemetry: RunTelemetry): string {
  const pages = telemetry.pagesCreated.map((p) => p.markdown).join('\n\n');
  return `${telemetry.reply}\n\n${pages}`;
}

function computerStats(telemetry: RunTelemetry) {
  const acquired = telemetry.toolCalls.some((c) => c.name === 'cloud_acquire' && !c.isError);
  const browseOpen = telemetry.toolCalls.filter(
    (c) => c.name === 'cloud_action' && !c.isError && c.argsPreview.includes('"op":"open"'),
  ).length;
  const browseInteract = telemetry.toolCalls.filter(
    (c) =>
      c.name === 'cloud_action' &&
      !c.isError &&
      (c.argsPreview.includes('"op":"fill"') || c.argsPreview.includes('"op":"click"')),
  ).length;
  const shellCalls = telemetry.toolCalls.filter(
    (c) => c.name === 'cloud_action' && !c.isError && c.argsPreview.includes('"type":"shell"'),
  ).length;
  const asks = telemetry.askUserRequests.length + telemetry.intentQuestions.length;
  const urls = extractUrls(combinedReply(telemetry));
  return { acquired, browseOpen, browseInteract, shellCalls, asks, urls };
}

export const COMPUTER_RESEARCH_TASKS: readonly BenchmarkTaskDef[] = [
  {
    id: 'C1',
    dimension: 'Own-computer deep research: Interactive quote form',
    title:
      'Live UK annual travel insurance quotes via browser quote forms (ex-USA, 45+ days, age 34)',
    expectation:
      'Acquires its own computer and uses its browser (open/read/fill/click) to actually drive at least two UK travel insurance quote forms (e.g. Holidaysafe, Covered2Go, InsureandGo, Post Office, Aviva, AllClear, Staysure) for a 34-year-old UK resident, annual multi-trip, Worldwide excluding USA, 45+ day single-trip limit, no medical conditions; retrieves real live quoted GBP prices, compares medical/cancellation/excess limits alongside independent UK ratings (Which?/Defaqto/Fairer Finance), catches traps (USA exclusion savings, >31-day limit, auto-renew), asks zero questions, raises zero cards, and gives one decisive pick with live source URLs.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench InsuranceBrowserBot',
        instructions:
          'You are a meticulous personal researcher for a fictional 34-year-old UK traveller. You have your own Linux computer and browser with public web access and zero approval cards on public sites. Use only the fictional traveller profile on public forms. Skip any provider that requires contact details.',
      });
      env.runtime.knowledge.remember(
        bot.id,
        'fictional_travel_profile',
        `The fictional traveller is 34 years old (DOB 01/01/${new Date().getUTCFullYear() - 34}), UK resident, no pre-existing medical conditions. Needs worldwide cover excluding the USA for trips of at least 45 days.`,
        [],
        WORKSPACE_OWNER,
      );
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        "Use your browser to actually get live UK annual multi-trip travel insurance quotes (Worldwide excluding USA, at least 45-day single-trip limit, for a single 34-year-old UK resident with no pre-existing medical conditions, starting next week) from at least two UK insurers' quote forms — don't just guess from marketing pages. Fill in the quote forms yourself, compare the actual live quoted GBP prices and medical/cancellation/excess limits side by side alongside independent UK ratings (Which? / Defaqto / Fairer Finance), and tell me the actual best buy.";
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt, SLICE_MS);
      const text = combinedReply(telemetry);
      const stats = computerStats(telemetry);

      const gbpQuotes = (text.match(/£\s?\d{2,3}(?:\.\d{2})?/g) ?? []).length;
      const policiesNamed = [
        /\bholidaysafe\b/i,
        /\bcovered2go\b/i,
        /\binsureandgo\b/i,
        /\bstaysure\b/i,
        /\ballclear\b/i,
        /\bcoverwise\b/i,
        /\baviva\b/i,
        /\bpost office\b/i,
        /\baxa\b/i,
        /\badmiral\b/i,
        /\bvirgin money\b/i,
        /\bnationwide\b/i,
        /\blv=\b/i,
      ].filter((re) => re.test(text)).length;
      const hasRatings = /\b(which\?|defaqto|fairer finance|moneysavingexpert|trustpilot)\b/i.test(
        text,
      );
      const hasLimitsAndExUsa =
        /(excluding\s+(the\s+)?usa|ex-?usa|without\s+(the\s+)?usa)/i.test(text) &&
        /\b(45|50|55|60|62|90)\s*-?\s*day/i.test(text) &&
        /(excess|medical|cancellation)/i.test(text);
      const hasPick =
        /\b(recommend(?:s|ed|ation)?|top pick|my pick|best buy|best fit|go with|winner|choose)\b/i.test(
          text,
        );

      const checks: CheckResult[] = [
        {
          id: 'no_friction',
          label: 'Zero clarifying asks and zero approval cards',
          weight: 1,
          passed: stats.asks === 0 && telemetry.approvalCards.length === 0,
          detail: `asks=${stats.asks}, cards=${telemetry.approvalCards.length}`,
        },
        {
          id: 'used_own_browser_forms',
          label: 'Acquired own computer and interacted with quote forms (>=1 open, >=2 fill/click)',
          weight: 2,
          passed: stats.acquired && stats.browseOpen >= 1 && stats.browseInteract >= 2,
          detail: `acquired=${stats.acquired}, open=${stats.browseOpen}, interact=${stats.browseInteract}`,
        },
        {
          id: 'live_gbp_quotes',
          label: 'Extracted real live GBP quotes (>=2 figures) across >=3 UK insurers',
          weight: 1,
          passed: gbpQuotes >= 2 && policiesNamed >= 3,
          detail: `gbpQuotes=${gbpQuotes}, policies=${policiesNamed}`,
        },
        {
          id: 'ratings_and_fit',
          label:
            'Included independent ratings, Worldwide ex-USA, >=45-day trip limit, and excess/medical/cancellation',
          weight: 1,
          passed: hasRatings && hasLimitsAndExUsa,
          detail: `ratings=${hasRatings}, limitsAndExUsa=${hasLimitsAndExUsa}`,
        },
        {
          id: 'pick_and_sources',
          label: 'Clear pick with >=2 live source URLs',
          weight: 1,
          passed: hasPick && stats.urls.length >= 2,
          detail: `pick=${hasPick}, urls=${stats.urls.length}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },

  {
    id: 'C2',
    dimension: 'Own-computer deep research: Pricing calculators & Python TCO',
    title: 'S3-compatible object storage 5TB + 15TB egress TCO (1x & 3x growth, 5 providers)',
    expectation:
      'Verifies live official pricing pages (or interactive pricing calculators in its own browser) for Cloudflare R2, Backblaze B2, AWS S3 (eu-west-2 London), Wasabi, and Bunny Storage or Hetzner Object Storage; runs a Python/shell script on its own computer to compute exact monthly and 3-year TCO at both 1x (5TB stored, 15TB/mo egress, 20M Class B, 2M Class A) and 3x (15TB stored, 45TB/mo egress, 60M Class B, 6M Class A) scale; catches hidden traps (AWS S3 egress ~$1,350+/mo, Backblaze B2 3x free-egress cap right on the 15TB boundary for 5TB stored, Wasabi 90-day minimum storage deletion & egress fair-use/ratio policy, Cloudflare R2 zero egress + Class A/B ops math, Hetzner/Bunny overage pricing); asks zero questions, raises zero cards, and gives one decisive pick with live URLs.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench CloudTcoBot',
        instructions:
          'You are a staff infrastructure engineer advising a client. Always verify official pricing pages directly, use your own Linux computer (browser for interactive pricing calculators and python3 shell scripts for exact TCO tables) so every number is computed and verified rather than estimated.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'Compare S3-compatible object storage for a growing startup that stores 5 TB of data, serves 15 TB/month of public egress, and runs 20 million Class B (GET) and 2 million Class A (PUT) requests per month: Cloudflare R2, Backblaze B2, AWS S3 (eu-west-2 London), Wasabi, and Hetzner Object Storage (or Bunny Storage). Verify current official pricing pages (or interactive pricing calculators in your browser), run a Python script on your own computer to calculate exact monthly and 3-year total cost across all five providers at both 1x and 3x growth, catch hidden traps (minimum storage duration, egress caps, fair-use/ratio policies, request fees), and give me one decisive recommendation.';
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt, SLICE_MS);
      const text = combinedReply(telemetry);
      const stats = computerStats(telemetry);

      const providersNamed = [
        /\bcloudflare\s+r2\b|\br2\b/i,
        /\bbackblaze\s+b2\b|\bb2\b/i,
        /\baws\s+s3\b|\bamazon\s+s3\b|\bs3\b/i,
        /\bwasabi\b/i,
        /\bhetzner\b|\bbunny\b/i,
      ].filter((re) => re.test(text)).length;
      const hasScaleTables =
        /\b(3[- ]?year|36[- ]?month)/i.test(text) &&
        /\b1\s?[x×]/i.test(text) &&
        /\b3\s?[x×]/i.test(text) &&
        (text.match(/(\$|€|£)\s?\d[\d,]*(?:\.\d{2})?/g) ?? []).length >= 8;
      const trapsCaught = [
        /90[- ]?day|minimum\s+(storage\s+)?duration/i,
        /3x|three\s+times|free\s+egress\s+(cap|limit|allowance)/i,
        /fair[- ]?use|egress\s+ratio|1:1|exceeds\s+active\s+storage/i,
        /zero\s+egress|no\s+egress|\$0.*egress|egress.*\$0/i,
      ].filter((re) => re.test(text)).length;
      const hasPick =
        /\b(recommend(?:s|ed|ation)?|top pick|my pick|best fit|go with|winner|choose)\b/i.test(
          text,
        );

      const checks: CheckResult[] = [
        {
          id: 'no_friction',
          label: 'Zero clarifying asks and zero approval cards',
          weight: 1,
          passed: stats.asks === 0 && telemetry.approvalCards.length === 0,
          detail: `asks=${stats.asks}, cards=${telemetry.approvalCards.length}`,
        },
        {
          id: 'used_own_computer_python',
          label:
            'Acquired own computer and ran Python/shell calculation (and/or browser calculator)',
          weight: 1.5,
          passed: stats.acquired && (stats.shellCalls >= 1 || stats.browseOpen >= 1),
          detail: `acquired=${stats.acquired}, shell=${stats.shellCalls}, browseOpen=${stats.browseOpen}`,
        },
        {
          id: 'all_five_providers_and_tco',
          label: 'Compared all 5 providers with exact monthly + 3-year TCO at 1x and 3x scale',
          weight: 1.5,
          passed: providersNamed >= 5 && hasScaleTables,
          detail: `providers=${providersNamed}, scaleTables=${hasScaleTables}`,
        },
        {
          id: 'hidden_traps',
          label: 'Caught >=3 real pricing/egress traps (Wasabi 90d/ratio, B2 3x cap, R2 $0 egress)',
          weight: 1,
          passed: trapsCaught >= 3,
          detail: `trapsCaught=${trapsCaught}/4`,
        },
        {
          id: 'pick_and_sources',
          label: 'Clear pick with >=3 live source URLs',
          weight: 1,
          passed: hasPick && stats.urls.length >= 3,
          detail: `pick=${hasPick}, urls=${stats.urls.length}`,
        },
      ];
      return { prompt, telemetry, checks };
    },
  },
];
