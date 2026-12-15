import type { DatabaseSync } from 'node:sqlite';
import { heartbeats as contract } from '../../contracts/index.ts';
import { ApplicationFailure, requireBot, type Principal, type Privacy } from '../access/index.ts';
import type { HeartbeatRunner, HeartbeatStore } from '../work/index.ts';
import { runtimeFailure, sessionOnly } from './refusals.ts';

export type HeartbeatAdapterDeps = {
  runtime: {
    store: {
      bots(): { id: string; name: string }[];
    };
    heartbeats: HeartbeatStore;
    heartbeatRunner: HeartbeatRunner;
    live?: { touch(reason?: string): void };
  };
  privacy: Privacy;
  assertPrincipal: (principal: Principal) => Promise<void>;
};

export function createHeartbeatApplications({
  runtime,
  privacy,
  assertPrincipal,
}: HeartbeatAdapterDeps) {
  const { store, heartbeats, heartbeatRunner } = runtime;

  const assertOwnedBot = (principal: Principal, botId: string) => {
    const exists = store.bots().some((bot) => bot.id === botId);
    if (!exists || !privacy.ownsBot(principal.account, botId)) {
      throw new ApplicationFailure('not_found', 'Bot not found.');
    }
    requireBot(principal, 'read', botId, 'Bot');
  };

  const botNameMap = () => new Map(store.bots().map((bot) => [bot.id, bot.name]));

  return {
    async readBotHeartbeat(principal: Principal, botId: string) {
      await assertPrincipal(principal);
      assertOwnedBot(principal, botId);
      try {
        const heartbeat = heartbeats.getOrDefault(botId, principal.account);
        const workspaceQuietHours = heartbeats.quietHours(principal.account);
        const recentRuns = heartbeats.recentRuns(principal.account, botId, 20);
        const upcomingWakes = readUpcomingWakes(heartbeats.db, botId, principal.account);
        const activeWatches = readActiveWatches(heartbeats.db, botId, principal.account);
        return { heartbeat, workspaceQuietHours, recentRuns, upcomingWakes, activeWatches };
      } catch (error) {
        return runtimeFailure(error);
      }
    },

    async listHeartbeatRuns(principal: Principal, botId?: string | null) {
      await assertPrincipal(principal);
      if (botId) assertOwnedBot(principal, botId);
      try {
        const names = botNameMap();
        const runs = heartbeats.recentRuns(principal.account, botId ?? null, 60).map((run) => ({
          ...run,
          botName: names.get(run.botId) ?? run.botId,
        }));
        const bots = heartbeats.listForAccount(principal.account).map((hb) => ({
          ...hb,
          botName: names.get(hb.botId) ?? hb.botId,
        }));
        const workspaceQuietHours = heartbeats.quietHours(principal.account);
        return { runs, bots, workspaceQuietHours };
      } catch (error) {
        return runtimeFailure(error);
      }
    },

    async pauseBotHeartbeat(principal: Principal, botId: string, input: unknown) {
      await assertPrincipal(principal);
      sessionOnly(principal, 'pause or resume a bot heartbeat');
      assertOwnedBot(principal, botId);
      if (
        !input ||
        typeof input !== 'object' ||
        typeof (input as { paused?: unknown }).paused !== 'boolean'
      ) {
        throw new ApplicationFailure('invalid_input', 'Send { paused: true | false }.');
      }
      try {
        const heartbeat = heartbeats.setPaused(
          botId,
          principal.account,
          (input as { paused: boolean }).paused,
        );
        runtime.live?.touch('heartbeat');
        return { heartbeat };
      } catch (error) {
        return runtimeFailure(error);
      }
    },

    async runBotHeartbeatNow(principal: Principal, botId: string) {
      await assertPrincipal(principal);
      sessionOnly(principal, 'run a bot heartbeat now');
      assertOwnedBot(principal, botId);
      try {
        const outcome = await heartbeatRunner.runNow(botId, principal.account);
        const heartbeat = heartbeats.present(heartbeats.ensure(botId, principal.account));
        runtime.live?.touch('heartbeat');
        return { ...outcome, heartbeat };
      } catch (error) {
        return runtimeFailure(error);
      }
    },

    async setBotHeartbeatQuietHours(principal: Principal, botId: string, input: unknown) {
      await assertPrincipal(principal);
      sessionOnly(principal, 'update bot quiet hours');
      assertOwnedBot(principal, botId);
      const parsed = contract.BotQuietHoursSet.safeParse(input);
      if (!parsed.success) {
        throw new ApplicationFailure(
          'invalid_input',
          'Use up to 16 quiet windows with valid times and labels of up to 80 characters.',
        );
      }
      const { quietWindows, expectedQuietWindows } = parsed.data;
      try {
        const heartbeat = heartbeats.setBotQuietHours(
          botId,
          principal.account,
          quietWindows,
          expectedQuietWindows,
        );
        runtime.live?.touch('heartbeat');
        return { heartbeat };
      } catch (error) {
        return runtimeFailure(error);
      }
    },

    async readWorkspaceQuietHours(principal: Principal) {
      await assertPrincipal(principal);
      try {
        return heartbeats.quietHours(principal.account);
      } catch (error) {
        return runtimeFailure(error);
      }
    },

    async setWorkspaceQuietHours(principal: Principal, input: unknown) {
      await assertPrincipal(principal);
      sessionOnly(principal, 'update workspace quiet hours');
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw new ApplicationFailure('invalid_input', 'Send { windows: [...] }.');
      }
      const body = input as { windows?: unknown; expectedRevision?: unknown };
      const expectedRevision =
        typeof body.expectedRevision === 'number' ? body.expectedRevision : undefined;
      try {
        const quietHours = heartbeats.setQuietHours(
          principal.account,
          body.windows ?? [],
          expectedRevision,
        );
        runtime.live?.touch('quiet_hours');
        return quietHours;
      } catch (error) {
        return runtimeFailure(error);
      }
    },
  };
}

export type HeartbeatApplication = ReturnType<typeof createHeartbeatApplications>;

type UpcomingWakeRow = { id: string; title: string; nextActionAt: number; status: string };
type ActiveWatchRow = {
  id: string;
  kind: 'url' | 'arrival';
  label: string;
  workItemId: string | null;
  nextCheckAt: number | null;
};

function readUpcomingWakes(db: DatabaseSync, botId: string, account: string): UpcomingWakeRow[] {
  try {
    return db
      .prepare(
        `SELECT id, title, nextActionAt, status FROM work_items
         WHERE botId=? AND account=? AND status IN ('open','waiting','blocked') AND nextActionAt IS NOT NULL
         ORDER BY nextActionAt ASC LIMIT 12`,
      )
      .all(botId, account) as UpcomingWakeRow[];
  } catch {
    return [];
  }
}

function readActiveWatches(db: DatabaseSync, botId: string, account: string): ActiveWatchRow[] {
  const result: ActiveWatchRow[] = [];
  try {
    const urls = db
      .prepare(
        `SELECT w.id, w.url, w.workItemId, w.nextCheck FROM work_watches w
         JOIN work_items i ON i.id=w.workItemId
         WHERE i.botId=? AND i.account=? AND i.status IN ('open','waiting','blocked')
         ORDER BY w.nextCheck ASC LIMIT 12`,
      )
      .all(botId, account) as {
      id: string;
      url: string;
      workItemId: string;
      nextCheck: number | null;
    }[];
    for (const row of urls) {
      result.push({
        id: row.id,
        kind: 'url',
        label: row.url,
        workItemId: row.workItemId,
        nextCheckAt: row.nextCheck,
      });
    }
  } catch {}
  try {
    const arrivals = db
      .prepare(
        `SELECT s.id, s.spec, COALESCE(ws.nextCheck, s.nextDue) AS nextCheckAt
         FROM schedules s
         LEFT JOIN watch_sources ws ON ws.watchId=s.id
         LEFT JOIN schedule_requesters r ON r.scheduleId=s.id
         WHERE s.botId=? AND s.enabled=1
           AND json_extract(s.spec, '$.type')='arrival_watch'
           AND COALESCE(ws.account, r.account, 'owner')=?
         ORDER BY COALESCE(ws.nextCheck, s.nextDue, 9223372036854775807) ASC LIMIT 12`,
      )
      .all(botId, account) as { id: string; spec: string; nextCheckAt: number | null }[];
    for (const row of arrivals) {
      try {
        const parsed = JSON.parse(row.spec) as {
          type?: string;
          label?: string;
          workItemId?: string;
        };
        if (parsed?.type !== 'arrival_watch') continue;
        result.push({
          id: row.id,
          kind: 'arrival',
          label: parsed.label || 'Arrival watch',
          workItemId: parsed.workItemId ?? null,
          nextCheckAt: row.nextCheckAt ?? null,
        });
      } catch {}
    }
  } catch {}
  return result;
}
