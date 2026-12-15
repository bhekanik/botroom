import { EventEmitter } from 'node:events';

export const EVENT_TYPES = Object.freeze([
  'bot.activity',
  'bot.roster.changed',
  'group.updated',
  'chat.updated',
  'transcript.appended',
  'transcript.live',
  'progress',
  'cards.changed',
  'attention.changed',
  'jobs.changed',
  'workers.changed',
  'dream.changed',
  'settings.changed',
  'call.updated',
] as const);

export type EventType = (typeof EVENT_TYPES)[number];
export type EventData = Readonly<Record<string, unknown>>;
export type BusEvent = {
  readonly id: number;
  readonly type: EventType | 'reset';
  readonly data: EventData;
  readonly accountId: string | null;
  readonly audience: readonly string[] | null;
};
export type EventScope = { accountId?: string | null; audience?: Iterable<string> | null };

export class EventBus {
  declare capacity: number;
  declare buffer: BusEvent[];
  declare next: number;
  declare emitter: EventEmitter;
  declare onListenerError: (error: unknown) => void;
  declare internal: number;
  constructor({ capacity = 1000, now = Date.now }: { capacity?: number; now?: () => number } = {}) {
    this.capacity = capacity;
    this.buffer = [];
    this.next = now() * 1000;
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(0);
    this.onListenerError = () => {};
    this.internal = 0;
  }
  get lastId() {
    return this.next - 1;
  }
  get subscribers() {
    return this.emitter.listenerCount('event');
  }
  get clients() {
    return this.subscribers - this.internal;
  }
  publish(
    type: EventType,
    data: EventData = {},
    { accountId = null, audience = null }: EventScope = {},
  ): BusEvent {
    if (!EVENT_TYPES.includes(type)) throw new Error(`Unknown event type ${type}.`);
    const event: BusEvent = Object.freeze({
      id: this.next++,
      type,
      data: Object.freeze({ ...data }),
      accountId,
      audience: audience === null ? null : Object.freeze([...audience]),
    });
    this.buffer.push(event);
    if (this.buffer.length > this.capacity) this.buffer.shift();
    this.emitter.emit('event', event);
    return event;
  }
  subscribe(
    sinceId: string | null | undefined,
    filter: (event: BusEvent) => boolean,
    listener: (event: BusEvent) => void,
    { internal = false }: { internal?: boolean } = {},
  ): () => void {
    const deliver = (event: BusEvent) => {
      if (!filter(event)) return;
      try {
        listener(event);
      } catch (error) {
        this.onListenerError(error);
      }
    };
    if (sinceId !== undefined && sinceId !== null) {
      const id = typeof sinceId === 'string' && /^\d{1,16}$/.test(sinceId) ? Number(sinceId) : NaN;
      const oldest = this.buffer[0]?.id ?? this.next;
      if (!Number.isSafeInteger(id) || id < oldest - 1 || id > this.lastId) {
        try {
          listener({ id: this.lastId, type: 'reset', data: {}, accountId: null, audience: null });
        } catch (error) {
          this.onListenerError(error);
        }
      } else {
        for (const event of this.buffer) if (event.id > id) deliver(event);
      }
    }
    this.emitter.on('event', deliver);
    if (internal) this.internal++;
    let off = false;
    return () => {
      if (off) return;
      off = true;
      if (internal) this.internal--;
      this.emitter.off('event', deliver);
    };
  }
}
