import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { TAKEOVER_PORT } from '../playwright.config';
import { workspace } from './workspace';

const BASE = `http://127.0.0.1:${TAKEOVER_PORT}`;
const SHOTS = join(
  import.meta.dirname,
  '..',
  '..',
  'evidence',
  'design-gate',
  'desk-and-log-20261125',
);
const SIZES = [
  { name: '390x844', width: 390, height: 844 },
  { name: '1440x900', width: 1440, height: 900 },
] as const;
const SCHEMES = ['light', 'dark'] as const;

type State = {
  bots: { id: string; name: string }[];
  chats: { id: string; botId: string; parentId: string | null }[];
};

const settled = (page: Page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every(
        (animation) =>
          animation.playState !== 'running' ||
          animation.effect?.getComputedTiming().iterations === Infinity,
      ),
  );

async function shots(page: Page, name: string, focus: Locator) {
  await mkdir(SHOTS, { recursive: true });
  for (const size of SIZES)
    for (const scheme of SCHEMES) {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.emulateMedia({ colorScheme: scheme });
      await page.reload();
      await expect(focus).toBeVisible();
      await focus.scrollIntoViewIfNeeded();
      await page.waitForTimeout(300);
      await settled(page);
      await page.screenshot({ path: join(SHOTS, `${name}-${size.name}-${scheme}.png`) });
    }
}

async function accessible(page: Page, selector: string) {
  await settled(page);
  const result = await new AxeBuilder({ page })
    .include(selector)
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(
    result.violations
      .filter((violation) => ['serious', 'critical'].includes(violation.impact ?? ''))
      .map((violation) => violation.id),
  ).toEqual([]);
}

test('the Computer tab lists what BudgetBot did, newest first, and Safety lists the step that was denied', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  const state = await workspace<State>(page, '', BASE);
  const bot = state.bots.find((row) => row.name === 'BudgetBot')!;
  const chat = state.chats.find((row) => row.botId === bot.id && !row.parentId)!;
  const panel = page
    .locator('[data-bot-panel]')
    .filter({ has: page.getByRole('heading', { name: 'BudgetBot', exact: true }) });

  await page.goto(`${BASE}/b/${bot.id}/c/${chat.id}?panel=computer`);
  const list = panel.getByRole('list', { name: 'Recent actions' });
  const rows = list.getByRole('listitem');
  await expect(rows).toContainText([
    'Ran a command',
    'Clicked “Send reading”',
    'Filled “Electricity reading”',
    'Clicked “Submit a meter reading”',
    'Read the page',
    'Opened www.acme-energy.example',
  ]);
  await expect(rows).toHaveCount(6);
  for (const index of [2, 3, 4, 5]) {
    await expect(rows.nth(index)).not.toContainText('Failed');
    await expect(rows.nth(index)).not.toContainText('Denied');
  }
  await expect(rows.first()).toContainText('Denied');
  await expect(rows.nth(1)).toContainText('Failed');
  await expect(rows.nth(5)).toContainText('/account/readings');
  await accessible(page, '[data-bot-panel]');
  await shots(page, 'computer-tab', list);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}/?settings=safety`);
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const audit = dialog.getByRole('list', { name: 'Audit' });
  const crossed = audit
    .locator('[data-audit-row="computers"]')
    .filter({ hasText: 'Ran a command' });
  await expect(crossed).toHaveCount(1);
  await expect(crossed).toContainText('Denied');
  await expect(crossed).toContainText('BudgetBot');
  await expect(audit.getByText('Clicked “Send reading”')).toHaveCount(0);
  await accessible(page, '[role="dialog"]');
  await shots(page, 'safety-audit', crossed);
  expect(problems).toEqual([]);
});
