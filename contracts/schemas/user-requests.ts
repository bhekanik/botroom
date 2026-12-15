import { z } from './schema.ts';

export const UserRequestSchema = z.object({
  id: z.string().min(1),
  kind: z.string().min(1),
  response: z.enum(['provide', 'decide']),
  title: z.string(),
  status: z.string(),
  answerable: z.boolean(),
  created: z.number().nullable(),
  deadline: z.number().nullable(),
  delivery: z.string().nullable(),
  revision: z.number().int().nonnegative().optional(),
  sourceEntryId: z.string().optional(),
  questionMetadata: z
    .object({
      kind: z.enum(['decision', 'consent', 'credential', 'missing_fact']).optional(),
      tried: z.array(z.string()).optional(),
    })
    .optional(),
  unneeded: z.boolean().optional(),
});
export const QuestionFeedbackInput = z.strictObject({ requestId: z.string().min(1).max(200) });
export const QuestionFeedbackReceipt = z.object({
  requestId: z.string(),
  unneeded: z.literal(true),
});
export const parseQuestionFeedbackReceipt = (input: unknown) =>
  QuestionFeedbackReceipt.parse(input);
export const UserRequestPageSchema = z.object({
  available: z.boolean(),
  requests: z.array(UserRequestSchema),
  total: z.number().int().nonnegative(),
  counts: z.record(z.string(), z.number().int().nonnegative()),
  nextOffset: z.number().int().nonnegative().nullable(),
});
export const UserRequestQuery = z.strictObject({
  offset: z
    .string()
    .regex(/^\d{1,12}$/)
    .optional(),
  limit: z
    .string()
    .regex(/^(?:[1-9]|[1-9][0-9]|100)$/)
    .optional(),
});
