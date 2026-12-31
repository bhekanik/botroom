import type { WhatsAppOwnerInboundEvent, WhatsAppService } from '../../connectors/index.ts';
import type { WhatsAppItem } from './whatsapp-media.ts';
import type { Place } from './whatsapp-routing.ts';
import { NOTE_ID } from './whatsapp-stored.ts';

export type Arrival = Place & {
  arrivedAt: number;
  sealed: boolean;
  event: WhatsAppOwnerInboundEvent;
  target: { botId: string; chatId: string };
  item: Promise<WhatsAppItem>;
  dropped: Promise<null>;
  drop: () => void;
};

export function precedingArrival(
  whatsapp: Pick<WhatsAppService, 'defaultBotIdOf' | 'store'>,
  account: string,
  waiting: readonly Arrival[],
  reading: readonly Arrival[],
): Arrival | null {
  const written = ({ event }: Arrival) => !NOTE_ID.test(event.waMessageId);
  const together = waiting.findLast(written);
  const newest = reading.findLast(written);
  if (together || whatsapp.defaultBotIdOf(account)) return together ?? null;
  return newest && whatsapp.store.lastBotMessageAt(account) <= newest.arrivedAt ? newest : null;
}

export async function readAll(
  burst: readonly Arrival[],
  isFinished: (waMessageId: string) => boolean,
): Promise<Array<{ item: WhatsAppItem; place: Arrival }>> {
  for (;;) {
    const items = burst.map(({ item }) => item);
    const read = await Promise.all(burst.map(({ item, dropped }) => Promise.race([item, dropped])));
    if (burst.some(({ item }, index) => item !== items[index])) continue;
    for (const arrival of burst) arrival.sealed = true;
    return burst.flatMap((place, index) => {
      const item = read[index];
      return item && !isFinished(item.event.waMessageId) ? [{ item, place }] : [];
    });
  }
}
