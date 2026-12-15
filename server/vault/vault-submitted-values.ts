import type { SecretField, SubmittedValues } from './vault-types.ts';

import { MAX_VALUE, MIN_SECRET, ALL_BOTS } from './vault-secret-fields.ts';

export function vaultCleanValues(fields: SecretField[], values: SubmittedValues) {
  if (
    !values ||
    typeof values !== 'object' ||
    Array.isArray(values) ||
    Object.getPrototypeOf(values) !== Object.prototype
  )
    throw new Error('Send a value for every field.');
  const keys = Object.keys(values);
  if (keys.length !== fields.length || keys.some((k) => !fields.some((f) => f.name === k)))
    throw new Error('Send a value for every field, and only those fields.');
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = values[f.name];
    if (typeof v !== 'string') throw new Error(`${f.label} is required.`);
    const clean = v.replace(/[\r\n]+$/, '');
    if (clean.includes('\0') || clean.length > MAX_VALUE)
      throw new Error(`${f.label} is too long or has invalid characters.`);
    if (f.secret ? clean.length < MIN_SECRET : clean.length < 1)
      throw new Error(
        `${f.label} is ${f.secret ? `shorter than ${MIN_SECRET} characters` : 'required'}.`,
      );
    out[f.name] = clean;
  }
  return out;
}

export function vaultCleanBots(
  botIds: unknown,
  knownBotIds: readonly string[] | null | undefined,
): string[] {
  if (
    !Array.isArray(botIds) ||
    botIds.length > 100 ||
    botIds.some(
      (id) =>
        typeof id !== 'string' || id === ALL_BOTS || (knownBotIds && !knownBotIds.includes(id)),
    )
  )
    throw new Error('Choose bots from the workspace.');
  return [...new Set<string>(botIds)];
}

export function vaultCleanAll(allBots: unknown) {
  if (typeof allBots !== 'boolean') throw new Error('“All your bots” is on or off.');
  return allBots;
}
