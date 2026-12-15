import { randomUUID } from 'node:crypto';
import { recoveryCase } from './recovery-cases.ts';
import type { ComputerManager } from './manager.ts';
import type { ProviderInfo } from './provider.ts';
import type { ComputerRecord } from './records.ts';

export async function adoptOrphans(
  manager: ComputerManager,
  inventory: readonly ProviderInfo[],
  adoptState: (observed: string) => ComputerRecord['state'],
): Promise<void> {
  for (const info of inventory) {
    const inventoried = recoveryCase({
      stage: 'inventory',
      sameWorkspace: info.labels?.botroomWorkspace === manager.data.workspaceId,
      known: manager.data.computers.some((c) => c.providerId === info.id),
      homeRemoval: manager.data.homeDeletes.some(
        (entry) => entry.home === info.home || entry.providerIds?.includes(info.id),
      ),
    });
    if (inventoried !== 'adopt_orphan') continue;
    const c: ComputerRecord = {
      id: randomUUID(),
      labelComputer: info.labels.botroomComputer,
      role: 'copy',
      providerId: info.id,
      createOperation: info.labels.botroomOperation,
      generation: 0,
      state: adoptState(info.state),
      orphan: true,
      dirty: true,
      lease: null,
      activeSince: info.state === 'running' ? (info.startedAt ?? manager.now()) : null,
      hardDeadline: manager.now(),
    };
    c.labelRole = info.labels.botroomRole;
    manager.data.computers.push(c);
    manager.save();
    if (info.state === 'running') await manager.pause(c, 'orphan_needs_review');
  }
}

export function forgetStranded(manager: ComputerManager): void {
  const pending = manager.db
    .prepare('SELECT computerId FROM botroom_computers_forget WHERE outcome IS NULL')
    .all() as { computerId: string }[];
  if (!pending.length) return;
  const done = manager.db.prepare(
    'UPDATE botroom_computers_forget SET outcome=?, doneAt=? WHERE computerId=?',
  );
  const before = { computers: [...manager.data.computers], checkpoints: manager.data.checkpoints };
  const own = !manager.db.isTransaction;
  if (own) manager.db.exec('BEGIN IMMEDIATE');
  try {
    for (const { computerId } of pending) {
      const c = manager.data.computers.find((item) => item.id === computerId);
      let outcome = 'forgotten';
      if (!c) outcome = 'not_found';
      else if (c.state !== 'paused' || c.lease || c.problem !== 'host_offline')
        outcome = 'refused_not_stranded';
      else {
        manager.data.computers.splice(manager.data.computers.indexOf(c), 1);
        manager.secrets.delete(c.id);
        manager.egressRefreshBackoff.delete(c.id);
        manager.data.checkpoints = manager.data.checkpoints.filter((cp) => cp.sourceId !== c.id);
      }
      done.run(outcome, manager.now(), computerId);
    }
    manager.save();
    if (own) manager.db.exec('COMMIT');
  } catch (error) {
    if (own) manager.db.exec('ROLLBACK');
    Object.assign(manager.data, before);
    throw error;
  }
}
