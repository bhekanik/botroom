import { z } from '../schemas/schema.ts';

export const ClientPolicyRule = z.looseObject({
  scope: z.string(),
  action: z.string(),
  decision: z.string(),
  botId: z.string().optional(),
  workspaceId: z.string().optional(),
  path: z.string().optional(),
  pathPrefix: z.string().optional(),
  resource: z.string().optional(),
  program: z.string().optional(),
  command: z.string().optional(),
  hostPath: z.string().optional(),
});
export const ClientPolicyEffect = z.looseObject({
  action: z.string(),
  workspaceId: z.string().optional(),
  resource: z.string().optional(),
  path: z.string().optional(),
});
const ClientScheduleDelivery = z.enum(['message', 'call']).optional();
export const ClientScheduleSpec = z.union([
  z.object({
    type: z.literal('daily'),
    time: z.string(),
    timezone: z.string(),
    delivery: ClientScheduleDelivery,
  }),
  z.object({
    type: z.literal('weekly'),
    days: z.array(z.number()),
    time: z.string(),
    timezone: z.string(),
    delivery: ClientScheduleDelivery,
  }),
  z.object({
    type: z.literal('monthly'),
    day: z.union([z.number(), z.literal('last')]),
    time: z.string(),
    timezone: z.string(),
    delivery: ClientScheduleDelivery,
  }),
  z.object({ type: z.literal('interval'), minutes: z.number(), delivery: ClientScheduleDelivery }),
  z.object({
    type: z.literal('interval'),
    minutes: z.number(),
    days: z.array(z.number()),
    start: z.string(),
    end: z.string(),
    timezone: z.string(),
    delivery: ClientScheduleDelivery,
  }),
  z.object({ type: z.literal('once'), at: z.string(), delivery: ClientScheduleDelivery }),
]);
export const ClientJob = z.union([
  z.object({
    kind: z.literal('command'),
    workspaceId: z.string(),
    workerId: z.string().optional(),
    command: z.string(),
    args: z.unknown(),
  }),
  z.object({
    kind: z.literal('agent'),
    workspaceId: z.string(),
    workerId: z.string().optional(),
    engine: z.string(),
    prompt: z.string(),
  }),
]);
export const ClientComputerAction = z.union([
  z.object({ type: z.literal('screenshot') }),
  z.object({ type: z.literal('click'), x: z.number(), y: z.number() }),
  z.object({ type: z.literal('type'), text: z.string() }),
  z.object({ type: z.literal('press'), keys: z.array(z.string()) }),
  z.object({ type: z.literal('shell'), command: z.string(), timeoutMs: z.number() }),
]);
export const CLIENT_FORM_OUTPUTS = {
  ClientPolicyRule,
  ClientPolicyEffect,
  ClientScheduleSpec,
  ClientJob,
  ClientComputerAction,
};
