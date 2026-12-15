import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractThinkingHeading,
  formatRunningTools,
  formatToolStatus,
  sanitizeStatusText,
} from '../../server/bots/status-label.ts';

test('formatToolStatus formats allowlisted safe targets and fails closed on secrets and bad inputs', () => {
  const redact = (value: string) =>
    value
      .replaceAll('top_secret_vault', '[redacted]')
      .replaceAll('www.secret.internal.example', '[redacted]')
      .replaceAll('secret.internal.example', '[redacted]')
      .replaceAll('secret_skill', '[redacted]');

  assert.equal(
    formatToolStatus('web_read', { url: 'https://www.docs.stripe.com/api/tokens?key=123' }, redact),
    'Reading docs.stripe.com',
  );
  assert.equal(
    formatToolStatus('web_read', { url: 'https://www.secret.internal.example/docs' }, redact),
    'Reading a webpage',
  );
  assert.equal(
    formatToolStatus('web_read', { url: 'https://user:pass@example.com/private' }, redact),
    'Reading a webpage',
  );
  assert.equal(
    formatToolStatus('web_search', { query: 'best espresso grinders 2026' }, redact),
    'Searching for “best espresso grinders 2026”',
  );
  assert.equal(
    formatToolStatus('web_search', { query: 'ghp_1234567890abcdefghij123456' }, redact),
    'Searching the web',
  );
  assert.equal(
    formatToolStatus('web_search', { query: 'check top_secret_vault now' }, redact),
    'Searching the web',
  );
  assert.equal(
    formatToolStatus('public_research', { brief: 'Compare UK train passes' }, redact),
    'Researching “Compare UK train passes”',
  );
  assert.equal(
    formatToolStatus(
      'cloud_action',
      { action: { type: 'browse', op: 'open', url: 'https://bbc.co.uk/news' } },
      redact,
    ),
    'Browsing bbc.co.uk',
  );
  assert.equal(
    formatToolStatus(
      'cloud_action',
      { action: { type: 'browse', op: 'read', url: 'https://bbc.co.uk/news' } },
      redact,
    ),
    'Reading bbc.co.uk',
  );
  assert.equal(
    formatToolStatus('cloud_action', { action: { type: 'browse', op: 'fill' } }, redact),
    'Working in its browser',
  );
  assert.equal(
    formatToolStatus(
      'cloud_action',
      { action: { type: 'browse', op: 'secret_fill', credential: 'bank' } },
      redact,
    ),
    'Signing in on its computer',
  );
  assert.equal(
    formatToolStatus('cloud_action', { action: { type: 'shell', command: 'echo $SECRET' } }),
    'Running a command on its computer',
  );
  assert.equal(
    formatToolStatus('workspace_file', { action: 'read', path: '/Users/alex/notes/budget.xlsx' }),
    'Reading budget.xlsx',
  );
  assert.equal(
    formatToolStatus('workspace_file', { action: 'read', path: '/app/.env.production' }),
    'Working with authorized files',
  );
  assert.equal(
    formatToolStatus('skill_load', { id: 'user:trip-planner' }, redact),
    'Loading trip-planner skill',
  );
  assert.equal(
    formatToolStatus('skill_load', { id: 'user:secret_skill' }, redact),
    'Loading a skill',
  );
  assert.equal(
    formatToolStatus('skill_file', { skill: 'user:trip-planner', path: 'guide.md' }, redact),
    'Reading trip-planner guide',
  );
  assert.equal(formatToolStatus('message_bot', { bot: 'Researcher' }), 'Talking to a teammate');
  assert.equal(
    formatToolStatus('cloud_action', { action: { type: Object.create(null) } }),
    'Using a cloud computer',
  );
});

test('formatRunningTools coalesces parallel calls and ignores prototype keys', () => {
  assert.deepEqual(
    formatRunningTools([
      { tool: 'web_read', label: 'Reading a.example.com' },
      { tool: 'web_read', label: 'Reading b.example.com' },
      { tool: 'web_read', label: 'Reading c.example.com' },
    ]),
    { tool: 'web_read', label: 'Reading 3 webpages' },
  );
  assert.deepEqual(
    formatRunningTools([
      { tool: 'web_search', label: 'Searching for “flights”' },
      { tool: 'web_read', label: 'Reading ba.com' },
    ]),
    { tool: 'web_read', label: 'Reading ba.com · +1 more' },
  );
  assert.deepEqual(formatRunningTools([{ tool: 'constructor' }, { tool: 'constructor' }]), {
    tool: 'constructor',
    label: 'Running tools (2)',
  });
});

test('extractThinkingHeading accepts only standalone bold headings and rejects inline prose or secrets', () => {
  const redact = (value: string) => value.replaceAll('my_vault_pin', '[redacted]');
  const blocks = [
    {
      type: 'thinking',
      thinking:
        '**Checking calendar slots**\nInline emphasis on **Invoice 402** must never become a heading.\n\n<!-- -->\n\n**Comparing flight options**\nMore reasoning details.',
    },
  ];
  assert.equal(extractThinkingHeading(blocks, redact), 'Comparing flight options');

  const inlineOnly = [
    {
      type: 'thinking',
      thinking: 'Inspecting **Invoice 402** for John right now.',
    },
  ];
  assert.equal(extractThinkingHeading(inlineOnly, redact), null);

  const fencedOnly = [
    {
      type: 'thinking',
      thinking: '```md\n**Not a real heading**\n```\nPlain prose.',
    },
  ];
  assert.equal(extractThinkingHeading(fencedOnly, redact), null);

  const secretBlocks = [
    {
      type: 'thinking',
      thinking: '**Using my_vault_pin to log in**\nDetails.',
    },
  ];
  assert.equal(extractThinkingHeading(secretBlocks, redact), null);
  assert.equal(sanitizeStatusText('https://user:hunter2@example.com/app', 64, redact), null);
  assert.equal(sanitizeStatusText('https://token-only@example.com/app', 64, redact), null);
});
