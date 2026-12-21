import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { AppConnections } from '../../server/connectors/managed/app-connections.ts';
import {
  APPS,
  READ_TOOLS,
  WRITE_TOOLS,
  readTool,
  writeTool,
} from '../../server/connectors/managed/catalog.ts';
import { googleTool } from '../../server/connectors/managed/google-account.ts';
import { KeyedLock } from '../../server/store/keyed-lock.ts';
import { FixtureComposio } from '../support/app-connections-fixture.ts';

const KEY = 'synthetic-expanded-connectors-key';

test('expanded managed connector catalog exposes all 10 connectable apps and verified tool slugs', () => {
  const ids = new Set(APPS.map((entry) => entry.id));
  for (const id of [
    'googlesuper',
    'github',
    'notion',
    'slack',
    'linear',
    'todoist',
    'outlook',
    'one_drive',
    'jira',
    'confluence',
  ])
    assert.ok(ids.has(id as (typeof APPS)[number]['id']), `missing app ${id}`);

  assert.ok(READ_TOOLS.length >= 34);
  assert.ok(WRITE_TOOLS.length >= 21);

  for (const name of [
    'google_calendar_list',
    'google_sheets_metadata',
    'github_list_pull_requests',
    'github_list_repos',
    'github_search_code',
    'github_pr_files',
    'github_file_content',
    'github_workflow_runs',
    'github_workflow_run',
    'github_workflow_jobs',
    'github_check_runs',
    'github_commit',
    'github_commit_status',
    'notion_search',
    'notion_read_page',
    'slack_list_channels',
    'slack_search_messages',
    'linear_search_issues',
    'todoist_list_tasks',
    'outlook_list_messages',
    'onedrive_search',
    'jira_search_issues',
    'confluence_search',
  ])
    assert.ok(readTool(name), `missing read tool ${name}`);

  for (const name of [
    'gmail_create_draft',
    'google_calendar_update_event',
    'google_calendar_delete_event',
    'google_sheets_append',
    'github_issue_comment',
    'notion_create_page',
    'slack_send_message',
    'linear_create_issue',
    'todoist_create_task',
    'todoist_complete_task',
    'outlook_send_email',
    'jira_create_issue',
    'confluence_create_page',
  ])
    assert.ok(writeTool(name), `missing write tool ${name}`);

  for (const slug of [
    'GMAIL_CREATE_EMAIL_DRAFT',
    'GOOGLECALENDAR_LIST_CALENDARS',
    'GOOGLECALENDAR_UPDATE_EVENT',
    'GOOGLECALENDAR_DELETE_EVENT',
    'GOOGLESHEETS_GET_SPREADSHEET_INFO',
    'GOOGLESHEETS_BATCH_UPDATE',
  ])
    assert.ok(
      googleTool(slug)?.[2].startsWith('GOOGLESUPER_'),
      `missing googlesuper map for ${slug}`,
    );
});

test('new managed OAuth apps connect, fall back cleanly when identity is optional, and execute reads', async (t) => {
  const db = new DatabaseSync(':memory:');
  const broker = new FixtureComposio();
  const locks = new KeyedLock();
  t.after(() => db.close());

  broker.beforeExecute = (_remote, slug) => {
    if (slug === 'NOTION_GET_ABOUT_ME') throw new Error('upstream omitted profile');
  };

  const apps = new AppConnections({
    db,
    key: KEY,
    broker,
    assertPrivate: () => {},
    lock: (key, work) => locks.run(key, work),
  });

  const initial = apps.view('owner');
  assert.ok(initial.apps.some((entry) => entry.id === 'notion'));
  assert.ok(initial.apps.some((entry) => entry.id === 'todoist'));
  assert.ok(initial.apps.some((entry) => entry.id === 'slack'));
  assert.ok(initial.apps.some((entry) => entry.id === 'linear'));

  await apps.change('owner', { action: 'connect', app: 'notion' });
  await apps.change('owner', { action: 'check' });
  const notionConnections = apps
    .view('owner')
    .apps.find((entry) => entry.id === 'notion')!.connections;
  assert.equal(notionConnections.length, 1);
  assert.equal(notionConnections[0]!.state, 'ready');
  assert.equal(notionConnections[0]!.label, 'Account 1');

  const found = (await apps.read(
    'owner',
    'notion_search',
    { query: 'Roadmap' },
    { botIds: ['b1'], chatId: 'c1' },
  )) as { status: string; app?: string };
  assert.equal(found.status, 'ok');
  assert.equal(found.app, 'Notion');

  await apps.change('owner', { action: 'connect', app: 'todoist' });
  await apps.change('owner', { action: 'check' });
  const tasks = (await apps.read(
    'owner',
    'todoist_list_tasks',
    {},
    { botIds: ['b1'], chatId: 'c1' },
  )) as { status: string; app?: string };
  assert.equal(tasks.status, 'ok');
  assert.equal(tasks.app, 'Todoist');
});
