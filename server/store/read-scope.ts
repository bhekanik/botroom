import type { DatabaseSync } from 'node:sqlite';

export class ReadScope {
  #values: Map<string, unknown> | null = null;

  constructor(db: DatabaseSync) {
    const prepare = db.prepare.bind(db),
      exec = db.exec.bind(db);
    db.prepare = (sql) => {
      if (!/^\s*SELECT\b/i.test(sql)) this.#values?.clear();
      return prepare(sql);
    };
    db.exec = (sql) => {
      this.#values?.clear();
      exec(sql);
    };
  }

  during<Value>(read: () => Value): Value {
    if (this.#values) return read();
    this.#values = new Map();
    try {
      return read();
    } finally {
      this.#values = null;
    }
  }

  memo<Value>(key: string, load: () => Value): Value | undefined {
    const values = this.#values;
    if (!values) return undefined;
    if (!values.has(key)) values.set(key, load());
    return values.get(key) as Value;
  }
}
