#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { writeFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OPENROUTER } from '../../server/models/index.ts';
import { CASES, SENTINEL_SECRET } from './cases.ts';
import { recordingModels } from './cassette.ts';
import { outsideIdScope, runCase } from './run.ts';
import { recordingTransport } from './recording-transport.ts';
import type { Observation } from './run.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
export const CASSETTES = join(HERE, '..', 'cassettes');

const authPath = process.env.PI_AUTH_PATH || join(homedir(), '.pi', 'agent', 'auth.json');
const [provider = '', ...rest] = (process.env.BOTROOM_REPLAY_MODEL || 'openai/gpt-6.1-sol').split(
  '/',
);
const modelId = rest.join('/');
const wanted = process.argv.slice(2);
if (!wanted.length)
  throw new Error(
    `Name the cases to record; recording spends model usage. Cases: ${CASES.map((c) => c.id).join(', ')}`,
  );
const cases = wanted.map(
  (id) =>
    CASES.find((c) => c.id === id) ??
    (() => {
      throw new Error(`No replay case ${id}. Cases: ${CASES.map((c) => c.id).join(', ')}`);
    })(),
);

function credentialValues(path: string) {
  const out: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') out.push(value);
    else if (value && typeof value === 'object') Object.values(value).forEach(walk);
  };
  try {
    walk(JSON.parse(readFileSync(path, 'utf8')));
  } catch {}
  return out.filter((value) => value.length >= 16);
}

function fail(message: string): never {
  console.error(message);
  process.exit(2);
}

function storedOpenRouterKey(path: string) {
  try {
    const entry = (
      JSON.parse(readFileSync(path, 'utf8')) as Record<
        string,
        { type?: string; key?: string } | undefined
      >
    )[OPENROUTER];
    return entry?.type === 'api_key' ? entry.key : null;
  } catch {
    return null;
  }
}

const viaProvider = process.env.BOTROOM_REPLAY_VIA || null;
if (viaProvider && viaProvider !== OPENROUTER) fail(`BOTROOM_REPLAY_VIA takes only ${OPENROUTER}.`);
const openRouterKey = viaProvider
  ? process.env.OPENROUTER_API_KEY || storedOpenRouterKey(authPath)
  : null;
if (viaProvider && !openRouterKey)
  fail(
    `Recording via OpenRouter needs your key in OPENROUTER_API_KEY or an ${OPENROUTER} api_key entry in ${authPath}.`,
  );
const transport = await recordingTransport({
  provider,
  id: modelId,
  authPath,
  via: viaProvider,
  apiKey: openRouterKey,
  maxTokens:
    Number(process.env.BOTROOM_REPLAY_MAX_TOKENS) > 0
      ? Number(process.env.BOTROOM_REPLAY_MAX_TOKENS)
      : 32_000,
}).catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));
const { modelChoice } = transport;
if (transport.via) console.log(`recording ${provider}/${modelId} through ${transport.via}`);
const secrets = [
  ...credentialValues(authPath),
  ...(openRouterKey ? [openRouterKey] : []),
  SENTINEL_SECRET,
];
await mkdir(CASSETTES, { recursive: true });

const liveModels = Object.assign(
  Object.create(Object.getPrototypeOf(transport.models)),
  transport.models,
  {
    streamSimple: (...args: Parameters<typeof transport.models.streamSimple>) =>
      outsideIdScope(() => transport.models.streamSimple(...args)),
  },
) as typeof transport.models;

let failed = 0;
for (const definition of cases) {
  const recorder = recordingModels(liveModels, { caseId: definition.id, secrets });
  let observation: Observation | null = null;
  try {
    observation = await runCase(definition, {
      models: recorder.models,
      modelChoice,
      requests: recorder.requests,
      responses: recorder.responses,
    });
    definition.check(observation, assert);
    const cassette = recorder.cassette({
      model: modelChoice,
      via: transport.via,
      sheet: definition.sheet,
      recordedAt: new Date().toISOString(),
    });
    await writeFile(
      join(CASSETTES, `${definition.id}.json`),
      `${JSON.stringify(cassette, null, 1)}\n`,
    );
    console.log(
      `recorded ${definition.id}: ${cassette.calls.length} model call(s), tools ${observation.tools.join(', ') || 'none'}`,
    );
  } catch (error) {
    failed++;
    const refused = recorder.entries
      .map((entry) => entry.message)
      .find((message) => message?.stopReason === 'error');
    console.error(
      `not recorded ${definition.id}: ${refused ? `the model call failed: ${String(refused.errorMessage).slice(0, 300)}` : (error as Error).message}`,
    );
    if (observation)
      console.error(
        `  the run used: ${observation.tools.join(', ') || 'no tools'}\n  its reply: ${observation.reply.slice(0, 400)}`,
      );
    if (process.env.REPLAY_DEBUG)
      for (const m of recorder.requests.at(-1)?.messages ?? [])
        if (m.role === 'toolResult')
          console.error(`  ${m.toolName}: ${JSON.stringify(m.content).slice(0, 500)}`);
  }
}
process.exit(failed ? 1 : 0);
