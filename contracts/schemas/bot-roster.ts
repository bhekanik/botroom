import { z } from './schema.ts';
import { OperationId } from './chat.ts';

export const BotRosterPreference = z.object({
  pinned: z.boolean(),
  pinOrder: z.number().int().nonnegative().safe().nullable(),
  revision: z.number().int().nonnegative().safe(),
});
export const BotRosterSignal = z.enum(['reply', 'input', 'approval', 'failure']);
export const RosterWaiting = z.object({
  label: z.string().min(1),
  count: z.number().int().positive(),
  chatId: z.string().min(1),
  card: z.string().min(1).nullable(),
});
export const GroupRoster = z.object({
  signal: BotRosterSignal.nullable(),
  waiting: RosterWaiting.nullable(),
});
export const BotRoster = BotRosterPreference.extend({
  signal: BotRosterSignal.nullable(),
  waiting: RosterWaiting.nullable().optional(),
  lastMessageAt: z.number().int().nonnegative().safe().nullable(),
  lastMessageId: z.string().min(1).nullable(),
});
export const BotRosterUpdate = z.strictObject({
  operationId: OperationId,
  pinned: z.boolean(),
  expectedRevision: z.number().int().nonnegative().safe(),
});
export const BotRosterUpdated = BotRosterPreference.extend({ botId: z.string().min(1) });
export type RosterWaitingValue = z.infer<typeof RosterWaiting>;
export type GroupRosterValue = z.infer<typeof GroupRoster>;
export type BotRosterValue = z.infer<typeof BotRoster>;
export type BotRosterPreferenceValue = z.infer<typeof BotRosterPreference>;
export function parseBotRosterUpdated(input: unknown) {
  return BotRosterUpdated.parse(input);
}
