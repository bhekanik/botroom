import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  BOT_LIBRARY,
  DEFAULT_PA_TEMPLATE,
  availableBotTemplates,
  composeBotInstructions,
  inferBotProfile,
  matchingLibraryTemplates,
} from '../../contracts/index.ts';
import {
  StarterBotState,
  buildBotGreetingPrompt,
  createBotAdmin,
  suggestBotProfile,
  summarizeBotPeer,
} from '../../server/bots/index.ts';
import { Store } from '../../server/store/index.ts';

describe('bot library and name inference', () => {
  it('provides battle-tested templates free of personal details', () => {
    assert.ok(BOT_LIBRARY.length >= 10);
    assert.equal(DEFAULT_PA_TEMPLATE.id, 'pa');
    const forbidden =
      /(?:\/Users\/|\/home\/|\b[\w.+-]+@(?!example\.)[\w.-]+\.[a-z]{2,}\b|\btail[0-9a-f]{4,}\.ts\.net\b|\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+\b)/i;
    for (const template of BOT_LIBRARY) {
      assert.ok(template.instructions.length > 250, `${template.name} brief should be thorough`);
      assert.ok(template.focusOptions.length >= 3, `${template.name} should offer focus options`);
      assert.ok(
        template.starterPrompts.length >= 3,
        `${template.name} should include starter prompts`,
      );
      assert.equal(
        forbidden.test(`${template.name} ${template.tagline} ${template.instructions}`),
        false,
        `${template.name} must not contain private household details`,
      );
    }
  });

  it('infers clear domain roles with focus options and comprehensive briefs', () => {
    const travel = inferBotProfile('Travel Planner', ['PA', 'FinanceBot']);
    assert.equal(travel.kind, 'domain');
    assert.equal(travel.confidence, 'medium');
    assert.match(travel.roleSummary, /travel/i);
    assert.ok(travel.focusOptions.length >= 3);
    assert.match(travel.instructions, /flights/i);
    assert.match(travel.instructions, /PA, FinanceBot/);

    const finance = inferBotProfile('FinanceBot', ['PA']);
    assert.equal(finance.kind, 'template');
    assert.equal(finance.templateId, 'finance');
    assert.equal(finance.confidence, 'high');
    assert.match(finance.instructions, /budget/i);
    assert.match(finance.instructions, /investing/i);
  });

  it('recognizes vague bot names and suggests uncovered library roles', () => {
    const vague = inferBotProfile('Kestrel', ['PA', 'FinanceBot', 'ButlerBot']);
    assert.equal(vague.kind, 'vague');
    assert.equal(vague.confidence, 'low');
    assert.equal(vague.templateId, null);
    assert.ok(vague.uncoveredTemplates.length > 0);
    assert.equal(
      vague.uncoveredTemplates.some((item) => item.id === 'pa' || item.id === 'finance'),
      false,
    );
    assert.match(vague.instructions, /PA, FinanceBot, ButlerBot/);
  });

  it('respects user overrides and custom focus selections when composing instructions', () => {
    const custom = composeBotInstructions({
      name: 'Travel Planner',
      customInstructions: 'Only book direct trains across Europe.',
      selectedFocuses: ['Track visas, luggage rules, bookings, and flight changes'],
    });
    assert.match(custom, /Only book direct trains across Europe\./);
    assert.match(custom, /Priority focus:/);
    assert.match(custom, /Track visas/);
  });

  it('separates already-added templates from recommended library bots', () => {
    const { recommended, alreadyAdded } = availableBotTemplates(['PA', 'BudgetBot']);
    assert.deepEqual(
      alreadyAdded.map((item) => item.id),
      ['pa', 'finance'],
    );
    assert.equal(
      recommended.some((item) => item.id === 'pa' || item.id === 'finance'),
      false,
    );
  });

  it('covers expanded life domains and matches library bots from partial keywords', () => {
    for (const specific of [
      'Wedding Planner',
      'Dog Trainer',
      'Podcast Producer',
      'Car Maintenance',
      'Garden Planner',
      'Deal Hunter',
      'Meeting Prep',
      'Journal Coach',
    ]) {
      const result = inferBotProfile(specific, ['PA']);
      assert.equal(result.kind, 'domain', `${specific} should infer a domain`);
      assert.ok(result.focusOptions.length >= 3);
      assert.match(result.instructions, /inline setting card/i);
      assert.match(result.instructions, /explicit approval/i);
    }

    for (const vague of ['Kestrel', 'Milo', 'Nova', 'Atlas', 'Pip', 'Echo']) {
      assert.equal(inferBotProfile(vague, ['PA']).kind, 'vague', `${vague} should stay vague`);
    }

    const matches = matchingLibraryTemplates('budg', ['PA']);
    assert.equal(matches[0]?.id, 'finance');
  });

  it('supports live model refinement for novel names and falls back cleanly on errors', async () => {
    const libraryFast = await suggestBotProfile({
      name: 'FinanceBot',
      existingBotNames: ['PA'],
      completeModel: async () => {
        throw new Error('should not call model for library template');
      },
    });
    assert.equal(libraryFast.source, 'library');
    assert.equal(libraryFast.templateId, 'finance');

    const modelRefined = await suggestBotProfile({
      name: 'Sommelier',
      existingBotNames: ['PA', 'ButlerBot'],
      completeModel: async () =>
        JSON.stringify({
          specific: true,
          roleSummary: 'Wine pairing, cellar tracking, and bottle sourcing',
          tagline: 'Pairs wines with meals and tracks cellar bottles',
          focusOptions: [
            'Recommend wine pairings for menus and budgets',
            'Track cellar bottles and optimal drinking windows',
            'Compare merchant prices on shortlisted bottles',
          ],
          remitLines: ['Base recommendations on verified vintages and tasting notes'],
          boundaryLine: 'Never place bottle orders without explicit approval.',
        }),
    });
    assert.equal(modelRefined.kind, 'domain');
    assert.equal(modelRefined.source, 'model');
    assert.match(modelRefined.roleSummary, /wine/i);
    assert.match(modelRefined.instructions, /PA, ButlerBot/);
    assert.match(modelRefined.instructions, /inline setting card/i);

    const vagueConfirmed = await suggestBotProfile({
      name: 'Kestrel',
      existingBotNames: ['PA'],
      completeModel: async () => JSON.stringify({ specific: false }),
    });
    assert.equal(vagueConfirmed.kind, 'vague');
    assert.equal(vagueConfirmed.source, 'fallback');

    const errorFallback = await suggestBotProfile({
      name: 'Sommelier',
      existingBotNames: ['PA'],
      completeModel: async () => {
        throw new Error('network down');
      },
    });
    assert.equal(errorFallback.kind, 'vague');
    assert.equal(errorFallback.source, 'fallback');
  });
});

describe('bot greeting prompts', () => {
  it('builds an immediately helpful first-run PA welcome prompt', () => {
    const prompt = buildBotGreetingPrompt({
      botName: 'PA',
      instructions: DEFAULT_PA_TEMPLATE.instructions,
      firstRun: true,
      hasCustomInstructions: false,
      peers: [],
      unconnectedApps: ['Email (Gmail)', 'Calendar (Google Calendar)'],
      personName: 'Alex',
    });
    assert.match(prompt, /first-run welcome for default PA/i);
    assert.match(prompt, /Email \(Gmail\)/);
    assert.match(prompt, /If you connect Email \(Gmail\), I can/i);
    assert.match(prompt, /watch their email/i);
    assert.match(prompt, /Do not call tools on this greeting turn/i);
  });

  it('asks what gap to fill when a newly created bot has a vague name', () => {
    const prompt = buildBotGreetingPrompt({
      botName: 'Kestrel',
      instructions: 'I am Kestrel.',
      firstRun: false,
      hasCustomInstructions: false,
      peers: [
        summarizeBotPeer('PA', DEFAULT_PA_TEMPLATE.instructions),
        summarizeBotPeer('FinanceBot', 'Household budget and investing.'),
      ],
      unconnectedApps: [],
      personName: 'Alex',
    });
    assert.match(prompt, /does not specify a fixed role yet/i);
    assert.match(prompt, /PA/);
    assert.match(prompt, /FinanceBot/);
    assert.match(prompt, /what gap or job/i);
  });
});

describe('starter bot state and bot admin synthesis', () => {
  it('tracks starterBotSeeded across creation and deletion so PA does not respawn', async () => {
    const db = new DatabaseSync(':memory:');
    const state = new StarterBotState(db);
    assert.equal(state.isSeeded('owner'), false);
    state.markSeeded('owner');
    assert.equal(state.isSeeded('owner'), true);
    assert.equal(state.isSeeded('account:other'), false);

    const store = new Store(':memory:');
    const owners = new Map<string, string>();
    const admin = createBotAdmin({
      store,
      privacy: {
        ownsBot: (account, botId) => owners.get(botId) === account,
        canSeeBot: (account, botId) => owners.get(botId) === account,
        canSeeChat: () => true,
        isGroupChat: () => false,
        recordBot: (botId, account) => {
          owners.set(botId, account);
        },
      },
      subscriptions: { choicesOf: () => [{ provider: 'openai', id: 'gpt-6.2-sol' }] },
      choices: [{ provider: 'openai', id: 'gpt-6.2-sol' }],
      histories: { delete() {} },
      deletingBots: new Set(),
      stopTree: async () => {},
      piStorage: {
        db: new DatabaseSync(':memory:'),
      } as unknown as Parameters<typeof createBotAdmin>[0]['piStorage'],
      cloud: { forgetBot: async () => ({ removed: 0, pending: 0, hosts: [] }) },
      pages: { removeBot: async () => {} },
      policy: { revokeBotRules() {} },
      dream: { prune() {} },
      views: new Map(),
      stopEpochs: { delete() {} },
      activeRuns: { delete() {} },
      knowledgeQueries: { delete() {} },
      knowledge: { removeBot() {}, records: () => [] },
      attachments: { directory: '/tmp' },
      live: { touch() {} },
      monitor: async () => ({ entries: [] }),
      defaultModel: () => ({ provider: 'openai', id: 'gpt-6.2-sol' }),
      modelSettings: { job: () => null },
      models: { getModel: () => null },
      customProviders: { piModel: () => null },
      interactions: { initialize() {} },
      openrouter: { catalog: async () => {} },
      preferences: { change() {} },
    });

    assert.equal(admin.starterBotSeeded('owner'), false);
    const bot = admin.createBot(
      {
        name: 'Travel Planner',
        focusOptions: ['Compare direct and best-value flights across dates'],
      },
      'owner',
    );
    assert.equal(admin.starterBotSeeded('owner'), true);
    assert.match(bot.instructions, /Travel Planner/);
    assert.match(bot.instructions, /Compare direct and best-value flights across dates/);
    assert.equal(store.face(bot.id), null);

    const pa = admin.createBot({ name: 'PA', templateId: 'pa' }, 'owner');
    assert.match(pa.instructions, /personal assistant/i);
    assert.match(pa.instructions, /reconcile failed-payment or issue alerts/i);
    assert.match(pa.instructions, /decisions and deadlines first/i);
    assert.match(pa.instructions, /stay quiet/i);
    assert.match(pa.instructions, /stop checking/i);
    assert.match(pa.instructions, /explicit approval/i);
    assert.equal(admin.starterBotSeeded('owner'), true);
  });
});
