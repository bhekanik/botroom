import { randomUUID, createHash } from 'node:crypto';
import type { Timestamp } from './job-records.ts';
import type { Execution } from './execution.ts';

export type ArtifactRow = {
  id: string;
  jobId: string;
  name: string;
  bytes: number;
  hash: string;
  data: Uint8Array;
  created: Timestamp;
};
type ArtifactListing = Omit<ArtifactRow, 'data'> & { inputEntryId: string | null };

function requesterOnly(jobId: string) {
  return jobId.startsWith('saved:computer:') || jobId.startsWith('saved:private:');
}

export function artifacts(ex: Execution, chatId: string) {
  return (
    ex.db
      .prepare(
        'SELECT a.id,a.jobId,a.name,a.bytes,a.hash,a.created,NULL AS inputEntryId FROM artifacts a JOIN execution_jobs j ON j.id=a.jobId WHERE j.chatId=? UNION ALL SELECT a.id,a.jobId,a.name,a.bytes,a.hash,a.created,s.entryId AS inputEntryId FROM artifacts a JOIN artifact_saves s ON s.artifactId=a.id WHERE s.chatId=? ORDER BY created DESC',
      )
      .all(chatId, chatId) as ArtifactListing[]
  ).map(({ inputEntryId, ...row }) => (requesterOnly(row.jobId) ? { ...row, inputEntryId } : row));
}
export function botArtifacts(ex: Execution, botId: string, limit = 500) {
  return (
    ex.db
      .prepare(
        'SELECT * FROM (SELECT a.id,a.jobId,a.name,a.bytes,a.hash,a.created,j.chatId,a.rowid AS ord,NULL AS inputEntryId FROM artifacts a JOIN execution_jobs j ON j.id=a.jobId WHERE j.botId=? UNION ALL SELECT a.id,a.jobId,a.name,a.bytes,a.hash,a.created,s.chatId,a.rowid AS ord,s.entryId AS inputEntryId FROM artifacts a JOIN artifact_saves s ON s.artifactId=a.id WHERE s.botId=?) ORDER BY created DESC,ord DESC LIMIT ?',
      )
      .all(botId, botId, limit) as (ArtifactListing & { chatId: string; ord: number })[]
  ).map(({ ord: _ord, inputEntryId, ...row }) =>
    requesterOnly(row.jobId) ? { ...row, inputEntryId } : row,
  );
}
export function putReportFile(ex: Execution, jobId: string, name: string, text: string) {
  const data = Buffer.from(text, 'utf8'),
    id = randomUUID();
  ex.db
    .prepare('INSERT INTO artifacts VALUES (?,?,?,?,?,?,?)')
    .run(
      id,
      jobId,
      name,
      data.length,
      createHash('sha256').update(data).digest('hex'),
      data,
      ex.now(),
    );
  return { id, name, bytes: data.length };
}
export function removeReportFile(ex: Execution, jobId: string) {
  ex.db.prepare('DELETE FROM artifacts WHERE jobId=?').run(jobId);
}
export function artifact(ex: Execution, id: unknown) {
  return typeof id === 'string'
    ? (ex.db.prepare('SELECT * FROM artifacts WHERE id=?').get(id) as ArtifactRow | undefined)
    : null;
}
export function artifactVisibleTo(ex: Execution, id: string, account: string) {
  const row = ex.db
    .prepare(
      'SELECT a.jobId,s.account FROM artifacts a LEFT JOIN artifact_saves s ON s.artifactId=a.id WHERE a.id=?',
    )
    .get(id) as { jobId: string; account: string | null } | undefined;
  return !!row && (!requesterOnly(row.jobId) || row.account === account);
}
