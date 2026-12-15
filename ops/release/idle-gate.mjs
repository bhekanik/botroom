import { DatabaseSync } from 'node:sqlite';
import { releaseBlockers } from './idle-gate.ts';

export * from './idle-gate.ts';

if (import.meta.main) {
  const db = new DatabaseSync(process.argv[2] || '/var/lib/botroom/app/app.sqlite', {
    readOnly: true,
  });
  try {
    console.log(releaseBlockers(db));
  } finally {
    db.close();
  }
}
