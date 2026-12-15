import { ChatRetried } from './surface.ts';
import type * as Output from '../generated/api-types.generated.ts';

export function parseChatRetried(input: unknown): Output.ChatRetried {
  const result = ChatRetried.safeParse(input);
  if (!result.success) throw new Error('Could not confirm the retry. Reload before trying again.');
  return result.data;
}
