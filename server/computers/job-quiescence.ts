import type { ComputerManager } from './manager.ts';

export function stopJob(manager: ComputerManager, jobId: string): Promise<boolean> {
  return manager.serial(async () => {
    const job = manager.data.jobs[jobId];
    const computers = manager.data.computers.filter(
      (computer) => computer.jobId === jobId || computer.lease?.jobId === jobId,
    );
    if (job && !computers.length) {
      manager.stepJob(job, { type: 'fence', outcome: 'cancelled', reason: 'work_paused' });
      manager.save();
    }
    let quiet = true;
    for (const computer of computers) {
      if (computer.jobId !== jobId || (computer.lease && computer.lease.jobId !== jobId))
        return false;
      if (computer.control) return false;
      const uncertain = !!computer.actionPending || job?.status === 'needs_review';
      if (computer.lease)
        manager.fence(computer, uncertain ? 'needs_review' : 'cancelled', 'work_paused');
      else if (job)
        manager.stepJob(job, {
          type: 'fence',
          outcome: uncertain ? 'needs_review' : 'cancelled',
          reason: 'work_paused',
        });
      manager.save();
      if (computer.state !== 'paused' && !(await manager.pause(computer, 'work_paused')))
        quiet = false;
    }
    return quiet && job?.status !== 'needs_review';
  });
}
