import type { DatabaseSync } from 'node:sqlite';

const marks = (ids: readonly unknown[]) => ids.map(() => '?').join(',');
const batches = (ids: string[], size = 400) => {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
};

export function conversationChats(db: DatabaseSync, rootId: string): string[] {
  const exists = (name: string) =>
    !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const members = new Set<string>();
  const add = (id: string) => {
    let added = false;
    for (const row of db.prepare('SELECT id FROM chats WHERE id=? OR rootId=?').all(id, id) as {
      id: string;
    }[])
      if (!members.has(row.id)) {
        members.add(row.id);
        added = true;
      }
    return added;
  };
  if (!add(rootId)) return [];
  const helperRuns = exists('threads')
    ? (db
        .prepare(
          "SELECT r.chatId, r.requestId FROM runs r JOIN threads t ON t.chatId=r.chatId WHERE t.kind='helper' AND r.requestId LIKE 'helper-%'",
        )
        .all() as { chatId: string; requestId: string }[])
    : [];
  const research = exists('public_research_contexts')
    ? (db.prepare('SELECT chatId, parentChatId FROM public_research_contexts').all() as {
        chatId: string;
        parentChatId: string;
      }[])
    : [];
  for (let grew = true; grew;) {
    grew = false;
    const runIds = new Set<string | undefined>(
      batches([...members]).flatMap((batch) =>
        (
          db.prepare(`SELECT id FROM runs WHERE chatId IN (${marks(batch)})`).all(...batch) as {
            id: string;
          }[]
        ).map((row) => row.id),
      ),
    );
    const started = [
      ...helperRuns
        .filter((row) => runIds.has(/^helper-(.+)-[0-9a-f]{12}$/.exec(row.requestId)?.[1]))
        .map((row) => row.chatId),
      ...research.filter((row) => members.has(row.parentChatId)).map((row) => row.chatId),
    ];
    for (const id of started) grew = add(id) || grew;
  }
  return [rootId, ...[...members].filter((id) => id !== rootId)];
}
