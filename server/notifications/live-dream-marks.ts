import type { DatabaseSync } from 'node:sqlite';

type DreamMarkRow = { botId: string; id: string; status: string };

export function dreamMarksByBot(
  db: DatabaseSync,
  botIds: string[],
): Map<string, [string, string][]> {
  const marks = new Map<string, [string, string][]>(botIds.map((botId) => [botId, []]));
  if (!botIds.length) return marks;
  const rows = db
    .prepare(
      `SELECT b.value AS botId,j.id,j.status FROM json_each(?) b JOIN dream_jobs j ON j.rowid IN
      (SELECT rowid FROM dream_jobs WHERE botId=b.value ORDER BY created DESC,rowid DESC LIMIT 3)
      ORDER BY b.key,j.created DESC,j.rowid DESC`,
    )
    .all(JSON.stringify(botIds)) as DreamMarkRow[];
  for (const row of rows) marks.get(row.botId)?.push([row.id, row.status]);
  return marks;
}
