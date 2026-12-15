import { z } from 'zod';

export const RunDetailStep = z.object({
  id: z.string(),
  name: z.string(),
  label: z.string(),
  status: z.enum(['working', 'done', 'failed']),
});

export const RunDetailApproval = z.object({
  id: z.string(),
  kind: z.enum(['approval', 'policy']),
  verb: z.string(),
  what: z.string(),
  outcome: z.enum([
    'allowed',
    'granted',
    'remembered',
    'denied',
    'expired',
    'cancelled',
    'invalidated',
  ]),
  done: z.boolean(),
  at: z.number().int(),
});

export const RunDetailSource = z.object({
  id: z.string(),
  title: z.string(),
  host: z.string().nullable(),
  url: z.string().nullable(),
});

export const RunDetails = z.object({
  runId: z.string(),
  chatId: z.string(),
  startedAt: z.number().int(),
  steps: z.array(RunDetailStep),
  approvals: z.array(RunDetailApproval),
  read: z.array(RunDetailSource),
  cost: z
    .object({
      amountMicros: z.number().int().nullable(),
      tokens: z.number().int(),
      local: z.boolean(),
    })
    .nullable(),
  offeredTools: z.array(z.string()).nullable(),
});
