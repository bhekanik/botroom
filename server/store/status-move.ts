import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

export type StatusMove = {
  set?: string;
  values?: SQLInputValue[];
  where?: string;
  args?: SQLInputValue[];
};

export function moveStatus(
  db: DatabaseSync,
  table: string,
  from: readonly string[],
  to: string,
  { set = '', values = [], where = '1=1', args = [] }: StatusMove = {},
): number {
  if (!from.length) return 0;
  return Number(
    db
      .prepare(
        `UPDATE ${table} SET status=?${set ? `,${set}` : ''} WHERE (${where}) AND status IN (${from.map(() => '?').join(',')})`,
      )
      .run(to, ...values, ...args, ...from).changes,
  );
}
