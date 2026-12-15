import type { ComputerManager, ComputerRecord } from './manager.ts';

export const HOME_CLEAR_TRANSITIONS = Object.freeze({
  unprepared: Object.freeze({ prepare: 'prepared' }),
  prepared: Object.freeze({ confirm: 'cleared' }),
  follower: Object.freeze({}),
  cleared: Object.freeze({}),
  unknown: Object.freeze({}),
});

export type HomeClearPhase = keyof typeof HOME_CLEAR_TRANSITIONS;
export type HomeClearEvent = {
  [Phase in HomeClearPhase]: keyof (typeof HOME_CLEAR_TRANSITIONS)[Phase];
}[HomeClearPhase];
export type HomeClearInput = { botId: string; account: string; operationId: string };
export type HomeClearCommand = HomeClearInput & {
  status?: 'clearing' | 'cleared';
  prepared?: boolean;
  homes?: string[] | null;
  follows?: string;
  followsAccount?: string;
};
type HomeClearLeader = HomeClearCommand & { homes: string[] };
export type HomeClearReceipt = {
  operationId: string;
  botId: string;
  status: 'clearing' | 'cleared' | undefined;
  pendingHosts: number;
  message: string;
};
type HomeClearsOptions = {
  homesFor: (botId: string) => string[];
  hostOf: (computer: ComputerRecord) => string | null;
  onCleared: (homes: string[]) => void;
};

function homeClearPhase(command: HomeClearCommand): HomeClearPhase {
  if (command.follows) return 'follower';
  if (command.status === 'cleared') return 'cleared';
  if (command.status !== 'clearing') return 'unknown';
  return command.prepared ? 'prepared' : 'unprepared';
}

function nextHomeClearPhase(phase: HomeClearPhase, event: HomeClearEvent): HomeClearPhase | null {
  return Object.hasOwn(HOME_CLEAR_TRANSITIONS[phase] ?? {}, event)
    ? (HOME_CLEAR_TRANSITIONS[phase] as Partial<Record<HomeClearEvent, HomeClearPhase>>)[event]!
    : null;
}

function writeHomeClearPhase(command: HomeClearCommand, phase: HomeClearPhase): void {
  command.status = phase === 'cleared' ? 'cleared' : 'clearing';
  command.prepared = phase !== 'unprepared';
}

export function advanceHomeClear(
  command: HomeClearCommand,
  event: HomeClearEvent,
): HomeClearPhase | null {
  const next = nextHomeClearPhase(homeClearPhase(command), event);
  if (next) writeHomeClearPhase(command, next);
  return next;
}

function newHomeClear(
  { botId, account, operationId }: HomeClearInput,
  active: HomeClearCommand | undefined,
  homes: string[] | null,
): HomeClearCommand {
  if (active)
    return {
      botId,
      account,
      operationId,
      follows: active.operationId,
      followsAccount: active.account,
    };
  const command: HomeClearCommand = { botId, account, operationId, homes };
  writeHomeClearPhase(command, 'unprepared');
  return command;
}

export class ComputerHomeClears {
  declare manager: ComputerManager;
  declare homesFor: HomeClearsOptions['homesFor'];
  declare hostOf: HomeClearsOptions['hostOf'];
  declare onCleared: HomeClearsOptions['onCleared'];

  constructor(manager: ComputerManager, { homesFor, hostOf, onCleared }: HomeClearsOptions) {
    this.manager = manager;
    this.homesFor = homesFor;
    this.hostOf = hostOf;
    this.onCleared = onCleared;
    manager.data.homeClears ??= [];
  }

  pending(botId: string | null | undefined): HomeClearCommand | undefined {
    return this.manager.data.homeClears.find(
      (command) => command.botId === botId && command.status === 'clearing',
    );
  }
  commandsIn(phase: HomeClearPhase): HomeClearLeader[] {
    return this.manager.data.homeClears.filter(
      (item) => homeClearPhase(item) === phase,
    ) as HomeClearLeader[];
  }

  receipt(command: HomeClearCommand): HomeClearReceipt {
    const original = (
      command.follows
        ? this.manager.data.homeClears.find(
            (item) =>
              item.account === command.followsAccount && item.operationId === command.follows,
          )
        : command
    ) as HomeClearLeader;
    const pending =
      original.status === 'clearing'
        ? this.manager.data.homeDeletes.filter((item) => original.homes.includes(item.home))
        : [];
    return {
      operationId: command.operationId,
      botId: command.botId,
      status: original.status,
      pendingHosts: [...new Set(pending.map((item) => item.hostId))].length,
      message:
        original.status === 'cleared'
          ? 'Computer files and website sign-ins cleared. Your chats and Library copies stay.'
          : 'Clearing computer files and website sign-ins. The bot cannot use its computer until every host confirms removal.',
    };
  }

  async clear({ botId, account, operationId }: HomeClearInput): Promise<HomeClearReceipt> {
    const manager = this.manager;
    const prior = manager.data.homeClears.find(
      (item) => item.account === account && item.operationId === operationId,
    );
    if (prior) {
      if (prior.botId !== botId)
        throw Object.assign(new Error('This clearing command already names another bot.'), {
          status: 409,
        });
      return this.receipt(prior);
    }
    if (typeof manager.provider.removeHome !== 'function')
      throw new Error(
        'This computer host cannot clear its files through Botroom. Nothing was cleared.',
      );
    const active = this.pending(botId);
    const command = newHomeClear(
      { botId, account, operationId },
      active,
      active ? null : this.homesFor(botId),
    );
    manager.data.homeClears.push(command);
    manager.save();
    if (!active) {
      await this.prepare();
      for (const entry of await manager.drainHomeDeletes())
        manager.report({
          hostId: entry.hostId,
          home: entry.home,
          state: 'removed',
          reason: entry.reason,
        });
      this.finish();
      for (const hostId of new Set(
        manager.data.homeDeletes
          .filter((item) => (command as HomeClearLeader).homes.includes(item.home))
          .map((item) => item.hostId),
      )) {
        manager.report({ hostId, state: 'queued', reason: 'home_cleared' });
      }
    }
    return this.receipt(command);
  }

  async prepare(): Promise<void> {
    const manager = this.manager;
    for (const command of this.commandsIn('unprepared')) {
      const computers = manager.data.computers.filter((item) => item.botId === command.botId);
      for (const computer of computers)
        if (computer.state !== 'paused') await manager.pause(computer, 'stopped_by_owner');
      const hosts = new Set(computers.map(this.hostOf).filter(Boolean) as string[]);
      for (const entry of manager.data.homeDeletes)
        if (command.homes.includes(entry.home)) hosts.add(entry.hostId);
      for (const hostId of hosts)
        for (const home of command.homes) {
          const providerIds = computers
            .filter((item) => this.hostOf(item) === hostId && item.providerId)
            .map((item) => item.providerId as string);
          const queued = manager.data.homeDeletes.find(
            (item) => item.hostId === hostId && item.home === home,
          );
          if (queued) {
            queued.providerIds = [...new Set([...(queued.providerIds ?? []), ...providerIds])];
            queued.reason = 'home_cleared';
          } else
            manager.data.homeDeletes.push({ hostId, home, providerIds, reason: 'home_cleared' });
        }
      const ids = new Set(computers.map((item) => item.id));
      manager.data.computers = manager.data.computers.filter((item) => !ids.has(item.id));
      manager.data.checkpoints = manager.data.checkpoints.filter(
        (item) => item.botId !== command.botId && !ids.has(item.sourceId),
      );
      for (const job of Object.values(manager.data.jobs))
        if (
          job.botId === command.botId &&
          !['completed', 'failed', 'cancelled'].includes(job.status)
        ) {
          job.status = 'cancelled';
          job.reason = 'home_cleared';
        }
      advanceHomeClear(command, 'prepare');
      manager.save();
    }
  }

  finish(): void {
    const manager = this.manager;
    for (const command of this.commandsIn('prepared')) {
      if (manager.data.homeDeletes.some((item) => command.homes.includes(item.home))) continue;
      manager.db.exec('SAVEPOINT computer_home_clear');
      try {
        this.onCleared(command.homes);
        advanceHomeClear(command, 'confirm');
        manager.save();
        manager.db.exec('RELEASE computer_home_clear');
      } catch (error) {
        writeHomeClearPhase(command, 'prepared');
        manager.db.exec('ROLLBACK TO computer_home_clear');
        manager.db.exec('RELEASE computer_home_clear');
        throw error;
      }
    }
  }
}
