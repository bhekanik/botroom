import { z } from '@/lib/zod-config';

export const LOG_TABS = [
  'all',
  'heartbeats',
  'deliveries',
  'requests',
  'calls',
  'meetings',
  'activity',
] as const;
export type LogTab = (typeof LOG_TABS)[number];

export const logsPageParams = z.object({
  bot: z.string().max(120).optional().catch(undefined),
  tab: z.enum(LOG_TABS).optional().catch(undefined),
});
export type LogsPageParams = z.infer<typeof logsPageParams>;
