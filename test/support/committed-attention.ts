import { Attention } from '../../server/notifications/attention.ts';

export class CommittedAttention extends Attention {
  override async snapshot(...args: Parameters<Attention['snapshot']>) {
    for (const chat of this.store.chats()) this.index(chat.id, await this.monitor(chat.id));
    return super.snapshot(...args);
  }
}
