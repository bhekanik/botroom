import type { DatabaseSync } from 'node:sqlite';
import type { CallRecordValue, CallTriggerValue } from '../../contracts/index.ts';
import type { Apns, ApnsInput } from './apns.ts';
import type { EventBus } from './events.ts';

export type CallTimers = {
  ringingDeadline?: ReturnType<typeof setTimeout>;
  ringTimeout?: ReturnType<typeof setTimeout>;
  ringedDeviceIds: Set<string>;
  fallbackPush?: (deviceIds: ReadonlySet<string>) => Promise<void>;
};

export type CallsOptions = {
  db: DatabaseSync;
  apns?: Apns | null;
  bus: EventBus;
  muted?: (account: string, botId: string) => boolean;
  botName?: (botId: string) => string;
  now?: () => number;
  log?: (chatId: string | null, kind: string, message: string) => void;
  ringingDeadlineMs?: number;
  ringTimeoutMs?: number;
  audioLostMs?: number;
};

export type RingCallInput = {
  account: string;
  botId: string;
  botName: string;
  chatId: string;
  trigger: Exclude<CallTriggerValue, 'user_call'>;
  target: string;
  reason?: string | null;
  existingCallId?: string | null;
  fallbackPush?: ApnsInput & { botId: string };
};

export type RingCallResult = {
  ringed: boolean;
  status:
    | 'ringing'
    | 'calls_off'
    | 'muted'
    | 'busy'
    | 'duplicate'
    | 'fuse'
    | 'no_device'
    | 'push_failed';
  call: CallRecordValue | null;
  ringedDeviceIds: string[];
};
