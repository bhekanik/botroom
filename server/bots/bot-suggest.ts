import {
  formatConnectionSuggestion,
  inferBotProfile,
  type BotConnectionSuggestion,
  type InferredBotProfile,
} from '../../contracts/index.ts';

export type BotSuggestCompleter = (
  systemPrompt: string,
  userPrompt: string,
  signal: AbortSignal,
) => Promise<string | null>;

export type BotSuggestionResult = Omit<InferredBotProfile, 'uncoveredTemplates'> & {
  source: 'library' | 'domain' | 'model' | 'fallback';
};

type ModelPayload = {
  specific?: unknown;
  roleSummary?: unknown;
  tagline?: unknown;
  focusOptions?: unknown;
  remitLines?: unknown;
  boundaryLine?: unknown;
  recommendedConnections?: unknown;
};

const SYSTEM_PROMPT = [
  'You help a user create a personal AI bot in Botroom based only on the bot name they typed.',
  'Decide whether the name clearly implies a specific specialist domain or job (for example "Sommelier", "Chess Coach", "Grant Writer", "Immigration Helper", "Sermon Prep") OR is a vague, invented, or personal name (for example "Kestrel", "Milo", "Nova", "Atlas", "Pip", "Echo").',
  'Return strict JSON only with no markdown or extra text.',
  'Schema: {"specific": boolean, "roleSummary": string, "tagline": string, "focusOptions": string[], "remitLines": string[], "boundaryLine": string, "recommendedConnections": [{"id": string, "tool": string, "benefit": string, "how": string}]}.',
  'When specific is false, return {"specific": false}.',
  'When specific is true: roleSummary is 4-10 words, tagline is under 80 characters, focusOptions has 3-4 short actionable checkbox items (under 85 chars each), remitLines has 2 concrete operational rules, boundaryLine is 1 sentence stating what requires explicit approval, and recommendedConnections has 0-2 helpful integrations from Botroom (such as gmail, google_calendar, google_docs, google_sheets, google_drive, github, apple_health, home_assistant) phrased so "If you connect <tool>, I can <benefit> by <how>." reads naturally.',
].join('\n');

function stripFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1]!.trim() : trimmed;
}

function cleanStringList(value: unknown, limit: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const cleaned = item.replace(/\s+/g, ' ').trim().replace(/\.$/, '');
    if (!cleaned || cleaned.length > maxLen) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

function cleanConnections(value: unknown): BotConnectionSuggestion[] {
  if (!Array.isArray(value)) return [];
  const out: BotConnectionSuggestion[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id.trim().toLowerCase().slice(0, 40) : '';
    const tool =
      typeof item.tool === 'string' ? item.tool.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    const benefit =
      typeof item.benefit === 'string'
        ? item.benefit.replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, 120)
        : '';
    const how =
      typeof item.how === 'string'
        ? item.how.replace(/\s+/g, ' ').trim().replace(/\.$/, '').slice(0, 140)
        : '';
    if (!id || !tool || !benefit || !how || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, tool, benefit, how });
    if (out.length >= 2) break;
  }
  return out;
}

function buildModelInstructions(
  name: string,
  roleSummary: string,
  focusOptions: readonly string[],
  remitLines: readonly string[],
  boundaryLine: string,
  recommendedConnections: readonly BotConnectionSuggestion[],
  existingBotNames: readonly string[],
): string {
  const lines = [
    `I am ${name}, your dedicated specialist for ${roleSummary.toLowerCase()}.`,
    '',
    'My remit:',
    ...focusOptions.slice(0, 3).map((focus) => `- ${focus}.`),
    ...remitLines.map((line) => `- ${line.endsWith('.') ? line : `${line}.`}`),
    '',
    'Judgement and boundaries:',
    `- ${boundaryLine.endsWith('.') ? boundaryLine : `${boundaryLine}.`}`,
    '- Act directly on safe reads, research, drafts, and preparation. Stay quiet on recurring checks unless something genuinely needs attention, and close every loop with verified evidence from primary sources.',
    '- When a task needs an unconnected app or setting, offer an inline setting card right in chat instead of sending you through menus.',
  ];
  if (recommendedConnections.length) {
    lines.push(
      '',
      'Helpful connections to suggest when relevant (offer an inline setting card if the person agrees):',
      ...recommendedConnections.map((item) => `- ${formatConnectionSuggestion(item)}`),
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

function toResult(
  profile: InferredBotProfile,
  source: BotSuggestionResult['source'],
): BotSuggestionResult {
  const { uncoveredTemplates: _unused, ...rest } = profile;
  return { ...rest, source };
}

export async function suggestBotProfile({
  name,
  existingBotNames = [],
  completeModel,
  timeoutMs = 4000,
}: {
  name: string;
  existingBotNames?: readonly string[];
  completeModel?: BotSuggestCompleter | null;
  timeoutMs?: number;
}): Promise<BotSuggestionResult> {
  const trimmed = name.trim();
  const base = inferBotProfile(trimmed, existingBotNames);
  if (!trimmed) return toResult(base, 'fallback');
  if (base.kind === 'template') return toResult(base, 'library');
  if (base.kind === 'domain') return toResult(base, 'domain');
  if (!completeModel || trimmed.length < 3) return toResult(base, 'fallback');

  const peerLine = existingBotNames.length
    ? `Existing bots in this workspace: ${existingBotNames.slice(0, 10).join(', ')}.`
    : 'No existing bots in this workspace yet.';
  const userPrompt = `Bot name: ${JSON.stringify(trimmed)}\n${peerLine}\nReturn strict JSON.`;

  let raw: string | null = null;
  try {
    raw = await completeModel(SYSTEM_PROMPT, userPrompt, AbortSignal.timeout(timeoutMs));
  } catch {
    return toResult(base, 'fallback');
  }
  if (!raw) return toResult(base, 'fallback');

  let parsed: ModelPayload;
  try {
    parsed = JSON.parse(stripFences(raw)) as ModelPayload;
  } catch {
    return toResult(base, 'fallback');
  }
  if (parsed.specific !== true) return toResult(base, 'fallback');

  const roleSummary =
    typeof parsed.roleSummary === 'string'
      ? parsed.roleSummary.replace(/\s+/g, ' ').trim().slice(0, 100)
      : '';
  const tagline =
    typeof parsed.tagline === 'string'
      ? parsed.tagline.replace(/\s+/g, ' ').trim().slice(0, 120)
      : roleSummary;
  const focusOptions = cleanStringList(parsed.focusOptions, 4, 120);
  const remitLines = cleanStringList(parsed.remitLines, 3, 240);
  const boundaryLine =
    typeof parsed.boundaryLine === 'string' && parsed.boundaryLine.trim()
      ? parsed.boundaryLine.replace(/\s+/g, ' ').trim().slice(0, 220)
      : 'Never send external messages, commit spend, or make irreversible changes without explicit approval.';

  if (!roleSummary || focusOptions.length < 2) return toResult(base, 'fallback');

  const defaultFocuses = focusOptions.slice(0, 3);
  const recommendedConnections = cleanConnections(parsed.recommendedConnections);
  return {
    kind: 'domain',
    source: 'model',
    confidence: 'medium',
    templateId: null,
    roleSummary,
    tagline: tagline || roleSummary,
    suggestedFace: null,
    focusOptions,
    defaultFocuses,
    recommendedConnections,
    instructions: buildModelInstructions(
      trimmed,
      roleSummary,
      focusOptions,
      remitLines,
      boundaryLine,
      recommendedConnections,
      existingBotNames,
    ),
  };
}
