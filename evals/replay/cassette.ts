import { createHash } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import type { AssistantMessage, Context, StopReason, Usage } from '@earendil-works/pi-ai';
import type {
  ModelCallOptions,
  ModelChoiceRef,
  ModelSet,
  PiModel,
} from '../../server/models/index.ts';

export type NormalizedRequest = {
  model: string;
  reasoning: unknown;
  systemPrompt: unknown;
  system: unknown;
  tools: unknown;
  messages: unknown[];
};
export type RequestParts = {
  model: string;
  reasoning: string;
  system: string;
  tools: string;
  messages: string[];
};
export type RecordedMessage = Omit<AssistantMessage, 'responseId' | 'timestamp'>;
export type CassetteCall = {
  digest: string;
  parts: RequestParts;
  model: string;
  message: RecordedMessage;
  answered?: number;
};
export type CassetteModel = ModelChoiceRef & { name?: string };
export type Cassette = {
  version: number;
  case: string;
  sheet: string;
  model: CassetteModel;
  via?: string;
  recordedAt: string;
  calls: CassetteCall[];
};
type RecordingEntry = {
  digest: string;
  parts: RequestParts;
  model: string;
  message: AssistantMessage | null;
  answered?: number;
};
type ReplayAnswer = Omit<AssistantMessage, 'usage' | 'timestamp'> & {
  usage?: Usage;
  timestamp?: number;
};

export const CASSETTE_VERSION = 1;
export const REPLAY_ORDER = Object.freeze({ waitMs: 2_000, settleMs: 50 });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const recordCommand = (id: string) => `npm run evals:record -- ${id}`;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const TIME_STAMP = /\[(sent|Now:) [^\]\n]{1,120}\]/g;
const VOLATILE_KEYS = new Set(['timestamp', 'durationMs', 'responseId']);

export function normalizeRequest(
  model: PiModel | undefined,
  context: Context | undefined,
  options: ModelCallOptions | undefined = {},
): NormalizedRequest {
  const text = (value: string) =>
    value
      .replace(TIME_STAMP, (_match, kind: string) => `[${kind} <wall-clock>]`)
      .replace(UUID, '<id>');
  const clean = (value: unknown): unknown => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(value).sort())
        if (!VOLATILE_KEYS.has(key) && (value as Record<string, unknown>)[key] !== undefined)
          out[key] = clean((value as Record<string, unknown>)[key]);
      return out;
    }
    return value;
  };
  const messages = context?.messages ?? [];
  const system = messages.filter((m) => m.role === 'system');
  const allTools = [...(context?.tools ?? []), ...system.flatMap((m) => m.toolsAdded ?? [])]
    .slice()
    .sort((a, b) =>
      String((a as { name?: unknown })?.name ?? '').localeCompare(
        String((b as { name?: unknown })?.name ?? ''),
      ),
    );
  return {
    model: `${model?.provider}/${model?.id}`,
    reasoning: options?.reasoning ?? null,
    systemPrompt: clean(context?.systemPrompt ?? null),
    system: clean(system.map(({ toolsAdded: _tools, ...rest }) => rest)),
    tools: clean(allTools),
    messages: clean(
      messages.filter((m) => m.role !== 'system').map((m) => ({ ...m, thinkingLevel: undefined })),
    ) as unknown[],
  };
}

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function digestRequest(
  model: PiModel,
  context: Context,
  options: ModelCallOptions | undefined,
): { digest: string; parts: RequestParts } {
  const n = normalizeRequest(model, context, options);
  const parts = {
    model: sha(n.model),
    reasoning: sha(n.reasoning),
    system: sha([n.systemPrompt, n.system]),
    tools: sha(n.tools),
    messages: n.messages.map(sha),
  };
  return { digest: sha(parts), parts };
}

export class ReplayMismatch extends Error {
  declare caseId: string;
  constructor(caseId: string, message: string) {
    super(`${caseId}: ${message} Re-record with: ${recordCommand(caseId)}`);
    this.name = 'ReplayMismatch';
    this.caseId = caseId;
  }
}

function whatChanged(expected: RequestParts, actual: RequestParts) {
  const changed: string[] = (['model', 'reasoning', 'system', 'tools'] as const).filter(
    (key) => expected[key] !== actual[key],
  );
  const a = expected.messages,
    b = actual.messages;
  const first = a.findIndex((digest, i) => digest !== b[i]);
  if (a.length !== b.length || first >= 0)
    changed.push(
      `messages (from message ${first >= 0 ? first : Math.min(a.length, b.length)}, ${a.length} recorded, ${b.length} now)`,
    );
  return changed.join(', ') || 'unknown';
}

const NO_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function streamOf(message: ReplayAnswer, ready: Promise<unknown> = Promise.resolve()) {
  message = { usage: NO_USAGE, ...message };
  const stream = createAssistantMessageEventStream();
  void ready.then(() => {
    if (message.stopReason === 'error' || message.stopReason === 'aborted')
      stream.push({
        type: 'error',
        reason: message.stopReason,
        error: message as AssistantMessage,
      });
    else {
      stream.push({ type: 'start', partial: message as AssistantMessage });
      stream.push({
        type: 'done',
        reason: message.stopReason as Exclude<StopReason, 'pending' | 'error' | 'aborted'>,
        message: message as AssistantMessage,
      });
    }
    stream.end(message as AssistantMessage);
  });
  return stream;
}

function strings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((item) => strings(item, out));
  else if (value && typeof value === 'object')
    Object.values(value).forEach((item) => strings(item, out));
  return out;
}

export function recordingModels<Models extends ModelSet>(
  real: Models,
  { caseId, secrets = [] }: { caseId: string; secrets?: unknown[] },
) {
  const entries: RecordingEntry[] = [],
    requests: Context[] = [];
  let answered = 0;
  const streamSimple = (model: PiModel, context: Context, options?: ModelCallOptions) => {
    const { digest, parts } = digestRequest(model, context, options);
    requests.push(context);
    const inner = real.streamSimple(model, context, options);
    const entry: RecordingEntry = {
      digest,
      parts,
      model: `${model.provider}/${model.id}`,
      message: null,
    };
    entries.push(entry);
    inner.result().then(
      (message) => {
        entry.message = message;
        entry.answered = answered++;
      },
      (error: unknown) => {
        entry.message = {
          role: 'assistant',
          stopReason: 'error',
          errorMessage: String((error as Error | null)?.message ?? error),
          content: [],
        } as unknown as AssistantMessage;
        entry.answered = answered++;
      },
    );
    return inner;
  };
  const proxy = new Proxy(real, {
    get(target, key) {
      if (key === 'streamSimple') return streamSimple;
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const cassette = ({
    model,
    via = null,
    sheet,
    recordedAt,
  }: {
    model: CassetteModel;
    via?: string | null;
    sheet: string;
    recordedAt: string;
  }): Cassette => {
    const unfinished = entries.filter((entry) => !entry.message);
    if (unfinished.length)
      throw new Error(
        `${caseId}: ${unfinished.length} model call(s) never finished; nothing written.`,
      );
    if (
      entries.some(
        ({ message }) => message?.stopReason === 'error' || message?.stopReason === 'aborted',
      )
    )
      throw new Error(`${caseId}: a model call failed; nothing written.`);
    const body = {
      version: CASSETTE_VERSION,
      case: caseId,
      sheet,
      model,
      ...(via ? { via } : {}),
      recordedAt,
      calls: entries.map(({ digest, parts, model: m, message, answered: at }) => ({
        digest,
        parts,
        model: m,
        message: scrubMessage(message),
        answered: at,
      })),
    };
    const values = strings(body);
    for (const secret of secrets.filter(
      (s): s is string => typeof s === 'string' && s.length >= 8,
    )) {
      if (values.some((value) => value.includes(secret)))
        throw new Error(`${caseId}: a secret value appears in the recording; nothing written.`);
    }
    return body;
  };
  return {
    models: proxy,
    entries,
    requests,
    responses: () => entries.map((entry) => entry.message),
    cassette,
  };
}

function scrubMessage(message: AssistantMessage | null): RecordedMessage {
  const {
    responseId: _responseId,
    timestamp: _timestamp,
    ...rest
  } = message ?? ({} as AssistantMessage);
  return rest;
}

export function replayModels(
  cassette: Cassette,
  {
    caseId = cassette?.case,
    ignoreDigests = false,
  }: { caseId?: string; ignoreDigests?: boolean } = {},
) {
  if (cassette?.version !== CASSETTE_VERSION)
    throw new ReplayMismatch(
      caseId,
      `cassette version ${cassette?.version} is not ${CASSETTE_VERSION}.`,
    );
  const models = createModels();
  models.setProvider(openaiProvider());
  models.setProvider(openaiCodexProvider());
  const failures: ReplayMismatch[] = [],
    requests: Context[] = [],
    answered: AssistantMessage[] = [];
  const used = new Set<number>();
  const unused = () => cassette.calls.findIndex((_call, i) => !used.has(i));
  const released = cassette.calls.map(() => {
    let resolve = () => {};
    const promise = new Promise<void>((done) => (resolve = done));
    return { promise, resolve };
  });
  const done = new Set<number>();
  const release = (index: number) => {
    done.add(index);
    released[index]!.resolve();
  };
  const answeredAt = (index: number) => cassette.calls[index]!.answered ?? index;
  let waiting = 0,
    concurrent = false,
    lastRelease = 0;
  const inRecordedOrder = async (index: number) => {
    waiting += 1;
    concurrent ||= waiting > 1;
    const earlier = released.filter(
      (_turn, i) => !done.has(i) && answeredAt(i) < answeredAt(index),
    );
    if (earlier.length)
      await Promise.race([
        Promise.all(earlier.map((turn) => turn.promise)),
        sleep(REPLAY_ORDER.waitMs),
      ]);
    const gap = concurrent ? lastRelease + REPLAY_ORDER.settleMs - performance.now() : 0;
    if (gap > 0) await sleep(gap);
    waiting -= 1;
    lastRelease = performance.now();
    release(index);
  };
  models.streamSimple = (model, context, options) => {
    requests.push(context);
    const { digest, parts } = digestRequest(model, context, options);
    const first = unused();
    const matched = ignoreDigests
      ? first
      : cassette.calls.findIndex((call, i) => !used.has(i) && call.digest === digest);
    const recorded = matched >= 0 ? cassette.calls[matched] : null;
    if (!recorded) {
      const call = used.size + 1;
      const expected = first >= 0 ? cassette.calls[first] : null;
      if (expected) {
        used.add(first);
        release(first);
      }
      failures.push(
        new ReplayMismatch(
          caseId,
          expected
            ? `model call ${call} differs from the recording in: ${whatChanged(expected.parts, parts)}.`
            : `model call ${call} was not recorded (the cassette has ${cassette.calls.length}).`,
        ),
      );
      return streamOf({
        role: 'assistant',
        api: model.api,
        provider: model.provider,
        model: model.id,
        stopReason: 'error',
        errorMessage: expected ? 'replay: request changed' : 'replay: unrecorded call',
        content: [],
      });
    }
    used.add(matched);
    const message = { ...recorded.message, timestamp: Date.now() };
    answered.push(message);
    return streamOf(message, inRecordedOrder(matched));
  };
  const finish = () => {
    if (used.size < cassette.calls.length && !failures.length)
      failures.push(
        new ReplayMismatch(
          caseId,
          `the run made ${used.size} of ${cassette.calls.length} recorded model calls.`,
        ),
      );
    return failures;
  };
  return { models, failures, requests, responses: () => answered, finish };
}
