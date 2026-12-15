import { modelValue, runCostLine, type DateInfo, type WorkspaceState } from '@/data';
import type { Step, Row, HowDetail } from '@/transcript';
import { recordWords } from './record-words';
import { helperAsked } from './helper-asked';

const hostOf = (url: string): string | null => {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
};

function costLine(costs: readonly WorkspaceState['runCosts'][number][]): string | null {
  if (!costs.length) return null;
  const metered = costs.flatMap((cost) => (cost.amountMicros === null ? [] : [cost.amountMicros]));
  return runCostLine({
    amountMicros: metered.length ? metered.reduce((sum, micros) => sum + micros, 0) : null,
    tokens: costs.reduce((sum, cost) => sum + cost.tokens, 0),
    local: costs.every((cost) => cost.local === true),
  });
}

export function requestSpan(
  rows: readonly Row[],
  from: number,
): { span: readonly Row[]; asked: DateInfo | null } {
  let start = from;
  while (start > 0 && rows[start - 1]!.kind !== 'user') start--;
  let end = from + 1;
  while (end < rows.length && rows[end]!.kind !== 'user') end++;
  const before = rows[start - 1];
  return { span: rows.slice(start, end), asked: before?.kind === 'user' ? before.date : null };
}

export function howWasThisDone(
  rows: readonly Row[],
  state: WorkspaceState,
  key: string,
): HowDetail | null {
  const at = rows.findIndex((row) => row.kind === 'bot' && row.key === key);
  if (at < 0) return null;
  const { span, asked } = requestSpan(rows, at);
  return detailOf(span, asked, state);
}

export function detailOf(
  span: readonly Row[],
  asked: DateInfo | null,
  state: WorkspaceState,
): HowDetail {
  const allowed: HowDetail['allowed'] = [];
  const steps: Step[] = [];
  const helpers: HowDetail['helpers'] = [];
  const read = new Map<string, HowDetail['read'][number]>();
  const runIds = new Set<string>();
  const models: string[] = [];
  const modelNames = new Map(
    state.models.map((model) => [modelValue(model.provider, model.id), model.name]),
  );
  const policyCards = new Map(state.policyCards.map((card) => [card.id, card]));
  let grants = 0;
  for (const row of span) {
    if (row.kind === 'steps') {
      steps.push(...row.steps);
      helpers.push(...helperAsked(row, state).map((asked) => asked.helper));
    }
    if (row.kind === 'cost') for (const id of row.runIds) runIds.add(id);
    if (row.kind === 'sources')
      for (const source of row.sources)
        read.set(source.url, {
          id: source.url,
          title: source.title,
          host: source.domain,
          url: source.url,
        });
    if (row.kind === 'bot') {
      if (row.runId) runIds.add(row.runId);
      for (const source of row.provenance ?? [])
        read.set(`${source.kind}:${source.id}`, {
          id: `${source.kind}:${source.id}`,
          title: source.name,
          host: source.url ? hostOf(source.url) : null,
          url: source.url ?? null,
        });
      const ref = row.model;
      const model = ref && (modelNames.get(modelValue(ref.provider, ref.id)) ?? ref.id);
      if (model && models.at(-1) !== model) models.push(model);
    }
    if (row.kind === 'card' && (row.card.kind === 'approval' || row.card.kind === 'policy')) {
      const card = row.card;
      const words = recordWords(state, card);
      if (!words) continue;
      if (
        card.kind === 'policy' &&
        typeof card.id === 'string' &&
        policyCards.get(card.id)?.payload.granted === true
      )
        grants++;
      allowed.push({
        id: row.key,
        verb: words.verb,
        what: words.what,
        detail: words.detail,
        time: words.time,
        done: ['allowed', 'granted', 'remembered'].includes(words.kind),
      });
    }
  }
  return {
    asked,
    allowed,
    steps,
    helpers,
    read: [...read.values()],
    cost: costLine(state.runCosts.filter((cost) => runIds.has(cost.runId))),
    models,
    runIds: [...runIds],
    grants,
    token: state.tokenRuns.find((run) => runIds.has(run.runId))?.name ?? null,
  };
}
