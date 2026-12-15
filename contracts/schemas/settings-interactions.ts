import { z, JsonValue } from './schema.ts';
import { Audit } from './bot-names.ts';
import type {
  SettingCard as Card,
  SettingCardCancelled as Cancelled,
  PreferenceChanged as Changed,
  PreferenceUndone as Undone,
  BotsModelApplied as BotsApplied,
  QuestionAnswered as Answered,
  OnboardingStepped as Stepped,
} from '../generated/api-types.generated.ts';

const Id = z.string().min(1);
const Revision = z.number().int().nonnegative().safe();
const Question = z.looseObject({ question: z.string(), options: z.array(z.string()) });
const SetupQuestion = Question.extend({ key: z.string() });

export const SettingCard = z.looseObject({
  id: Id,
  chatId: Id,
  setting: z.enum(['timezone', 'change']),
  change: z
    .looseObject({
      setting: Id,
      input: z.record(z.string(), JsonValue),
      title: z.string(),
      reason: z.string(),
    })
    .nullable()
    .optional(),
  status: z.string(),
  schedule: z.looseObject({ prompt: z.string(), time: z.string() }).nullable(),
  suggestedTimezone: z.string().nullable(),
  timezoneAtRequest: z.string().nullable(),
  currentTimezone: z.string().nullable(),
  timezone: z.string().nullable(),
  proposalId: z.string().nullable(),
  scheduleId: z.string().nullable(),
  reminderRequestId: z.string().optional(),
});
export const SettingCardCancelled = z.looseObject({ cancelled: z.literal(true) });

export const PreferenceChanged = z.looseObject({
  setting: Id,
  before: JsonValue,
  after: JsonValue,
  ...Audit,
});
export const PreferenceUndone = PreferenceChanged.extend({});
export const BotsModelApplied = PreferenceChanged.extend({
  model: z.looseObject({ provider: Id, model: Id }),
  changedBots: Revision,
  newBots: z.boolean(),
  chatsKeepingModel: Revision,
});

export const QuestionAnswered = z.looseObject({
  id: Id,
  chatId: Id,
  fingerprint: Id,
  revision: Revision,
  step: Revision,
  status: z.string(),
  created: z.number(),
  questions: z.array(Question),
  question: Question.nullable(),
  answers: z.array(z.string()),
  delivery: z.string().nullable().optional(),
});
export const OnboardingStepped = z.looseObject({
  botId: Id,
  introChatId: z.string().nullable(),
  editorChatId: z.string().nullable(),
  status: z.string(),
  step: Revision,
  revision: Revision,
  baseRevision: Revision,
  base: z.string(),
  questions: z.array(SetupQuestion),
  question: SetupQuestion.nullable(),
  answers: z.record(z.string(), z.string()),
  introduction: z.string(),
  brief: z.string(),
  currentResponsibility: z.string(),
  currentRevision: Revision,
  conflict: z.boolean(),
});

export function parseSettingCard(input: unknown): Card {
  const result = SettingCard.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your timezone answer.');
  return result.data;
}
export function parseSettingCardCancelled(input: unknown): Cancelled {
  const result = SettingCardCancelled.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the setting card cancellation.');
  return result.data;
}
export function parsePreferenceChanged(input: unknown): Changed {
  const result = PreferenceChanged.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your preference change.');
  return result.data;
}
export function parsePreferenceUndone(input: unknown): Undone {
  const result = PreferenceUndone.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm Undo for your preference.');
  return result.data;
}
export function parseBotsModelApplied(input: unknown): BotsApplied {
  const result = BotsModelApplied.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm the model change for your bots.');
  return result.data;
}
export function parseQuestionAnswered(input: unknown): Answered {
  const result = QuestionAnswered.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your answer.');
  return result.data;
}
export function parseOnboardingStepped(input: unknown): Stepped {
  const result = OnboardingStepped.safeParse(input);
  if (!result.success) throw new Error('Couldn’t confirm your setup step.');
  return result.data;
}
