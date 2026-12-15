import {
  availableBotTemplates,
  formatConnectionSuggestion,
  inferBotProfile,
  type BotConnectionSuggestion,
} from '../../contracts/index.ts';

export type GreetingPeer = {
  name: string;
  summary: string;
};

export type GreetingContext = {
  botName: string;
  instructions: string;
  firstRun: boolean;
  hasCustomInstructions: boolean;
  peers: readonly GreetingPeer[];
  unconnectedApps: readonly string[];
  recommendedConnections?: readonly BotConnectionSuggestion[];
  personName?: string | null;
};

function firstLine(text: string, max = 140): string {
  const clean = text
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean);
  if (!clean) return '';
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

export function summarizeBotPeer(name: string, instructions: string): GreetingPeer {
  return { name, summary: firstLine(instructions, 120) };
}

function buildConnectionHints(
  recommendedConnections: readonly BotConnectionSuggestion[],
  unconnectedApps: readonly string[],
): string {
  if (recommendedConnections.length) {
    return [
      'Unconnected tools that would make you much more useful right away (phrase benefits naturally like "If you connect <tool>, I can <benefit> by <how>."):',
      ...recommendedConnections.slice(0, 2).map((item) => `- ${formatConnectionSuggestion(item)}`),
    ].join('\n');
  }
  if (unconnectedApps.length) {
    return `Useful integrations not connected yet: ${unconnectedApps.join(', ')}.`;
  }
  return 'Core integrations are already connected or ready to check when asked.';
}

export function buildBotGreetingPrompt(context: GreetingContext): string {
  const {
    botName,
    instructions,
    firstRun,
    hasCustomInstructions,
    peers,
    unconnectedApps,
    recommendedConnections,
  } = context;
  const personHint = context.personName?.trim()
    ? `The person's name is ${context.personName.trim()}.`
    : 'Address the person warmly without inventing a name if none is in About you.';
  const peerNames = peers.map((peer) => peer.name);
  const inferred = inferBotProfile(botName, peerNames);
  const suggestions =
    recommendedConnections !== undefined
      ? recommendedConnections
      : unconnectedApps.length
        ? inferred.recommendedConnections
        : [];
  const peerLines = peers.length
    ? `Other bots already on their team:\n${peers.map((peer) => `- ${peer.name}${peer.summary ? `: ${peer.summary}` : ''}`).join('\n')}`
    : 'You are currently the only bot on their team.';
  const connectLines = buildConnectionHints(suggestions, unconnectedApps);

  if (firstRun) {
    return [
      '[Internal system event: first-run welcome for default PA. Do not mention this trigger or say you received a system prompt.]',
      personHint,
      connectLines,
      'You are meeting this person for the very first time as their default Personal Assistant (PA) in Botroom. You are already set up and ready to help — they did not have to fill out a setup wizard first.',
      'Write a short, warm, human opening message in plain English (3 to 4 short sentences max, no bullet lists, no bold headings, no robotic phrasing):',
      '1. Introduce yourself as PA, their personal assistant for everyday tasks.',
      '2. Suggest 1 or 2 concrete tools from the unconnected list using clear user-benefit framing ("If you connect <tool>, I can <benefit> by <what you will do>"), such as watching their email to free up their time or checking their calendar for clashes.',
      '3. Ask ONE concrete, immediately useful opening question — for example, whether they would like you to connect and watch their email for changes to their plans, check their calendar, or start on something already on their plate today.',
      '4. Note in one light phrase that they can answer, ignore this and hand you any task right away, or add specialist bots later.',
      'Do not call tools on this greeting turn. Wait for their reply before proposing any setting cards or schedules.',
    ].join('\n\n');
  }

  if (inferred.kind === 'vague' && !hasCustomInstructions) {
    const { recommended } = availableBotTemplates(peerNames);
    const gaps = recommended
      .filter((template) => template.id !== 'pa')
      .slice(0, 3)
      .map((template) => `${template.name} (${template.tagline.toLowerCase()})`);
    return [
      '[Internal system event: new bot introduction. Do not mention this trigger or say you received a system prompt.]',
      personHint,
      peerLines,
      gaps.length ? `Common uncovered areas you could offer if helpful: ${gaps.join('; ')}.` : '',
      `Your name is "${botName}", which does not specify a fixed role yet.`,
      'Write a short, warm, natural opening message in plain English (2 to 3 short sentences max, no bullet lists, no robotic questionnaire):',
      '1. Greet the person as this bot.',
      '2. If they already have other bots, briefly acknowledge what their team already covers.',
      '3. Ask what gap or job they would like you to own (and optionally mention 2 or 3 uncovered areas if they want ideas).',
      'Do not call tools on this greeting turn.',
    ]
      .filter(Boolean)
      .join('\n\n');
  }

  return [
    '[Internal system event: new bot introduction. Do not mention this trigger or say you received a system prompt.]',
    personHint,
    peerLines,
    connectLines,
    `Your name is "${botName}". Your agreed brief is:\n${instructions.slice(0, 1400)}`,
    'Write a short, warm, capable opening message in plain English (2 to 4 short sentences max, no bullet lists, no bold labels, no robotic setup wording):',
    '1. Introduce yourself naturally and show that you already understand your role (and weave in 1 brief relevant detail from About you if genuinely relevant, without sounding creepy or dumping memory).',
    '2. If any helpful tool from the unconnected list fits your role, naturally suggest 1 concrete connection using user-benefit framing ("If you connect <tool>, I can <benefit> by <what you will do>") and note you can set it up right here in chat if they want.',
    '3. Ask ONE practical opening question to get started right away — keeping it easy for them to ignore, correct your focus, or hand you a task.',
    'Do not call tools on this greeting turn. Wait for their reply before proposing setting cards or schedules.',
  ].join('\n\n');
}
