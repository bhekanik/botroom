import type { DatabaseSync } from 'node:sqlite';
import type { AttachmentStatus } from '../attachment-rows.ts';
import { attachmentStatus } from '../attachments.ts';

export type SentFile = {
  id: string;
  name: string;
  mime: string;
  bytes: number;
  status: AttachmentStatus | 'expired';
};
type SentFileRow = {
  runId: string;
  token: string;
  id: string;
  name: string;
  mime: string;
  bytes: number;
  status: AttachmentStatus;
  expires: number;
};

export function sentFileKey(runId: string, token: string): string {
  return `${runId}\0${token}`;
}

export function sentFiles(db: DatabaseSync, chatId: string): Map<string, SentFile[]> {
  const rows = db
    .prepare(
      `SELECT runId,token,id,name,mime,bytes,status,expires FROM (
        SELECT r.runId,r.token,a.id,a.name,a.mime,a.bytes,a.status,a.expires,f.key AS ord
        FROM input_receipts r, json_each(r.fileIds) f
        JOIN attachments a ON a.id=f.value AND a.chatId=r.chatId
        WHERE r.chatId=?
        UNION ALL
        SELECT s.runId,s.token,a.id,a.name,a.mime,a.bytes,a.status,a.expires,f.key AS ord
        FROM steering_receipts s, json_each(s.fileIds) f
        JOIN attachments a ON a.id=f.value AND a.chatId=s.chatId
        WHERE s.chatId=?
      ) ORDER BY runId,token,ord`,
    )
    .all(chatId, chatId) as SentFileRow[];
  const files = new Map<string, SentFile[]>();
  for (const row of rows) {
    const key = sentFileKey(row.runId, row.token);
    files.set(key, [
      ...(files.get(key) ?? []),
      {
        id: row.id,
        name: row.name,
        mime: row.mime,
        bytes: row.bytes,
        status: attachmentStatus(row),
      },
    ]);
  }
  return files;
}
