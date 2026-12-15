import { z } from './schema.ts';
import { OperationId } from './chat.ts';
import { WorkItemSchema } from '../client/workspace-panel-client.ts';

export const WorkControl = z.strictObject({
  operationId: OperationId,
  expectedRevision: z.number().int().nonnegative().safe(),
});
export const WorkControlled = z.object({ item: WorkItemSchema });
export const parseWorkControlled = (input: unknown) => WorkControlled.parse(input);
export type WorkControlInput = z.infer<typeof WorkControl>;
