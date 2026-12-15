import {
  CONNECTOR_CLIS,
  CONNECTOR_OPERATIONS,
  PREVIEW_CELLS,
  colLetters,
  sheetRange,
  writePreview,
} from '../../workers/protocol/connector-registry.ts';

export type ConnectorCli = keyof typeof CONNECTOR_CLIS;
export type ConnectorProblemCode =
  | 'rate_limited'
  | 'provider_down'
  | 'permission_missing'
  | 'sign_in_expired'
  | 'not_signed_in'
  | 'offline'
  | 'not_installed'
  | 'not_listed'
  | 'api_not_enabled'
  | 'failed';
export type ConnectorProblem = {
  status: 'setup_needed';
  code: ConnectorProblemCode;
  message: string;
  fix: string;
  link: string;
};
export type ProblemPlace = {
  cli?: ConnectorCli;
  computer?: string;
  account?: string;
  project?: string | null;
  api?: string;
  operation?: string | null;
};
export type CellValue = string | number;
type CellRef = { col: number | null; row: number | null };
type SheetRange = { text: string; sheet: string | null; start: CellRef; end: CellRef };
export type WriteParams = { values: CellValue[][]; title: string; highlight: number[] };
export type WritePreview = ReturnType<typeof writePreview>;
type CreateAnswer = {
  itemId?: unknown;
  link?: unknown;
  failedStep?: unknown;
  why?: unknown;
  api?: unknown;
  project?: unknown;
  exposed?: unknown;
  deleted?: unknown;
};
export type CreatedItem = {
  itemId: string;
  link: string | null;
  failedStep: string | null;
  why: 'api_not_enabled' | 'sign_in_expired' | 'failed' | null;
  api: 'docs' | 'sheets';
  project: string | null;
  exposed: 'shared' | 'unverified' | null;
  deleted: boolean;
};
type DriveFile = {
  name?: unknown;
  mimeType?: unknown;
  modifiedTime?: unknown;
  owners?: unknown;
  webViewLink?: unknown;
};
type EventTime = { dateTime?: unknown; date?: unknown } | null | undefined;
type CalendarEvent = {
  summary?: unknown;
  start?: EventTime;
  end?: EventTime;
  location?: unknown;
  htmlLink?: unknown;
};
export type SheetRow = Record<string, string>;
export type SheetRead = { range: string; rows: SheetRow[]; truncated: boolean };
export type DriveResult = {
  name: string;
  mimeType: string;
  modifiedTime: string;
  owner: string;
  webViewLink: string;
};
export type CalendarResult = {
  title: string;
  start: string;
  end: string;
  location: string;
  link: string;
};

export const CONNECTOR_PROVIDERS = Object.freeze({
  google: Object.freeze({
    label: 'Google',
    operations: CONNECTOR_OPERATIONS.filter((operation) => operation !== 'mail_search'),
    routes: Object.freeze(['gog', 'gws'] as const),
  }),
  mail: Object.freeze({
    label: 'Mail',
    operations: Object.freeze(['mail_search']),
    routes: Object.freeze(['mxr'] as const),
  }),
});
export type ConnectorProvider = keyof typeof CONNECTOR_PROVIDERS;
export const providerFor = (operation: string) =>
  (Object.entries(CONNECTOR_PROVIDERS).find(([, p]) =>
    (p.operations as readonly string[]).includes(operation),
  )?.[0] ?? null) as ConnectorProvider | null;

export function createResult(stdout: string | undefined): CreatedItem | null {
  let parsed: CreateAnswer;
  try {
    parsed = JSON.parse(stdout as string);
  } catch {
    return null;
  }
  const id =
    typeof parsed?.itemId === 'string' &&
    parsed.itemId.length <= 1024 &&
    /^[A-Za-z0-9_-]+$/.test(parsed.itemId)
      ? parsed.itemId
      : null;
  return id
    ? {
        itemId: id,
        link:
          typeof parsed.link === 'string' &&
          /^https:\/\/(?:docs|www)\.google\.com\//.test(parsed.link)
            ? parsed.link.slice(0, 2100)
            : null,
        failedStep: typeof parsed.failedStep === 'string' ? parsed.failedStep.slice(0, 60) : null,
        why: ['api_not_enabled', 'sign_in_expired', 'failed'].includes(parsed.why as string)
          ? (parsed.why as CreatedItem['why'])
          : null,
        api: parsed.api === 'docs' ? 'docs' : 'sheets',
        project:
          typeof parsed.project === 'string' && /^\d{1,20}$/.test(parsed.project)
            ? parsed.project
            : null,
        exposed:
          parsed.exposed === 'shared' || parsed.exposed === 'unverified' ? parsed.exposed : null,
        deleted: parsed.deleted === true,
      }
    : null;
}

const cellText = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value)
    ? String(value)
    : typeof value === 'string'
      ? value
      : '';
export function sheetWritePreview(
  operation: string,
  params: WriteParams,
  { route }: { route: string },
): WritePreview {
  if (operation === 'item_delete')
    return writePreview({
      summary: 'Move a spreadsheet to the trash',
      done: 'Moved the spreadsheet to the trash',
      route,
      changes: [],
      more: 0,
    });
  const n = params.values.length - 1;
  const rows = `${n} row${n === 1 ? '' : 's'}`;
  const lit = params.highlight.length ? `, ${params.highlight.length} highlighted` : '';
  return writePreview({
    summary: `Create the spreadsheet “${params.title}” with a header and ${rows}${lit}`,
    done: `Created the spreadsheet “${params.title}” with a header and ${rows}${lit}`,
    route,
    changes: params.values.flatMap((row, r) =>
      row.map((cell, c) => ({
        cell: `${r === 0 ? 'header' : `row ${r}`} · ${colLetters(c + 1)}`,
        before: '',
        after: cellText(cell),
      })),
    ),
    more: Math.max(0, params.values.flat().length - PREVIEW_CELLS),
  });
}

const text = (value: unknown, max: number) =>
  (typeof value === 'string' ? value : '').slice(0, max);
function rows<Row>(stdout: string | undefined, key: string): Row[] {
  const parsed: unknown[] | Record<string, unknown> | null = JSON.parse(stdout as string);
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.[key])
      ? parsed[key]
      : Array.isArray(parsed?.items)
        ? parsed.items
        : null;
  if (!list) throw new Error('The CLI returned JSON without a result list.');
  return list.filter((item) => item && typeof item === 'object' && !Array.isArray(item)) as Row[];
}
const when = (t: EventTime) =>
  t && typeof t === 'object' ? text(t.dateTime, 40) || text(t.date, 20) : '';

const SHEET_ROWS = 100,
  SHEET_CELLS = 500;
function sheetRows(stdout: string | undefined): SheetRead {
  const parsed: { values?: unknown; range?: unknown } | null = JSON.parse(stdout as string);
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.values))
    throw new Error('The CLI returned JSON without values.');
  const range = sheetRange(text(parsed.range, 200) || 'A1') as SheetRange;
  const firstRow = range.start.row ?? 1,
    firstCol = range.start.col ?? 1;
  let cells = 0;
  const out: SheetRow[] = [];
  for (const [r, row] of parsed.values.entries()) {
    if (out.length >= SHEET_ROWS || cells >= SHEET_CELLS || !Array.isArray(row)) break;
    const entry: SheetRow = { row: String(firstRow + r) };
    for (const [c, value] of row.slice(0, SHEET_CELLS - cells).entries()) {
      const v = cellText(value).slice(0, 500);
      if (v) {
        entry[colLetters(firstCol + c)] = v;
        cells += 1;
      }
    }
    if (Object.keys(entry).length > 1) out.push(entry);
  }
  return {
    range: range.text,
    rows: out,
    truncated:
      parsed.values.length > out.length && (out.length >= SHEET_ROWS || cells >= SHEET_CELLS),
  };
}
export function parseConnectorOutput(
  operation: string,
  stdout: string | undefined,
  limit = 25,
): SheetRead | DriveResult[] | CalendarResult[] {
  if (operation === 'sheet_read') return sheetRows(stdout);
  if (operation === 'drive_search') {
    return rows<DriveFile>(stdout, 'files')
      .slice(0, limit)
      .map((f) => ({
        name: text(f.name, 300),
        mimeType: text(f.mimeType, 120),
        modifiedTime: text(f.modifiedTime, 40),
        owner: text(Array.isArray(f.owners) ? f.owners[0]?.emailAddress : '', 254),
        webViewLink: /^https:\/\/(?:docs|drive)\.google\.com\//.test(f.webViewLink as string)
          ? text(f.webViewLink, 500)
          : '',
      }));
  }
  return rows<CalendarEvent>(stdout, 'events')
    .slice(0, limit)
    .map((e) => ({
      title: text(e.summary, 300),
      start: when(e.start),
      end: when(e.end),
      location: text(e.location, 300),
      link: /^https:\/\/(?:www\.)?google\.com\/calendar\//.test(e.htmlLink as string)
        ? text(e.htmlLink, 500)
        : '',
    }));
}

export function connectorProblem(
  code: ConnectorProblemCode,
  {
    cli = 'gog',
    computer = 'your computer',
    account = 'your Google account',
    project = null,
    api = 'sheets',
    operation = null,
  }: ProblemPlace = {},
): ConnectorProblem {
  const spec = CONNECTOR_CLIS[cli] ?? CONNECTOR_CLIS.gog;
  const permission =
    (
      {
        drive_search: 'Google Drive read permission',
        calendar_read: 'Google Calendar read permission',
        sheet_read: 'Google Sheets read permission',
        sheet_create: 'Google Sheets creation permission',
        item_delete: 'Google Drive deletion permission',
      } as Record<string, string>
    )[operation as string] ?? 'permission for this Google operation';
  const problems = {
    rate_limited: {
      message: 'Google is limiting requests right now.',
      fix: 'Try again later with increasing waits between attempts. Signing in again will not raise this limit.',
    },
    provider_down: {
      message: 'Google could not complete this request right now.',
      fix: 'Try again later with increasing waits between attempts. Signing in again will not fix this outage.',
    },
    permission_missing: {
      message: `This Google account or app lacks ${permission}.`,
      fix: `Grant ${permission} to the Google account or app, then try again. Signing in again will not grant it.`,
    },
    sign_in_expired: {
      message: `Google sign-in on ${computer} expired.`,
      fix: `On ${computer}, run \`${spec.signIn(account)}\` in Terminal and finish the sign-in in the browser, then ask again.`,
    },
    not_signed_in: {
      message: `${account} isn't signed in to ${spec.label} on ${computer}.`,
      fix: `On ${computer}, run \`${spec.signIn(account)}\` in Terminal and finish the sign-in in the browser, then ask again.`,
    },
    offline: {
      message: `${computer} has ${spec.label} but is offline.`,
      fix: `Wake ${computer} and check the Botroom worker is running on it, then ask again.`,
    },
    not_installed: {
      message: 'None of your paired computers has gog, the Google CLI Botroom uses.',
      fix: `On a paired computer, install gog (\`${CONNECTOR_CLIS.gog.install}\`) and run \`${CONNECTOR_CLIS.gog.signIn(account)}\`. Within a minute it appears under that computer's Tools in Settings › Computers; switch it on there.`,
    },
    not_listed: {
      message: `${computer} has ${spec.label}, but it isn't switched on for bots.`,
      fix: `In Settings › Computers › ${computer}, switch on ${spec.label} under Tools, then ask again.`,
    },
    api_not_enabled: {
      message: `The Google ${api === 'docs' ? 'Docs' : 'Sheets'} API isn’t turned on for the Google Cloud project ${spec.label} signs in with.`,
      fix: 'Open the link, click Enable, wait a minute, then ask again.',
    },
    failed: {
      message: `Google via ${spec.label} on ${computer} failed.`,
      fix: 'Try again shortly. If it keeps failing, run the same search in Terminal on that computer to see the error.',
    },
  };
  const link =
    code === 'api_not_enabled'
      ? `https://console.developers.google.com/apis/api/${api === 'docs' ? 'docs' : 'sheets'}.googleapis.com/overview${project ? `?project=${project}` : ''}`
      : spec.docs;
  return { status: 'setup_needed', code, ...problems[code], link };
}
