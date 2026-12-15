import { postV1 } from '@/data';
import { parseBotRosterUpdated } from '../../../contracts/generated/client.generated.mjs';
import type { BotRosterUpdate } from '../../../contracts/generated/api-types.generated.ts';

export async function setBotPin(
  botId: string,
  pinned: boolean,
  expectedRevision: number,
  operationId: string,
) {
  const body = { operationId, pinned, expectedRevision } satisfies BotRosterUpdate;
  const saved = parseBotRosterUpdated(
    await postV1(`/api/v1/bots/${encodeURIComponent(botId)}/roster`, body),
  );
  if (saved.botId !== botId || saved.pinned !== pinned)
    throw new Error('Could not confirm your pin.');
  return saved;
}
