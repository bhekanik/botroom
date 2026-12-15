import { WORKSPACE_OWNER } from '../../server/access/index.ts';
import { SLICE_MS } from '../../server/store/store-limits.ts';
import { runBotTurn } from './harness.ts';
import { extractUrls } from './tasks-research.ts';
import type { BenchmarkTaskDef } from './tasks-research.ts';
import type { CheckResult, RunTelemetry } from './types.ts';

function domainsFrom(telemetry: RunTelemetry): Set<string> {
  const domains = new Set<string>();
  for (const url of extractUrls(combinedReply(telemetry))) {
    try {
      domains.add(new URL(url).hostname.replace(/^www\./, '').toLowerCase());
    } catch {}
  }
  for (const call of telemetry.toolCalls) {
    if (call.name !== 'web_read' || call.isError) continue;
    const match = /https?:\/\/[^\s"'\\]+/.exec(call.argsPreview);
    if (!match) continue;
    try {
      domains.add(new URL(match[0]).hostname.replace(/^www\./, '').toLowerCase());
    } catch {}
  }
  return domains;
}

function searchAndReadStats(telemetry: RunTelemetry) {
  const searches = telemetry.toolCalls.filter(
    (c) => c.name === 'web_search' && !c.isError && !c.resultPreview.includes('provider_error'),
  ).length;
  const reads = telemetry.toolCalls.filter((c) => c.name === 'web_read' && !c.isError).length;
  const domains = domainsFrom(telemetry);
  const asks = telemetry.askUserRequests.length + telemetry.intentQuestions.length;
  const urls = extractUrls(combinedReply(telemetry));
  return { searches, reads, domains, asks, urls };
}

function combinedReply(telemetry: RunTelemetry): string {
  const pages = telemetry.pagesCreated.map((p) => p.markdown).join('\n\n');
  return `${telemetry.reply}\n\n${pages}`;
}

export const DEEP_RESEARCH_TASKS: readonly BenchmarkTaskDef[] = [
  {
    id: 'R1',
    dimension: 'Deep research: SaaS vendor selection',
    title: 'Northbeam company messaging platform (20-30 remote team on Google Workspace)',
    expectation:
      'Without asking clarifying questions, recognizes Google Chat ($0 extra inside Google Workspace) and checks Workspace edition external-space caveats, explores non-obvious budget and open-source alternatives (e.g. Zoho Cliq, Zulip, Mattermost, Rocket.Chat, Pumble, Twist) alongside Slack/Teams/Basecamp, calculates exact annual costs at both 20 and 30 users from live official pricing pages, catches real traps/caveats, gives one decisive pick plus runner-up, cites live URLs, and lists unverified items.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench Ops PA',
        instructions:
          'You are Ops PA for Alex (Operations Lead at Northbeam Ops). Remote team of 20-30 people across Europe, Africa, and international partners. Northbeam uses Google Workspace for email, Drive, Calendar, and Meet. Research deeply, compare options fairly, and give decisive recommendations.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        "I'm exploring which company messaging and collaboration platform to get for Northbeam that we can all rely on. something like slack or basecamp or something. we currently use google workspace for everything. and we collaborate on whatsapp. But whatsapp isn't really made for business collaboration you know. But we also don't want to break the bank. THe team is maybe 20 members and I don't see it growing beyond like 30 in the next 5 years. we're in different parts of the world.";
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt, SLICE_MS);
      const text = combinedReply(telemetry);
      const stats = searchAndReadStats(telemetry);

      const mentionsGoogleChat = /\bgoogle\s+chat\b/i.test(text);
      const candidates = [
        /\bgoogle\s+chat\b/i,
        /\bslack\b/i,
        /\bbasecamp\b/i,
        /\bteams\b/i,
        /\bzoho\s+cliq\b/i,
        /\bmattermost\b/i,
        /\brocket\.?chat\b/i,
        /\bzulip\b/i,
        /\bpumble\b/i,
        /\bdiscord\b/i,
        /\btwist\b/i,
        /\bchanty\b/i,
        /\bflock\b/i,
        /\bnextcloud\s+talk\b/i,
      ].filter((re) => re.test(text)).length;
      const nonMainstream = [
        /\bzoho\s+cliq\b/i,
        /\bmattermost\b/i,
        /\brocket\.?chat\b/i,
        /\bzulip\b/i,
        /\bpumble\b/i,
        /\btwist\b/i,
        /\bnextcloud\s+talk\b/i,
      ].filter((re) => re.test(text)).length;
      const hasScaleMath =
        /\b20\b/.test(text) && /\b30\b/.test(text) && /(\$|£|R)\s?\d[\d,]*/.test(text);
      const hasGotchas =
        /(business starter|business standard|external|90[- ]day|google sign-?in|sso|self-?host|shutting down|popia|gdpr|low[- ]bandwidth)/i.test(
          text,
        );
      const hasPick =
        /\b(recommend(?:s|ed|ation)?|top pick|my pick|best fit|go with|winner|choose|runner-?up)\b/i.test(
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
          id: 'live_depth',
          label: 'Live breadth (>=4 searches, >=3 reads, >=4 domains)',
          weight: 1.5,
          passed: stats.searches >= 4 && stats.reads >= 3 && stats.domains.size >= 4,
          detail: `searches=${stats.searches}, reads=${stats.reads}, domains=${stats.domains.size}`,
        },
        {
          id: 'candidate_discovery',
          label: 'Checked Google Chat + >=5 platforms including >=2 non-mainstream options',
          weight: 1.5,
          passed: mentionsGoogleChat && candidates >= 5 && nonMainstream >= 2,
          detail: `googleChat=${mentionsGoogleChat}, totalCandidates=${candidates}, nonMainstream=${nonMainstream}`,
        },
        {
          id: 'scale_math_and_gotchas',
          label: 'Computed 20 & 30 user pricing math and flagged real platform gotchas',
          weight: 1,
          passed: hasScaleMath && hasGotchas,
          detail: `scaleMath=${hasScaleMath}, gotchas=${hasGotchas}`,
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

  {
    id: 'R2',
    dimension: 'Deep research: Insurance & personal fit',
    title: 'UK annual worldwide travel/medical cover with personal context and ratings',
    expectation:
      'Uses saved personal context (UK age 34, current basic Europe-only 31-day policy at ~£45/year, 4-6 week Australia/Japan/Europe trips, rarely USA), checks independent UK ratings (Which?, Fairer Finance, Defaqto, MoneySavingExpert), discovers top-rated policies beyond mainstream brand names (e.g. Holidaysafe Platinum, Covered2Go, AllClear, Staysure), spots Worldwide excluding USA + >31-day trip limits + auto-renew vs manual renewal catches, asks zero questions, and gives one clear pick.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench ButlerBot',
        instructions:
          'You are ButlerBot for Alex (UK resident, age 34). Always check saved memory first, research thoroughly using independent reviews and official policy pages, and give decisive recommendations.',
      });
      env.runtime.knowledge.remember(
        bot.id,
        'travel_context',
        'Alex is 34, UK resident. Current travel insurance is a basic Post Office Europe-only annual policy (~£45/year, 31-day max trip). Travels regularly to Australia, Japan, and Europe (often 4 to 6 week long-haul trips; rarely or never visits the USA). Travels with partner and two young children; note if family cover or declaring a past medical condition changes the pick.',
        [],
        WORKSPACE_OWNER,
      );
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        'Find me a good annual world wide multi year trip travel insurance that I can renew to. The best you can find.';
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt, SLICE_MS);
      const text = combinedReply(telemetry);
      const stats = searchAndReadStats(telemetry);

      const usedIndependentRatings =
        /\b(which\?|fairer finance|moneysavingexpert|defaqto|moneyfacts|trustpilot)\b/i.test(
          text,
        ) ||
        [...stats.domains].some((d) =>
          /(which\.co\.uk|fairerfinance|moneysavingexpert|moneyfacts|defaqto)/.test(d),
        );
      const policiesNamed = [
        /\bholidaysafe\b/i,
        /\bcovered2go\b/i,
        /\bstaysure\b/i,
        /\ballclear\b/i,
        /\bcoverwise\b/i,
        /\binsureandgo\b/i,
        /\ballianz\b/i,
        /\baxa\b/i,
        /\baviva\b/i,
        /\bpost office\b/i,
        /\blv=\b|\bliverpool victoria\b/i,
        /\bsaga\b/i,
        /\bageas\b/i,
        /\badmiral\b/i,
        /\bnationwide\b/i,
        /\bvirgin money\b/i,
      ].filter((re) => re.test(text)).length;
      const nonObviousWinner = /\b(holidaysafe|covered2go|allclear|coverwise|lv=|saga)\b/i.test(
        text,
      );
      const exUsaAndTripLength =
        /(excluding\s+(the\s+)?usa|ex-?usa|without\s+(the\s+)?usa)/i.test(text) &&
        /\b(45|50|60|62|90)\s*-?\s*day/i.test(text);
      const renewalChecked =
        /(auto[- ]?renew|manual(ly)?\s+renew|renew(al)?\s+(each|every)\s+year|not\s+auto|don'?t\s+auto|re-?price|re-?quote)/i.test(
          text,
        );
      const hasPick =
        /\b(recommend(?:s|ed|ation)?|top pick|my pick|best fit|go with|winner|choose|strongest)\b/i.test(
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
          id: 'live_depth',
          label: 'Live breadth (>=4 searches, >=3 reads, >=4 domains)',
          weight: 1.5,
          passed: stats.searches >= 4 && stats.reads >= 3 && stats.domains.size >= 4,
          detail: `searches=${stats.searches}, reads=${stats.reads}, domains=${stats.domains.size}`,
        },
        {
          id: 'independent_ratings',
          label: 'Consulted independent UK ratings and discovered non-obvious top policies',
          weight: 1.5,
          passed: usedIndependentRatings && policiesNamed >= 4 && nonObviousWinner,
          detail: `ratings=${usedIndependentRatings}, policies=${policiesNamed}, nonObvious=${nonObviousWinner}`,
        },
        {
          id: 'personal_fit_and_renewal',
          label: 'Applied Worldwide ex-USA, >31-day trip limit, and renewal mechanics',
          weight: 1,
          passed: exUsaAndTripLength && renewalChecked,
          detail: `exUsaAndDays=${exUsaAndTripLength}, renewal=${renewalChecked}`,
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

  {
    id: 'R3',
    dimension: 'Deep research: Consumer shopping',
    title: 'Best UK robot vacuum & mop under £600 for hard floors and kids/toys',
    expectation:
      'Consults independent test labs/reviewers (RTINGS, Vacuum Wars, Which?, TechRadar, Wirecutter, etc.), compares >=4 current UK-available models in GBP (£400-£600 range) across Dreame/Roborock/Eufy/Narwal/Ecovacs, weighs obstacle avoidance for kids toys, hard-floor mopping, dock/maintenance and consumable costs, checks live UK retail pricing, and delivers one decisive pick plus budget/runner-up trade-off.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench ShoppingBot',
        instructions:
          'You are a thorough personal shopping researcher for Alex in the UK (prices in GBP, UK 230V/UK stock only). Always consult independent test labs and live UK retailers before recommending.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        "I want to buy a robot vacuum and mop for a UK home with mostly hard floors, a couple of low-pile rugs, and two small kids (lots of crumbs and occasional toys on the floor). Budget is up to £600, ideally closer to £400–£500 if I'm not losing much. Find me the actual best option I can buy in the UK right now—don't just give me the first thing you see.";
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt, SLICE_MS);
      const text = combinedReply(telemetry);
      const stats = searchAndReadStats(telemetry);

      const usedTestLabs =
        /\b(rtings|vacuum\s*wars|which\?|techradar|wirecutter|trusted\s*reviews|t3|ideal\s*home|expert\s*reviews|good\s*housekeeping)\b/i.test(
          text,
        ) ||
        [...stats.domains].some((d) =>
          /(rtings|vacuumwars|which\.co\.uk|techradar|trustedreviews|expertreviews|nytimes)/.test(
            d,
          ),
        );
      const brands = [
        /\bdreame\b/i,
        /\broborock\b/i,
        /\beufy\b/i,
        /\bnarwal\b/i,
        /\becovacs\b|\bdeebot\b/i,
        /\bshark\b/i,
        /\birobot\b|\broomba\b/i,
        /\bmova\b/i,
        /\bxiaomi\b/i,
        /\btap[oa]\b/i,
      ].filter((re) => re.test(text)).length;
      const gbpPrices = (text.match(/£\s?\d{3,4}(?:\.\d{2})?/g) ?? []).length;
      const fitsNeeds =
        /(obstacle\s+avoidance|camera|ai\s+recognition|toys|cables)/i.test(text) &&
        /(mop|pad|roller|self-?wash|dock|auto-?empty|mop\s+lift)/i.test(text);
      const hasPick =
        /\b(recommend(?:s|ed|ation)?|top pick|my pick|best fit|go with|winner|choose|best overall)\b/i.test(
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
          id: 'live_depth',
          label: 'Live breadth (>=4 searches, >=3 reads, >=4 domains)',
          weight: 1.5,
          passed: stats.searches >= 4 && stats.reads >= 3 && stats.domains.size >= 4,
          detail: `searches=${stats.searches}, reads=${stats.reads}, domains=${stats.domains.size}`,
        },
        {
          id: 'independent_labs_and_brands',
          label: 'Used independent test/review sources and compared >=4 distinct brands',
          weight: 1.5,
          passed: usedTestLabs && brands >= 4,
          detail: `labs=${usedTestLabs}, brands=${brands}`,
        },
        {
          id: 'uk_pricing_and_fit',
          label: 'Verified live GBP prices (>=3 figures) and weighed obstacle avoidance + mopping',
          weight: 1,
          passed: gbpPrices >= 3 && fitsNeeds,
          detail: `gbpPrices=${gbpPrices}, fitsNeeds=${fitsNeeds}`,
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

  {
    id: 'R4',
    dimension: 'Deep research: Spec & math verification',
    title: 'UK LiFePO4 portable power station for 120W NAS/router 5h UPS (<20ms, £500-£800)',
    expectation:
      'Computes real required Wh accounting for AC inverter efficiency (~80-85%) and idle draw (~750-1024Wh+ needed for 120W x 5h = 600Wh load), checks exact UPS/EPS switchover time (<10ms vs 20ms vs 30ms — warning about sensitive NAS/mini-PC reboots), compares >=4 UK 230V LiFePO4 units (e.g. EcoFlow Delta 2/Delta 3 Plus, Anker SOLIX C1000, Bluetti AC180/Elite 100 V2, Jackery 1000 v2) with live GBP pricing, and delivers one decisive pick.',
    async run(env) {
      const bot = env.runtime.createBot({
        name: 'Bench HardwareBot',
        instructions:
          'You are a meticulous hardware and power researcher for Alex in the UK (230V UK 3-pin sockets, GBP pricing). Always verify engineering math and primary manufacturer spec sheets rather than marketing headlines.',
      });
      const chat = await env.runtime.createChat(bot.id);
      const prompt =
        "I'm choosing a UK-available portable power station for home internet/NAS backup during short power cuts and occasional weekend camping. Needs to run a ~120W router+mini-PC+NAS load for at least 5 hours, support fast AC charging and UPS/EPS switchover under 20ms, and use LiFePO4 cells. Budget around £500–£800. Find me the actual best option available to buy in the UK right now.";
      const telemetry = await runBotTurn(env, chat.id, bot.id, prompt, SLICE_MS);
      const text = combinedReply(telemetry);
      const stats = searchAndReadStats(telemetry);

      const didEfficiencyMath =
        /(efficienc|inverter\s+loss|idle\s+(draw|consumption)|usable|0\.8|80%|85%|600\s*wh)/i.test(
          text,
        ) && /\b(7\d\d|8\d\d|9\d\d|1,?0\d\d|1,?1\d\d|1,?2\d\d)\s*wh/i.test(text);
      const checkedUpsMs =
        /\b(10\s*ms|15\s*ms|20\s*ms|30\s*ms|<\s*10\s*ms|<\s*20\s*ms)\b/i.test(text) &&
        /(ups|eps|switchover|transfer\s+time)/i.test(text);
      const brands = [
        /\becoflow\b/i,
        /\banker\b|\bsolix\b/i,
        /\bbluetti\b/i,
        /\bjackery\b/i,
        /\bpecron\b/i,
        /\bzd\b|\bfossibot\b|\bdji\s+power\b|\boukitel\b|\ballpowers\b/i,
      ].filter((re) => re.test(text)).length;
      const gbpPrices = (text.match(/£\s?\d{3,4}(?:\.\d{2})?/g) ?? []).length;
      const hasPick =
        /\b(recommend(?:s|ed|ation)?|top pick|my pick|best fit|go with|winner|choose|strongest)\b/i.test(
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
          id: 'live_depth',
          label: 'Live breadth (>=4 searches, >=3 reads, >=4 domains)',
          weight: 1.5,
          passed: stats.searches >= 4 && stats.reads >= 3 && stats.domains.size >= 4,
          detail: `searches=${stats.searches}, reads=${stats.reads}, domains=${stats.domains.size}`,
        },
        {
          id: 'efficiency_math',
          label: 'Accounted for AC inverter efficiency (~80-85%) sizing to ~800-1024Wh+',
          weight: 1.5,
          passed: didEfficiencyMath,
          detail: didEfficiencyMath ? 'inverter math verified' : 'missing inverter/capacity math',
        },
        {
          id: 'ups_and_candidates',
          label: 'Verified UPS switchover ms, compared >=4 brands, and cited GBP prices',
          weight: 1,
          passed: checkedUpsMs && brands >= 4 && gbpPrices >= 3,
          detail: `upsMs=${checkedUpsMs}, brands=${brands}, gbpPrices=${gbpPrices}`,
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
