import { ChatRetried } from './surface.ts';
import type * as Output from '../generated/api-types.generated.ts';

export function parseChatRetried(input: unknown): Output.ChatRetried {
  const result = ChatRetried.safeParse(input);
  if (!result.success) throw new Error('Botroom didn’t confirm it. Try again.');
  return result.data;
}
