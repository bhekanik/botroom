import { z } from '../schemas/schema.ts';
import { RunStop } from '../schemas/decisions.ts';
import { GroupMessageQuote } from '../schemas/group-messages.ts';
import { GroupMessage, GroupCreated, GroupChanged, GroupPosted } from '../schemas/surface.ts';
import {
  bool,
  id,
  outputList as list,
  outputMaybe as maybe,
  num,
  optText,
  strings,
  text,
} from './client-values.ts';
import type {
  GroupTranscriptClient as Transcript,
  GroupDraft as Draft,
  GroupCreated as Created,
  GroupChanged as Changed,
  GroupPosted as Posted,
} from '../generated/api-types.generated.ts';

export const GroupTranscriptClient = z.looseObject({
  group: z.looseObject({ id, name: text, revision: num }),
  items: list(
    z.looseObject({
      kind: z.enum(['person', 'system', 'bot']),
      id,
      at: num,
      body: text,
      author: optText,
      authorName: optText,
      you: bool,
      addressed: strings,
      botId: optText,
      chatId: optText,
      runId: optText,
      failed: optText,
      replyTo: GroupMessageQuote.optional(),
      failure: maybe(z.looseObject({ kind: text, text: text })).optional(),
      waitingOn: strings,
      windowed: z.boolean().optional(),
    }),
  ),
  status: list(
    z.looseObject({
      botId: text,
      chatId: text,
      state: text,
      target: optText,
      stopRunId: optText.optional(),
      askerName: optText,
      forYou: bool,
    }),
  ),
  queued: list(z.looseObject({ botId: text, askerName: optText })),
  retry: list(
    z.looseObject({
      botId: text,
      chatId: text,
      runId: text,
      canRetry: bool,
      failedModels: list(z.looseObject({ provider: text, id: text })),
      startedWork: bool.optional(),
    }),
  ),
  stopRetry: list(z.looseObject({ ...RunStop.shape, botId: text, chatId: text, runId: text })),
  readThrough: num.transform((v) => v ?? 0).pipe(z.number()),
  window: z
    .object({
      start: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      firstId: z.string().nullable(),
      lastId: z.string().nullable(),
      hasEarlier: z.boolean(),
      hasLater: z.boolean(),
    })
    .optional(),
});

export const GroupDraft = z.strictObject({
  context: z.string(),
  groupId: z.string(),
  text: z.string(),
  to: z.array(z.string()),
  quote: GroupMessageQuote.nullable(),
  pending: GroupMessage.nullable(),
  next: z.string().optional(),
});

export function parseGroupTranscript(input: unknown): Transcript {
  return GroupTranscriptClient.parse(input);
}
export function parseGroupDraft(input: unknown): Draft {
  return GroupDraft.parse(input);
}
export function parseGroupCreated(input: unknown): Created {
  return GroupCreated.parse(input);
}
export function parseGroupChanged(input: unknown): Changed {
  return GroupChanged.parse(input);
}
export function parseGroupPosted(input: unknown): Posted {
  return GroupPosted.parse(input);
}
