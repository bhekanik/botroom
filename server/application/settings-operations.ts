import type { Principal } from '../access/index.ts';
import { ApplicationFailure } from '../access/index.ts';
import { parseInput, sessionOnly } from './refusals.ts';
import type { SettingsDependencies } from './settings-types.ts';
export const SHAPE = {
  timezone: '{timezone}',
  view: '{nerdView}',
  card: '{timezone} or {applied: true}',
  preference: '{botId, chatId?, setting, value, expectedRevision?}',
  undo: '{botId, chatId?, id, expectedRevision}',
  botsModel: '{provider, model}',
  botsUndo: '{id, expectedRevision}',
  question: '{fingerprint, expectedRevision, action, answer?}',
  onboarding: '{botId, expectedRevision, action, answer?, expectedResponsibilityRevision?}',
  voiceSettings:
    'some of {sttProvider, ttsEngine, voice, speed, autoRead, sttFallback, ttsFallback, language}',
  voiceKey: '{provider, key}',
  provider: '{provider}',
  voiceProvider: '{provider, config, token?}',
  speak: '{text, provider?}',
  prepareVoice: '{text, mode?}',
  searchKey: '{provider, key} or {provider: treg, enabled}',
  home: '{url, token}',
  doctorSettings: '{enabled, expectedRevision?} or {nightlyTime, expectedRevision?}',
  skip: '{actionId}',
  none: 'an empty body',
};

export function serviceFailure(error: unknown): never {
  if (error instanceof ApplicationFailure) throw error;
  if (!(error instanceof Error) || error.name !== 'Error' || !error.message) throw error;
  const { status, code } = error as { status?: unknown; code?: unknown };
  const reason = typeof code === 'string' ? code : undefined;
  if (typeof status !== 'number' && reason !== undefined) throw error;
  const fail = (kind: ApplicationFailure['code']): never => {
    throw new ApplicationFailure(kind, error.message, 'not_accepted', reason);
  };
  if (status === 404) return fail('not_found');
  if (status === 402 || status === 403) return fail('operation_denied');
  if (status === 409) return fail('idempotency_conflict');
  if (status === undefined || status === 400 || status === 413 || status === 415)
    return fail('invalid_input');
  return fail('unavailable');
}
export function createSettingsOperations(deps: SettingsDependencies) {
  async function write<I, O>(
    principal: Principal,
    what: string,
    shape: string,
    schema: Parameters<typeof parseInput<I>>[0],
    input: unknown,
    out: { parse: (value: unknown) => O },
    check: (change: I) => void,
    run: (change: I) => unknown | Promise<unknown>,
  ): Promise<O> {
    const change = parseInput(schema, input, shape);
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    check(change);
    let result: unknown;
    try {
      result = await run(change);
    } catch (error) {
      return serviceFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  async function view<O>(
    principal: Principal,
    what: string,
    out: { parse: (value: unknown) => O },
    run: () => unknown | Promise<unknown>,
  ): Promise<O> {
    await deps.assertPrincipal(principal);
    sessionOnly(principal, what);
    let result: unknown;
    try {
      result = await run();
    } catch (error) {
      return serviceFailure(error);
    }
    await deps.assertPrincipal(principal);
    return out.parse(result);
  }
  const doctorOwner = (principal: Principal): void => {
    if (!deps.isWorkspaceOwner(principal))
      throw new ApplicationFailure('not_found', 'Operation not found.');
  };
  const nothing = () => undefined;
  const account = (action: string, resource?: string) => () => deps.effect(action, resource, {});
  const preference = (resource = 'model') => account('preference', resource);
  return { write, view, doctorOwner, nothing, account, preference };
}
