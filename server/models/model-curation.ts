const NON_CHAT = /(realtime|audio|image|transcribe|tts|whisper|embedding|moderation)/i;
const SNAPSHOT =
  /(?:^|-)(?:\d{4}-\d{2}-\d{2}|\d{8})(?:-|$)|preview|latest|daybreak|experimental|beta/i;
const GPT = /^gpt-(\d+)(?:\.(\d+))?(?:-(.+))?$/i;

type GptVersion = { major: number; minor: number; line: string };
export type CurationOptions = { show?: string[]; hide?: string[]; preferProvider?: string };
export type Curation = { curated: boolean; visible: boolean; older: boolean };

function parseModelId(id: string): GptVersion | null {
  const match = GPT.exec(String(id));
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: match[2] === undefined ? 0 : Number(match[2]),
    line: (match[3] || 'base').toLowerCase(),
  };
}

export function isChatModel(id: string): boolean {
  return !NON_CHAT.test(String(id)) && !SNAPSHOT.test(String(id));
}

export function defaultVisibleIds(ids: Iterable<string>): Set<string> {
  const parsed = [...new Set(ids)]
    .filter(isChatModel)
    .map((id): { id: string } & Partial<GptVersion> => ({ id, ...parseModelId(id) }))
    .filter((p): p is { id: string } & GptVersion => p.line !== undefined);
  if (!parsed.length) return new Set();
  const newest = Math.max(...parsed.map((p) => p.major));
  const best = new Map<string, { id: string } & GptVersion>();
  for (const p of parsed) {
    if (p.major !== newest) continue;
    const held = best.get(p.line);
    if (!held || p.minor > held.minor) best.set(p.line, p);
  }
  return new Set([...best.values()].map((p) => p.id));
}

export function curateModels<Model extends { provider: string; id: string }>(
  models: Model[],
  { show = [], hide = [], preferProvider = 'openai' }: CurationOptions = {},
): (Model & Curation)[] {
  const showSet = new Set(show),
    hideSet = new Set(hide);
  const owner = new Map<string, Model>();
  for (const m of models) {
    const held = owner.get(m.id);
    if (!held || (m.provider === preferProvider && held.provider !== preferProvider))
      owner.set(m.id, m);
  }
  const defaults = defaultVisibleIds([...owner.keys()]);
  return models.map((m) => {
    const canonical = owner.get(m.id) === m;
    const chat = isChatModel(m.id);
    const curated = canonical && defaults.has(m.id);
    const older = canonical && chat && !curated;
    const visible =
      canonical && chat && ((curated && !hideSet.has(m.id)) || (older && showSet.has(m.id)));
    return { ...m, curated, visible, older };
  });
}
