import { z } from 'zod';
import { GoogleAccess, GoogleService } from '../../../contracts/index.ts';

export const GOOGLE_ACCOUNT = 'googlesuper';
const prefix = 'https://www.googleapis.com/auth/';
const scope = (name: string) => prefix + name;
const calendarWrite = ['calendar.events.owned', 'calendar.events', 'calendar'];
const gmailFull = ['https://mail.google.com/', scope('gmail.modify')];
const docsWrite = ['documents'];
const sheetsWrite = ['spreadsheets'];

export type GoogleServiceName = z.infer<typeof GoogleService>;
const serviceScopes = {
  gmail: ['gmail.readonly', 'gmail.send', 'gmail.modify'],
  calendar: ['calendar.events.owned', 'calendar.calendarlist.readonly'],
  drive: ['drive.metadata.readonly'],
  docs: ['documents'],
  sheets: ['spreadsheets'],
} satisfies Record<GoogleServiceName, string[]>;

export type GoogleOAuthClient = { clientId: string; clientSecret: string };

export function googleAuthorization(
  services: readonly GoogleServiceName[],
  client: GoogleOAuthClient,
) {
  const selected = GoogleService.options.filter((service) => services.includes(service));
  return {
    type: 'use_custom_auth',
    authScheme: 'OAUTH2',
    name: 'Botroom Google v3 ' + selected.join('-'),
    credentials: {
      client_id: client.clientId,
      client_secret: client.clientSecret,
      scopes: ['userinfo.email', ...selected.flatMap((service) => serviceScopes[service])]
        .map(scope)
        .join(','),
    },
  };
}

const access = {
  gmail_read: [scope('gmail.readonly'), ...gmailFull],
  gmail_send: [scope('gmail.send'), scope('gmail.compose'), ...gmailFull],
  gmail_modify: gmailFull,
  calendar_read: [
    ...calendarWrite,
    'calendar.events.owned.readonly',
    'calendar.events.readonly',
    'calendar.readonly',
  ].map(scope),
  calendar_write: calendarWrite.map(scope),
  drive_search: ['drive.metadata.readonly', 'drive.metadata', 'drive.readonly', 'drive'].map(scope),
  docs_read: [...docsWrite, 'documents.readonly'].map(scope),
  docs_write: docsWrite.map(scope),
  sheets_read: [...sheetsWrite, 'spreadsheets.readonly'].map(scope),
  sheets_write: sheetsWrite.map(scope),
} satisfies Record<z.infer<typeof GoogleAccess>, string[]>;

export const GoogleGrant = z
  .object({
    email: z.email().transform((value) => value.toLowerCase()),
    email_verified: z.union([z.literal(true), z.literal('true')]),
    scope: z.string().min(1),
  })
  .transform(({ email, scope: scopes }) => {
    const granted = new Set(scopes.split(/\s+/));
    return {
      email,
      access: GoogleAccess.options.filter((key) => access[key].some((value) => granted.has(value))),
    };
  });

export const GoogleAccessList = z.array(GoogleAccess);
export const legacyGoogle = [
  'gmail',
  'googlecalendar',
  'googledrive',
  'googlesheets',
  'googledocs',
] as const;

type Tool = readonly [(typeof legacyGoogle)[number], z.infer<typeof GoogleAccess>, string];
const tools = new Map<string, Tool>([
  ['GMAIL_GET_PROFILE', ['gmail', 'gmail_read', 'GOOGLESUPER_GET_PROFILE']],
  ['GMAIL_LIST_HISTORY', ['gmail', 'gmail_read', 'GOOGLESUPER_LIST_HISTORY']],
  ['GMAIL_FETCH_EMAILS', ['gmail', 'gmail_read', 'GOOGLESUPER_FETCH_EMAILS']],
  [
    'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
    ['gmail', 'gmail_read', 'GOOGLESUPER_FETCH_MESSAGE_BY_MESSAGE_ID'],
  ],
  ['GMAIL_SEND_EMAIL', ['gmail', 'gmail_send', 'GOOGLESUPER_SEND_EMAIL']],
  ['GMAIL_CREATE_EMAIL_DRAFT', ['gmail', 'gmail_modify', 'GOOGLESUPER_CREATE_EMAIL_DRAFT']],
  ['GMAIL_ADD_LABEL_TO_EMAIL', ['gmail', 'gmail_modify', 'GOOGLESUPER_ADD_LABEL_TO_EMAIL']],
  ['GMAIL_LIST_LABELS', ['gmail', 'gmail_modify', 'GOOGLESUPER_LIST_LABELS']],
  [
    'GOOGLECALENDAR_LIST_CALENDARS',
    ['googlecalendar', 'calendar_read', 'GOOGLESUPER_LIST_CALENDARS'],
  ],
  ['GOOGLECALENDAR_DELETE_EVENT', ['googlecalendar', 'calendar_write', 'GOOGLESUPER_DELETE_EVENT']],
  ['GOOGLECALENDAR_EVENTS_LIST', ['googlecalendar', 'calendar_read', 'GOOGLESUPER_EVENTS_LIST']],
  ['GOOGLECALENDAR_CREATE_EVENT', ['googlecalendar', 'calendar_write', 'GOOGLESUPER_CREATE_EVENT']],
  ['GOOGLECALENDAR_UPDATE_EVENT', ['googlecalendar', 'calendar_write', 'GOOGLESUPER_UPDATE_EVENT']],
  ['GOOGLEDRIVE_FIND_FILE', ['googledrive', 'drive_search', 'GOOGLESUPER_FIND_FILE']],
  [
    'GOOGLEDOCS_GET_DOCUMENT_PLAINTEXT',
    ['googledocs', 'docs_read', 'GOOGLESUPER_GET_DOCUMENT_PLAINTEXT'],
  ],
  ['GOOGLEDOCS_CREATE_DOCUMENT', ['googledocs', 'docs_write', 'GOOGLESUPER_CREATE_DOCUMENT']],
  ['GOOGLESHEETS_VALUES_GET', ['googlesheets', 'sheets_read', 'GOOGLESUPER_VALUES_GET']],
  [
    'GOOGLESHEETS_GET_SPREADSHEET_INFO',
    ['googlesheets', 'sheets_read', 'GOOGLESUPER_GET_SPREADSHEET_INFO'],
  ],
  ['GOOGLESHEETS_VALUES_UPDATE', ['googlesheets', 'sheets_write', 'GOOGLESUPER_VALUES_UPDATE']],
  ['GOOGLESHEETS_BATCH_UPDATE', ['googlesheets', 'sheets_write', 'GOOGLESUPER_BATCH_UPDATE']],
]);

export const googleTool = (slug: string) => tools.get(slug);
