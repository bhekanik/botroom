import type { DatabaseSync } from 'node:sqlite';

export function aboutYouKeys(db: DatabaseSync) {
  return {
    changes(account: string): number {
      return (
        db
          .prepare('SELECT COALESCE(SUM(revision - 1), 0) AS n FROM about_you WHERE account=?')
          .get(account) as { n: number }
      ).n;
    },
    savedHere(account: string, chatId: string): number {
      return (
        db
          .prepare('SELECT COUNT(*) AS n FROM about_you WHERE account=? AND chatId=?')
          .get(account, chatId) as { n: number }
      ).n;
    },
  };
}
