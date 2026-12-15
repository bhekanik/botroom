import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export type MintHostEnrollmentResult = {
  minted: boolean;
  code: string | null;
};

const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');

export function mintHostEnrollment(
  dataDir: string,
  { now = () => Date.now(), ttlMs = 120 * 60_000 }: { now?: () => number; ttlMs?: number } = {},
): MintHostEnrollmentResult {
  const dbPath = join(resolve(dataDir), 'app.sqlite');
  if (!existsSync(dbPath))
    throw new Error(`Botroom database not found at ${dbPath}. Start Botroom first.`);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    const existing = db
      .prepare('SELECT capabilities FROM execution_workers WHERE revoked = 0')
      .all() as { capabilities: string }[];
    const hasHost = existing.some((row) => {
      try {
        const list = JSON.parse(row.capabilities) as unknown;
        return Array.isArray(list) && list.includes('computer:host');
      } catch {
        return false;
      }
    });
    if (hasHost) return { minted: false, code: null };

    const code = randomBytes(24).toString('base64url');
    const hash = sha256Hex(code);
    const expires = now() + ttlMs;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        'INSERT INTO execution_enrollments(hash,capabilities,bots,expires) VALUES (?,?,?,?)',
      ).run(hash, JSON.stringify(['computer:host']), JSON.stringify(['*']), expires);
      db.prepare(
        'INSERT INTO computer_enrollment_settings(hash,account,access) VALUES (?,?,?)',
      ).run(hash, 'owner', 'off');
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return { minted: true, code };
  } finally {
    db.close();
  }
}

function parseArgs(argv: readonly string[]) {
  let dataDir = './data';
  let outFile: string | null = null;
  let ttlMinutes = 120;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--data-dir' && argv[i + 1]) {
      dataDir = argv[++i]!;
    } else if (arg === '--out' && argv[i + 1]) {
      outFile = argv[++i]!;
    } else if (arg === '--ttl-minutes' && argv[i + 1]) {
      const parsed = Number(argv[++i]!);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1440) {
        throw new Error('--ttl-minutes must be an integer between 1 and 1440.');
      }
      ttlMinutes = parsed;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!outFile) throw new Error('Pass --out <file> to write the enrolment code.');
  return { dataDir, outFile, ttlMs: ttlMinutes * 60_000 };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { dataDir, outFile, ttlMs } = parseArgs(process.argv.slice(2));
    const result = mintHostEnrollment(dataDir, { ttlMs });
    if (!result.minted || !result.code) {
      console.log('ALREADY_ENROLLED');
    } else {
      writeFileSync(outFile, `${result.code}\n`, { mode: 0o600 });
      chmodSync(outFile, 0o600);
      console.log('MINTED');
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
