import { z } from '@/lib/zod-config';
import { settingsParam } from './sections';

export const search = z.object({
  card: z.string().max(200).optional().catch(undefined),
  grant: z.literal('open').optional().catch(undefined),
  panel: z
    .enum(['details', 'memory', 'work', 'requests', 'library', 'computer', 'trust', 'group'])
    .transform((value) => (value === 'requests' ? 'work' : value))
    .optional()
    .catch(undefined),
  note: z.string().max(200).optional().catch(undefined),
  settings: settingsParam,
  at: z
    .string()
    .regex(/^entry-\S{1,200}$/)
    .optional()
    .catch(undefined),
  draft: z.string().max(4000).optional().catch(undefined),
});
export type WorkspaceSearch = z.infer<typeof search>;
