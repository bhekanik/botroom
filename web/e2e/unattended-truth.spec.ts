import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { UNATTENDED_PORT } from '../playwright.config';
import { expectTabHighlight } from './tab-highlight';
import { workspace } from './workspace';

const BASE = `http://127.0.0.1:${UNATTENDED_PORT}`;
const EVIDENCE = join(
  process.env.E2E_EVIDENCE ?? join(import.meta.dirname, '../../evidence'),
  'design-gate/unattended-truth-20261125',
);
mkdirSync(EVIDENCE, { recursive: true });

const LOOKS = [
  { size: { width: 1440, height: 900 }, scheme: 'dark' },
  { size: { width: 390, height: 844 }, scheme: 'dark' },
] as const;

type Roster = { bots: { id: string; name: string }[]; chats: { id: string; botId: string }[] };

async function openLedger(page: Page) {
  const state = await workspace<Roster>(page, '', BASE);
  const bot = state.bots.find((candidate) => candidate.name === 'Ledger')!;
  const chat = state.chats.find((candidate) => candidate.botId === bot.id)!;
  await page.goto(`${BASE}/b/${bot.id}/c/${chat.id}`);
  await page.getByRole('button', { name: 'Ledger details' }).click();
}

for (const { size, scheme } of LOOKS) {
  test(`a failed wake, job, schedule and delivery each say why and what to do, ${size.width} ${scheme}`, async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(message.text());
    });
    page.on('pageerror', (error) => problems.push(error.message));
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: scheme });
    await openLedger(page);
    const shot = (name: string) =>
      page.screenshot({ path: join(EVIDENCE, `${size.width}-${scheme}-${name}.png`) });

    await page.getByRole('tab', { name: 'Work' }).click();
    const clear = 'rgba(0, 0, 0, 0)';
    await expectTabHighlight(page.getByRole('tablist', { name: 'Bot panel' }), 'Work');
    await expect(page.getByRole('tab', { name: 'Trust' })).toHaveCSS('background-color', clear);
    const work = page.getByRole('tabpanel', { name: 'Work' });
    const council = work
      .getByText('Chase the council receipt')
      .locator('xpath=ancestor::div[contains(@class,"px-3.5")][1]');
    await expect(council).toContainText('OpenAI usage limit reached');
    await expect(council).toContainText('The limit resets on its own');
    await expect(council.getByRole('button', { name: 'Set a backup model' })).toBeVisible();
    const permit = work
      .getByText('Renew the parking permit')
      .locator('xpath=ancestor::div[contains(@class,"px-3.5")][1]');
    await expect(permit).toContainText('The computer was offline');
    await expect(permit).toContainText('Turn it on and connect it, then try again.');
    await expect(
      work
        .getByText('Book the boiler service')
        .locator('xpath=ancestor::div[contains(@class,"px-3.5")][1]'),
    ).not.toContainText('usage limit');
    await shot('work-tab');

    const friday = work.locator('[data-schedule]').filter({ hasText: 'Send the Friday brief' });
    await expect(friday).toContainText('Stopped');
    await expect(friday).toContainText('Do not send the Friday brief while I am away');
    await expect(friday).not.toContainText('Next');
    const portal = work.locator('[data-schedule]').filter({ hasText: 'Check the council portal' });
    await expect(portal).toContainText('isn’t answering right now');
    await page.getByRole('region', { name: 'Schedules' }).scrollIntoViewIfNeeded();
    await shot('work-schedules');

    await council.getByRole('button', { name: 'Set a backup model' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await expect(settings.getByRole('heading', { name: 'Models', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.getByRole('tab', { name: 'Details' }).click();
    const details = page.getByRole('tabpanel', { name: 'Details' });
    await details.getByRole('button', { name: /Activity & logs/ }).click();
    const deliveries = page.getByRole('region', { name: 'Recent deliveries' });
    await expect(deliveries).toContainText('Delivered');
    await expect(deliveries).toContainText('Chase the council receipt');
    await shot('logs-deliveries');

    expect(problems).toEqual([]);
  });
}
