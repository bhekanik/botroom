import { writeFileSync } from 'node:fs';
import { getCurrentSystemMessage, getCurrentTools } from '@earendil-works/pi-ai/utils/transcript';
import { CASES } from '../../evals/replay/cases.ts';
import { loadCassette } from '../../evals/replay/gate.ts';
import { normalizeRequest } from '../../evals/replay/cassette.ts';
import { blockNetwork } from '../../evals/replay/no-network.ts';
import { replayCase } from '../../evals/replay/replay.ts';
import type { Context } from '@earendil-works/pi-ai';

type Call = {
  toolsChars: number;
  toolCount: number;
  systemChars: number;
  sections: { key: string; chars: number }[];
  messagesChars: number;
  totalChars: number;
  sharedWithPrevious: number;
  sharedHeadWithPrevious: number;
  recordedInput: number | null;
  recordedCacheRead: number | null;
};

const CHARS_PER_TOKEN = 4;

function commonPrefix(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let at = 0;
  while (at < limit && a.charCodeAt(at) === b.charCodeAt(at)) at++;
  return at;
}

function shape(context: Context) {
  const normal = normalizeRequest(undefined, context);
  const head = getCurrentSystemMessage(context.messages);
  const sections = Object.entries(head?.sections ?? {}).map(([key, value]) => ({
    key,
    text: String(value),
  }));
  const tools = JSON.stringify(
    getCurrentTools(context.messages).map(({ name, description, parameters }) => ({
      name,
      description,
      parameters,
    })),
  );
  const system = `${head?.content ?? ''}\n${sections.map((s) => s.text).join('\n')}`;
  const messages = JSON.stringify(normal.messages);
  return { tools, system, sections, messages, toolCount: getCurrentTools(context.messages).length };
}

async function measureCase(id: string): Promise<Call[] | null> {
  const definition = CASES.find((entry) => entry.id === id)!;
  const cassette = loadCassette(id);
  if (!cassette) return null;
  const network = blockNetwork();
  try {
    const { observation } = await replayCase(definition, cassette, { ignoreDigests: true });
    let previous: ReturnType<typeof shape> | null = null;
    return observation.requests.map((context, index) => {
      const now = shape(context);
      const recorded = cassette.calls[index]?.message.usage;
      const head = `${now.tools}\n${now.system}`;
      const whole = `${head}\n${now.messages}`;
      const call: Call = {
        toolsChars: now.tools.length,
        toolCount: now.toolCount,
        systemChars: now.system.length,
        sections: now.sections.map(({ key, text }) => ({ key, chars: text.length })),
        messagesChars: now.messages.length,
        totalChars: whole.length,
        sharedWithPrevious: previous
          ? commonPrefix(`${previous.tools}\n${previous.system}\n${previous.messages}`, whole)
          : 0,
        sharedHeadWithPrevious: previous
          ? commonPrefix(`${previous.tools}\n${previous.system}`, head)
          : 0,
        recordedInput: recorded ? recorded.input + recorded.cacheRead + recorded.cacheWrite : null,
        recordedCacheRead: recorded ? recorded.cacheRead : null,
      };
      previous = now;
      return call;
    });
  } finally {
    network.restore();
  }
}

async function toolWeights(): Promise<{ name: string; chars: number; calls: number }[]> {
  const definition = CASES[0]!;
  const cassette = loadCassette(definition.id)!;
  const network = blockNetwork();
  try {
    const { observation } = await replayCase(definition, cassette, { ignoreDigests: true });
    const used = new Map<string, number>();
    for (const recorded of CASES.map((entry) => loadCassette(entry.id)).filter(Boolean))
      for (const call of recorded!.calls)
        for (const part of call.message.content ?? [])
          if (part.type === 'toolCall') used.set(part.name, (used.get(part.name) ?? 0) + 1);
    return getCurrentTools(observation.requests[0]!.messages)
      .map(({ name, description, parameters }) => ({
        name,
        chars: JSON.stringify({ name, description, parameters }).length,
        calls: used.get(name) ?? 0,
      }))
      .sort((a, b) => b.chars - a.chars);
  } finally {
    network.restore();
  }
}

async function longResults(): Promise<Record<string, number[]>> {
  const found: Record<string, number[]> = {};
  for (const definition of CASES) {
    const cassette = loadCassette(definition.id);
    if (!cassette) continue;
    const network = blockNetwork();
    try {
      const { observation } = await replayCase(definition, cassette, { ignoreDigests: true });
      const text = JSON.stringify(observation.requests.at(-1)?.messages ?? []);
      const sizes = [...text.matchAll(/Long result: the first \d+ of (\d+) characters/g)].map(
        (match) => Number(match[1]),
      );
      if (sizes.length) found[definition.id] = sizes;
    } finally {
      network.restore();
    }
  }
  return found;
}

const only = process.argv.slice(2).filter((arg) => !arg.startsWith('--'));
if (process.argv.includes('--long-results')) {
  console.log(JSON.stringify(await longResults()));
  process.exit(0);
}
if (process.argv.includes('--tools')) {
  const weights = await toolWeights();
  const total = weights.reduce((sum, tool) => sum + tool.chars, 0);
  console.log(`tools=${weights.length} chars=${total}`);
  for (const tool of weights) console.log(`${tool.name}\t${tool.chars}\t${tool.calls}`);
  process.exit(0);
}
const out = process.argv.find((arg) => arg.startsWith('--out='))?.slice(6);
const report: Record<string, Call[]> = {};
for (const definition of CASES) {
  if (only.length && !only.includes(definition.id)) continue;
  const calls = await measureCase(definition.id);
  if (calls?.length) report[definition.id] = calls;
}

const first = Object.values(report).map((calls) => calls[0]!);
const later = Object.values(report).flatMap((calls) => calls.slice(1));
const mean = (values: number[]) =>
  values.length ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length) : 0;
const recordedShare = (calls: Call[]) => {
  const paid = calls.reduce((sum, c) => sum + (c.recordedInput ?? 0), 0);
  const read = calls.reduce((sum, c) => sum + (c.recordedCacheRead ?? 0), 0);
  return paid ? Number((read / paid).toFixed(3)) : 0;
};
const summary = {
  recordedCacheReadShare: {
    allCalls: recordedShare(Object.values(report).flat()),
    followingCalls: recordedShare(Object.values(report).flatMap((calls) => calls.slice(1))),
  },
  cases: Object.keys(report).length,
  calls: Object.values(report).flat().length,
  firstRequest: {
    meanTotalChars: mean(first.map((c) => c.totalChars)),
    meanToolsChars: mean(first.map((c) => c.toolsChars)),
    meanSystemChars: mean(first.map((c) => c.systemChars)),
    meanToolCount: mean(first.map((c) => c.toolCount)),
    meanTotalTokensEstimate: Math.round(mean(first.map((c) => c.totalChars)) / CHARS_PER_TOKEN),
  },
  followingRequests: {
    count: later.length,
    meanSharedPrefixShare: later.length
      ? Number(
          (
            later.reduce((sum, c) => sum + c.sharedWithPrevious / Math.max(1, c.totalChars), 0) /
            later.length
          ).toFixed(3),
        )
      : 0,
    meanSharedHeadChars: mean(later.map((c) => c.sharedHeadWithPrevious)),
    meanHeadChars: mean(later.map((c) => c.toolsChars + c.systemChars)),
  },
};
const body = JSON.stringify({ summary, report }, null, 1);
if (out) writeFileSync(out, body);
console.log(JSON.stringify(summary, null, 1));
for (const [id, calls] of Object.entries(report))
  console.log(
    id,
    calls
      .map(
        (c, i) =>
          `#${i + 1} tools=${c.toolsChars} sys=${c.systemChars} msgs=${c.messagesChars} head-shared=${c.sharedHeadWithPrevious}/${c.toolsChars + c.systemChars} shared=${c.sharedWithPrevious}/${c.totalChars} rec=${c.recordedInput}`,
      )
      .join(' | '),
  );
process.exit(0);
