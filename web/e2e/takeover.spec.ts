import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { TAKEOVER_HOLD_PORTS } from '../playwright.config';
import { workspace } from './workspace';

const SCHEME = process.env.E2E_COLOR_SCHEME === 'light' ? 'light' : 'dark';
test.use({ colorScheme: SCHEME });
const SHOTS = join(import.meta.dirname, '..', '..', 'evidence', 'design-gate', 'takeover-20261125');

type State = {
  bots: { id: string; name: string }[];
  chats: { id: string; botId: string; parentId: string | null }[];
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
const settled = (page: Page) =>
  page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
async function shot(page: Page, info: TestInfo, name: string) {
  await mkdir(SHOTS, { recursive: true });
  await settled(page);
  const device = info.project.name.replace(/-dark$/, '');
  await page.screenshot({ path: join(SHOTS, `${device}-${SCHEME}-${name}.png`), fullPage: false });
}
async function accessible(page: Page, selector: string) {
  await settled(page);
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
function posts(page: Page, path: RegExp): unknown[] {
  const bodies: unknown[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && path.test(new URL(request.url()).pathname))
      bodies.push(request.postDataJSON());
  });
  return bodies;
}

test(
  'take over ButlerBot’s computer in place: it waits and cannot act while you have control, you work on the same screen, and handing back gives it the computer again',
  { tag: '@phone' },
  async ({ page }, info) => {
    test.setTimeout(60_000);
    const BASE = `http://127.0.0.1:${TAKEOVER_HOLD_PORTS[info.project.name]}`;
    const problems = watch(page);
    const taken = posts(page, /^\/api\/v1\/chats\/[^/]+\/bot-computer\/takeover$/);
    const handed = posts(page, /^\/api\/v1\/chats\/[^/]+\/bot-computer\/handback$/);
    const released = posts(page, /^\/api\/v1\/chats\/[^/]+\/bot-computer\/release$/);
    const acquired = posts(page, /^\/api\/v1\/chats\/[^/]+\/bot-computer\/acquire$/);
    const actions = posts(page, /^\/api\/v1\/chats\/[^/]+\/bot-computer\/actions$/);
    const state = await workspace<State>(page, '', BASE);
    const bot = state.bots.find((row) => row.name === 'ButlerBot')!;
    const chat = state.chats.find((row) => row.botId === bot.id && !row.parentId)!;
    const panel = page
      .locator('[data-bot-panel]')
      .filter({ has: page.getByRole('heading', { name: 'ButlerBot', exact: true }) });
    const messages = page.getByRole('region', { name: 'Messages' });
    const ask = async () => {
      const field = page.getByLabel(/^Message ButlerBot/);
      await field.fill('Open the council tax page');
      await field.press('Enter');
    };

    await page.goto(`${BASE}/b/${bot.id}/c/${chat.id}?panel=computer`);
    await expect(panel.getByText('ButlerBot is working · live')).toBeVisible();
    const screen = panel.frameLocator('iframe[title="ButlerBot’s cloud computer"]');
    await expect(screen.locator('img')).toBeVisible();
    expect(await screen.locator('body').evaluate(() => window.origin)).toBe('null');
    await accessible(page, '[data-bot-panel]');
    await shot(page, info, 'watching');

    await panel.getByRole('button', { name: 'Take control' }).click();
    const dialog = page.getByRole('alertdialog');
    await expect(
      dialog.getByText(
        'ButlerBot waits where it is. Botroom stops anything it left running in the computer and reloads the open page. Then the screen is yours until you hand it back.',
      ),
    ).toBeVisible();
    await accessible(page, '[role="alertdialog"]');
    await shot(page, info, 'confirm');
    await dialog.getByRole('button', { name: 'Take control' }).click();

    await expect(panel.getByText('You have control', { exact: true })).toBeVisible();
    await expect(screen.locator('img')).toBeVisible();
    expect(await screen.locator('body').evaluate(() => window.origin)).toBe('null');
    await expect(panel.getByText(/ButlerBot is waiting while you have control/)).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Hand back' })).toBeVisible();
    expect(taken).toEqual([{ jobId: expect.any(String) }]);
    expect([released, acquired]).toEqual([[], []]);
    await accessible(page, '[data-bot-panel]');
    await shot(page, info, 'you-have-control');

    await panel.getByRole('button', { name: 'Shell' }).click();
    const sheet = page.getByRole('dialog', { name: 'Run a command' });
    await sheet.getByLabel('Command').fill('ls');
    await sheet.getByRole('button', { name: 'Run' }).click();
    await expect(sheet.getByText('fixture shell: ls')).toBeVisible();
    await sheet.getByRole('button', { name: 'Done' }).click();
    expect(
      actions.filter((body) => (body as { action: { type: string } }).action.type === 'shell'),
    ).toHaveLength(1);

    await page.goto(`${BASE}/b/${bot.id}/c/${chat.id}`);
    await ask();
    await expect(
      messages.getByText('I can’t use my computer right now, so I didn’t open it.'),
    ).toBeVisible({ timeout: 20_000 });
    await expect(messages.getByText('I opened the council tax page.')).toHaveCount(0);

    await page.goto(`${BASE}/b/${bot.id}/c/${chat.id}?panel=computer`);
    await panel.getByRole('button', { name: 'Hand back' }).click();
    await expect(panel.getByText('ButlerBot is working · live')).toBeVisible();
    expect(handed).toEqual([{ jobId: (taken[0] as { jobId: string }).jobId }]);
    await shot(page, info, 'handed-back');

    await page.goto(`${BASE}/b/${bot.id}/c/${chat.id}`);
    await ask();
    await expect(messages.getByText('I opened the council tax page.')).toBeVisible({
      timeout: 20_000,
    });

    await page.goto(`${BASE}/b/${bot.id}/c/${chat.id}?panel=computer`);
    await expect(panel.getByText('Needs you at the keyboard')).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Take control' })).toBeVisible();
    await accessible(page, '[data-bot-panel]');
    await shot(page, info, 'needs-you');

    await page.goto(`${BASE}/b/${bot.id}/c/${chat.id}`);
    const bar = page.locator('[data-bot-computer-bar="needs-you"]');
    await expect(bar).toBeVisible();
    await expect(bar.getByText('This site asks you to sign in.')).toBeVisible();
    await accessible(page, '[data-bot-computer-bar]');
    await page.emulateMedia({ colorScheme: 'light' });
    await accessible(page, '[data-bot-computer-bar]');
    await shot(page, info, 'needs-you-bar-light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await bar.getByRole('button', { name: 'Take control' }).click();

    const stage = page.locator('[data-computer-stage]');
    await expect(stage).toBeVisible();
    await expect(stage.getByText('You have control')).toBeVisible();
    const stageFrame = stage.locator('iframe[title="ButlerBot’s cloud computer"]');
    await expect(stageFrame).toBeVisible();
    const box = await stageFrame.boundingBox();
    expect(box).not.toBeNull();
    if (!info.project.name.startsWith('phone')) {
      expect(box!.width).toBeGreaterThanOrEqual(600);
    }
    await stage.getByRole('button', { name: 'Activity' }).click();
    await expect(stage.getByRole('list', { name: 'Recent actions' })).toBeVisible();
    await accessible(page, '[data-computer-stage]');
    await shot(page, info, 'stage-control');
    await page.emulateMedia({ colorScheme: 'light' });
    await accessible(page, '[data-computer-stage]');
    await shot(page, info, 'stage-control-light');
    await page.emulateMedia({ colorScheme: 'dark' });

    await stage
      .getByLabel('Optional note for ButlerBot when handing back')
      .fill('Signed in cleanly');
    await stage.getByRole('button', { name: 'Hand back' }).click();
    await expect(stage).toHaveCount(0);
    expect(handed.at(-1)).toEqual({
      jobId: (taken[0] as { jobId: string }).jobId,
      note: 'Signed in cleanly',
    });
    await expect
      .poll(
        async () => {
          await messages.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
          });
          return (await messages.textContent()) ?? '';
        },
        { timeout: 20_000 },
      )
      .toContain('Signed in cleanly');
    expect(problems).toEqual([]);
  },
);
