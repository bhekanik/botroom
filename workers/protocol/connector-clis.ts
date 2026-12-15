import { PERSON_DELETES } from './connector-creates.ts';

export type ConnectorWrite = (typeof CONNECTOR_WRITES)[number];
export type ConnectorOperation = (typeof CONNECTOR_OPERATIONS)[number];
export type ConnectorCli = 'gog' | 'gws' | 'mxr';
export type CellValue = string | number;
export type SearchParams = { query: string; limit: number };
export type CalendarReadParams = { from: string; to: string; limit: number; calendar?: string };
export type SheetReadParams = { spreadsheet: string; range: string };
export type SheetCreateParams = { title: string; values: CellValue[][]; highlight: number[] };
export type ItemDeleteParams = { fileId: string };
export type ConnectorParamsOf = {
  drive_search: SearchParams;
  mail_search: SearchParams;
  calendar_read: CalendarReadParams;
  sheet_read: SheetReadParams;
  sheet_create: SheetCreateParams;
  item_delete: ItemDeleteParams;
};
export type ConnectorParams = ConnectorParamsOf[ConnectorOperation];
export type BuilderParams = SearchParams &
  CalendarReadParams &
  SheetReadParams &
  SheetCreateParams &
  ItemDeleteParams;
export type CredentialChange = {
  readonly commands: readonly (readonly string[])[];
  readonly paths: readonly string[];
  readonly valueFlags: readonly string[];
};
export type ConnectorCliSpec = {
  label: string;
  docs: string;
  install: string;
  credentialChange: CredentialChange;
  signIn(email: string): string;
  accountsArgv: string[];
  parseAccounts(stdout: string): string[];
  operations: readonly ConnectorOperation[];
  argv(operation: ConnectorOperation, account: string, params: BuilderParams): string[];
};
export type PreviewChange = { cell: string; before: string; after: string };
export type ConnectorWritePreview = {
  summary: string;
  done: string;
  route: string;
  changes: PreviewChange[];
  more: number;
};
export type ConnectorJobRequest = {
  cli?: unknown;
  operation?: unknown;
  account?: unknown;
  params?: unknown;
  preview?: unknown;
};
export type ConnectorJob = {
  cli: ConnectorCli;
  operation: ConnectorOperation;
  account: string;
  params: ConnectorParams;
  preview?: ConnectorWritePreview;
};
export type ConnectorRunResult = {
  output?: string;
  error?: string | null;
  exitCode?: number | null;
  reason?: string | null;
  signal?: string | null;
  truncated?: boolean;
};
export type ConnectorRun = (argv: string[]) => Promise<ConnectorRunResult>;
export type CreateStep = { name: string; argv: string[] };
export type ConnectorInventory = Partial<Record<ConnectorCli, { accounts: string[] }>>;
export type ConnectorRunProblem =
  | 'sign_in_expired'
  | 'api_not_enabled'
  | 'rate_limited'
  | 'provider_down'
  | 'permission_missing'
  | 'failed';
export type CellRef = { col: number | null; row: number | null };
export type SheetRange = { text: string; sheet: string | null; start: CellRef; end: CellRef };

export const CONNECTOR_READS = Object.freeze([
  'drive_search',
  'calendar_read',
  'sheet_read',
  'mail_search',
] as const);
export const CONNECTOR_WRITES = Object.freeze(['sheet_create', ...PERSON_DELETES] as const);
export const CONNECTOR_OPERATIONS = Object.freeze([...CONNECTOR_READS, ...CONNECTOR_WRITES]);
export const isConnectorWrite: (operation: unknown) => boolean = (operation) =>
  (CONNECTOR_WRITES as readonly unknown[]).includes(operation);
const EMAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
export const isEmail: (value: unknown) => boolean = (value) =>
  typeof value === 'string' && value.length <= 254 && EMAIL.test(value);

const GOG_COMMANDS: Readonly<Partial<Record<ConnectorOperation, string>>> = Object.freeze({
  drive_search: 'drive.search',
  calendar_read: 'calendar.events',
  sheet_read: 'sheets.get',
  sheet_create: 'sheets.create',
  item_delete: 'drive.delete',
});
export const NEW_SHEET_TAB = 'Sheet1';
export const GOG_DOCS = 'https://github.com/openclaw/gogcli';
export const GWS_DOCS = 'https://github.com/googleworkspace/cli';

function gogAccounts(stdout: string): string[] {
  const parsed: { accounts?: unknown } | null = JSON.parse(stdout);
  const list = Array.isArray(parsed?.accounts) ? parsed.accounts : [];
  return [
    ...new Set(
      list.map((a) => (typeof a?.email === 'string' ? a.email.toLowerCase() : '')).filter(isEmail),
    ),
  ];
}
function gwsAccounts(stdout: string): string[] {
  const parsed: {
    user?: unknown;
    email?: unknown;
    account?: unknown;
    auth_method?: unknown;
  } | null = JSON.parse(stdout);
  const email = [parsed?.user, parsed?.email, parsed?.account].find(isEmail) as string | undefined;
  return parsed?.auth_method && parsed.auth_method !== 'none' && email ? [email.toLowerCase()] : [];
}

function mxrAccounts(stdout: string): string[] {
  const rows: unknown = JSON.parse(stdout);
  if (!Array.isArray(rows) || rows.length > 100)
    throw new Error('mxr returned an invalid account list.');
  return [
    ...new Set(
      rows
        .filter(
          (row) => row?.enabled === true && typeof row.sync === 'string' && row.sync !== 'none',
        )
        .map((row) => (typeof row.email === 'string' ? row.email.toLowerCase() : ''))
        .filter(isEmail),
    ),
  ];
}

const credentialChange = (
  commands: string[],
  paths: string[],
  valueFlags: string[] = [],
): CredentialChange =>
  Object.freeze({
    commands: Object.freeze(commands.map((words) => Object.freeze(words.split(' ')))),
    paths: Object.freeze(paths),
    valueFlags: Object.freeze(valueFlags),
  });

export const CONNECTOR_CLIS: Readonly<Record<ConnectorCli, ConnectorCliSpec>> = Object.freeze({
  gog: Object.freeze<ConnectorCliSpec>({
    label: 'gog',
    docs: GOG_DOCS,
    install: 'See https://github.com/openclaw/gogcli',
    credentialChange: credentialChange(
      [
        'login',
        'logout',
        'auth add',
        'auth remove',
        'auth import',
        'auth manage',
        'auth login',
        'auth setup',
        'auth credentials set',
        'auth credentials remove',
        'auth tokens delete',
        'auth tokens import',
        'auth alias set',
        'auth alias unset',
        'auth service-account set',
        'auth service-account unset',
        'auth keep',
      ],
      ['~/Library/Application Support/gogcli', '~/.config/gogcli'],
      [
        '-a',
        '--account',
        '--client',
        '--access-token',
        '--color',
        '--home',
        '--enable-commands',
        '--enable-commands-exact',
        '--disable-commands',
        '--select',
      ],
    ),
    signIn: (email) => `gog auth add ${email} --services drive,calendar,sheets`,
    accountsArgv: ['auth', 'list', '--json', '--no-input'],
    parseAccounts: gogAccounts,
    operations: CONNECTOR_OPERATIONS.filter((operation) => operation !== 'mail_search'),
    argv(operation, account, params) {
      const base = [
        '-a',
        account,
        '--json',
        '--no-input',
        ...(isConnectorWrite(operation) ? [] : ['--readonly']),
        `--enable-commands-exact=${GOG_COMMANDS[operation]}`,
      ];
      if (operation === 'drive_search')
        return [...base, 'drive', 'search', `--max=${params.limit}`, '--', params.query];
      if (operation === 'calendar_read')
        return [
          ...base,
          'calendar',
          'events',
          ...(params.calendar ? [params.calendar] : []),
          `--from=${params.from}`,
          `--to=${params.to}`,
          `--max=${params.limit}`,
        ];
      if (operation === 'sheet_read')
        return [...base, 'sheets', 'get', '--', params.spreadsheet, params.range];
      if (operation === 'sheet_create')
        return [...base, 'sheets', 'create', `--sheets=${NEW_SHEET_TAB}`, '--', params.title];
      return [...base, 'drive', 'delete', '--force', '--', params.fileId];
    },
  }),
  gws: Object.freeze<ConnectorCliSpec>({
    label: 'gws',
    docs: GWS_DOCS,
    install: 'npm install -g @googleworkspace/cli',
    credentialChange: credentialChange(
      ['auth login', 'auth logout', 'auth setup'],
      ['~/.config/gws'],
      [
        '--params',
        '--json',
        '--upload',
        '--output',
        '--format',
        '--api-version',
        '--page-limit',
        '--page-delay',
        '--sanitize',
      ],
    ),
    signIn: () => 'gws auth login --readonly -s drive,calendar,sheets',
    operations: Object.freeze(['drive_search', 'calendar_read']),
    accountsArgv: ['auth', 'status'],
    parseAccounts: gwsAccounts,
    argv(operation, _account, params) {
      if (operation === 'drive_search') {
        const q = `fullText contains '${params.query.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and trashed = false`;
        return [
          'drive',
          'files',
          'list',
          '--params',
          JSON.stringify({
            q,
            pageSize: params.limit,
            orderBy: 'modifiedTime desc',
            fields: 'files(id,name,mimeType,modifiedTime,webViewLink,owners(emailAddress))',
          }),
        ];
      }
      return [
        'calendar',
        'events',
        'list',
        '--params',
        JSON.stringify({
          calendarId: params.calendar || 'primary',
          timeMin: params.from,
          timeMax: params.to,
          maxResults: params.limit,
          singleEvents: true,
          orderBy: 'startTime',
        }),
      ];
    },
  }),
  mxr: Object.freeze<ConnectorCliSpec>({
    label: 'mxr',
    docs: 'https://github.com/planetaryescape/mxr',
    install: 'Install mxr on a paired computer',
    credentialChange: credentialChange(
      [
        'setup',
        'connect',
        'accounts add',
        'accounts remove',
        'accounts reauth',
        'accounts repair',
        'accounts disable',
      ],
      ['~/Library/Application Support/mxr/config.toml', '~/.config/mxr/config.toml'],
    ),
    signIn: () => 'mxr accounts add gmail',
    accountsArgv: ['accounts', '--format', 'json'],
    parseAccounts: mxrAccounts,
    operations: Object.freeze(['mail_search']),
    argv(_operation, account, params) {
      return [
        'search',
        '--account',
        account,
        '--format',
        'json',
        '--limit',
        String(params.limit),
        '--mode',
        'lexical',
        '--sort',
        'date',
        '--',
        params.query,
      ];
    },
  }),
});

export const cliServes = (cli: string, operation: string) =>
  CONNECTOR_CLIS[cli as ConnectorCli]?.operations.includes(operation as ConnectorOperation) ??
  false;

export const connectorsServing = (operation: ConnectorOperation): ConnectorCli[] =>
  (Object.keys(CONNECTOR_CLIS) as ConnectorCli[]).filter((cli) => cliServes(cli, operation));
