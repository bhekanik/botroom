import { GOOGLE_ACCOUNT } from './google-account.ts';
import type { AppBroker } from './composio.ts';
import { failure, type GoogleAccess } from './app-connection-state.ts';

export type ComposioTriggerConfigField = {
  key: string;
  label: string;
  placeholder: string;
  required?: boolean;
};

export type ComposioTriggerTemplate = {
  slug: string;
  app: string;
  label: string;
  description: string;
  toolkit: string;
  googleAccess?: GoogleAccess;
  configFields: readonly ComposioTriggerConfigField[];
};

export type AvailableComposioTrigger = {
  slug: string;
  app: string;
  label: string;
  description: string;
  connectionId: string;
  remoteAccountId: string;
  identity: string | null;
  accountLabel: string;
  configFields: readonly ComposioTriggerConfigField[];
};

export type ConnectionRowLike = {
  id: string;
  toolkit: string;
  remote: string;
  identity: string | null;
  label: string;
  state: string;
  googleAccess: readonly string[];
};

export const COMPOSIO_TRIGGER_CATALOG: readonly ComposioTriggerTemplate[] = Object.freeze([
  {
    slug: 'GOOGLESUPER_NEW_MESSAGE',
    app: 'gmail',
    label: 'New Gmail message',
    description: 'Wakes the bot when a new email arrives in your Gmail inbox.',
    toolkit: GOOGLE_ACCOUNT,
    googleAccess: 'gmail_read',
    configFields: [
      {
        key: 'query',
        label: 'Gmail search filter (optional)',
        placeholder: 'from:alerts@ or subject:invoice',
      },
      { key: 'labelIds', label: 'Label ID (optional)', placeholder: 'INBOX' },
    ],
  },
  {
    slug: 'GOOGLESUPER_GOOGLE_CALENDAR_EVENT_SYNC_TRIGGER',
    app: 'calendar',
    label: 'Google Calendar event changed',
    description: 'Wakes the bot when a calendar event is added, updated, or cancelled.',
    toolkit: GOOGLE_ACCOUNT,
    googleAccess: 'calendar_read',
    configFields: [{ key: 'calendarId', label: 'Calendar ID (optional)', placeholder: 'primary' }],
  },
  {
    slug: 'GITHUB_PULL_REQUEST_EVENT',
    app: 'github',
    label: 'GitHub pull request event',
    description: 'Wakes the bot when a pull request opens, updates, or merges.',
    toolkit: 'github',
    configFields: [
      { key: 'owner', label: 'Repository owner', placeholder: 'owner-or-org', required: true },
      { key: 'repo', label: 'Repository name', placeholder: 'repository-name', required: true },
    ],
  },
  {
    slug: 'GITHUB_ISSUE_ADDED_EVENT',
    app: 'github',
    label: 'GitHub issue opened',
    description: 'Wakes the bot when a new issue is created in a repository.',
    toolkit: 'github',
    configFields: [
      { key: 'owner', label: 'Repository owner', placeholder: 'owner-or-org', required: true },
      { key: 'repo', label: 'Repository name', placeholder: 'repository-name', required: true },
    ],
  },
  {
    slug: 'GITHUB_COMMIT_EVENT',
    app: 'github',
    label: 'GitHub commit pushed',
    description: 'Wakes the bot when commits are pushed to a repository.',
    toolkit: 'github',
    configFields: [
      { key: 'owner', label: 'Repository owner', placeholder: 'owner-or-org', required: true },
      { key: 'repo', label: 'Repository name', placeholder: 'repository-name', required: true },
    ],
  },
  {
    slug: 'LINEAR_ISSUE_CREATED_TRIGGER',
    app: 'linear',
    label: 'Linear issue created',
    description: 'Wakes the bot when a new Linear issue is created.',
    toolkit: 'linear',
    configFields: [],
  },
  {
    slug: 'SLACK_RECEIVE_MESSAGE',
    app: 'slack',
    label: 'Slack message received',
    description: 'Wakes the bot when a new Slack message arrives.',
    toolkit: 'slack',
    configFields: [],
  },
  {
    slug: 'NOTION_PAGE_CREATED',
    app: 'notion',
    label: 'Notion page created',
    description: 'Wakes the bot when a new page is created in Notion.',
    toolkit: 'notion',
    configFields: [
      {
        key: 'data_source_id',
        label: 'Data source ID (optional)',
        placeholder: 'Notion data source id',
      },
      {
        key: 'parent_page_id',
        label: 'Parent page ID (optional)',
        placeholder: 'Notion parent page id',
      },
    ],
  },
]);

export function findComposioTemplate(slug: string): ComposioTriggerTemplate | null {
  return COMPOSIO_TRIGGER_CATALOG.find((item) => item.slug === slug) ?? null;
}

function rowSupportsTemplate(row: ConnectionRowLike, template: ComposioTriggerTemplate): boolean {
  if (row.state !== 'ready') return false;
  if (template.toolkit === GOOGLE_ACCOUNT) {
    if (row.toolkit === GOOGLE_ACCOUNT) {
      return !template.googleAccess || row.googleAccess.includes(template.googleAccess);
    }
    return row.toolkit === template.app;
  }
  return row.toolkit === template.toolkit;
}

export function availableComposioTriggers(
  rows: readonly ConnectionRowLike[],
): AvailableComposioTrigger[] {
  const out: AvailableComposioTrigger[] = [];
  for (const template of COMPOSIO_TRIGGER_CATALOG) {
    for (const row of rows) {
      if (!rowSupportsTemplate(row, template)) continue;
      out.push({
        slug: template.slug,
        app: template.app,
        label: template.label,
        description: template.description,
        connectionId: row.id,
        remoteAccountId: row.remote,
        identity: row.identity,
        accountLabel: row.label,
        configFields: template.configFields,
      });
    }
  }
  return out;
}

export function resolveComposioTriggerConnection(
  rows: readonly ConnectionRowLike[],
  connectionId: string,
  slug: string,
): { row: ConnectionRowLike; template: ComposioTriggerTemplate | null } {
  const row = rows.find((item) => item.id === connectionId);
  if (!row) throw new Error('Connected account not found.');
  if (row.state !== 'ready')
    throw new Error('Reconnect this account in Settings before adding triggers.');
  const template = findComposioTemplate(slug);
  if (template && !rowSupportsTemplate(row, template)) {
    throw new Error('This connected account does not grant access to that trigger.');
  }
  return { row, template };
}

export async function upsertComposioTrigger(
  broker: AppBroker,
  rows: readonly ConnectionRowLike[],
  userId: string,
  connectionId: string,
  slug: string,
  config?: Record<string, unknown>,
) {
  if (!broker.upsertTrigger)
    throw failure('not_configured', 'App triggers are not supported by this connection broker.');
  const { row } = resolveComposioTriggerConnection(rows, connectionId, slug);
  const created = await broker.upsertTrigger({
    slug,
    connectedAccountId: row.remote,
    userId,
    triggerConfig: config,
  });
  return {
    triggerId: created.triggerId,
    status: created.status,
    remoteAccountId: row.remote,
    identity: row.identity,
    toolkit: row.toolkit,
  };
}
