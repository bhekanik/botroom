import type { GogBase, MadeItem } from './connector-creates.ts';
import { removeArgv, verifyArgv } from './connector-creates.ts';
import {
  CONNECTOR_CLIS,
  CONNECTOR_OPERATIONS,
  isConnectorWrite,
  isEmail,
  cliServes,
  NEW_SHEET_TAB,
} from './connector-clis.ts';
import type {
  BuilderParams,
  CellRef,
  CellValue,
  ConnectorCli,
  ConnectorInventory,
  ConnectorJob,
  ConnectorJobRequest,
  ConnectorOperation,
  ConnectorParams,
  ConnectorRun,
  ConnectorRunProblem,
  ConnectorRunResult,
  ConnectorWritePreview,
  CreateStep,
  SheetCreateParams,
  SheetRange,
} from './connector-clis.ts';

export type * from './connector-clis.ts';
export {
  CONNECTOR_READS,
  CONNECTOR_WRITES,
  CONNECTOR_OPERATIONS,
  isConnectorWrite,
  isEmail,
  GOG_DOCS,
  GWS_DOCS,
  CONNECTOR_CLIS,
  cliServes,
} from './connector-clis.ts';

type ConnectorInventoryInput = { [cli: string]: { accounts?: unknown } | null | undefined };
type RefTest = (r: CellRef | null) => boolean;
type PermissionsAnswer = { permissions?: unknown; nextPageToken?: unknown } | null;
type SheetCreateAnswer = {
  spreadsheetId?: unknown;
  id?: unknown;
  spreadsheet?: { spreadsheetId?: unknown } | null;
} | null;

export const MAX_WRITE_CELLS = 200;
const RANGE =
  /^(?:now|today|tomorrow|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2}))?)$/;
const CALENDAR = /^[A-Za-z0-9._@#+-]{1,200}$/;
const SHEET_ID = /^[A-Za-z0-9_-]{20,100}$/;
const SHEET_URL =
  /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,100})(?:[/?#].*)?$/;
const SHEET_NAME = /^(?:[A-Za-z0-9_]{1,100}|'(?:[^']|''){1,100}')$/;
const A1_REF = /^(?:([A-Z]{1,3})(\d{1,7})?|(\d{1,7}))$/;

export function connectorParams(operation: string, input: unknown = {}): ConnectorParams {
  const value: Record<string, unknown> =
    input && typeof input === 'object' && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
  const own: (key: string) => unknown = (key) =>
    Object.hasOwn(value, key) ? value[key] : undefined;
  const limit = (own('limit') ?? 10) as number;
  if (!Number.isInteger(limit) || limit < 1 || limit > 25)
    throw new Error('limit must be a whole number from 1 to 25.');
  if (operation === 'mail_search') {
    const query = own('query');
    if (typeof query !== 'string' || !query.trim() || query.length > 500)
      throw new Error('Mail query must contain 1 to 500 characters.');
    return { query, limit };
  }
  if (operation === 'drive_search') {
    const query =
      typeof own('query') === 'string' ? (own('query') as string).replace(/\s+/g, ' ').trim() : '';
    if (!query || query.length > 200) throw new Error('query must be 1 to 200 characters.');
    return { query, limit };
  }
  if (operation === 'calendar_read') {
    const from = own('from');
    const to = own('to');
    const calendar = own('calendar');
    if (typeof from !== 'string' || !RANGE.test(from) || typeof to !== 'string' || !RANGE.test(to))
      throw new Error(
        'from and to must each be today, tomorrow, a weekday, YYYY-MM-DD or an RFC 3339 time with a timezone.',
      );
    if (
      calendar !== undefined &&
      (typeof calendar !== 'string' || !CALENDAR.test(calendar) || calendar.startsWith('-'))
    )
      throw new Error('calendar must be a calendar ID such as primary.');
    return { from, to, limit, ...(calendar ? { calendar } : {}) };
  }
  if (operation === 'sheet_create') return sheetCreateParams(value);
  if (operation === 'item_delete') return { fileId: spreadsheetId(own('fileId')) };
  if (operation === 'sheet_read')
    return { spreadsheet: spreadsheetId(own('spreadsheet')), range: sheetRange(own('range')).text };
  throw new Error('Unknown connector operation.');
}

export function spreadsheetId(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  const id = SHEET_ID.test(raw) ? raw : SHEET_URL.exec(raw)?.[1];
  if (!id)
    throw new Error(
      'spreadsheet must be a Google Sheets link or its id (the part after /d/ in the link).',
    );
  return id;
}

const colNumber: (letters: string) => number = (letters) =>
  [...letters].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export const colLetters: (n: number) => string = (n) => {
  let out = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
  return out;
};
function ref(text: string): CellRef | null {
  const m = A1_REF.exec(text);
  if (!m) return null;
  return {
    col: m[1] ? colNumber(m[1]) : null,
    row: m[2] ? Number(m[2]) : m[3] ? Number(m[3]) : null,
  };
}
export function sheetRange(value: unknown): SheetRange {
  const raw = typeof value === 'string' ? value.trim() : '';
  const bang = raw.lastIndexOf('!');
  const sheet = bang === -1 ? null : raw.slice(0, bang);
  const cells = (bang === -1 ? raw : raw.slice(bang + 1)).toUpperCase();
  const [a, b, extra] = cells.split(':');
  const start = a ? ref(a) : null,
    end = b === undefined ? null : ref(b);
  const full: RefTest = (r) => !!r && r.col !== null && r.row !== null;
  const column: RefTest = (r) => !!r && r.col !== null && r.row === null,
    row: RefTest = (r) => !!r && r.col === null && r.row !== null;
  const wellFormed =
    b === undefined
      ? full(start)
      : (full(start) && (full(end) || column(end))) ||
        (column(start) && column(end)) ||
        (row(start) && row(end));
  if (
    raw.length > 200 ||
    extra !== undefined ||
    !wellFormed ||
    (sheet !== null && !SHEET_NAME.test(sheet))
  ) {
    throw new Error(
      "range must be A1 notation with an optional sheet name, like Budget!B12, Budget!A1:C3 or 'Bills 2026'!A:C.",
    );
  }
  return {
    text: `${sheet === null ? '' : `${sheet}!`}${cells}`,
    sheet,
    start,
    end: end ?? start,
  } as SheetRange;
}

export function sheetValues(value: unknown): CellValue[][] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.some((row) => !Array.isArray(row) || !row.length)
  )
    throw new Error('values must be rows of cells, like [["Groceries", 500]].');
  const cells = value.reduce((n, row) => n + row.length, 0);
  if (cells > MAX_WRITE_CELLS)
    throw new Error(
      `One change can write at most ${MAX_WRITE_CELLS} cells; this one has ${cells}. Split it into smaller changes.`,
    );
  for (const row of value)
    for (const cell of row) {
      if (
        !(typeof cell === 'string' && cell.length <= 1000) &&
        !(typeof cell === 'number' && Number.isFinite(cell))
      )
        throw new Error('Each cell must be text of at most 1,000 characters or a number.');
    }
  if (JSON.stringify(value).length > 32_000)
    throw new Error(
      'One change can carry at most 32,000 characters of cell text. Split it into smaller changes.',
    );
  return value.map((row) => [...row]);
}

export const MAX_HIGHLIGHTS = 10;
const HIGHLIGHT = Object.freeze({ red: 1, green: 0.95, blue: 0.6 });
function sheetCreateParams(value: Record<string, unknown>): SheetCreateParams {
  const own: (key: string) => unknown = (key) =>
    Object.hasOwn(value, key) ? value[key] : undefined;
  const title =
    typeof own('title') === 'string' ? (own('title') as string).replace(/\s+/g, ' ').trim() : '';
  if (!title || title.length > 100) throw new Error('title must be 1 to 100 characters.');
  const values = sheetValues(own('values'));
  const highlight = own('highlight') ?? [];
  const dataRows = values.length - 1;
  if (
    !Array.isArray(highlight) ||
    highlight.length > MAX_HIGHLIGHTS ||
    new Set(highlight).size !== highlight.length ||
    highlight.some((row) => !Number.isInteger(row) || row < 1 || row > dataRows)
  ) {
    throw new Error(
      `highlight lists data rows by number (1 is the first row under the header), each once, at most ${MAX_HIGHLIGHTS}, and none past the last row (${dataRows}).`,
    );
  }
  return { title, values, highlight: [...highlight].sort((a, b) => a - b) };
}

export function sheetCreateFollowUps(
  job: ConnectorJobRequest,
  spreadsheetId: string,
): CreateStep[] {
  const { cli, account, params } = validateConnectorJob(job) as ConnectorJob & {
    params: SheetCreateParams;
  };
  if (job.operation !== 'sheet_create' || cli !== 'gog')
    throw new Error('Only sheet_create has follow-up steps.');
  const base: GogBase = (command) => [
    '-a',
    account,
    '--json',
    '--no-input',
    `--enable-commands-exact=${command}`,
  ];
  const width = Math.max(...params.values.map((row) => row.length));
  const steps = [
    {
      name: 'rows',
      argv: [
        ...base('sheets.update'),
        'sheets',
        'update',
        `--values-json=${JSON.stringify(params.values)}`,
        '--input=RAW',
        '--',
        spreadsheetId,
        `${NEW_SHEET_TAB}!A1:${colLetters(width)}${params.values.length}`,
      ],
    },
    {
      name: 'header',
      argv: [
        ...base('sheets.freeze'),
        'sheets',
        'freeze',
        '--rows=1',
        `--sheet=${NEW_SHEET_TAB}`,
        '--',
        spreadsheetId,
      ],
    },
  ];
  for (const row of params.highlight) {
    steps.push({
      name: `highlight row ${row}`,
      argv: [
        ...base('sheets.format'),
        'sheets',
        'format',
        `--format-json=${JSON.stringify({ backgroundColor: HIGHLIGHT })}`,
        '--format-fields=userEnteredFormat.backgroundColor',
        '--',
        spreadsheetId,
        `${NEW_SHEET_TAB}!A${row + 1}:${colLetters(width)}${row + 1}`,
      ],
    });
  }
  return steps;
}
export const sheetLink: (id: string) => string = (id) =>
  `https://docs.google.com/spreadsheets/d/${id}/edit`;
export function createdOf(stdout: string | undefined): MadeItem | null {
  let parsed: SheetCreateAnswer;
  try {
    parsed = JSON.parse(stdout as string);
  } catch {
    return null;
  }
  const id = [parsed?.spreadsheetId, parsed?.id, parsed?.spreadsheet?.spreadsheetId].find(
    (candidate) => typeof candidate === 'string' && SHEET_ID.test(candidate),
  ) as string | undefined;
  return id ? { id, link: sheetLink(id) } : null;
}

export function sharedWithOthers(stdout: string | undefined): boolean | null {
  let parsed: PermissionsAnswer;
  try {
    parsed = JSON.parse(stdout as string);
  } catch {
    return null;
  }
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.permissions)
      ? parsed.permissions
      : null;
  if (!list || !list.length) return null;
  if (parsed?.nextPageToken) return true;
  return list.some((permission) => !(permission?.role === 'owner' && permission?.type === 'user'));
}

export async function runCreate(
  job: ConnectorJobRequest,
  run: ConnectorRun,
): Promise<ConnectorRunResult> {
  const clean: (result: ConnectorRunResult) => boolean = (result) =>
    result.exitCode === 0 && !result.reason && !result.signal && !result.truncated;
  const made = await run(connectorArgv(job));
  if (!clean(made)) return made;
  const item = createdOf(made.output);
  if (!item)
    return {
      ...made,
      output: '',
      error: 'gog made the item but its id could not be read.',
      reason: 'unreadable',
    };
  const { account } = validateConnectorJob(job);
  const base: GogBase = (command) => [
    '-a',
    account,
    '--json',
    '--no-input',
    `--enable-commands-exact=${command}`,
  ];
  const seen = await run(verifyArgv(base, item.id));
  const shared = !clean(seen) ? null : sharedWithOthers(seen.output);
  if (shared !== false) {
    const removed = await run(removeArgv(base, item.id));
    return {
      exitCode: 0,
      output: JSON.stringify({
        itemId: item.id,
        exposed: shared === true ? 'shared' : 'unverified',
        deleted: clean(removed),
      }),
      truncated: false,
    };
  }
  for (const step of sheetCreateFollowUps(job, item.id)) {
    const done = await run(step.argv);
    if (!clean(done)) {
      const why = classifyConnectorRun(done);
      return {
        ...done,
        output: JSON.stringify({
          itemId: item.id,
          link: item.link,
          failedStep: step.name,
          ...(why === 'api_not_enabled'
            ? { why, api: disabledApi(done), project: disabledApiProject(done) }
            : why
              ? { why }
              : {}),
        }),
        truncated: false,
      };
    }
  }
  return {
    exitCode: 0,
    output: JSON.stringify({ itemId: item.id, link: item.link }),
    truncated: false,
  };
}

export function validateConnectorJob(input: unknown): ConnectorJob;
export function validateConnectorJob<Input extends ConnectorJobRequest>(
  input: Input,
): ConnectorJob {
  if (typeof input?.cli !== 'string' || !Object.hasOwn(CONNECTOR_CLIS, input.cli))
    throw new Error('Choose a registered connector CLI.');
  if (!(CONNECTOR_OPERATIONS as readonly unknown[]).includes(input.operation))
    throw new Error('Choose a registered connector operation: a read-only one, or a new sheet.');
  if (!cliServes(input.cli as ConnectorCli, input.operation as ConnectorOperation))
    throw new Error(`${input.cli} doesn’t serve ${input.operation}.`);
  if (!isEmail(input.account)) throw new Error('Connector account must be an email address.');
  const job = {
    cli: input.cli as ConnectorCli,
    operation: input.operation as ConnectorOperation,
    account: (input.account as string).toLowerCase(),
    params: connectorParams(input.operation as ConnectorOperation, input.params),
  };
  return isConnectorWrite(job.operation) ? { ...job, preview: writePreview(input.preview) } : job;
}

export const PREVIEW_CELLS = 20;
export function writePreview(value: unknown): ConnectorWritePreview {
  const v: {
    summary?: unknown;
    done?: unknown;
    route?: unknown;
    changes?: unknown;
    more?: unknown;
  } = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const line = (x: unknown, max: number) =>
    typeof x === 'string' ? x.replace(/\s+/g, ' ').trim().slice(0, max) : '';
  if (!line(v.summary, 300) || !line(v.done, 300) || !line(v.route, 300))
    throw new Error('A connector write needs its summary, outcome and route.');
  const changes = Array.isArray(v.changes)
    ? v.changes
        .slice(0, PREVIEW_CELLS)
        .map((c) => ({
          cell: line(c?.cell, 20),
          before: line(c?.before, 120),
          after: line(c?.after, 120),
        }))
        .filter((c) => c.cell)
    : [];
  const more =
    Number.isSafeInteger(v.more) && (v.more as number) > 0
      ? Math.min(v.more as number, MAX_WRITE_CELLS)
      : 0;
  return {
    summary: line(v.summary, 300),
    done: line(v.done, 300),
    route: line(v.route, 300),
    changes,
    more,
  };
}

export const connectorArgv: (job: unknown) => string[] = (job) => {
  const j = validateConnectorJob(job);
  return CONNECTOR_CLIS[j.cli].argv(j.operation, j.account, j.params as BuilderParams);
};

export function sanitizeConnectorInventory(value: unknown): ConnectorInventory;
export function sanitizeConnectorInventory<
  Input extends ConnectorInventoryInput | null | undefined,
>(value: Input): ConnectorInventory {
  const out: ConnectorInventory = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  for (const cli of Object.keys(CONNECTOR_CLIS)) {
    if (!Object.hasOwn(value, cli)) continue;
    const accounts = Array.isArray(value[cli]?.accounts) ? value[cli].accounts : [];
    out[cli as ConnectorCli] = {
      accounts: [...new Set(accounts.filter(isEmail).map((a) => a.toLowerCase()))].slice(0, 10),
    };
  }
  return out;
}

const API_OFF = /(sheets|docs)\.googleapis\.com\/overview(?:\?project=(\d{1,20})\b)?/;
export const disabledApiProject: (
  result: ConnectorRunResult | null | undefined,
) => string | null = (result) =>
  API_OFF.exec(`${result?.output ?? ''}\n${result?.error ?? ''}`)?.[2] ?? null;
export const disabledApi: (result: ConnectorRunResult | null | undefined) => 'docs' | 'sheets' = (
  result,
) =>
  API_OFF.exec(`${result?.output ?? ''}\n${result?.error ?? ''}`)?.[1] === 'docs'
    ? 'docs'
    : 'sheets';
export const writeOutcomeUnknown: (result: ConnectorRunResult | null | undefined) => boolean = (
  result,
) => !!(result?.reason || result?.signal || result?.truncated);

export function classifyConnectorRun(
  result: ConnectorRunResult | null | undefined,
): ConnectorRunProblem | null {
  if (result?.exitCode === 0 && !result.reason && !result.truncated && !result.signal) return null;
  const output = `${result?.output ?? ''}\n${result?.error ?? ''}`;
  if (
    /invalid_grant|token has been expired or revoked|missing --account|no account|not authenticated|login required|\bauthError\b|UNAUTHENTICATED|(?:Error|HTTP)\s*401\b|"code"\s*:\s*401\b/i.test(
      output,
    )
  )
    return 'sign_in_expired';
  if (/(?:Sheets|Docs) API is not enabled|(?:sheets|docs)\.googleapis\.com\/overview/i.test(output))
    return 'api_not_enabled';
  if (
    /\b(?:userRateLimitExceeded|rateLimitExceeded|quotaExceeded|RESOURCE_EXHAUSTED)\b|too many requests|rate limit exceeded|(?:Error|HTTP)\s*429\b|"code"\s*:\s*429\b/i.test(
      output,
    )
  )
    return 'rate_limited';
  if (
    /\b(?:backendError|internalError|UNAVAILABLE)\b|service unavailable|(?:Error|HTTP)\s*(?:500|502|503|504)\b|"code"\s*:\s*(?:500|502|503|504)\b/i.test(
      output,
    )
  )
    return 'provider_down';
  if (
    /\binsufficientPermissions\b|insufficient authentication scopes|PERMISSION_DENIED|\bforbidden\b|(?:Error|HTTP)\s*403\b|"code"\s*:\s*403\b/i.test(
      output,
    )
  )
    return 'permission_missing';
  return 'failed';
}
