import {
  blendedPrice,
  evidenceText,
  formatContext,
  priceInfo,
  priceSentence,
  PAY_PER_USE,
  modelValue,
  paid,
  retryChoices,
  type Model,
  type PriceInfo,
  type ModelRef,
  type RetryModel,
  type Fallback,
} from '@/data';

export type ModelGroupId = 'listed' | 'included' | 'paid' | 'custom' | 'older' | 'unavailable';
export const GROUP_LABELS: Record<ModelGroupId, string> = {
  listed: 'If a model fails',
  included: 'Included in your plan',
  paid: `${PAY_PER_USE} · OpenRouter`,
  custom: 'Other providers',
  older: 'Older models',
  unavailable: 'No longer offered',
};
const ORDER: ModelGroupId[] = ['listed', 'included', 'paid', 'custom', 'older', 'unavailable'];

export type ModelScope = 'account' | 'workspace';

export type ModelEntry = {
  value: string;
  ref: ModelRef;
  label: string;
  group: ModelGroupId;
  tier: string | null;
  lab: string | null;
  providerName: string;
  groupName: string | null;
  detail: string;
  price: PriceInfo;
  priceText: string;
  contextWindow: number | null;
  blended: number;
  intelligence: number | null;
  tokensPerSecond: number | null;
  disabled: string | null;
  pinned: boolean;
};

const PROVIDERS: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  openrouter: 'OpenRouter',
  google: 'Google',
  xai: 'xAI',
};
export const providerName = (provider: string) =>
  Object.hasOwn(PROVIDERS, provider) ? PROVIDERS[provider]! : provider;

export const OWN_SIGN_IN_REASON =
  'Sign in to your own ChatGPT in Settings › Models to use this model';
const WORKSPACE_REASON = {
  paid: 'Not for background jobs: they can’t use one person’s OpenRouter key',
  custom: 'Not for background jobs: they can’t use one person’s provider',
};

function entryOf(
  m: Model,
  scope: ModelScope,
  pinned: boolean,
  group?: ModelGroupId,
  includedReason?: string | null,
  orchestrator = false,
): ModelEntry {
  const isCustom = m.custom === true,
    isPaid = paid(m) && !isCustom;
  const priceInput = { payPerUse: isPaid || isCustom, price: m.price ?? null };
  const info = priceInfo(priceInput);
  const photos = m.input?.includes('image') ? 'photos' : null;
  const context = formatContext(m.contextWindow);
  const detail = [isPaid ? evidenceText(m) : null, isPaid ? m.lab : null, context, photos]
    .filter(Boolean)
    .join(' · ');
  const reason =
    m.needsSignIn && !isPaid && !isCustom
      ? OWN_SIGN_IN_REASON
      : scope === 'workspace'
        ? isCustom
          ? WORKSPACE_REASON.custom
          : isPaid
            ? WORKSPACE_REASON.paid
            : orchestrator && m.orchestratorEligible === false
              ? (m.orchestratorBlockReason ?? 'Below the main orchestrator intelligence threshold')
              : null
        : includedReason && !isPaid && !isCustom
          ? includedReason
          : m.overCap
            ? 'Over your monthly OpenRouter limit'
            : orchestrator && m.orchestratorEligible === false
              ? (m.orchestratorBlockReason ?? 'Below the main orchestrator intelligence threshold')
              : null;
  return {
    value: modelValue(m.provider, m.id),
    ref: { provider: m.provider, model: m.id },
    label: m.name || m.id,
    group: group ?? (isCustom ? 'custom' : isPaid ? 'paid' : 'included'),
    tier: m.tier ?? null,
    lab: m.lab ?? null,
    providerName: isCustom && m.group ? m.group : providerName(m.provider),
    groupName: isCustom ? (m.group ?? null) : null,
    detail,
    price: info,
    priceText:
      info.kind === 'paid'
        ? `${info.input} in · ${info.output} out`
        : info.kind === 'unknown'
          ? 'Price unknown'
          : 'Included',
    contextWindow: m.contextWindow ?? null,
    blended: blendedPrice(priceInput),
    intelligence: isPaid ? (m.intelligence ?? null) : null,
    tokensPerSecond: isPaid ? (m.tokensPerSecond ?? null) : null,
    disabled: reason,
    pinned,
  };
}

export function modelEntries(
  models: readonly Model[],
  {
    current = [],
    scope = 'account',
    exclude,
    includedReason,
    strongFirst = false,
    orchestrator = false,
  }: {
    current?: Array<ModelRef | null | undefined>;
    scope?: ModelScope;
    exclude?: ReadonlySet<string>;
    includedReason?: string | null;
    strongFirst?: boolean;
    orchestrator?: boolean;
  } = {},
): ModelEntry[] {
  const inUse = new Set(
    current.filter((r): r is ModelRef => !!r).map((r) => modelValue(r.provider, r.model)),
  );
  const seen = new Set<string>();
  const entries: ModelEntry[] = [];
  for (const m of models) {
    const value = modelValue(m.provider, m.id);
    if (seen.has(value) || exclude?.has(value)) continue;
    const visible = m.visible !== false;
    if (!visible && !m.older && !inUse.has(value)) continue;
    seen.add(value);
    entries.push(
      entryOf(
        m,
        scope,
        inUse.has(value),
        visible ? undefined : 'older',
        includedReason,
        orchestrator,
      ),
    );
  }
  for (const ref of current) {
    if (!ref) continue;
    const value = modelValue(ref.provider, ref.model);
    if (seen.has(value) || exclude?.has(value)) continue;
    seen.add(value);
    entries.push({
      value,
      ref,
      label: ref.model,
      group: 'unavailable',
      tier: null,
      lab: null,
      providerName: providerName(ref.provider),
      groupName: null,
      detail: '',
      price: { kind: 'unknown' },
      priceText: '',
      contextWindow: null,
      blended: Number.POSITIVE_INFINITY,
      intelligence: null,
      tokensPerSecond: null,
      disabled: 'This model is no longer offered. Choose another.',
      pinned: true,
    });
  }
  const rank = (entry: ModelEntry) => (entry.tier === 'strongest' ? 0 : 1);
  return strongFirst ? entries.sort((a, b) => rank(a) - rank(b)) : entries;
}

export type ModelSort = 'recommended' | 'cheapest' | 'context' | 'intelligence' | 'speed';
export const SORTS: Array<{ id: ModelSort; label: string }> = [
  { id: 'recommended', label: 'Recommended' },
  { id: 'intelligence', label: 'Smartest' },
  { id: 'speed', label: 'Fastest' },
  { id: 'cheapest', label: 'Cheapest' },
  { id: 'context', label: 'Largest context' },
];
export const hasMeasurements = (entries: readonly ModelEntry[]) =>
  entries.some((e) => e.intelligence !== null || e.tokensPerSecond !== null);
export const sortsFor = (entries: readonly ModelEntry[]) =>
  hasMeasurements(entries)
    ? SORTS
    : SORTS.filter((s) => s.id !== 'intelligence' && s.id !== 'speed');

const terms = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean);
const haystack = (e: ModelEntry) =>
  [
    e.label,
    e.ref.model,
    e.ref.provider,
    e.providerName,
    e.lab ?? '',
    GROUP_LABELS[e.group],
    e.tier ?? '',
  ]
    .join(' ')
    .toLowerCase();

export type ModelGroup = { id: ModelGroupId; label: string; entries: ModelEntry[] };

export function arrangeEntries(
  entries: readonly ModelEntry[],
  query: string,
  sort: ModelSort,
): ModelGroup[] {
  const wanted = terms(query);
  const shown = entries.filter((entry) => {
    if (!wanted.length) return entry.group !== 'older' || entry.pinned;
    const text = haystack(entry);
    return wanted.every((term) => text.includes(term));
  });
  const compare: Record<ModelSort, (a: ModelEntry, b: ModelEntry) => number> = {
    recommended: () => 0,
    cheapest: (a, b) => (a.blended === b.blended ? 0 : a.blended < b.blended ? -1 : 1),
    context: (a, b) => (b.contextWindow ?? -1) - (a.contextWindow ?? -1),
    intelligence: (a, b) => (b.intelligence ?? -1) - (a.intelligence ?? -1),
    speed: (a, b) => (b.tokensPerSecond ?? -1) - (a.tokensPerSecond ?? -1),
  };
  return ORDER.flatMap((id): ModelGroup[] => {
    const inGroup = shown.filter((e) => e.group === id);
    if (id !== 'custom')
      return [{ id, label: GROUP_LABELS[id], entries: inGroup.sort(compare[sort]) }];
    const names = [...new Set(inGroup.map((e) => e.groupName ?? GROUP_LABELS.custom))];
    return names.map((label) => ({
      id,
      label,
      entries: inGroup
        .filter((e) => (e.groupName ?? GROUP_LABELS.custom) === label)
        .sort(compare[sort]),
    }));
  }).filter((g) => g.entries.length);
}

export const entryTitle = (e: ModelEntry) =>
  [e.label, e.providerName, e.group === 'unavailable' ? null : priceSentence(e.price)]
    .filter(Boolean)
    .join(' · ');

export function retryEntries(
  models: readonly Model[],
  failed: readonly RetryModel[],
  fallback: Pick<Fallback, 'models'> | null,
): ModelEntry[] {
  const { listed, others } = retryChoices(models, failed, fallback);
  const byValue = new Map(modelEntries(models).map((e) => [e.value, e]));
  const take = (values: readonly string[], group?: ModelGroupId) =>
    values.flatMap((value) => {
      const entry = byValue.get(value);
      return entry ? [group ? { ...entry, group } : entry] : [];
    });
  return [...take(listed, 'listed'), ...take(others)];
}
