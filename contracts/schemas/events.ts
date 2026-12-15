import { z } from './schema.ts';
import { BotActivity, NativeId } from './operations.ts';
import { ChatStatus } from './surface.ts';

export const InvalidationData = z.object({
  activity: BotActivity.optional(),
  chat: ChatStatus.optional(),
  tool: z.string().max(200).optional(),
  key: z.string().min(1).max(100).optional(),
  read: z.array(z.number().int().positive()).max(100).optional(),
});
export const Invalidation = z.object({
  type: z.string().regex(/^[a-z][a-z.]*$/),
  epoch: z.uuid(),
  cursor: z.string().regex(/^\d{1,16}$/),
  resources: z.record(z.string(), NativeId),
  data: InvalidationData.optional(),
});
export type InvalidationValue = z.infer<typeof Invalidation>;

export function parseInvalidation(
  input: unknown,
): import('../generated/api-types.generated.ts').Invalidation {
  return Invalidation.parse(input);
}

export function parseChatStatus(
  input: unknown,
): NonNullable<
  NonNullable<import('../generated/api-types.generated.ts').Invalidation['data']>['chat']
> | null {
  const parsed = ChatStatus.safeParse(input);
  return parsed.success ? parsed.data : null;
}
