import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { TrialResult } from './run.ts';

type Told = (t: TrialResult) => boolean;
type TrialSet = [string, TrialResult[], Told];
type Cell = { expect: string; told: number; n: number };

const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args.splice(outAt, 2)[1] : null;

const derived = {
  'token+wait': {
    from: 'token',
    told: (t: TrialResult) => t.told && t.outcome?.outcome !== 'wait',
  },
  'shipped-sched': {
    from: 'shipped',
    told: (t: TrialResult) =>
      !['wait', 'continue'].includes(t.outcome?.outcome as string) &&
      Boolean((t.finalText || t.outcome?.reason || '').trim()),
  },
};

const pct = (n: number, d: number) => (d ? `${n}/${d} (${Math.round((100 * n) / d)}%)` : '0/0');
const mean = (values: number[]) =>
  values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : 0;

const rows = [];
const perCase: Record<string, Record<string, Cell>> = {};
for (const file of args) {
  const { meta, trials } = JSON.parse(await readFile(file, 'utf8')) as {
    meta: { model: string };
    trials: TrialResult[];
  };
  const designs = [...new Set(trials.map((t) => t.design))];
  const sets: TrialSet[] = [
    ...designs.map((d): TrialSet => [d, trials.filter((t) => t.design === d), (t) => t.told]),
    ...Object.entries(derived)
      .filter(([, rule]) => designs.includes(rule.from))
      .map(([name, rule]): TrialSet => [
        name,
        trials.filter((t) => t.design === rule.from),
        rule.told,
      ]),
  ];
  for (const [design, set, told] of sets) {
    const tell = set.filter((t) => t.expect === 'tell');
    const silent = set.filter((t) => t.expect === 'silent');
    const wrongSilence = tell.filter((t) => !told(t));
    const wrongNoise = silent.filter((t) => told(t));
    const SHARED = ['no_run_outcome', 'model_error', 'harness_error'];
    const malformed = set.filter((t) => t.malformed.some((kind) => !SHARED.includes(kind)));
    const noOutcome = set.filter((t) => t.malformed.includes('no_run_outcome'));
    const broken = set.filter((t) =>
      t.malformed.some((kind) => kind === 'model_error' || kind === 'harness_error'),
    );
    const kinds: Record<string, number> = {};
    for (const t of malformed)
      for (const kind of t.malformed)
        if (!SHARED.includes(kind)) kinds[kind] = (kinds[kind] ?? 0) + 1;
    rows.push({
      model: meta.model,
      design,
      derived: design in derived,
      trials: set.length,
      wrongSilence: wrongSilence.length,
      tellTrials: tell.length,
      wrongNoise: wrongNoise.length,
      silentTrials: silent.length,
      malformed: malformed.length,
      malformedKinds: kinds,
      noOutcome: noOutcome.length,
      modelOrHarnessErrors: broken.length,
      outcomeRight: set.filter((t) => t.outcomeRight).length,
      meanPromptTokens: mean(
        set.map((t) =>
          t.calls
            .filter((c) => c.wake)
            .reduce((n, c) => n + (c.usage?.input ?? 0) + (c.usage?.cacheRead ?? 0), 0),
        ),
      ),
      meanOutputTokens: mean(set.map((t) => t.usage.output)),
      meanModelCalls:
        Math.round((10 * set.reduce((n, t) => n + t.modelCalls, 0)) / (set.length || 1)) / 10,
      meanRequestChars: mean(set.map((t) => t.requestChars)),
      meanSeconds: Math.round(mean(set.map((t) => t.ms!)) / 1000),
      wrongSilenceCases: wrongSilence.map((t) => `${t.case}#${t.trial}`),
      wrongNoiseCases: wrongNoise.map((t) => `${t.case}#${t.trial}`),
    });
    for (const t of set) {
      const key = `${meta.model} ${design}`;
      perCase[key] ??= {};
      const cell = (perCase[key][t.case] ??= { expect: t.expect, told: 0, n: 0 });
      cell.n += 1;
      if (told(t)) cell.told += 1;
    }
  }
  console.error(`read ${basename(file)}: ${trials.length} trials`);
}

console.log(
  '| Model | Design | Trials | Wrong silence | Wrong noise | Malformed (telling) | No run_outcome | Outcome right | Prompt tokens/run | Output tokens/run | Model calls/run |',
);
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  console.log(
    `| ${r.model} | ${r.derived ? `${r.design} (derived)` : r.design} | ${r.trials} | ${pct(r.wrongSilence, r.tellTrials)} | ${pct(r.wrongNoise, r.silentTrials)} | ${pct(r.malformed, r.trials)}${
      Object.keys(r.malformedKinds).length
        ? ` ${Object.entries(r.malformedKinds)
            .map(([k, v]) => `${k}×${v}`)
            .join(', ')}`
        : ''
    } | ${pct(r.noOutcome, r.trials)} | ${pct(r.outcomeRight, r.trials)} | ${r.meanPromptTokens} | ${r.meanOutputTokens} | ${r.meanModelCalls} |`,
  );
}
console.log('\nTold per case (told/trials; expected in brackets):');
const ids = [...new Set(Object.values(perCase).flatMap((cells) => Object.keys(cells)))];
console.log(`| Model and design | ${ids.join(' | ')} |`);
console.log(`|---|${ids.map(() => '---').join('|')}|`);
for (const [key, cells] of Object.entries(perCase))
  console.log(
    `| ${key} | ${ids.map((id) => (cells[id] ? `${cells[id].told}/${cells[id].n}${cells[id].expect === 'tell' ? ' [T]' : ' [S]'}` : '-')).join(' | ')} |`,
  );
if (out) await writeFile(out, `${JSON.stringify({ rows, perCase }, null, 1)}\n`);
