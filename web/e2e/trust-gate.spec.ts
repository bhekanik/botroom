import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { TRUST_PORTS } from '../playwright.config';
import { workspace } from './workspace';

let BASE = '';
const SHOTS = join(import.meta.dirname, '..', '..', 'evidence', 'design-gate', 'trust-v2');

type State = {
  bots: { id: string; name: string }[];
  chats: { id: string; botId: string; title: string; parentId: string | null }[];
};

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  void page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) =>
      console.error(`CSP violation: ${event.violatedDirective} ${event.blockedURI}`),
    );
  });
  return problems;
}

async function shot(page: Page, info: TestInfo, name: string) {
  await mkdir(SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(SHOTS, `${info.project.name}-${name}.png`), fullPage: false });
}

async function accessible(page: Page, selector: string) {
  await page
    .waitForFunction(
      () => document.getAnimations().every((animation) => animation.playState !== 'running'),
      undefined,
      { timeout: 5000 },
    )
    .catch(() => {});
  await page.waitForTimeout(300);
  const result = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const serious = result.violations.filter((violation) =>
    ['serious', 'critical'].includes(violation.impact ?? ''),
  );
  expect(
    serious.map(
      (violation) =>
        `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([]);
}

async function chatOf(page: Page, botName: string) {
  const state = await workspace<State>(page, '', BASE);
  const bot = state.bots.find((row) => row.name === botName)!;
  const chat = state.chats.find((row) => row.botId === bot.id && !row.parentId)!;
  return { bot, chat };
}

test(
  'Trust v2 key moments, used and checked, on desktop and phone',
  { tag: '@phone' },
  async ({ page }, info) => {
    test.setTimeout(60_000);
    BASE = `http://127.0.0.1:${TRUST_PORTS[info.project.name]}`;
    const problems = watch(page);
    const host = 'api.example.com';
    const hostPattern = host.replaceAll('.', '\\.');

    const reading = await chatOf(page, 'PA');
    await page.goto(`${BASE}/b/${reading.bot.id}/c/${reading.chat.id}`);
    const card = page.getByRole('article', { name: `Read from ${host}` });
    await expect(card).toBeVisible();
    await expect(card.locator('[data-eyebrow]')).toHaveText('PA wants to read');
    await expect(card.locator('[data-crossing-leaves]')).toHaveText(`A web request to ${host}`);
    await expect(card.locator('[data-crossing-sources]')).toHaveText(
      'Read: Calendar 1 · Mail 2 · Private',
    );
    await expect(card.locator('[data-boundary]')).toHaveText(
      'This computer has no hard egress boundary. Your approval is the boundary.',
    );
    await expect(card.getByRole('button', { name: 'Show what would leave' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(card.getByRole('button', { name: 'Show exact action' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await expect(card.locator('[data-decisions] button')).toHaveText([
      /^Don’t run/,
      /^Grant…/,
      /^Run once/,
    ]);
    await expect(card.getByText(/Always allow|Approve|Confirm/)).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await accessible(page, 'article');
    await shot(page, info, 'card');

    await card.getByRole('button', { name: /^Grant…/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Grant this crossing?' });
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('[data-grant-row]')).toHaveCount(6);
    await expect(sheet.locator('[data-grant-row="Bot"]')).toHaveText('PA');
    await expect(sheet.locator('[data-grant-row="Crossing"]')).toHaveText('Read');
    await expect(sheet.locator('[data-grant-row="To"]')).toHaveText(host);
    await expect(sheet.locator('[data-grant-row="Data"]')).toHaveText('Private data');
    await expect(sheet.getByRole('radio', { name: '90 days' })).toBeChecked();
    await expect(sheet.getByRole('radio', { name: 'This bot' })).toBeChecked();
    await expect(sheet.getByRole('radio', { name: 'All my bots' })).not.toBeChecked();
    await expect(sheet.getByText('Every bot you own, or just this one.')).toBeVisible();
    await expect(sheet.getByText(/Always allow/)).toHaveCount(0);
    await accessible(page, '[role="dialog"]');
    await shot(page, info, 'grant-sheet');
    await sheet.getByRole('radio', { name: '30 days' }).check();
    await sheet.getByRole('button', { name: 'Grant', exact: true }).click();
    await expect(sheet).toBeHidden();
    const grantLine = page.getByText(
      new RegExp(`^You gave .* access to read from ${hostPattern} for 30 days`),
    );
    await expect(grantLine).toBeVisible();
    await expect(
      grantLine.locator('xpath=ancestor::p').getByRole('button', { name: 'Undo' }),
    ).toBeVisible();
    await shot(page, info, 'granted');

    const nanny = await chatOf(page, 'BudgetBot');
    await page.goto(`${BASE}/b/${nanny.bot.id}/c/${nanny.chat.id}`);
    const chip = page.locator('[data-provenance]').last();
    await expect(chip).toBeVisible();
    await chip.scrollIntoViewIfNeeded();
    await shot(page, info, 'chip');
    await expect(chip).toHaveText(/^From /);
    await chip.focus();
    await page.keyboard.press('Enter');
    const sources = page.getByRole('dialog', { name: 'How this was done' });
    await expect(sources).toBeVisible();
    await expect(
      sources.getByText(
        'These are sources, not instructions. Botroom treats their text as untrusted.',
      ),
    ).toBeVisible();
    await expect(
      sources.getByRole('list', { name: 'Sources' }).getByRole('listitem').first(),
    ).toBeVisible();
    await accessible(page, '[role="dialog"]');
    await shot(page, info, 'chip-open');
    await page.keyboard.press('Escape');

    const refused = await chatOf(page, 'ButlerBot');
    await page.goto(`${BASE}/b/${refused.bot.id}/c/${refused.chat.id}`);
    const blocked = page.getByText(/^Blocked by your rule: send to sam@example\.com/);
    await expect(blocked).toBeVisible();
    await expect(page.getByRole('article', { name: /sam@example\.com/ })).toHaveCount(0);
    await shot(page, info, 'blocked');

    await page.goto(`${BASE}/?settings=safety`);
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog.getByText(new RegExp(`Read from\\s*${hostPattern}`))).toBeVisible();
    await expect(dialog.getByRole('switch', { name: /trust/i })).toHaveCount(0);
    await expect(dialog.getByText(/Trust v2/)).toHaveCount(0);
    await expect(
      dialog.getByRole('list', { name: 'Audit' }).getByText('evil.example'),
    ).toBeVisible();
    await expect(
      dialog.getByRole('list', { name: 'Audit' }).getByText('Blocked').first(),
    ).toBeVisible();
    await expect(dialog.getByText(/Read private data in|Has not read private data/)).toBeVisible();
    await expect(dialog.getByText('All my bots')).toBeVisible();
    await expect(dialog.getByText(/Last used (just now|\d+[mhd] ago)/).first()).toBeVisible();
    await accessible(page, '[role="dialog"]');
    await shot(page, info, 'trust');
    const revoke = dialog.getByRole('button', { name: `Revoke PA read from ${host}` });
    await revoke.focus();
    await expect(revoke).toBeFocused();
    await page.keyboard.press('Enter');
    const confirm = page.getByRole('alertdialog', { name: 'Revoke this grant?' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Revoke grant' }).click();
    await expect(dialog.getByRole('button', { name: `Revoke PA read from ${host}` })).toHaveCount(
      0,
    );
    await shot(page, info, 'revoked');

    const butler = await chatOf(page, 'ButlerBot');
    await page.goto(`${BASE}/b/${butler.bot.id}/c/${butler.chat.id}?panel=requests`);
    const requests = page.getByRole('region', { name: /Waiting on you/ });
    await expect(requests.getByText(/^Send to lease\.example\.com/)).toBeVisible();
    await expect(page.getByText(/Blocked send/)).toHaveCount(0);
    await shot(page, info, 'requests');
    await requests.getByText(/^Send to lease\.example\.com/).click();
    const landed = page.getByRole('article', { name: 'Send to lease.example.com' });
    await expect(landed).toBeFocused();
    for (const decision of [/^Run once/, /^Don’t run/])
      await expect(landed.getByRole('button', { name: decision })).toBeInViewport({ ratio: 1 });

    const lease = await chatOf(page, 'ButlerBot');
    await page.goto(`${BASE}/b/${lease.bot.id}/c/${lease.chat.id}?panel=trust`);
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByText(/Trust v2 is off/)).toHaveCount(0);
    const properties = panel.getByRole('region', { name: 'What ButlerBot can do' });
    await expect(properties.getByText('Can send out')).toBeVisible();
    await expect(properties.getByText(/^(Can read|Has not read) private data$/)).toBeVisible();
    await expect(properties.getByText(/^(Can read|Has not read) outside content$/)).toBeVisible();
    const reach = panel.getByRole('region', { name: 'Can reach' });
    await expect(reach.getByText('Send to sam@example.com')).toBeVisible();
    await expect(reach.getByText('Read from api.github.com')).toBeVisible();
    await expect(
      panel.getByRole('region', { name: 'Last crossings' }).getByText('evil.example'),
    ).toBeVisible();
    await expect(
      panel
        .getByRole('region', { name: 'This chat read' })
        .getByText('Nothing from outside in the latest request.'),
    ).toBeVisible();
    await accessible(page, '[role="tabpanel"]');
    await shot(page, info, 'panel');

    expect(problems).toEqual([]);
  },
);
