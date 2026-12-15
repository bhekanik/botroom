import {
  DreamAllNightly,
  DreamAllPreview,
  DreamAllRun,
  DreamConfigure,
  DreamExclusion,
  DreamExclusionChange,
  DreamJob,
  DreamPreview,
  DreamPreviewAsk,
  DreamSettings,
  DreamStart,
  DreamUndone,
} from '../../contracts/index.ts';
import type { z } from 'zod';
import type { Principal } from '../access/index.ts';
import { parseInput, runtimeFailure, sessionOnly } from './refusals.ts';

export type DreamDependencies = {
  assertPrincipal: (principal: Principal) => Promise<void>;
  start: (principal: Principal, chatId: string, requestId: string) => unknown;
  exclude: (
    principal: Principal,
    chatId: string,
    change: { excluded: boolean; expectedRevision: number; actionId: string },
  ) => unknown;
  stop: (principal: Principal, jobId: string) => unknown;
  undo: (principal: Principal, jobId: string) => unknown;
  preview: (principal: Principal, botId: string, time: string) => unknown;
  configure: (
    principal: Principal,
    botId: string,
    change: z.infer<typeof DreamConfigure>,
  ) => unknown;
  startAll: (principal: Principal, requestId: string) => unknown;
  stopAll: (principal: Principal, runId: string) => unknown;
  previewAll: (principal: Principal, time: string) => unknown;
  configureAll: (principal: Principal, change: z.infer<typeof DreamConfigure>) => unknown;
};

export function createDreamApplication(deps: DreamDependencies) {
  async function act<R>(
    principal: Principal,
    what: string,
    run: () => unknown,
    out: { parse: (value: unknown) => R },
  ) {
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    let result: unknown;
    try {
      result = run();
    } catch (error) {
      return runtimeFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  const write = <T, R>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof parseInput<T>>[0],
    input: unknown,
    run: (change: T) => unknown,
    out: { parse: (value: unknown) => R },
  ) => {
    const change = parseInput(schema, input, shape);
    return act(principal, what, () => run(change), out);
  };
  return {
    startDream: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'start a dream',
        '{requestId}',
        DreamStart,
        input,
        ({ requestId }) => deps.start(principal, chatId, requestId),
        DreamJob,
      ),
    setDreamExclusion: (principal: Principal, chatId: string, input: unknown) =>
      write(
        principal,
        'change dream exclusion',
        '{excluded, expectedRevision, actionId}',
        DreamExclusionChange,
        input,
        (change) => deps.exclude(principal, chatId, change),
        DreamExclusion,
      ),
    stopDream: (principal: Principal, jobId: string) =>
      act(principal, 'stop a dream', () => deps.stop(principal, jobId), DreamJob),
    undoDream: (principal: Principal, jobId: string) =>
      act(principal, 'undo a dream', () => deps.undo(principal, jobId), DreamUndone),
    previewDream: (principal: Principal, botId: string, input: unknown) =>
      write(
        principal,
        'preview nightly dreaming',
        '{time}',
        DreamPreviewAsk,
        input,
        ({ time }) => deps.preview(principal, botId, time),
        DreamPreview,
      ),
    configureDream: (principal: Principal, botId: string, input: unknown) =>
      write(
        principal,
        'change nightly dreaming',
        '{previewId, confirmed: true} or {enabled: false}',
        DreamConfigure,
        input,
        (change) => deps.configure(principal, botId, change),
        DreamSettings,
      ),
    startDreamAll: (principal: Principal, input: unknown) =>
      write(
        principal,
        'start a dream of every bot',
        '{requestId}',
        DreamStart,
        input,
        ({ requestId }) => deps.startAll(principal, requestId),
        DreamAllRun,
      ),
    stopDreamAll: (principal: Principal, runId: string) =>
      act(
        principal,
        'stop a dream of every bot',
        () => deps.stopAll(principal, runId),
        DreamAllRun,
      ),
    previewDreamAll: (principal: Principal, input: unknown) =>
      write(
        principal,
        'preview nightly dreaming',
        '{time}',
        DreamPreviewAsk,
        input,
        ({ time }) => deps.previewAll(principal, time),
        DreamAllPreview,
      ),
    configureDreamAll: (principal: Principal, input: unknown) =>
      write(
        principal,
        'change nightly dreaming',
        '{previewId, confirmed: true} or {enabled: false}',
        DreamConfigure,
        input,
        (change) => deps.configureAll(principal, change),
        DreamAllNightly,
      ),
  };
}
export type DreamApplication = ReturnType<typeof createDreamApplication>;
