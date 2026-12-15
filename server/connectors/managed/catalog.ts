import {
  COMPOSIO_HOST,
  type App,
  type AppId,
  type Identity,
  type ReadTool,
  type WriteTool,
} from './catalog-shared.ts';
import { GOOGLE_READS, GOOGLE_WRITES } from './catalog-google.ts';
import { GITHUB_READS, GITHUB_WRITES } from './catalog-github.ts';
import { EXPANDED_APP_READS, EXPANDED_APP_WRITES } from './catalog-apps.ts';

export { COMPOSIO_HOST };
export type { App, AppId, ReadTool, WriteTool };

const google = (slug: string, args: Record<string, unknown> = {}): Identity => ({
  slug,
  args,
  keys: ['emailAddress', 'email'],
  kind: 'email',
});

export const APPS: readonly App[] = Object.freeze([
  { id: 'googlesuper', name: 'Google', identity: null },
  {
    id: 'github',
    name: 'GitHub',
    identity: {
      slug: 'GITHUB_GET_THE_AUTHENTICATED_USER',
      args: {},
      keys: ['login'],
      kind: 'login',
    },
  },
  {
    id: 'notion',
    name: 'Notion',
    identity: {
      slug: 'NOTION_GET_ABOUT_ME',
      args: {},
      keys: ['email', 'name'],
      kind: 'name',
      optional: true,
    },
  },
  { id: 'slack', name: 'Slack', identity: null },
  {
    id: 'linear',
    name: 'Linear',
    identity: {
      slug: 'LINEAR_GET_CURRENT_USER',
      args: {},
      keys: ['email', 'name'],
      kind: 'name',
      optional: true,
    },
  },
  { id: 'todoist', name: 'Todoist', identity: null },
  {
    id: 'outlook',
    name: 'Outlook',
    identity: {
      slug: 'OUTLOOK_GET_PROFILE',
      args: {},
      keys: ['mail', 'userPrincipalName', 'email'],
      kind: 'email',
      optional: true,
    },
  },
  { id: 'one_drive', name: 'OneDrive', identity: null },
  {
    id: 'jira',
    name: 'Jira',
    identity: {
      slug: 'JIRA_GET_CURRENT_USER',
      args: {},
      keys: ['emailAddress', 'displayName'],
      kind: 'name',
      optional: true,
    },
  },
  {
    id: 'confluence',
    name: 'Confluence',
    identity: {
      slug: 'CONFLUENCE_GET_CURRENT_USER',
      args: {},
      keys: ['email', 'displayName'],
      kind: 'name',
      optional: true,
    },
  },
  { id: 'gmail', name: 'Gmail', identity: google('GMAIL_GET_PROFILE', { user_id: 'me' }) },
  {
    id: 'googlecalendar',
    name: 'Google Calendar',
    identity: google('GOOGLECALENDAR_GET_CURRENT_USER'),
  },
  {
    id: 'googledrive',
    name: 'Google Drive',
    identity: google('GOOGLEDRIVE_GET_ABOUT', { fields: 'user' }),
  },
  { id: 'googlesheets', name: 'Google Sheets', identity: null },
  { id: 'googledocs', name: 'Google Docs', identity: null },
]);

export const app = (id: string): App | null => APPS.find((entry) => entry.id === id) ?? null;

export const READ_TOOLS: readonly ReadTool[] = Object.freeze([
  ...GOOGLE_READS,
  ...GITHUB_READS,
  ...EXPANDED_APP_READS,
]);
export const readTool = (name: string): ReadTool | null =>
  READ_TOOLS.find((entry) => entry.name === name) ?? null;

export const WRITE_TOOLS: readonly WriteTool[] = Object.freeze([
  ...GOOGLE_WRITES,
  ...GITHUB_WRITES,
  ...EXPANDED_APP_WRITES,
]);
export const writeTool = (name: string): WriteTool | null =>
  WRITE_TOOLS.find((entry) => entry.name === name) ?? null;

export const GMAIL = Object.freeze({
  search: {
    slug: 'GMAIL_FETCH_EMAILS',
    args: (query: string) => ({
      query,
      max_results: 25,
      verbose: false,
      include_payload: false,
      user_id: 'me',
    }),
  },
  read: {
    slug: 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
    args: (id: string) => ({ message_id: id, format: 'full', user_id: 'me' }),
  },
});

export const CONNECTION_READS: Readonly<
  Record<string, { words: string; source: { kind: string; name: string } }>
> = Object.freeze({
  gmail_search: {
    words: 'search your connected Gmail accounts',
    source: { kind: 'mail', name: 'Gmail' },
  },
  mail_read: {
    words: 'read a message in your connected Gmail',
    source: { kind: 'mail', name: 'Gmail' },
  },
  ...Object.fromEntries(
    READ_TOOLS.map((entry) => [entry.name, { words: entry.words, source: entry.source }]),
  ),
});
