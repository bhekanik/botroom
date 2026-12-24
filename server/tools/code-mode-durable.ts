import { validateRoutineScriptSyntax } from './code-mode-store.ts';
import { CODE_MODE_LIMITS } from './code-mode-runner.ts';
import type { CodeModeToolCallOutcome, CodeModeToolDescriptor } from './code-mode-runner.ts';
import { SANDBOX_LIMITS, spawnSandbox } from './code-mode-sandbox.ts';
import type { SandboxCallKind, SandboxMessage } from './code-mode-sandbox.ts';

const DAY_MS = 86_400_000;

export const SCRIPT_RUN_LIMITS = Object.freeze({
  segmentMs: 5 * 60_000,
  stepMs: 30_000,
  segmentToolCalls: 40,
  totalCalls: 400,
  callResultBytes: 262_144,
  journalBytes: 4_194_304,
  maxWaitMs: 30 * DAY_MS,
  eventTimeoutMs: 7 * DAY_MS,
});

export type StoredOutcome = { ok: true; value: unknown } | { ok: false; error: string };

export type ScriptCall = {
  id: number;
  kind: SandboxCallKind;
  name: string;
  args: string;
  dueAt: number | null;
};

export type JournaledCall = ScriptCall & {
  seq: number | null;
  at: number | null;
  outcome: string | null;
};

export type ScriptJournal = {
  calls(): JournaledCall[];
  record(call: ScriptCall): void;
  settle(id: number, seq: number, at: number, outcome: string): void;
  takeEvent(id: number, name: string, seq: number, at: number): string | null;
};

export type ScriptSegmentInput = {
  code: string;
  input: Record<string, unknown>;
  state: unknown;
  startedAt: number;
  seed: number;
  tools: readonly CodeModeToolDescriptor[];
  journal: ScriptJournal;
  callTool(
    name: string,
    args: Record<string, unknown>,
    callId: number,
  ): Promise<CodeModeToolCallOutcome>;
  signal?: AbortSignal;
  now?: () => number;
  limits?: Partial<Record<keyof typeof SCRIPT_RUN_LIMITS, number>>;
};

export type ScriptSegmentOutcome =
  | { status: 'finished'; result: unknown; logs: string[] }
  | { status: 'waiting'; wakeAt: number }
  | { status: 'failed'; error: string; step?: string; logs: string[] }
  | { status: 'interrupted' };

type LiveCall = JournaledCall & { received: boolean; started: boolean };

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

const waitArgs = (args: unknown) => {
  const until = (args as { until?: unknown } | null)?.until;
  return typeof until === 'number' && Number.isFinite(until) ? until : null;
};

export async function runScriptSegment(options: ScriptSegmentInput): Promise<ScriptSegmentOutcome> {
  const { journal, now = Date.now } = options;
  const limits = { ...SCRIPT_RUN_LIMITS, ...options.limits };
  try {
    validateRoutineScriptSyntax(options.code);
  } catch (error) {
    return { status: 'failed', error: message(error), logs: [] };
  }
  if (options.signal?.aborted) return { status: 'interrupted' };

  return new Promise<ScriptSegmentOutcome>((resolve) => {
    const calls = new Map<number, LiveCall>(
      journal.calls().map((call) => [call.id, { ...call, received: false, started: false }]),
    );
    const settledBefore = [...calls.values()]
      .filter((call) => call.seq !== null)
      .sort((a, b) => a.seq! - b.seq!);
    const replay = [...settledBefore];
    const ready: LiveCall[] = [];
    let lastSeq = settledBefore.at(-1)?.seq ?? 0;
    let lastAt = settledBefore.at(-1)?.at ?? options.startedAt;
    let journalBytes = settledBefore.reduce((sum, call) => sum + (call.outcome?.length ?? 0), 0);
    let started = 0;
    let inFlight = 0;
    let delivered = 0;
    let idle = false;
    let ended = false;
    let dueTimer: NodeJS.Timeout | undefined;
    let stepTimer: NodeJS.Timeout | undefined;
    let stderr = '';
    const child = spawnSandbox();

    const finish = (outcome: ScriptSegmentOutcome) => {
      if (ended) return;
      ended = true;
      clearTimeout(segmentTimer);
      clearTimeout(dueTimer);
      clearTimeout(stepTimer);
      options.signal?.removeEventListener('abort', onAbort);
      child.kill('SIGKILL');
      resolve(outcome);
    };
    const fail = (error: string, extra: { step?: string; logs?: string[] } = {}) =>
      finish({
        status: 'failed',
        error,
        logs: extra.logs ?? [],
        ...(extra.step ? { step: extra.step } : {}),
      });
    const guarded = (work: () => void) => {
      if (ended) return;
      try {
        work();
      } catch (error) {
        fail(message(error));
      }
    };
    const onAbort = () => finish({ status: 'interrupted' });
    const segmentTimer = setTimeout(
      () =>
        fail(`The script ran for ${Math.round(limits.segmentMs / 1000)} seconds without a wait.`),
      limits.segmentMs,
    );
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const watchStep = () => {
      clearTimeout(stepTimer);
      stepTimer = setTimeout(
        () =>
          fail(
            `The script computed for more than ${Math.round(limits.stepMs / 1000)} seconds between two steps.`,
          ),
        limits.stepMs,
      );
    };
    const diverged = (id: number) =>
      fail(
        `The script did not repeat its earlier steps after a wait: step ${id} was different. Keep every decision based on input, state and tool results.`,
      );
    const send = (data: Record<string, unknown>) => {
      if (child.connected) child.send(data, () => {});
    };

    const deliver = (call: LiveCall) => {
      idle = false;
      delivered += 1;
      watchStep();
      const outcome = JSON.parse(call.outcome!) as StoredOutcome;
      send({ type: 'result', durable: true, id: call.id, at: call.at, ...outcome });
    };
    const stamp = () => {
      lastSeq += 1;
      lastAt = Math.max(lastAt, now());
      return { seq: lastSeq, at: lastAt };
    };
    const settle = (call: LiveCall, outcome: StoredOutcome) => {
      let encoded = JSON.stringify(outcome);
      if (Buffer.byteLength(encoded, 'utf8') > limits.callResultBytes)
        encoded = JSON.stringify({
          ok: false,
          error: `The ${call.name} result is larger than ${limits.callResultBytes} bytes. Ask for less at a time.`,
        } satisfies StoredOutcome);
      journalBytes += encoded.length;
      if (journalBytes > limits.journalBytes)
        throw new Error(
          `The script kept more than ${limits.journalBytes} bytes of tool results. Ask for less, or finish and use nextState.`,
        );
      const at = stamp();
      journal.settle(call.id, at.seq, at.at, encoded);
      Object.assign(call, at, { outcome: encoded });
      ready.push(call);
    };
    const settleDueWaits = () => {
      for (const call of calls.values()) {
        if (!call.received || call.seq !== null || call.kind === 'tool') continue;
        if (call.kind === 'event') {
          const next = { seq: lastSeq + 1, at: Math.max(lastAt, now()) };
          const outcome = journal.takeEvent(call.id, call.name, next.seq, next.at);
          if (outcome !== null) {
            lastSeq = next.seq;
            lastAt = next.at;
            journalBytes += outcome.length;
            Object.assign(call, next, { outcome });
            ready.push(call);
            continue;
          }
        }
        if (call.dueAt! <= now()) settle(call, { ok: true, value: null });
      }
    };
    const start = (call: LiveCall) => {
      call.started = true;
      started += 1;
      inFlight += 1;
      const args = JSON.parse(call.args) as unknown;
      void options
        .callTool(
          call.name,
          args && typeof args === 'object' && !Array.isArray(args)
            ? (args as Record<string, unknown>)
            : {},
          call.id,
        )
        .catch((error: unknown): CodeModeToolCallOutcome => ({ ok: false, error: message(error) }))
        .then((outcome) =>
          guarded(() => {
            inFlight -= 1;
            if (!outcome.ok && outcome.abort) {
              fail(outcome.error, { step: call.name });
              return;
            }
            settle(
              call,
              outcome.ok
                ? { ok: true, value: outcome.value ?? null }
                : { ok: false, error: outcome.error },
            );
            pump();
          }),
        );
    };

    const pump = () => {
      if (ended || !idle) return;
      const earlier = replay.shift();
      if (earlier) {
        if (!earlier.received) diverged(earlier.id);
        else deliver(earlier);
        return;
      }
      let held = false;
      for (const call of calls.values()) {
        if (!call.received || call.kind !== 'tool' || call.seq !== null || call.started) continue;
        if (started >= limits.segmentToolCalls) held = true;
        else start(call);
      }
      settleDueWaits();
      const next = ready.shift();
      if (next) {
        deliver(next);
        return;
      }
      const waits = [...calls.values()].filter(
        (call) => call.received && call.seq === null && call.kind !== 'tool',
      );
      const wakeAt = waits.reduce((soonest, call) => Math.min(soonest, call.dueAt!), Infinity);
      clearTimeout(dueTimer);
      if (inFlight > 0) {
        if (Number.isFinite(wakeAt))
          dueTimer = setTimeout(() => guarded(pump), Math.min(limits.segmentMs, wakeAt - now()));
        return;
      }
      if (held) finish({ status: 'waiting', wakeAt: now() });
      else if (waits.length) finish({ status: 'waiting', wakeAt });
      else fail('The script stopped on a promise that never settles.');
    };

    const receive = (msg: Extract<SandboxMessage, { type: 'call' }>) => {
      const args = JSON.stringify(msg.args ?? {});
      const prior = calls.get(msg.id);
      if (prior) {
        if (prior.kind !== msg.kind || prior.name !== msg.name || prior.args !== args)
          diverged(msg.id);
        prior.received = true;
        return;
      }
      if (calls.size >= limits.totalCalls)
        throw new Error(
          `The script made more than ${limits.totalCalls} calls in one run. Finish the run and continue from nextState.`,
        );
      const until = msg.kind === 'tool' ? null : waitArgs(msg.args);
      if (until !== null && until - now() > limits.maxWaitMs)
        throw new Error(
          `A script can wait at most ${Math.round(limits.maxWaitMs / DAY_MS)} days. Finish the run and let the schedule start the next one.`,
        );
      const call: ScriptCall = {
        id: msg.id,
        kind: msg.kind,
        name: msg.name,
        args,
        dueAt: msg.kind === 'tool' ? null : (until ?? now()),
      };
      journal.record(call);
      calls.set(call.id, {
        ...call,
        seq: null,
        at: null,
        outcome: null,
        received: true,
        started: false,
      });
    };

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 2048) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => fail(`The script could not start: ${error.message}`));
    child.on('exit', (code, signal) => {
      const detail = stderr.trim().slice(0, 500);
      fail(`The script stopped unexpectedly (${signal ?? code})${detail ? `: ${detail}` : '.'}`);
    });
    child.on('message', (raw: unknown) =>
      guarded(() => {
        const msg = raw as SandboxMessage;
        if (msg.type === 'ready') {
          watchStep();
          send({
            type: 'run',
            durable: true,
            code: options.code,
            input: options.input,
            state: options.state ?? null,
            tools: options.tools,
            startedAt: options.startedAt,
            seed: options.seed,
            eventTimeoutMs: limits.eventTimeoutMs,
            maxLogs: SANDBOX_LIMITS.maxLogs,
            maxLogBytes: SANDBOX_LIMITS.maxLogBytes,
          });
        } else if (msg.type === 'call') receive(msg);
        else if (msg.type === 'idle') {
          if (msg.delivered !== delivered) return;
          clearTimeout(stepTimer);
          idle = true;
          pump();
        } else if (msg.type === 'error') fail(msg.error || 'Script failed.', msg);
        else if (
          Buffer.byteLength(JSON.stringify(msg.result ?? null), 'utf8') >
          CODE_MODE_LIMITS.maxOutputBytes
        )
          fail(
            `Script output exceeds ${CODE_MODE_LIMITS.maxOutputBytes} bytes. Filter or summarize inside the script before returning.`,
            { logs: msg.logs },
          );
        else finish({ status: 'finished', result: msg.result ?? null, logs: msg.logs });
      }),
    );
  });
}
