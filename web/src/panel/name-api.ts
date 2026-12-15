import { runInOrder } from '@/lib';
import type {
  Mention,
  BotRenamed,
  MentionsApplied,
} from '../../../contracts/generated/client.generated.mjs';
export type { Mention } from '../../../contracts/generated/client.generated.mjs';
import {
  applyMentions as sendApplyMentions,
  findMentions as sendFindMentions,
  releaseName as sendReleaseName,
  renameBot as sendRenameBot,
  undoPreference,
} from '@/data';

export type Renamed = BotRenamed;
export type Applied = MentionsApplied['applied'];
export type AppliedResult = MentionsApplied;

export async function renameBot(
  botId: string,
  name: string,
  expectedRevision: number | undefined,
): Promise<Renamed> {
  return sendRenameBot(botId, name, expectedRevision);
}

export async function releaseName(
  botId: string,
  name: string,
  expectedRevision: number | undefined,
) {
  return sendReleaseName(botId, name, expectedRevision);
}

export async function findMentions(
  botId: string,
  formerName: string,
  signal?: AbortSignal,
): Promise<Mention[]> {
  return (await sendFindMentions(botId, formerName, signal)).mentions;
}

export async function applyMentions(
  botId: string,
  formerName: string,
  items: readonly Mention[],
): Promise<AppliedResult> {
  return sendApplyMentions(
    botId,
    formerName,
    items.map((m) => ({ kind: m.kind, id: m.id, before: m.before })),
  );
}

export function undoChange(botId: string, auditId: number, revision: number | null) {
  return undoPreference({ botId, id: auditId, expectedRevision: revision ?? auditId });
}

export async function undoMentions(applied: Applied): Promise<void> {
  await runInOrder([...applied].reverse(), (item) =>
    undoChange(item.botId, item.auditId, item.revision),
  );
}

export function markName(value: string, name: string): { text: string; mark: boolean }[] {
  if (!name) return [{ text: value, mark: false }];
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`,
    'giu',
  );
  const parts: { text: string; mark: boolean }[] = [];
  let last = 0;
  for (const match of value.matchAll(pattern)) {
    if (match.index > last) parts.push({ text: value.slice(last, match.index), mark: false });
    parts.push({ text: match[0], mark: true });
    last = match.index + match[0].length;
  }
  if (last < value.length) parts.push({ text: value.slice(last), mark: false });
  return parts;
}
