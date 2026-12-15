import {
  BOT_LIBRARY,
  availableBotTemplates,
  findBotTemplate,
  formatConnectionSuggestion,
  type BotConnectionSuggestion,
  type BotTemplate,
  type BotTemplateFace,
} from './bot-library.ts';
import { CUSTOM_DOMAIN_RULES, type CustomDomainRule } from './bot-domains.ts';

export type InferredBotProfile = {
  kind: 'template' | 'domain' | 'vague';
  confidence: 'high' | 'medium' | 'low';
  templateId: string | null;
  roleSummary: string;
  tagline: string;
  suggestedFace: BotTemplateFace | null;
  focusOptions: readonly string[];
  defaultFocuses: readonly string[];
  instructions: string;
  uncoveredTemplates: BotTemplate[];
  recommendedConnections: readonly BotConnectionSuggestion[];
};

const normalize = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

function scoreTemplateMatch(cleaned: string, words: Set<string>, template: BotTemplate): number {
  let score = 0;
  const normName = normalize(template.name);
  if (cleaned === normName) return 20;
  if (normName.startsWith(cleaned) && cleaned.length >= 2) score += 6;
  for (const alias of template.aliases) {
    const normAlias = normalize(alias);
    if (!normAlias) continue;
    if (cleaned === normAlias) return 18;
    if (normAlias.startsWith(cleaned) && cleaned.length >= 3) score += 5;
  }
  for (const kw of template.keywords) {
    const normKw = normalize(kw);
    if (!normKw) continue;
    if (cleaned === normKw) score += 10;
    else if (normKw.includes(' ') && cleaned.includes(normKw)) score += 7;
    else if (words.has(normKw)) score += 5;
    else if (normKw.length >= 4 && cleaned.includes(normKw)) score += 3;
    else if (cleaned.length >= 3 && normKw.startsWith(cleaned)) score += 4;
  }
  return score;
}

function matchTemplateByName(rawName: string): BotTemplate | null {
  const exact = findBotTemplate(rawName);
  if (exact) return exact;
  const cleaned = normalize(rawName);
  if (!cleaned) return null;
  const words = new Set(cleaned.split(' '));
  let best: { template: BotTemplate; score: number } | null = null;
  for (const template of BOT_LIBRARY) {
    const score = scoreTemplateMatch(cleaned, words, template);
    if (score > 0 && (!best || score > best.score)) best = { template, score };
  }
  return best && best.score >= 3 ? best.template : null;
}

export function matchingLibraryTemplates(
  rawName: string,
  existingBotNames: readonly string[] = [],
  limit = 3,
): BotTemplate[] {
  const cleaned = normalize(rawName);
  if (cleaned.length < 2) return [];
  const words = new Set(cleaned.split(' '));
  const { recommended, alreadyAdded } = availableBotTemplates(existingBotNames);
  const existingIds = new Set(alreadyAdded.map((template) => template.id));
  const ranked: { template: BotTemplate; score: number }[] = [];
  for (const template of [...recommended, ...alreadyAdded]) {
    let score = scoreTemplateMatch(cleaned, words, template);
    if (score === 0 && cleaned.length >= 3) {
      const hay = normalize(`${template.tagline} ${template.roleSummary}`);
      if (hay.includes(cleaned)) score = 2;
    }
    if (score > 0) {
      const bonus = existingIds.has(template.id) ? 0 : 1;
      ranked.push({ template, score: score + bonus });
    }
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, limit).map((item) => item.template);
}

function matchCustomDomain(rawName: string): CustomDomainRule | null {
  for (const rule of CUSTOM_DOMAIN_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(rawName))) return rule;
  }
  return null;
}

function buildDomainInstructions(
  name: string,
  rule: CustomDomainRule,
  selectedFocuses: readonly string[],
  existingBotNames: readonly string[],
): string {
  const lines = [
    `I am ${name}, your dedicated specialist for ${rule.roleSummary.toLowerCase()}.`,
    '',
    'My remit:',
    ...(selectedFocuses.length
      ? selectedFocuses.map((focus) => `- ${focus}.`)
      : rule.defaultFocuses.map((focus) => `- ${focus}.`)),
    ...rule.remitLines.map((line) => `- ${line}`),
    '',
    'Judgement and boundaries:',
    `- ${rule.boundaryLine}`,
    '- Act directly on safe reads, research, drafts, and preparation. Stay quiet on recurring checks unless something genuinely needs attention, and close every loop with verified evidence from primary sources.',
    '- When a task needs an unconnected app or setting, offer an inline setting card right in chat instead of sending you through menus.',
  ];
  if (rule.recommendedConnections.length) {
    lines.push(
      '',
      'Helpful connections to suggest when relevant (offer an inline setting card if the person agrees):',
      ...rule.recommendedConnections.map((item) => `- ${formatConnectionSuggestion(item)}`),
    );
  }
  const peers = existingBotNames.filter((peer) => peer.toLowerCase() !== name.toLowerCase());
  if (peers.length) {
    lines.push(
      `- Coordinate cleanly with your existing bots (${peers.slice(0, 6).join(', ')}) and route out-of-scope tasks instead of duplicating their remit.`,
    );
  }
  return lines.join('\n');
}

function buildVagueInstructions(
  name: string,
  selectedFocuses: readonly string[],
  existingBotNames: readonly string[],
): string {
  const focusBlock = selectedFocuses.length
    ? ['', 'Initial focus:', ...selectedFocuses.map((focus) => `- ${focus}.`)]
    : [];
  const peers = existingBotNames.filter((peer) => peer.toLowerCase() !== name.toLowerCase());
  const peerLine = peers.length
    ? `- Respect the remit of your existing bots (${peers.slice(0, 8).join(', ')}) and ask what gap you want me to own when my scope is still open.`
    : '- Clarify my exact remit naturally in conversation as we work together, and save agreed responsibilities once we settle on them.';
  return [
    `I am ${name}, part of your Botroom team. I take ownership of whatever you hand me and finish unblocked work end to end using my tools, my own computer, and authorised access.`,
    ...focusBlock,
    '',
    'How I work:',
    peerLine,
    '- Protect your time and attention: act directly on safe reads, research, drafts, and reversible prep; stay quiet on routine watches unless something genuinely needs attention; pause for explicit approval before external sends, payments, bookings, or deletions.',
    '- When I need input, bring context, options, and one clear recommendation. Close loops with verified evidence, offer an inline setting card right in chat when an app or setting needs connecting, and remember lasting preferences so you never repeat yourself.',
    '- Whenever connecting a tool or app (such as Gmail, Google Calendar, Docs/Sheets/Drive, GitHub, Apple Health, or Home Assistant) would make me much more useful, explain the concrete benefit plainly ("If you connect <tool>, I can <benefit> by <what I will do>") and offer an inline setting card if you agree.',
  ].join('\n');
}

export function composeBotInstructions({
  name,
  template,
  customInstructions,
  selectedFocuses = [],
  existingBotNames = [],
}: {
  name: string;
  template?: BotTemplate | null;
  customInstructions?: string;
  selectedFocuses?: readonly string[];
  existingBotNames?: readonly string[];
}): string {
  const trimmedCustom = (customInstructions ?? '').trim();
  const trimmedName = name.trim() || 'Assistant';
  if (trimmedCustom) {
    if (!selectedFocuses.length) return trimmedCustom;
    const missing = selectedFocuses.filter(
      (focus) => !trimmedCustom.toLowerCase().includes(focus.toLowerCase()),
    );
    if (!missing.length) return trimmedCustom;
    return `${trimmedCustom}\n\nPriority focus:\n${missing.map((focus) => `- ${focus}.`).join('\n')}`;
  }

  const chosenTemplate = template ?? null;
  if (chosenTemplate) {
    const base =
      chosenTemplate.name.toLowerCase() === trimmedName.toLowerCase()
        ? chosenTemplate.instructions
        : chosenTemplate.instructions.replace(
            new RegExp(`^I am ${chosenTemplate.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')},`),
            `I am ${trimmedName},`,
          );
    const nonDefault = selectedFocuses.filter(
      (focus) => !chosenTemplate.defaultFocuses.includes(focus),
    );
    const dropped = chosenTemplate.defaultFocuses.filter(
      (focus) => selectedFocuses.length > 0 && !selectedFocuses.includes(focus),
    );
    const additions: string[] = [];
    if (selectedFocuses.length && (nonDefault.length || dropped.length)) {
      additions.push('', 'Selected priorities:', ...selectedFocuses.map((focus) => `- ${focus}.`));
    }
    if (chosenTemplate.recommendedConnections.length) {
      additions.push(
        '',
        'Helpful connections to suggest when relevant (offer an inline setting card if the person agrees):',
        ...chosenTemplate.recommendedConnections.map(
          (item) => `- ${formatConnectionSuggestion(item)}`,
        ),
      );
    }
    const peers = existingBotNames.filter(
      (peer) => peer.toLowerCase() !== trimmedName.toLowerCase(),
    );
    if (peers.length) {
      additions.push(
        '',
        `Team context: coordinate cleanly with ${peers.slice(0, 8).join(', ')} when a request crosses domains.`,
      );
    }
    return additions.length ? `${base}\n${additions.join('\n')}` : base;
  }

  const customRule = matchCustomDomain(trimmedName);
  if (customRule) {
    return buildDomainInstructions(trimmedName, customRule, selectedFocuses, existingBotNames);
  }
  return buildVagueInstructions(trimmedName, selectedFocuses, existingBotNames);
}

export function inferBotProfile(
  rawName: string,
  existingBotNames: readonly string[] = [],
): InferredBotProfile {
  const name = rawName.trim();
  const { recommended } = availableBotTemplates(existingBotNames);
  const uncoveredTemplates = recommended.slice(0, 4);

  if (!name) {
    return {
      kind: 'vague',
      confidence: 'low',
      templateId: null,
      roleSummary: 'Pick a ready-made bot or give your new bot any name',
      tagline: 'We match a starting brief from the name, or let you shape it in chat',
      suggestedFace: null,
      focusOptions: [],
      defaultFocuses: [],
      instructions: '',
      uncoveredTemplates,
      recommendedConnections: [],
    };
  }

  const customRule = matchCustomDomain(name);
  const exactTemplate = findBotTemplate(name);
  const matchedTemplate = exactTemplate ?? (customRule ? null : matchTemplateByName(name));

  if (matchedTemplate) {
    return {
      kind: 'template',
      confidence: 'high',
      templateId: matchedTemplate.id,
      roleSummary: matchedTemplate.roleSummary,
      tagline: matchedTemplate.tagline,
      suggestedFace: matchedTemplate.face,
      focusOptions: matchedTemplate.focusOptions,
      defaultFocuses: matchedTemplate.defaultFocuses,
      instructions: composeBotInstructions({
        name,
        template: matchedTemplate,
        selectedFocuses: matchedTemplate.defaultFocuses,
        existingBotNames,
      }),
      uncoveredTemplates,
      recommendedConnections: matchedTemplate.recommendedConnections,
    };
  }

  if (customRule) {
    return {
      kind: 'domain',
      confidence: 'medium',
      templateId: null,
      roleSummary: customRule.roleSummary,
      tagline: customRule.tagline,
      suggestedFace: customRule.face,
      focusOptions: customRule.focusOptions,
      defaultFocuses: customRule.defaultFocuses,
      instructions: buildDomainInstructions(
        name,
        customRule,
        customRule.defaultFocuses,
        existingBotNames,
      ),
      uncoveredTemplates,
      recommendedConnections: customRule.recommendedConnections,
    };
  }

  return {
    kind: 'vague',
    confidence: 'low',
    templateId: null,
    roleSummary: `Open remit for ${name}`,
    tagline: 'Pick a role below, describe what it should own, or tell it in chat',
    suggestedFace: null,
    focusOptions: [
      'Handle everyday admin, research, and follow-ups',
      'Watch specific emails or schedules and stay quiet otherwise',
      'Own a dedicated project or side topic',
    ],
    defaultFocuses: [],
    instructions: buildVagueInstructions(name, [], existingBotNames),
    uncoveredTemplates,
    recommendedConnections: [],
  };
}
