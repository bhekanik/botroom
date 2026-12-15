import type { Store } from '../../store/index.ts';
import type { BotHeartbeatView, HeartbeatPatch } from './heartbeat-schema.ts';
import type { HeartbeatStore } from './heartbeat-store.ts';

type Rhythm = Pick<
  HeartbeatPatch,
  'intervalMinutes' | 'morningTime' | 'quietWindows' | 'dormant' | 'dailyRole'
>;

export function siblingRhythm(
  store: Pick<Store, 'changePreference' | 'db'>,
  beats: HeartbeatStore,
) {
  const read = (botId: string): Rhythm => {
    const row = beats.get(botId);
    const raw = beats.row(botId);
    if (!row || !raw) throw new Error('Bot not found.');
    return {
      intervalMinutes: row.intervalMinutes,
      morningTime: row.morningTime,
      quietWindows: row.botQuietWindows,
      dormant: row.state === 'dormant',
      dailyRole: raw.dailyRole === 1,
    };
  };
  const write = (botId: string, account: string, patch: HeartbeatPatch) =>
    beats.configure(botId, account, { ...patch, isSibling: true });

  return {
    change(botId: string, account: string, patch: HeartbeatPatch): BotHeartbeatView {
      beats.ensure(botId, account);
      const changed = store.changePreference(
        `heartbeat:${botId}`,
        patch,
        () => read(botId),
        (next) => void write(botId, account, next),
        { actor: 'bot' },
      );
      store.db
        .prepare('UPDATE bot_heartbeats SET siblingChangeId=? WHERE botId=?')
        .run(changed.revision, botId);
      return beats.get(botId)!;
    },
    undo(key: string, before: unknown, expectedRevision?: number) {
      const botId = key.slice('heartbeat:'.length);
      const row = beats.row(botId);
      if (!row?.siblingChangeId || row.siblingChangeId !== expectedRevision)
        throw new Error('This heartbeat changed since, so undo cannot overwrite it.');
      return store.changePreference(
        key,
        before as Rhythm,
        () => read(botId),
        (next) => void write(botId, row.account, next),
        { expectedRevision, actor: 'undo' },
      );
    },
  };
}
