import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOT_LIBRARY,
  DEFAULT_PA_TEMPLATE,
  composeBotInstructions,
  inferBotProfile,
} from '../../contracts/index.ts';
import { buildBotGreetingPrompt, summarizeBotPeer } from '../../server/bots/index.ts';

type DimensionScore = {
  id: string;
  label: string;
  score: number;
  evidence: string;
};

type EvalReport = {
  capturedAt: string;
  label: string;
  overallScore: number;
  dimensions: DimensionScore[];
  inferenceCases: {
    name: string;
    expected: 'specific' | 'vague';
    actualKind: string;
    passed: boolean;
  }[];
};

const root = fileURLToPath(new URL('../../', import.meta.url));
const round1 = (value: number) => Math.round(Math.max(0, Math.min(10, value)) * 10) / 10;

const INFERENCE_BENCHMARK: readonly { name: string; expected: 'specific' | 'vague' }[] = [
  { name: 'PA', expected: 'specific' },
  { name: 'ButlerBot', expected: 'specific' },
  { name: 'FinanceBot', expected: 'specific' },
  { name: 'AccountantBot', expected: 'specific' },
  { name: 'ParentingBot', expected: 'specific' },
  { name: 'HealthBot', expected: 'specific' },
  { name: 'CareerBot', expected: 'specific' },
  { name: 'DevBot', expected: 'specific' },
  { name: 'BusinessBot', expected: 'specific' },
  { name: 'Work PA', expected: 'specific' },
  { name: 'Researcher', expected: 'specific' },
  { name: 'Writer', expected: 'specific' },
  { name: 'Travel Planner', expected: 'specific' },
  { name: 'Meal Planner', expected: 'specific' },
  { name: 'Fitness Coach', expected: 'specific' },
  { name: 'Spanish Tutor', expected: 'specific' },
  { name: 'Contract Reviewer', expected: 'specific' },
  { name: 'Wedding Planner', expected: 'specific' },
  { name: 'Dog Trainer', expected: 'specific' },
  { name: 'Podcast Producer', expected: 'specific' },
  { name: 'Car Maintenance', expected: 'specific' },
  { name: 'Garden Planner', expected: 'specific' },
  { name: 'Deal Hunter', expected: 'specific' },
  { name: 'Event Planner', expected: 'specific' },
  { name: 'Journal Coach', expected: 'specific' },
  { name: 'Meeting Prep', expected: 'specific' },
  { name: 'Home Renovation', expected: 'specific' },
  { name: 'Gift Concierge', expected: 'specific' },
  { name: 'Kestrel', expected: 'vague' },
  { name: 'Milo', expected: 'vague' },
  { name: 'Nova', expected: 'vague' },
  { name: 'Atlas', expected: 'vague' },
  { name: 'Pip', expected: 'vague' },
  { name: 'Echo', expected: 'vague' },
];

function readText(rel: string): string {
  return readFileSync(resolve(root, rel), 'utf8');
}

export function evaluateBotCreation(label = 'current'): EvalReport {
  const peers = ['PA', 'FinanceBot', 'ButlerBot'];
  const inferenceCases = INFERENCE_BENCHMARK.map((item) => {
    const result = inferBotProfile(item.name, peers);
    const isSpecific = result.kind !== 'vague';
    const passed = item.expected === 'specific' ? isSpecific : !isSpecific;
    return {
      name: item.name,
      expected: item.expected,
      actualKind: result.kind,
      passed,
    };
  });
  const deterministicHits = inferenceCases.filter((item) => item.passed).length;
  const deterministicRate = deterministicHits / inferenceCases.length;

  const botRoutes = readText('server/http/bot-routes.ts');
  const hasLiveSuggestEndpoint = botRoutes.includes('/api/v1/bots/suggest');
  const inferenceScore = round1(deterministicRate * 7.5 + (hasLiveSuggestEndpoint ? 2.5 : 0));

  let briefChecksPassed = 0;
  const briefChecksTotal = BOT_LIBRARY.length * 6;
  const forbiddenPii =
    /(?:\/Users\/|\/home\/|\b[\w.+-]+@(?!example\.)[\w.-]+\.[a-z]{2,}\b|\btail[0-9a-f]{4,}\.ts\.net\b|\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+\b)/i;
  for (const template of BOT_LIBRARY) {
    const compiled = composeBotInstructions({
      name: template.name,
      template,
      selectedFocuses: template.defaultFocuses,
      existingBotNames: ['PA', 'ButlerBot', 'FinanceBot'],
    });
    if (compiled.length >= 400) briefChecksPassed += 1;
    if (/quiet|only when|stay quiet/i.test(compiled)) briefChecksPassed += 1;
    if (/approval|never send|never submit|never move|never force-push/i.test(compiled))
      briefChecksPassed += 1;
    if (/propose_setting|inline setting|connect/i.test(compiled)) briefChecksPassed += 1;
    if (/verified|evidence|close|loop|primary source/i.test(compiled)) briefChecksPassed += 1;
    if (!forbiddenPii.test(compiled)) briefChecksPassed += 1;
  }
  const briefScore = round1((briefChecksPassed / briefChecksTotal) * 10);

  const paPrompt = buildBotGreetingPrompt({
    botName: 'PA',
    instructions: DEFAULT_PA_TEMPLATE.instructions,
    firstRun: true,
    hasCustomInstructions: false,
    peers: [],
    unconnectedApps: ['Email (Gmail)', 'Calendar (Google Calendar)'],
    personName: 'Alex',
  });
  const vaguePrompt = buildBotGreetingPrompt({
    botName: 'Kestrel',
    instructions: 'I am Kestrel.',
    firstRun: false,
    hasCustomInstructions: false,
    peers: [summarizeBotPeer('PA', DEFAULT_PA_TEMPLATE.instructions)],
    unconnectedApps: [],
    personName: 'Alex',
  });
  const admissionSubmit = readText('server/conversation/turn/admission-submit.ts');
  const admissionDelivery = readText('server/conversation/turn/admission-delivery.ts');
  const personalApps = readText('server/entry/personal-applications.ts');
  const emptyChat = readText('web/src/chat/EmptyChat.tsx');
  const conversationView = readText('web/src/chat/conversation-view.tsx');

  let greetingPoints = 0;
  if (/first-run welcome/i.test(paPrompt) && /watch their email/i.test(paPrompt))
    greetingPoints += 1.5;
  if (/what gap/i.test(vaguePrompt) && /PA/.test(vaguePrompt)) greetingPoints += 1.5;
  if (/coordinator/.test(admissionDelivery) && /bot-greeting-/.test(admissionDelivery))
    greetingPoints += 1.5;
  if (/bot-greeting-/.test(admissionSubmit)) greetingPoints += 2.0;
  if (/await.*desks\.ensure|await.*greetNewBot|greetingStarted/.test(personalApps))
    greetingPoints += 1.5;
  if (/QuickReplies|greetingReplies|quickReplies/i.test(conversationView)) greetingPoints += 2.0;
  const greetingScore = round1(greetingPoints);

  const newBotDialog = readText('web/src/app/NewBotDialog.tsx');
  const botLibraryPicker = readText('web/src/app/BotLibraryPicker.tsx');
  const firstRun = readText('web/src/app/FirstRun.tsx');
  let uxPoints = 0;
  if (/BotLibraryPicker/.test(newBotDialog)) uxPoints += 1.5;
  if (/InferredRolePanel/.test(newBotDialog)) uxPoints += 1.5;
  if (
    /suggestBot|useBotSuggestion|\/api\/v1\/bots\/suggest/.test(
      newBotDialog + readText('web/src/app/use-bot-draft.ts'),
    )
  )
    uxPoints += 2.0;
  if (/matchingTemplates|matches|matchingLibrary/i.test(botLibraryPicker + newBotDialog))
    uxPoints += 1.5;
  if (/starterPrompts|samplePrompts|preview/i.test(botLibraryPicker)) uxPoints += 1.0;
  if (/starterBotSeeded === false/.test(firstRun)) uxPoints += 1.5;
  if (/greeting|getting ready|PA is/i.test(emptyChat)) uxPoints += 1.0;
  const uxScore = round1(uxPoints);

  const appleLib = readText(
    'apple/Packages/BotroomKit/Sources/BotroomCore/Profile/BotLibrary.swift',
  );
  const appleStore = readText(
    'apple/Packages/BotroomKit/Sources/BotroomCore/Profile/NewBotStore.swift',
  );
  const appleView = readText(
    'apple/Packages/BotroomKit/Sources/BotroomFeatures/NewBot/NewBotView.swift',
  );
  const appleHome = readText('apple/Packages/BotroomKit/Sources/BotroomFeatures/HomeView.swift');
  let parityPoints = 0;
  const appleTemplateCount = (appleLib.match(/BotTemplate\(/g) ?? []).length;
  if (appleTemplateCount >= BOT_LIBRARY.length) parityPoints += 2.5;
  if (/starterBotSeeded/.test(appleStore) && /seedDefaultPAIfNeeded/.test(appleHome))
    parityPoints += 2.5;
  if (/inferredSection/.test(appleView) && /librarySection/.test(appleView)) parityPoints += 2.0;
  const appleExpanded = /\b(wedding|podcast|garden|pet|dog|event|car|deal)\b/i.test(appleLib);
  if (appleExpanded) parityPoints += 1.5;
  if (/suggest\(|\/api\/v1\/bots\/suggest/.test(appleStore)) parityPoints += 1.5;
  const parityScore = round1(parityPoints);

  const dimensions: DimensionScore[] = [
    {
      id: 'inference_accuracy',
      label: 'Name inference breadth & live AI',
      score: inferenceScore,
      evidence: `deterministic=${deterministicHits}/${inferenceCases.length} (${Math.round(deterministicRate * 100)}%), liveSuggest=${hasLiveSuggestEndpoint}`,
    },
    {
      id: 'brief_quality',
      label: 'Generated brief depth & PA discipline',
      score: briefScore,
      evidence: `${briefChecksPassed}/${briefChecksTotal} PA-rubric checks across ${BOT_LIBRARY.length} templates`,
    },
    {
      id: 'greeting_safety_and_flow',
      label: 'Opening greeting craft, race-safety & quick replies',
      score: greetingScore,
      evidence: `ownerSteerGuard=${/bot-greeting-/.test(admissionSubmit)}, quickReplies=${/QuickReplies|greetingReplies|quickReplies/i.test(conversationView)}`,
    },
    {
      id: 'creation_ux_craft',
      label: 'Creation studio & first-run UX craft',
      score: uxScore,
      evidence: `libraryMatchesWhileTyping=${/matchingTemplates|matches|matchingLibrary/i.test(botLibraryPicker + newBotDialog)}, liveSuggestUI=${/suggestBot|useBotSuggestion|\/api\/v1\/bots\/suggest/.test(newBotDialog + readText('web/src/app/use-bot-draft.ts'))}`,
    },
    {
      id: 'apple_parity',
      label: 'Apple iOS/macOS parity',
      score: parityScore,
      evidence: `appleTemplates=${appleTemplateCount}/${BOT_LIBRARY.length}, expandedDomains=${appleExpanded}, liveSuggest=${/suggest\(|\/api\/v1\/bots\/suggest/.test(appleStore)}`,
    },
  ];

  const overallScore = round1(
    dimensions.reduce((sum, item) => sum + item.score, 0) / dimensions.length,
  );
  return {
    capturedAt: new Date().toISOString(),
    label,
    overallScore,
    dimensions,
    inferenceCases,
  };
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const labelIdx = args.indexOf('--label');
  const outIdx = args.indexOf('--out');
  const label = labelIdx >= 0 ? (args[labelIdx + 1] ?? 'current') : 'current';
  const report = evaluateBotCreation(label);
  if (outIdx >= 0 && args[outIdx + 1]) {
    const target = resolve(root, args[outIdx + 1]!);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  console.log(`Bot Creation Benchmark (${report.label}): ${report.overallScore} / 10`);
  for (const dim of report.dimensions) {
    console.log(`  ${dim.label.padEnd(50)} ${dim.score.toFixed(1)} / 10  [${dim.evidence}]`);
  }
  const missed = report.inferenceCases.filter((item) => !item.passed);
  if (missed.length) {
    console.log(
      `Missed inference cases (${missed.length}): ${missed.map((m) => m.name).join(', ')}`,
    );
  }
}
