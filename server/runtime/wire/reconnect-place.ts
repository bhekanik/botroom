import type { DatabaseSync } from 'node:sqlite';

type Owners = {
  rootOf(chatId: string): string | null;
  chatOwner(chatId: string): string;
};

const ARRIVAL_TOOLS: Readonly<Record<string, string[]>> = {
  googlesuper: ['mail_search', 'calendar_read'],
  gmail: ['mail_search'],
  googlecalendar: ['calendar_read'],
};
export const arrivalTools = (toolkit: string): string[] | undefined => ARRIVAL_TOOLS[toolkit];

const HIDDEN = "SELECT chatId FROM threads WHERE kind IN ('task','helper','group')";

export function reconnectPlace(db: DatabaseSync, owners: Owners) {
  const shown = (chatId: string) =>
    !!db
      .prepare(`SELECT 1 FROM chats WHERE id=? AND parentId IS NULL AND id NOT IN (${HIDDEN})`)
      .get(chatId);
  return (account: string, chatId: string | null): string | null => {
    const root = chatId ? owners.rootOf(chatId) : null;
    if (root && shown(root) && owners.chatOwner(root) === account) return root;
    const recent = db
      .prepare(
        `SELECT c.id FROM chats c LEFT JOIN chats d ON d.rootId=c.id LEFT JOIN runs r ON r.chatId=d.id
        WHERE c.parentId IS NULL AND c.id NOT IN (${HIDDEN})
        GROUP BY c.id ORDER BY MAX(r.created) IS NULL, MAX(r.created) DESC, c.created DESC, c.rowid DESC`,
      )
      .all() as { id: string }[];
    return recent.find((row) => owners.chatOwner(row.id) === account)?.id ?? null;
  };
}
