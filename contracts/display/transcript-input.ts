import { z } from 'zod';

export const OUTCOME_REPAIR_NOTICE =
  'The last turn stopped without run_outcome for a recognized artifact or choice request.';

const Input = z.object({
  kind: z.literal('botroom.input'),
  data: z.object({
    coordinator: z.boolean().optional(),
    continues: z.boolean().optional(),
  }),
});

export function coordinatorInput(entry: unknown): boolean {
  const parsed = Input.safeParse(entry);
  return (
    parsed.success && (parsed.data.data.coordinator === true || parsed.data.data.continues === true)
  );
}
export const PREFERENCE_TOOLS: ReadonlySet<string> = new Set([
  'change_setting',
  'set_model',
  'set_bots_model',
  'rename_self',
  'set_responsibility',
  'manage_schedule',
]);
