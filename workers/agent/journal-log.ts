import WebSocket from 'ws';
import { TERMINAL } from './messages.ts';
import type { WorkerAgent } from '../agent.ts';
import type { RetiredReceipt } from '../journal.ts';
import type { EventMessage, JobResult, WorkerMessage } from './messages.ts';
import type { ApprovalRow, EventRow, JobRow } from './rows.ts';

const MAX_EVENTS = 4096;

export function sendRetired(agent: WorkerAgent, row: RetiredReceipt) {
  agent.send({
    type: 'receipt',
    jobId: row.id,
    generation: row.generation,
    status: row.status,
    result: row.result,
  });
  agent.send({
    type: 'complete',
    jobId: row.id,
    generation: row.generation,
    status: row.status,
    result: row.result,
  });
}

export function send(agent: WorkerAgent, message: WorkerMessage) {
  if (agent.closed) return;
  if (agent.sendOverride) {
    agent.sendOverride(message);
    return;
  }
  if (agent.socket?.readyState === WebSocket.OPEN) {
    const socket = agent.socket;
    if (socket.bufferedAmount > 512 * 1024) {
      socket.terminate();
      return;
    }
    socket.send(JSON.stringify(message), (error) => {
      if (error) socket.terminate();
    });
  }
}

export function receipt(agent: WorkerAgent, row: JobRow) {
  agent.send({
    type: 'receipt',
    jobId: row.id,
    generation: row.generation,
    status: row.status,
    result: JSON.parse(row.result || 'null') as JobResult | null,
  });
}

export function replay(agent: WorkerAgent) {
  for (const row of agent.db
    .prepare('SELECT * FROM jobs WHERE acked=0 ORDER BY rowid')
    .all() as JobRow[]) {
    if (row.status === 'running') {
      agent.receipt(row);
      for (const record of agent.db
        .prepare('SELECT progress FROM native_cursors WHERE jobId=? ORDER BY rowid')
        .all(row.id) as { progress: string }[])
        agent.send({
          type: 'native_progress',
          jobId: row.id,
          generation: row.generation,
          progress: JSON.parse(record.progress),
        });
    }
    for (const event of agent.db
      .prepare('SELECT message FROM events WHERE job_id=? ORDER BY sequence')
      .all(row.id) as Pick<EventRow, 'message'>[])
      agent.send(JSON.parse(event.message) as EventMessage);
    if (row.status === 'running')
      for (const approval of agent.db
        .prepare('SELECT * FROM approvals WHERE job_id=? AND decision IS NULL')
        .all(row.id) as ApprovalRow[])
        agent.sendApproval(approval);
    if (TERMINAL.has(row.status)) {
      agent.receipt(row);
      agent.sendCompletion(row);
    }
  }
}

export function sendCompletion(agent: WorkerAgent, row: JobRow) {
  agent.send({
    type: 'complete',
    jobId: row.id,
    generation: row.generation,
    status: row.status,
    result: {
      ...(JSON.parse(row.result || '{}') as JobResult),
      eventsTruncated: Boolean(row.events_truncated),
    },
  });
}

export function event(agent: WorkerAgent, id: string, eventType: string, payload: unknown) {
  const row = agent.row(id);
  if (!row || row.status !== 'running') return;
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized) > 4096)
    payload = { text: serialized.slice(0, 512), truncated: true };
  const sequence = row.sequence + 1;
  const message: EventMessage = {
    type: 'event',
    jobId: id,
    generation: row.generation,
    sequence,
    eventType,
    payload,
  };
  agent.db.exec('BEGIN IMMEDIATE');
  try {
    agent.db.prepare('UPDATE jobs SET sequence=? WHERE id=?').run(sequence, id);
    agent.db
      .prepare('INSERT INTO events VALUES (?,?,?)')
      .run(id, sequence, JSON.stringify(message));
    const dropped = agent.db
      .prepare('DELETE FROM events WHERE job_id=? AND sequence<=?')
      .run(id, sequence - 128).changes;
    if (dropped) agent.db.prepare('UPDATE jobs SET events_truncated=1 WHERE id=?').run(id);
    const old = agent.db
      .prepare('SELECT job_id,sequence FROM events ORDER BY rowid DESC LIMIT -1 OFFSET ?')
      .all(MAX_EVENTS) as Pick<EventRow, 'job_id' | 'sequence'>[];
    for (const entry of old) {
      agent.db
        .prepare('DELETE FROM events WHERE job_id=? AND sequence=?')
        .run(entry.job_id, entry.sequence);
      agent.db.prepare('UPDATE jobs SET events_truncated=1 WHERE id=?').run(entry.job_id);
    }
    agent.db.exec('COMMIT');
  } catch (error) {
    agent.db.exec('ROLLBACK');
    throw error;
  }
  agent.send(message);
}
