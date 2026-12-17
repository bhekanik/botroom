import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export type OutcomeCounts = {
  done: number;
  wait: number;
  blocked: number;
  ask: number;
  continue: number;
};

export type BotBaselineRow = {
  id: string;
  name: string;
  personMessages: number;
  botMessages: number;
  runsTotal: number;
  runsFailed: number;
  outcomes: OutcomeCounts;
  spendUsd: number;
  schedulesEnabled: number;
  arrivalWatches: number;
  webhookTriggers: number;
  expiredCards: number;
  duplicateIntentQuestions: number;
  delegatedIn: number;
  delegatedOut: number;
  postMigrationKnowledge: number;
};

export type ParityGate = {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
};

export type MetricScore = {
  id: string;
  label: string;
  score: number;
  operationalScore: number;
  readinessScore: number;
  evidence: string;
};

export type PaBaselineProfile = {
  calendarEmail?: string;
  inboxBotName?: string;
  paBotName?: string;
  careerBotName?: string;
  devBotName?: string;
  parentingBotName?: string;
  legacyFrontDoorName?: string;
  legacyInvestName?: string;
  financeBotNames?: string[];
  devRepos?: string[];
  staleBriefPatterns?: string[];
  staleSchedulePatterns?: string[];
  remoteNodeBin?: string;
  remoteUser?: string;
};

export type PaBaselineReport = {
  capturedAt: string;
  windowDays: number;
  source: string;
  totals: {
    botCount: number;
    personMessages: number;
    runsTotal: number;
    runsFailed: number;
    outcomes: OutcomeCounts;
    doneRate: number;
    blockedRate: number;
    spendUsd: number;
    expiredCards: number;
    totalCards: number;
    duplicateIntentQuestions: number;
    specialistHandoffs: number;
    totalDelegations: number;
    activePages: number;
    activeWebhookTriggers: number;
    activeUserSkills: number;
    aboutYouDuplicates: number;
    unansweredOwnerTurns: number;
    falseStallHandoffs: number;
    hiddenExpiredCards: number;
    bareScheduleFailures: number;
  };
  parityGates: ParityGate[];
  parityPassed: number;
  parityTotal: number;
  metrics: MetricScore[];
  operationalAverage: number;
  readinessAverage: number;
  overallScore: number;
  bots: BotBaselineRow[];
};

const round1 = (value: number): number => Math.round(Math.max(0, Math.min(10, value)) * 10) / 10;

const safeTableExists = (db: DatabaseSync, name: string): boolean =>
  db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name) !== undefined;

const safeColumnExists = (db: DatabaseSync, table: string, column: string): boolean =>
  safeTableExists(db, table) &&
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some(
    (row) => row.name === column,
  );

const normalizeQuestion = (raw: string): string => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    const text = Array.isArray(parsed)
      ? String((parsed[0] as { question?: unknown } | undefined)?.question ?? raw)
      : String((parsed as { question?: unknown } | null)?.question ?? raw);
    const lower = text.toLowerCase();
    if (lower.includes('calendar') && (lower.includes('which') || lower.includes('account'))) {
      return 'calendar_account_choice';
    }
    return lower
      .replace(/today['’]?s|this morning['’]?s|for your|for the|connected|google /g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .slice(0, 60);
  } catch {
    return raw.toLowerCase().slice(0, 60);
  }
};

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'lives',
  'prefers',
  'uses',
  'has',
  'are',
  'was',
]);

const meaningfulTokens = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));

const countAboutYouDuplicates = (db: DatabaseSync): number => {
  if (!safeTableExists(db, 'about_you')) return 0;
  const rows = db
    .prepare('SELECT category, text FROM about_you WHERE removedAt IS NULL AND forgottenAt IS NULL')
    .all() as { category: string | null; text: string }[];
  const rawTokenSets = rows.map((row) => new Set(meaningfulTokens(row.text)));
  const subjectStopWords = new Set<string>();
  if (rows.length >= 6) {
    const docFreq = new Map<string, number>();
    for (const set of rawTokenSets) {
      for (const token of set) docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
    }
    const minDocs = Math.max(5, Math.ceil(rows.length * 0.3));
    for (const [token, count] of docFreq.entries()) {
      if (count >= minDocs) subjectStopWords.add(token);
    }
  }
  const byCategory = new Map<string, Set<string>[]>();
  let extra = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const category = (row.category ?? '').trim().toLowerCase();
    const tokens = new Set<string>();
    for (const token of rawTokenSets[i]!) {
      if (!subjectStopWords.has(token)) tokens.add(token);
    }
    if (tokens.size === 0) continue;
    const seen = byCategory.get(category) ?? [];
    const isDuplicate = seen.some((prev) => {
      let overlap = 0;
      for (const token of tokens) if (prev.has(token)) overlap += 1;
      const smaller = Math.min(prev.size, tokens.size);
      return smaller > 0 && overlap / smaller >= 0.6;
    });
    if (isDuplicate) extra += 1;
    else {
      seen.push(tokens);
      byCategory.set(category, seen);
    }
  }
  return extra;
};

function defaultProfileFromEnv(
  env: Readonly<Record<string, string | undefined>> = process.env,
): PaBaselineProfile {
  return {
    calendarEmail: env.BOTROOM_PA_CALENDAR_EMAIL?.trim() || undefined,
    inboxBotName: env.BOTROOM_PA_INBOX_BOT?.trim() || undefined,
    devRepos: (env.BOTROOM_PA_DEV_REPOS ?? '')
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
    staleBriefPatterns: (env.BOTROOM_PA_STALE_BRIEF_PATTERNS ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    staleSchedulePatterns: (env.BOTROOM_PA_STALE_SCHEDULE_PATTERNS ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    remoteNodeBin: env.BOTROOM_REMOTE_NODE?.trim() || undefined,
    remoteUser: env.BOTROOM_REMOTE_USER?.trim() || undefined,
  };
}

export function evaluatePaDatabase(
  db: DatabaseSync,
  options: {
    nowMs?: number;
    windowDays?: number;
    source?: string;
    profile?: PaBaselineProfile;
  } = {},
): PaBaselineReport {
  const nowMs = options.nowMs ?? Date.now();
  const windowDays = options.windowDays ?? 14;
  const sinceMs = nowMs - windowDays * 86_400_000;
  const source = options.source ?? 'local';
  const profile: PaBaselineProfile = {
    ...defaultProfileFromEnv(),
    ...options.profile,
  };
  const paName = (profile.paBotName ?? 'pa').toLowerCase();
  const explicitInboxBotName = profile.inboxBotName?.toLowerCase() ?? null;
  const careerName = (profile.careerBotName ?? 'careerbot').toLowerCase();
  const devName = (profile.devBotName ?? 'devbot').toLowerCase();
  const parentingName = (profile.parentingBotName ?? 'parentingbot').toLowerCase();
  const legacyFrontDoorName = (profile.legacyFrontDoorName ?? 'headbot').toLowerCase();
  const legacyInvestName = (profile.legacyInvestName ?? 'investbot').toLowerCase();
  const financeNames = (profile.financeBotNames ?? ['financebot', 'budgetbot']).map((n) =>
    n.toLowerCase(),
  );
  const devRepos = (profile.devRepos ?? []).map((r) => r.toLowerCase()).filter(Boolean);
  const calendarEmail = profile.calendarEmail?.trim().toLowerCase() || null;

  const botRows = db
    .prepare('SELECT id, name, instructions, created FROM bots ORDER BY name COLLATE NOCASE')
    .all() as { id: string; name: string; instructions: string; created: string }[];
  const botById = new Map(botRows.map((b) => [b.id, b]));
  const botByLower = new Map(botRows.map((b) => [b.name.toLowerCase(), b]));
  const inboxBotName =
    explicitInboxBotName ??
    (botByLower.has('inbox pa') ? 'inbox pa' : botByLower.has(paName) ? paName : 'inbox pa');

  const chatToBot = new Map<string, string>();
  if (safeTableExists(db, 'chats')) {
    for (const row of db.prepare('SELECT id, botId FROM chats').all() as {
      id: string;
      botId: string;
    }[]) {
      chatToBot.set(row.id, row.botId);
    }
  }

  const botStats = new Map<string, BotBaselineRow>();
  for (const bot of botRows) {
    botStats.set(bot.id, {
      id: bot.id,
      name: bot.name,
      personMessages: 0,
      botMessages: 0,
      runsTotal: 0,
      runsFailed: 0,
      outcomes: { done: 0, wait: 0, blocked: 0, ask: 0, continue: 0 },
      spendUsd: 0,
      schedulesEnabled: 0,
      arrivalWatches: 0,
      webhookTriggers: 0,
      expiredCards: 0,
      duplicateIntentQuestions: 0,
      delegatedIn: 0,
      delegatedOut: 0,
      postMigrationKnowledge: 0,
    });
  }

  if (safeTableExists(db, 'journal_entries')) {
    const rows = db
      .prepare(
        "SELECT chatId, authorKind, COUNT(*) AS c FROM journal_entries WHERE kind='message' AND createdAt >= ? GROUP BY chatId, authorKind",
      )
      .all(sinceMs) as { chatId: string; authorKind: string; c: number }[];
    for (const row of rows) {
      const stat = botStats.get(chatToBot.get(row.chatId) ?? '');
      if (!stat) continue;
      if (row.authorKind === 'person') stat.personMessages += row.c;
      else if (row.authorKind === 'bot') stat.botMessages += row.c;
    }
  }

  if (safeTableExists(db, 'runs')) {
    const rows = db
      .prepare(
        'SELECT chatId, status, COUNT(*) AS c FROM runs WHERE created >= ? GROUP BY chatId, status',
      )
      .all(sinceMs) as { chatId: string; status: string; c: number }[];
    for (const row of rows) {
      const stat = botStats.get(chatToBot.get(row.chatId) ?? '');
      if (!stat) continue;
      stat.runsTotal += row.c;
      if (row.status === 'failed') stat.runsFailed += row.c;
    }
  }

  if (safeTableExists(db, 'run_outcomes')) {
    const rows = db
      .prepare(
        'SELECT botId, outcome, COUNT(*) AS c FROM run_outcomes WHERE created >= ? GROUP BY botId, outcome',
      )
      .all(sinceMs) as { botId: string; outcome: string; c: number }[];
    for (const row of rows) {
      const stat = botStats.get(row.botId);
      if (!stat) continue;
      if (row.outcome in stat.outcomes) {
        stat.outcomes[row.outcome as keyof OutcomeCounts] += row.c;
      }
    }
  }

  if (safeTableExists(db, 'cost_events')) {
    const rows = db
      .prepare(
        'SELECT botId, COALESCE(SUM(amountMicros), 0) AS micros FROM cost_events WHERE at >= ? GROUP BY botId',
      )
      .all(sinceMs) as { botId: string; micros: number }[];
    for (const row of rows) {
      const stat = botStats.get(row.botId);
      if (stat) stat.spendUsd = Math.round((row.micros / 1_000_000) * 100) / 100;
    }
  }

  const enabledSchedules: { id: string; botId: string; prompt: string; spec: string }[] = [];
  if (safeTableExists(db, 'schedules')) {
    const rows = db
      .prepare('SELECT id, botId, prompt, spec FROM schedules WHERE enabled=1')
      .all() as { id: string; botId: string; prompt: string; spec: string }[];
    for (const row of rows) {
      enabledSchedules.push(row);
      const stat = botStats.get(row.botId);
      if (!stat) continue;
      stat.schedulesEnabled += 1;
      try {
        const parsed = JSON.parse(row.spec) as { type?: string };
        if (parsed.type === 'arrival_watch') stat.arrivalWatches += 1;
      } catch {
        continue;
      }
    }
  }

  let activeWebhookTriggers = 0;
  const triggerRows: { botId: string; name: string; configJson?: string; source?: string }[] = [];
  if (safeTableExists(db, 'webhook_triggers')) {
    const cols = (
      db.prepare('PRAGMA table_info(webhook_triggers)').all() as { name: string }[]
    ).map((c) => c.name);
    const hasEnabled = cols.includes('enabled');
    const hasConfig = cols.includes('configJson');
    const hasSource = cols.includes('source');
    const selectCols = [
      'botId',
      cols.includes('name') ? 'name' : "'' AS name",
      hasConfig ? 'configJson' : "'' AS configJson",
      hasSource ? 'source' : "'' AS source",
    ].join(', ');
    const sql = hasEnabled
      ? `SELECT ${selectCols} FROM webhook_triggers WHERE enabled=1`
      : `SELECT ${selectCols} FROM webhook_triggers`;
    for (const row of db.prepare(sql).all() as {
      botId: string;
      name: string;
      configJson: string;
      source: string;
    }[]) {
      activeWebhookTriggers += 1;
      triggerRows.push(row);
      const stat = botStats.get(row.botId);
      if (stat) stat.webhookTriggers += 1;
    }
  }

  let totalCards = 0;
  let expiredCards = 0;
  if (safeTableExists(db, 'policy_cards')) {
    const rows = db
      .prepare(
        'SELECT chatId, status, COUNT(*) AS c FROM policy_cards WHERE created >= ? GROUP BY chatId, status',
      )
      .all(sinceMs) as { chatId: string; status: string; c: number }[];
    for (const row of rows) {
      totalCards += row.c;
      if (row.status === 'expired') {
        expiredCards += row.c;
        const stat = botStats.get(chatToBot.get(row.chatId) ?? '');
        if (stat) stat.expiredCards += row.c;
      }
    }
  }

  let duplicateIntentQuestions = 0;
  let calendarQuestionDuplicates = 0;
  if (safeTableExists(db, 'intent_questions')) {
    const rows = db
      .prepare('SELECT chatId, payload FROM intent_questions WHERE created >= ?')
      .all(sinceMs) as { chatId: string; payload: string }[];
    const countsByBotKey = new Map<string, number>();
    for (const row of rows) {
      const botId = chatToBot.get(row.chatId) ?? 'unknown';
      const norm = normalizeQuestion(row.payload);
      const key = `${botId}::${norm}`;
      countsByBotKey.set(key, (countsByBotKey.get(key) ?? 0) + 1);
    }
    for (const [key, count] of countsByBotKey.entries()) {
      if (count > 1) {
        const extra = count - 1;
        duplicateIntentQuestions += extra;
        const [botId, norm] = key.split('::');
        const stat = botStats.get(botId ?? '');
        if (stat) stat.duplicateIntentQuestions += extra;
        if ((norm ?? '').includes('calendar')) calendarQuestionDuplicates += extra;
      }
    }
  }

  let totalDelegations = 0;
  let specialistHandoffs = 0;
  if (safeTableExists(db, 'delegated_runs')) {
    const rows = db
      .prepare('SELECT parentChatId, targetBotId FROM delegated_runs WHERE startedAt >= ?')
      .all(sinceMs) as { parentChatId: string; targetBotId: string }[];
    const headId = botByLower.get(legacyFrontDoorName)?.id ?? null;
    const paId = botByLower.get(paName)?.id ?? null;
    for (const row of rows) {
      totalDelegations += 1;
      const fromBot = chatToBot.get(row.parentChatId) ?? null;
      if (fromBot) {
        const fromStat = botStats.get(fromBot);
        if (fromStat) fromStat.delegatedOut += 1;
      }
      const toStat = botStats.get(row.targetBotId);
      if (toStat) toStat.delegatedIn += 1;
      if (fromBot && fromBot !== headId && fromBot !== paId && fromBot !== row.targetBotId) {
        specialistHandoffs += 1;
      }
    }
  }

  if (safeTableExists(db, 'knowledge_index')) {
    for (const row of db.prepare('SELECT botId, record FROM knowledge_index').all() as {
      botId: string;
      record: string;
    }[]) {
      const stat = botStats.get(row.botId);
      if (!stat) continue;
      try {
        const rec = JSON.parse(row.record) as { tags?: string[] };
        const imported = Array.isArray(rec.tags)
          ? rec.tags.some((t) => t.includes('imported/grok-bot'))
          : false;
        if (!imported) stat.postMigrationKnowledge += 1;
      } catch {
        continue;
      }
    }
  }

  const activePagesList: { botId: string; title: string }[] = [];
  if (safeTableExists(db, 'pages')) {
    for (const row of db.prepare('SELECT botId, title FROM pages WHERE removed IS NULL').all() as {
      botId: string;
      title: string;
    }[]) {
      activePagesList.push(row);
    }
  }

  const activeSkillsList: { slug: string; scope: string }[] = [];
  if (safeTableExists(db, 'user_skills')) {
    for (const row of db
      .prepare("SELECT slug, scope FROM user_skills WHERE state='active'")
      .all() as { slug: string; scope: string }[]) {
      activeSkillsList.push(row);
    }
  }

  const aliasMap = new Map<string, string>();
  if (safeTableExists(db, 'bot_aliases')) {
    for (const row of db.prepare('SELECT name, botId FROM bot_aliases').all() as {
      name: string;
      botId: string;
    }[]) {
      aliasMap.set(row.name.toLowerCase(), row.botId);
    }
  }

  const watchSourceCount = safeTableExists(db, 'watch_sources')
    ? (db.prepare('SELECT COUNT(*) AS c FROM watch_sources').get() as { c: number }).c
    : 0;

  const pendingInboxProposals = safeTableExists(db, 'schedule_proposals')
    ? (
        db
          .prepare(
            "SELECT COUNT(*) AS c FROM schedule_proposals sp JOIN chats c ON c.id=sp.chatId JOIN bots b ON b.id=c.botId WHERE LOWER(b.name)=? AND sp.status='pending'",
          )
          .get(inboxBotName) as { c: number }
      ).c
    : 0;

  const bots = [...botStats.values()];
  const totalOutcomes: OutcomeCounts = { done: 0, wait: 0, blocked: 0, ask: 0, continue: 0 };
  let totalPerson = 0;
  let totalRuns = 0;
  let totalFailed = 0;
  let totalSpend = 0;
  let maxBlockedBotSpendShare = 0;

  for (const bot of bots) {
    totalPerson += bot.personMessages;
    totalRuns += bot.runsTotal;
    totalFailed += bot.runsFailed;
    totalSpend += bot.spendUsd;
    totalOutcomes.done += bot.outcomes.done;
    totalOutcomes.wait += bot.outcomes.wait;
    totalOutcomes.blocked += bot.outcomes.blocked;
    totalOutcomes.ask += bot.outcomes.ask;
    totalOutcomes.continue += bot.outcomes.continue;
  }
  totalSpend = Math.round(totalSpend * 100) / 100;

  for (const bot of bots) {
    if (totalSpend > 0 && bot.outcomes.blocked >= 10) {
      maxBlockedBotSpendShare = Math.max(maxBlockedBotSpendShare, bot.spendUsd / totalSpend);
    }
  }

  const totalOutcomeCount =
    totalOutcomes.done +
    totalOutcomes.wait +
    totalOutcomes.blocked +
    totalOutcomes.ask +
    totalOutcomes.continue;
  const doneRate = totalOutcomeCount > 0 ? totalOutcomes.done / totalOutcomeCount : 0;
  const blockedRate = totalOutcomeCount > 0 ? totalOutcomes.blocked / totalOutcomeCount : 0;
  const aboutYouDuplicates = countAboutYouDuplicates(db);

  const customBriefRegexes = (profile.staleBriefPatterns ?? []).map((p) => new RegExp(p, 'i'));
  const customScheduleRegexes = (profile.staleSchedulePatterns ?? []).map(
    (p) => new RegExp(p, 'i'),
  );

  const briefIssues: string[] = [];
  for (const bot of botRows) {
    if (/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.test(bot.instructions))
      briefIssues.push(`${bot.name}: hardcoded stale UUID reference`);
    if (/section 9|00-roles-and-hats\.md/i.test(bot.instructions))
      briefIssues.push(`${bot.name}: dead migration reference`);
    if (customBriefRegexes.some((rx) => rx.test(bot.instructions)))
      briefIssues.push(`${bot.name}: matched stale brief pattern`);
  }

  const staleScheduleIssues: string[] = [];
  const scheduleTitleCounts = new Map<string, number>();
  for (const sched of enabledSchedules) {
    const firstLine = sched.prompt.split('\n')[0]?.trim() ?? '';
    const key = `${sched.botId}::${firstLine.toLowerCase()}`;
    scheduleTitleCounts.set(key, (scheduleTitleCounts.get(key) ?? 0) + 1);
    if (customScheduleRegexes.some((rx) => rx.test(sched.prompt))) {
      staleScheduleIssues.push(`${botById.get(sched.botId)?.name ?? sched.botId}: stale prompt`);
    }
  }
  for (const [key, count] of scheduleTitleCounts.entries()) {
    if (count > 1) {
      const [botId, title] = key.split('::');
      staleScheduleIssues.push(`${botById.get(botId ?? '')?.name ?? botId}: duplicate "${title}"`);
    }
  }

  const paBot = botByLower.get(paName);
  const inboxBot = botByLower.get(inboxBotName);
  const careerBot = botByLower.get(careerName);
  const devBot = botByLower.get(devName);
  const parentingBot = botByLower.get(parentingName);
  const headBot = botByLower.get(legacyFrontDoorName);
  const investBot = botByLower.get(legacyInvestName);
  const financeBot = financeNames.map((name) => botByLower.get(name)).find(Boolean);

  const inboxWatchActive =
    inboxBot !== undefined &&
    pendingInboxProposals === 0 &&
    (enabledSchedules.some(
      (s) => s.botId === inboxBot.id && /inbox|mail/i.test(s.prompt + s.spec),
    ) ||
      triggerRows.some((t) => t.botId === inboxBot.id));

  const devTriggersText =
    devBot === undefined
      ? ''
      : [
          ...triggerRows
            .filter((t) => t.botId === devBot.id)
            .map((t) => `${t.name} ${t.configJson ?? ''}`),
          ...enabledSchedules
            .filter((s) => s.botId === devBot.id)
            .map((s) => `${s.prompt} ${s.spec}`),
        ]
          .join(' ')
          .toLowerCase();
  const devGithubActive =
    devRepos.length > 0
      ? devRepos.every((repo) => devTriggersText.includes(repo))
      : devBot !== undefined &&
        (triggerRows.some((t) => t.botId === devBot.id) ||
          enabledSchedules.some((s) => s.botId === devBot.id));

  const hasBudgetPage = activePagesList.some((p) => /budget/i.test(p.title));
  const hasInvestingPage = activePagesList.some((p) => /invest/i.test(p.title));
  const hasPaperless =
    activeSkillsList.some((s) => /paperless/i.test(s.slug)) ||
    (safeTableExists(db, 'mcp_servers') &&
      (
        db
          .prepare("SELECT COUNT(*) AS c FROM mcp_servers WHERE LOWER(name) LIKE '%paperless%'")
          .get() as { c: number }
      ).c > 0);

  const parentingHasBrokenMailWatch =
    parentingBot !== undefined &&
    enabledSchedules.some((s) => {
      if (s.botId !== parentingBot.id) return false;
      try {
        const parsed = JSON.parse(s.spec) as { type?: string; source?: { tool?: string } };
        return parsed.type === 'arrival_watch' && parsed.source?.tool === 'mail_search';
      } catch {
        return false;
      }
    });

  const calendarPinMatches = (instructions: string) =>
    calendarEmail
      ? instructions.toLowerCase().includes(calendarEmail)
      : /[^\s@]+@[^\s@]+\.[^\s@]+/.test(instructions);
  const paCalendarPinned =
    paBot !== undefined &&
    calendarPinMatches(paBot.instructions) &&
    /never ask/i.test(paBot.instructions);

  const careerCoachingSynced =
    careerBot !== undefined &&
    /coach|cv|resume|negotiat/i.test(careerBot.instructions) &&
    /[£$€]|salary|compensation|remote|hybrid/i.test(careerBot.instructions);

  const frontDoorUnified =
    headBot === undefined && paBot !== undefined && aliasMap.get(legacyFrontDoorName) === paBot.id;

  const financeUnified =
    investBot === undefined &&
    financeBot !== undefined &&
    (aliasMap.get(legacyInvestName) === financeBot.id || /invest/i.test(financeBot.instructions));

  const parityGates: ParityGate[] = [
    {
      id: 'no_broken_arrival_watches',
      label: 'No broken mail arrival watch loops',
      passed: !parentingHasBrokenMailWatch && watchSourceCount === 0,
      detail: parentingHasBrokenMailWatch
        ? 'Parenting bot still has active mail_search arrival_watch schedules.'
        : `watch_sources=${watchSourceCount}`,
    },
    {
      id: 'inbox_watch_active',
      label: 'Inbox watch active with zero pending proposals',
      passed: inboxWatchActive,
      detail: inboxWatchActive
        ? `Inbox bot (${inboxBotName}) has an enabled watch and zero pending proposals.`
        : `pendingProposals=${pendingInboxProposals}`,
    },
    {
      id: 'clean_briefs',
      label: 'Briefs free of stale IDs and migration leftovers',
      passed: briefIssues.length === 0,
      detail: briefIssues.length === 0 ? 'All briefs clean.' : briefIssues.join('; '),
    },
    {
      id: 'no_stale_schedule_prompts',
      label: 'Schedules free of closed tasks and duplicates',
      passed: staleScheduleIssues.length === 0,
      detail:
        staleScheduleIssues.length === 0 ? 'All schedules clean.' : staleScheduleIssues.join('; '),
    },
    {
      id: 'pa_calendar_default_pinned',
      label: 'PA personal calendar default pinned',
      passed: paCalendarPinned,
      detail: paCalendarPinned
        ? `Calendar email pinned; duplicate calendar questions in window=${calendarQuestionDuplicates}`
        : `PA brief lacks an explicit calendar email pin; duplicate calendar questions=${calendarQuestionDuplicates}`,
    },
    {
      id: 'careerbot_coaching_synced',
      label: 'CareerBot brief synced with career coaching and criteria',
      passed: careerCoachingSynced,
      detail: careerCoachingSynced
        ? 'CareerBot brief includes coaching scope and pay/location criteria.'
        : 'CareerBot brief is still a minimal job-hunt stub.',
    },
    {
      id: 'devbot_github_triggers',
      label:
        devRepos.length > 0
          ? `DevBot GitHub monitoring active for ${devRepos.join(', ')}`
          : 'DevBot GitHub monitoring active',
      passed: devGithubActive,
      detail: devGithubActive
        ? devRepos.length > 0
          ? `DevBot covers ${devRepos.join(', ')}.`
          : 'DevBot has active repository triggers or schedules.'
        : devRepos.length > 0
          ? `DevBot lacks active triggers or watches for ${devRepos.join(', ')}.`
          : 'DevBot lacks active repository triggers or watches.',
    },
    {
      id: 'household_pages_live',
      label: 'Household Budget and Investing Pages live in Botroom',
      passed: hasBudgetPage && hasInvestingPage,
      detail: `budgetPage=${hasBudgetPage}, investingPage=${hasInvestingPage}`,
    },
    {
      id: 'paperless_configured',
      label: 'Paperless-ngx archive access configured',
      passed: hasPaperless,
      detail: hasPaperless
        ? 'Paperless-ngx skill or MCP configured.'
        : 'No Paperless-ngx skill or MCP server configured.',
    },
    {
      id: 'about_you_deduplicated',
      label: 'About You memory deduplicated',
      passed: aboutYouDuplicates === 0,
      detail: `duplicateAboutYouEntries=${aboutYouDuplicates}`,
    },
    {
      id: 'roster_front_door_unified',
      label: 'Front-door bot unified with alias',
      passed: frontDoorUnified,
      detail: frontDoorUnified
        ? 'PA owns front door with legacy alias.'
        : 'Front-door bots remain split.',
    },
    {
      id: 'finance_roster_unified',
      label: 'Finance bots unified into one finance bot',
      passed: financeUnified,
      detail: financeUnified
        ? 'Finance bot owns household budget and investing with alias.'
        : 'Finance bots remain split.',
    },
  ];

  const gateById = new Map(parityGates.map((g) => [g.id, g.passed]));
  const gateScore = (ids: string[]): number =>
    round1((ids.filter((id) => gateById.get(id)).length / ids.length) * 10);

  let unansweredOwnerTurns = 0;
  if (safeColumnExists(db, 'journal_entries', 'runId') && safeTableExists(db, 'runs')) {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS c FROM journal_entries p
         JOIN runs r ON r.id = p.runId
         WHERE p.kind = 'message' AND p.authorKind = 'person' AND p.createdAt >= ?
           AND r.status <> 'running'
           AND NOT EXISTS (
             SELECT 1 FROM journal_entries b
             WHERE b.chatId = p.chatId AND b.kind = 'message' AND b.authorKind = 'bot' AND b.runId = p.runId
           )`,
      )
      .get(sinceMs) as { c: number };
    unansweredOwnerTurns = row.c;
  }

  let falseStallHandoffs = 0;
  if (safeTableExists(db, 'helper_runs') && safeColumnExists(db, 'helper_runs', 'goal')) {
    const timeCol = safeColumnExists(db, 'helper_runs', 'created')
      ? 'created'
      : safeColumnExists(db, 'helper_runs', 'createdAt')
        ? 'createdAt'
        : null;
    const rows = (
      timeCol
        ? db.prepare(`SELECT goal FROM helper_runs WHERE ${timeCol} >= ?`).all(sinceMs)
        : db.prepare('SELECT goal FROM helper_runs').all()
    ) as { goal: string | null }[];
    for (const row of rows) {
      if (row.goal && /made the same .* call \d+ times in a row/i.test(row.goal)) {
        falseStallHandoffs += 1;
      }
    }
  }

  let hiddenExpiredCards = 0;
  if (safeTableExists(db, 'policy_cards') && safeColumnExists(db, 'chats', 'parentId')) {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS c FROM policy_cards pc
         JOIN chats c ON c.id = pc.chatId
         WHERE pc.status = 'expired' AND pc.created >= ? AND c.parentId IS NOT NULL`,
      )
      .get(sinceMs) as { c: number };
    hiddenExpiredCards = row.c;
  }

  let bareScheduleFailures = 0;
  if (safeTableExists(db, 'journal_entries')) {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS c FROM journal_entries
         WHERE kind = 'message' AND authorKind = 'bot' AND createdAt >= ?
           AND payloadJson LIKE '%I could not finish this scheduled responsibility%'`,
      )
      .get(sinceMs) as { c: number };
    bareScheduleFailures = row.c;
  }

  const expiredRatio = totalCards > 0 ? expiredCards / totalCards : 0;
  const mentalOp = round1(
    10 -
      expiredRatio * 5 -
      Math.min(4, duplicateIntentQuestions * 0.25) -
      (staleScheduleIssues.length > 0 ? 1.5 : 0) -
      Math.min(3, unansweredOwnerTurns * 1.5) -
      Math.min(2, falseStallHandoffs * 0.5),
  );
  const mentalReady = gateScore([
    'no_broken_arrival_watches',
    'no_stale_schedule_prompts',
    'pa_calendar_default_pinned',
    'roster_front_door_unified',
  ]);

  const loopOp = round1(
    Math.min(10, doneRate * 15) * (1 - Math.min(0.6, blockedRate)) -
      Math.min(4, unansweredOwnerTurns * 2) -
      Math.min(2, falseStallHandoffs * 0.5),
  );
  const loopReady = gateScore([
    'no_broken_arrival_watches',
    'inbox_watch_active',
    'no_stale_schedule_prompts',
    'household_pages_live',
  ]);

  const interruptOp = round1(
    10 -
      Math.min(5, duplicateIntentQuestions * 0.35) -
      Math.min(4, expiredCards * 0.3) -
      Math.min(3, hiddenExpiredCards * 1) -
      Math.min(2, bareScheduleFailures * 0.5),
  );
  const interruptReady = gateScore([
    'no_broken_arrival_watches',
    'pa_calendar_default_pinned',
    'no_stale_schedule_prompts',
  ]);

  const handoffRatio = totalDelegations > 0 ? specialistHandoffs / totalDelegations : 0;
  const judgeOp = round1(4 + Math.min(4, handoffRatio * 10) + (totalFailed === 0 ? 2 : 1));
  const judgeReady = gateScore([
    'clean_briefs',
    'roster_front_door_unified',
    'finance_roster_unified',
  ]);

  const totalNewKnowledge = bots.reduce((sum, b) => sum + b.postMigrationKnowledge, 0);
  const contextOp = round1(
    Math.min(6, totalNewKnowledge / 10) +
      Math.max(0, 4 - aboutYouDuplicates * 0.5 - briefIssues.length * 1),
  );
  const contextReady = gateScore([
    'clean_briefs',
    'careerbot_coaching_synced',
    'about_you_deduplicated',
    'household_pages_live',
  ]);

  const proactiveOp = round1(
    Math.max(1, 6 - blockedRate * 8) + (inboxWatchActive ? 2 : 0) + (devGithubActive ? 2 : 0),
  );
  const proactiveReady = gateScore([
    'inbox_watch_active',
    'devbot_github_triggers',
    'paperless_configured',
    'no_broken_arrival_watches',
  ]);

  const trustOp = round1(8 - maxBlockedBotSpendShare * 8 - (totalFailed > 0 ? 0.5 : 0));
  const trustReady = gateScore([
    'no_broken_arrival_watches',
    'clean_briefs',
    'about_you_deduplicated',
  ]);

  const makeMetric = (
    id: string,
    label: string,
    operationalScore: number,
    readinessScore: number,
    evidence: string,
  ): MetricScore => ({
    id,
    label,
    score: round1((operationalScore + readinessScore) / 2),
    operationalScore,
    readinessScore,
    evidence,
  });

  const metrics: MetricScore[] = [
    makeMetric(
      'mental_load',
      'Mental load reduction',
      mentalOp,
      mentalReady,
      `expiredCards=${expiredCards}/${totalCards}, dupQuestions=${duplicateIntentQuestions}, staleSchedules=${staleScheduleIssues.length}, unansweredTurns=${unansweredOwnerTurns}, falseStalls=${falseStallHandoffs}`,
    ),
    makeMetric(
      'loop_closure',
      'Loop closure',
      loopOp,
      loopReady,
      `done=${totalOutcomes.done}/${totalOutcomeCount} (${(doneRate * 100).toFixed(1)}%), blocked=${totalOutcomes.blocked} (${(blockedRate * 100).toFixed(1)}%), unansweredTurns=${unansweredOwnerTurns}, falseStalls=${falseStallHandoffs}, inboxWatch=${inboxWatchActive}`,
    ),
    makeMetric(
      'interruption_discipline',
      'Interruption discipline',
      interruptOp,
      interruptReady,
      `dupQuestions=${duplicateIntentQuestions} (calendar=${calendarQuestionDuplicates}), expiredCards=${expiredCards}, hiddenExpiredCards=${hiddenExpiredCards}, bareScheduleFailures=${bareScheduleFailures}`,
    ),
    makeMetric(
      'judgement_boundaries',
      'Judgement and boundaries',
      judgeOp,
      judgeReady,
      `specialistHandoffs=${specialistHandoffs}/${totalDelegations}, failedRuns=${totalFailed}, frontDoorUnified=${frontDoorUnified}`,
    ),
    makeMetric(
      'context_compounding',
      'Context compounding',
      contextOp,
      contextReady,
      `postMigrationKnowledge=${totalNewKnowledge}, aboutYouDuplicates=${aboutYouDuplicates}, briefIssues=${briefIssues.length}`,
    ),
    makeMetric(
      'proactive_anticipation',
      'Proactive anticipation',
      proactiveOp,
      proactiveReady,
      `inboxWatch=${inboxWatchActive}, devGithub=${devGithubActive}, paperless=${hasPaperless}, blockedRate=${(blockedRate * 100).toFixed(1)}%`,
    ),
    makeMetric(
      'trust_cost',
      'Trust, discretion, and cost',
      trustOp,
      trustReady,
      `spendUsd=${totalSpend.toFixed(2)}, maxBlockedBotSpendShare=${(maxBlockedBotSpendShare * 100).toFixed(1)}%`,
    ),
  ];

  const operationalAverage = round1(
    metrics.reduce((sum, m) => sum + m.operationalScore, 0) / metrics.length,
  );
  const readinessAverage = round1(
    metrics.reduce((sum, m) => sum + m.readinessScore, 0) / metrics.length,
  );
  const overallScore = round1(metrics.reduce((sum, m) => sum + m.score, 0) / metrics.length);

  return {
    capturedAt: new Date(nowMs).toISOString(),
    windowDays,
    source,
    totals: {
      botCount: bots.length,
      personMessages: totalPerson,
      runsTotal: totalRuns,
      runsFailed: totalFailed,
      outcomes: totalOutcomes,
      doneRate: Math.round(doneRate * 1000) / 1000,
      blockedRate: Math.round(blockedRate * 1000) / 1000,
      spendUsd: totalSpend,
      expiredCards,
      totalCards,
      duplicateIntentQuestions,
      specialistHandoffs,
      totalDelegations,
      activePages: activePagesList.length,
      activeWebhookTriggers,
      activeUserSkills: activeSkillsList.length,
      aboutYouDuplicates,
      unansweredOwnerTurns,
      falseStallHandoffs,
      hiddenExpiredCards,
      bareScheduleFailures,
    },
    parityGates,
    parityPassed: parityGates.filter((g) => g.passed).length,
    parityTotal: parityGates.length,
    metrics,
    operationalAverage,
    readinessAverage,
    overallScore,
    bots,
  };
}

function formatComparison(current: PaBaselineReport, previous: PaBaselineReport): string {
  const lines: string[] = [];
  lines.push(`PA Baseline Diff (${previous.capturedAt} -> ${current.capturedAt})`);
  lines.push(
    `Overall: ${previous.overallScore} -> ${current.overallScore} (${(current.overallScore - previous.overallScore >= 0 ? '+' : '') + (current.overallScore - previous.overallScore).toFixed(1)})`,
  );
  lines.push(
    `Operational: ${previous.operationalAverage} -> ${current.operationalAverage} | Readiness: ${previous.readinessAverage} -> ${current.readinessAverage} | Parity gates: ${previous.parityPassed}/${previous.parityTotal} -> ${current.parityPassed}/${current.parityTotal}`,
  );
  const prevById = new Map(previous.metrics.map((m) => [m.id, m]));
  for (const m of current.metrics) {
    const p = prevById.get(m.id);
    const delta = p ? m.score - p.score : 0;
    const sign = delta >= 0 ? '+' : '';
    lines.push(
      `  ${m.label.padEnd(28)} ${p ? p.score.toFixed(1) : 'n/a'} -> ${m.score.toFixed(1)} (${sign}${delta.toFixed(1)}) [op ${m.operationalScore.toFixed(1)}, ready ${m.readinessScore.toFixed(1)}]`,
    );
  }
  const prevGates = new Map(previous.parityGates.map((g) => [g.id, g.passed]));
  lines.push('Parity gate transitions:');
  for (const g of current.parityGates) {
    const before = prevGates.get(g.id);
    const mark = g.passed ? 'PASS' : 'FAIL';
    const change =
      before === undefined ? '' : before !== g.passed ? ` (was ${before ? 'PASS' : 'FAIL'})` : '';
    lines.push(`  [${mark}] ${g.id}${change}: ${g.detail}`);
  }
  return lines.join('\n');
}

function formatSummary(report: PaBaselineReport): string {
  const lines: string[] = [];
  lines.push(`PA Baseline (${report.source}, ${report.capturedAt}, ${report.windowDays}d window)`);
  lines.push(
    `Overall: ${report.overallScore}/10 | Operational: ${report.operationalAverage}/10 | Readiness: ${report.readinessAverage}/10 | Parity gates: ${report.parityPassed}/${report.parityTotal}`,
  );
  for (const m of report.metrics) {
    lines.push(
      `  ${m.label.padEnd(28)} ${m.score.toFixed(1)}/10 (op ${m.operationalScore.toFixed(1)}, ready ${m.readinessScore.toFixed(1)}) - ${m.evidence}`,
    );
  }
  lines.push('Parity gates:');
  for (const g of report.parityGates) {
    lines.push(`  [${g.passed ? 'PASS' : 'FAIL'}] ${g.id}: ${g.detail}`);
  }
  return lines.join('\n');
}

const shellQuote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;

export function buildRemoteCommand(
  dbPath: string,
  windowDays: number,
  profile: PaBaselineProfile,
): string {
  const remoteNode = profile.remoteNodeBin ?? 'node';
  const remoteUser = profile.remoteUser ?? 'botroom';
  const extraFlags: string[] = [];
  if (profile.calendarEmail) extraFlags.push('--calendar-email', shellQuote(profile.calendarEmail));
  if (profile.inboxBotName) extraFlags.push('--inbox-bot', shellQuote(profile.inboxBotName));
  if (profile.devRepos?.length)
    extraFlags.push('--dev-repos', shellQuote(profile.devRepos.join(',')));
  return [
    `sudo -u ${shellQuote(remoteUser)} ${shellQuote(remoteNode)}`,
    '--input-type=module-typescript',
    '-',
    '--db',
    shellQuote(dbPath),
    '--window-days',
    String(windowDays),
    ...extraFlags,
    '--json',
  ].join(' ');
}

function runRemote(
  host: string,
  dbPath: string,
  windowDays: number,
  profile: PaBaselineProfile,
): PaBaselineReport {
  const scriptPath = fileURLToPath(import.meta.url);
  const scriptContent = readFileSync(scriptPath, 'utf8');
  const remoteCmd = buildRemoteCommand(dbPath, windowDays, profile);
  const output = execFileSync('ssh', ['-o', 'BatchMode=yes', host, remoteCmd], {
    input: scriptContent,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  const parsed = JSON.parse(output) as PaBaselineReport;
  return { ...parsed, source: `${host}:${dbPath}` };
}

function parseArgs(argv: string[]) {
  const args: {
    db?: string;
    ssh?: string;
    windowDays: number;
    json: boolean;
    out?: string;
    compare?: string;
    profilePath?: string;
    profile: PaBaselineProfile;
  } = { windowDays: 14, json: false, profile: {} };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--db') args.db = argv[++i];
    else if (token === '--ssh') args.ssh = argv[++i];
    else if (token === '--window-days') args.windowDays = Number(argv[++i] ?? 14);
    else if (token === '--json') args.json = true;
    else if (token === '--out') args.out = argv[++i];
    else if (token === '--compare') args.compare = argv[++i];
    else if (token === '--profile') args.profilePath = argv[++i];
    else if (token === '--calendar-email') args.profile.calendarEmail = argv[++i];
    else if (token === '--inbox-bot') args.profile.inboxBotName = argv[++i];
    else if (token === '--dev-repos')
      args.profile.devRepos = (argv[++i] ?? '')
        .split(',')
        .map((r) => r.trim())
        .filter(Boolean);
    else if (token === '--remote-node') args.profile.remoteNodeBin = argv[++i];
    else if (token === '--remote-user') args.profile.remoteUser = argv[++i];
  }
  return args;
}

const isMain =
  process.argv[1] === '-' ||
  (process.argv[1] !== undefined &&
    resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url)));

if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const fileProfile = args.profilePath
    ? (JSON.parse(readFileSync(args.profilePath, 'utf8')) as PaBaselineProfile)
    : {};
  const profile: PaBaselineProfile = {
    ...defaultProfileFromEnv(),
    ...fileProfile,
    ...args.profile,
  };
  const dbPath = args.db ?? '/var/lib/botroom/app/app.sqlite';
  const report = args.ssh
    ? runRemote(args.ssh, dbPath, args.windowDays, profile)
    : (() => {
        const db = new DatabaseSync(dbPath, { readOnly: true });
        try {
          return evaluatePaDatabase(db, {
            windowDays: args.windowDays,
            source: dbPath,
            profile,
          });
        } finally {
          db.close();
        }
      })();

  if (args.out) {
    mkdirSync(dirname(args.out), { recursive: true });
    writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else if (args.compare) {
    const previous = JSON.parse(readFileSync(args.compare, 'utf8')) as PaBaselineReport;
    console.log(formatComparison(report, previous));
  } else {
    console.log(formatSummary(report));
  }
}
