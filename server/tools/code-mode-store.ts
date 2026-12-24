import { createHash, randomUUID } from 'node:crypto';
import { Script } from 'node:vm';
import type { DatabaseSync } from 'node:sqlite';
import {
  initializeStandingTaint,
  setStandingTaint,
  standingTaintConfidentiality,
} from '../trust/index.ts';
import type { Confidentiality } from '../trust/index.ts';

export const ROUTINE_SCRIPT_LIMITS = Object.freeze({
  maxScriptsPerBot: 50,
  maxCodeChars: 65_536,
  maxDescriptionChars: 500,
  maxStateBytes: 65_536,
  maxInputExampleBytes: 16_384,
  maxPromptIndex: 15,
});

const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export type RoutineScriptStatus = 'ok' | 'error' | 'blocked';

export type RoutineScriptRow = {
  id: string;
  botId: string;
  account: string;
  name: string;
  description: string;
  code: string;
  version: number;
  sha256: string;
  inputExampleJson: string | null;
  stateJson: string | null;
  runCount: number;
  successCount: number;
  failureCount: number;
  lastRunAt: number | null;
  lastStatus: RoutineScriptStatus | null;
  lastDurationMs: number | null;
  lastError: string | null;
  createdAt: number;
  updatedAt: number;
};

export type RoutineScriptSummary = {
  name: string;
  description: string;
  version: number;
  runCount: number;
  successCount: number;
  failureCount: number;
  lastRunAt: number | null;
  lastStatus: RoutineScriptStatus | null;
  lastDurationMs: number | null;
  hasState: boolean;
  updatedAt: number;
};

export type RoutineScriptPromptEntry = {
  name: string;
  description: string;
  version: number;
  lastStatus: RoutineScriptStatus | null;
};

export type RoutineScriptRecord = RoutineScriptSummary & {
  id: string;
  code: string;
  sha256: string;
  inputExample: Record<string, unknown> | null;
  state: unknown;
  lastError: string | null;
  createdAt: number;
};

export type SaveRoutineScriptInput = {
  name: string;
  description: string;
  code: string;
  inputExample?: Record<string, unknown> | null;
  resetState?: boolean;
};

export type RecordRoutineRunInput = {
  status: RoutineScriptStatus;
  durationMs: number;
  error?: string | null;
  nextState?: unknown;
  loadedState?: unknown;
  taint?: Confidentiality | null;
};

export type RecordedRoutineRun = {
  stateSaved: boolean;
  stateConflict: boolean;
  failureCount: number;
};

const stateText = (value: unknown): string | null =>
  value === null || value === undefined ? null : JSON.stringify(value);

function parseJson(raw: string | null): unknown {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function serializeBounded(value: unknown, maxBytes: number, label: string): string {
  let encoded: string;
  try {
    encoded = JSON.stringify(value);
  } catch {
    throw new Error(`${label} must be JSON-serializable.`);
  }
  if (encoded === undefined) throw new Error(`${label} must be JSON-serializable.`);
  if (Buffer.byteLength(encoded, 'utf8') > maxBytes)
    throw new Error(`${label} exceeds the ${maxBytes}-byte limit.`);
  return encoded;
}

export function validateRoutineScriptName(name: string): string {
  const normalized = typeof name === 'string' ? name.trim() : '';
  if (!NAME_RE.test(normalized))
    throw new Error(
      'Script name must be 1 to 64 lowercase letters, digits, hyphens, or underscores, starting with a letter or digit.',
    );
  return normalized;
}

export function validateRoutineScriptSyntax(code: string): void {
  if (typeof code !== 'string' || !code.trim())
    throw new Error('Script code must be a non-empty JavaScript body.');
  if (code.length > ROUTINE_SCRIPT_LIMITS.maxCodeChars)
    throw new Error(
      `Script code exceeds the ${ROUTINE_SCRIPT_LIMITS.maxCodeChars}-character limit.`,
    );
  try {
    new Script(`(async () => {\n${code}\n})`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Script syntax error: ${message}`);
  }
}

const errorKey = (id: string) => `${id}:error`;

export class RoutineScriptStore {
  declare db: DatabaseSync;
  declare now: () => number;

  constructor(db: DatabaseSync, { now = Date.now }: { now?: () => number } = {}) {
    this.db = db;
    this.now = now;
    initializeStandingTaint(db);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS bot_routine_scripts (
        id TEXT PRIMARY KEY,
        botId TEXT NOT NULL,
        account TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        code TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        sha256 TEXT NOT NULL,
        inputExampleJson TEXT,
        stateJson TEXT,
        runCount INTEGER NOT NULL DEFAULT 0,
        successCount INTEGER NOT NULL DEFAULT 0,
        failureCount INTEGER NOT NULL DEFAULT 0,
        lastRunAt INTEGER,
        lastStatus TEXT,
        lastDurationMs INTEGER,
        lastError TEXT,
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL,
        UNIQUE(botId, account, name)
      );
      CREATE INDEX IF NOT EXISTS bot_routine_scripts_bot
        ON bot_routine_scripts(botId, account, updatedAt DESC);
      CREATE TRIGGER IF NOT EXISTS bot_routine_scripts_delete AFTER DELETE ON bots
        BEGIN DELETE FROM bot_routine_scripts WHERE botId=OLD.id; END;
    `);
  }

  private toSummary(row: RoutineScriptRow): RoutineScriptSummary {
    return {
      name: row.name,
      description: row.description,
      version: row.version,
      runCount: row.runCount,
      successCount: row.successCount,
      failureCount: row.failureCount,
      lastRunAt: row.lastRunAt,
      lastStatus: row.lastStatus,
      lastDurationMs: row.lastDurationMs,
      hasState: row.stateJson !== null,
      updatedAt: row.updatedAt,
    };
  }

  private toRecord(row: RoutineScriptRow): RoutineScriptRecord {
    const parsedExample = parseJson(row.inputExampleJson);
    return {
      ...this.toSummary(row),
      id: row.id,
      code: row.code,
      sha256: row.sha256,
      inputExample:
        parsedExample && typeof parsedExample === 'object' && !Array.isArray(parsedExample)
          ? (parsedExample as Record<string, unknown>)
          : null,
      state: parseJson(row.stateJson),
      lastError: row.lastError,
      createdAt: row.createdAt,
    };
  }

  list(botId: string, account: string): RoutineScriptSummary[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM bot_routine_scripts WHERE botId=? AND account=? ORDER BY updatedAt DESC, name ASC',
      )
      .all(botId, account) as RoutineScriptRow[];
    return rows.map((row) => this.toSummary(row));
  }

  promptIndex(botId: string, account: string): RoutineScriptPromptEntry[] {
    const rows = this.db
      .prepare(
        'SELECT name, description, version, lastStatus FROM bot_routine_scripts WHERE botId=? AND account=? ORDER BY COALESCE(lastRunAt, updatedAt) DESC, name ASC LIMIT ?',
      )
      .all(botId, account, ROUTINE_SCRIPT_LIMITS.maxPromptIndex) as Pick<
      RoutineScriptRow,
      'name' | 'description' | 'version' | 'lastStatus'
    >[];
    return rows.map((row) => ({
      name: row.name,
      description: row.description,
      version: row.version,
      lastStatus: row.lastStatus,
    }));
  }

  get(botId: string, account: string, rawName: string): RoutineScriptRecord | null {
    const name = validateRoutineScriptName(rawName);
    const row = this.db
      .prepare('SELECT * FROM bot_routine_scripts WHERE botId=? AND account=? AND name=?')
      .get(botId, account, name) as RoutineScriptRow | undefined;
    return row ? this.toRecord(row) : null;
  }

  save(botId: string, account: string, input: SaveRoutineScriptInput): RoutineScriptRecord {
    const name = validateRoutineScriptName(input.name);
    const description = typeof input.description === 'string' ? input.description.trim() : '';
    if (!description || description.length > ROUTINE_SCRIPT_LIMITS.maxDescriptionChars)
      throw new Error(
        `Description must be 1 to ${ROUTINE_SCRIPT_LIMITS.maxDescriptionChars} characters.`,
      );
    validateRoutineScriptSyntax(input.code);
    const inputExampleJson =
      input.inputExample !== undefined && input.inputExample !== null
        ? serializeBounded(
            input.inputExample,
            ROUTINE_SCRIPT_LIMITS.maxInputExampleBytes,
            'inputExample',
          )
        : null;
    const sha256 = createHash('sha256').update(input.code).digest('hex');
    const at = this.now();
    const existing = this.db
      .prepare('SELECT * FROM bot_routine_scripts WHERE botId=? AND account=? AND name=?')
      .get(botId, account, name) as RoutineScriptRow | undefined;
    if (existing) {
      const nextVersion = existing.sha256 === sha256 ? existing.version : existing.version + 1;
      const nextStateJson = input.resetState ? null : existing.stateJson;
      const nextExample =
        input.inputExample === undefined ? existing.inputExampleJson : inputExampleJson;
      this.db
        .prepare(
          `UPDATE bot_routine_scripts
           SET description=?, code=?, version=?, sha256=?, inputExampleJson=?, stateJson=?, lastError=NULL, updatedAt=?
           WHERE id=?`,
        )
        .run(
          description,
          input.code,
          nextVersion,
          sha256,
          nextExample,
          nextStateJson,
          at,
          existing.id,
        );
      setStandingTaint(this.db, 'routine_state', errorKey(existing.id), false);
      if (input.resetState) setStandingTaint(this.db, 'routine_state', existing.id, false);
      return this.get(botId, account, name)!;
    }
    const { n } = this.db
      .prepare('SELECT COUNT(*) AS n FROM bot_routine_scripts WHERE botId=? AND account=?')
      .get(botId, account) as { n: number };
    if (n >= ROUTINE_SCRIPT_LIMITS.maxScriptsPerBot)
      throw new Error(
        `This bot already has ${ROUTINE_SCRIPT_LIMITS.maxScriptsPerBot} saved routine scripts. Delete an unused script before saving another.`,
      );
    this.db
      .prepare(
        `INSERT INTO bot_routine_scripts
         (id, botId, account, name, description, code, version, sha256, inputExampleJson, stateJson, runCount, successCount, failureCount, lastRunAt, lastStatus, lastDurationMs, lastError, createdAt, updatedAt)
         VALUES (?,?,?,?,?,?,1,?,?,NULL,0,0,0,NULL,NULL,NULL,NULL,?,?)`,
      )
      .run(
        randomUUID(),
        botId,
        account,
        name,
        description,
        input.code,
        sha256,
        inputExampleJson,
        at,
        at,
      );
    return this.get(botId, account, name)!;
  }

  recordRun(
    botId: string,
    account: string,
    rawName: string,
    outcome: RecordRoutineRunInput,
  ): RecordedRoutineRun {
    const name = validateRoutineScriptName(rawName);
    const existing = this.db
      .prepare(
        'SELECT id, stateJson, failureCount FROM bot_routine_scripts WHERE botId=? AND account=? AND name=?',
      )
      .get(botId, account, name) as
      | { id: string; stateJson: string | null; failureCount: number }
      | undefined;
    if (!existing) return { stateSaved: false, stateConflict: false, failureCount: 0 };
    let stateJson = existing.stateJson;
    let stateSaved = false;
    const stateConflict =
      outcome.nextState !== undefined &&
      outcome.loadedState !== undefined &&
      stateText(outcome.loadedState) !== existing.stateJson;
    if (outcome.nextState !== undefined && !stateConflict) {
      stateJson =
        outcome.nextState === null
          ? null
          : serializeBounded(outcome.nextState, ROUTINE_SCRIPT_LIMITS.maxStateBytes, 'nextState');
      stateSaved = true;
    }
    const at = this.now();
    const succeeded = outcome.status === 'ok' ? 1 : 0;
    const failed = outcome.status === 'error' ? 1 : 0;
    const nextFailureCount = existing.failureCount + failed;
    const lastError = outcome.error ? String(outcome.error).slice(0, 1000) : null;
    this.db
      .prepare(
        `UPDATE bot_routine_scripts
         SET stateJson=?, runCount=runCount+1, successCount=successCount+?, failureCount=failureCount+?,
             lastRunAt=?, lastStatus=?, lastDurationMs=?, lastError=?
         WHERE id=?`,
      )
      .run(
        stateJson,
        succeeded,
        failed,
        at,
        outcome.status,
        Math.max(0, Math.round(outcome.durationMs)),
        lastError,
        existing.id,
      );
    if (stateSaved)
      setStandingTaint(
        this.db,
        'routine_state',
        existing.id,
        stateJson !== null && Boolean(outcome.taint),
        at,
        outcome.taint ?? 'private',
      );
    setStandingTaint(
      this.db,
      'routine_state',
      errorKey(existing.id),
      Boolean(lastError && outcome.taint),
      at,
      outcome.taint ?? 'private',
    );
    return { stateSaved, stateConflict, failureCount: nextFailureCount };
  }

  errorTaint(id: string): Confidentiality | null {
    return standingTaintConfidentiality(this.db, 'routine_state', errorKey(id));
  }

  stateTaint(id: string): Confidentiality | null {
    return standingTaintConfidentiality(this.db, 'routine_state', id);
  }

  resetState(botId: string, account: string, rawName: string): RoutineScriptRecord | null {
    const name = validateRoutineScriptName(rawName);
    const existing = this.db
      .prepare('SELECT id FROM bot_routine_scripts WHERE botId=? AND account=? AND name=?')
      .get(botId, account, name) as { id: string } | undefined;
    if (!existing) return null;
    this.db
      .prepare('UPDATE bot_routine_scripts SET stateJson=NULL, updatedAt=? WHERE id=?')
      .run(this.now(), existing.id);
    setStandingTaint(this.db, 'routine_state', existing.id, false);
    return this.get(botId, account, name);
  }

  remove(botId: string, account: string, rawName: string): boolean {
    const name = validateRoutineScriptName(rawName);
    const removed = this.db
      .prepare(
        'DELETE FROM bot_routine_scripts WHERE botId=? AND account=? AND name=? RETURNING id',
      )
      .get(botId, account, name) as { id: string } | undefined;
    if (removed)
      for (const key of [removed.id, errorKey(removed.id)])
        setStandingTaint(this.db, 'routine_state', key, false);
    return Boolean(removed);
  }
}
