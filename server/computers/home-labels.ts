import type { DatabaseSync } from 'node:sqlite';
import { CLEAN_LABEL, joinLabels, normalizeLabel } from '../trust/index.ts';

export type HomeLabel = { integrity: string; confidentiality: string };

export class ComputerHomeLabels {
  declare db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
    db.exec(`CREATE TABLE IF NOT EXISTS computer_home_labels (
      home TEXT PRIMARY KEY, integrity TEXT NOT NULL, confidentiality TEXT NOT NULL
    )`);
  }

  ensure(home: string, fresh = false): HomeLabel {
    const label = fresh ? CLEAN_LABEL : normalizeLabel(null);
    this.db
      .prepare('INSERT OR IGNORE INTO computer_home_labels VALUES (?,?,?)')
      .run(home, label.integrity, label.confidentiality);
    return this.read(home);
  }

  read(home: string): HomeLabel {
    return normalizeLabel(
      this.db
        .prepare('SELECT integrity,confidentiality FROM computer_home_labels WHERE home=?')
        .get(home),
    );
  }

  cleared(homes: readonly string[]): void {
    for (const home of homes)
      this.db
        .prepare(`INSERT INTO computer_home_labels VALUES (?,?,?)
      ON CONFLICT(home) DO UPDATE SET integrity=excluded.integrity,confidentiality=excluded.confidentiality`)
        .run(home, CLEAN_LABEL.integrity, CLEAN_LABEL.confidentiality);
  }

  join(home: string, label: HomeLabel): HomeLabel {
    const joined = joinLabels(this.read(home), label);
    this.db
      .prepare(`INSERT INTO computer_home_labels VALUES (?,?,?)
      ON CONFLICT(home) DO UPDATE SET integrity=excluded.integrity,confidentiality=excluded.confidentiality`)
      .run(home, joined.integrity, joined.confidentiality);
    return joined;
  }
}
