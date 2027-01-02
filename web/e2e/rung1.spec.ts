import type { Page } from '@playwright/test';
import { RUNG1_CONTROL_PORTS, RUNG1_PORTS } from '../playwright.config';
import { expect, test } from './fresh-bot';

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

test(
  'open the app, see faces, give a bot a job, watch it work, approve, see the reply',
  { tag: '@phone' },
  async ({ page, freshBot, request }, info) => {
    test.setTimeout(45_000);
    const base = `http://127.0.0.1:${RUNG1_PORTS[info.project.name]}`;
    const control = `http://127.0.0.1:${RUNG1_CONTROL_PORTS[info.project.name]}`;
    const release = async (hold: 'think' | 'teammate') =>
      expect((await request.post(`${control}/hold/release/${hold}`)).status()).toBe(204);
    const problems = watch(page);
    await page.goto(`${base}/`);

    const rows = page.locator('[data-bot-row]');
    await expect(rows).toHaveCount(8);
    await expect(page.locator('[data-bot-row] svg[data-state]')).toHaveCount(8);
    const butler = rows.filter({ hasText: 'ButlerBot' });
    await expect(butler.locator('[data-kind="approval"]')).toBeVisible();
    await expect(butler).toHaveAccessibleName(
      /^(?!.*Needs your approval.*Needs your approval).*Needs your approval/,
    );

    const bot = await freshBot(base, { prefix: 'Release' });
    await page.reload();
    await rows.filter({ hasText: bot.name }).click();
    await page.waitForURL(/\/b\/[^/]+\/c\//);

    const field = page.getByLabel(`Message ${bot.name}`);
    await field.fill('Please write the release notes file for 1.4');
    await field.press('Enter');

    const status = page.locator('#work-status [role="status"]');
    const face = page.locator('header svg[data-state]').first();
    await expect(
      page.locator('#main').getByText('Please write the release notes file for 1.4').first(),
    ).toBeVisible();
    await expect(status).toHaveText(/^(Sending your request|Thinking)$/);
    await expect(face).toHaveAttribute('data-state', 'thinking');
    const preview = rows.filter({ hasText: bot.name }).locator('.roster-preview');
    if (info.project.name === 'desktop-dark')
      await expect(preview).toHaveText('Please write the release notes file for 1.4');
    await release('think');
    await expect(status).toHaveText('Talking to a teammate');
    await expect(face).toHaveAttribute('data-state', 'working');
    await field.blur();
    await release('teammate');

    const card = page.getByRole('article', { name: 'Write the release notes file' });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(status).toHaveText('Needs your approval');
    const exchange = page.getByRole('button', { name: '2 messages with Researcher' });
    await expect(exchange).toHaveAttribute('aria-expanded', 'false');
    await expect(exchange.locator('svg[data-state]')).toHaveCount(1);
    await exchange.focus();
    await exchange.press('Enter');
    await expect(exchange).toHaveAttribute('aria-expanded', 'true');
    const talk = page.locator('[data-bot-talk]');
    await expect(talk.getByText('Delegated: list the user-facing changes in 1.4.')).toBeVisible();
    await expect(
      talk.getByText('Three user-facing changes in 1.4:', { exact: false }),
    ).toBeVisible();
    await expect(talk.getByRole('button', { name: 'Open teammate chat' })).toBeVisible();
    await exchange.press('Enter');
    await expect(exchange).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator('#work-status .status-band')).toHaveCount(0);
    await card.getByRole('button', { name: 'Run once' }).click();

    await expect(card).toHaveCount(0);
    await expect(page.getByText(/You allowed/)).toHaveCount(0);
    await expect(
      page
        .locator('#transcript')
        .getByText('Done. The release notes file is written and saved in the release workspace.'),
    ).toBeVisible();
    if (info.project.name === 'desktop-dark')
      await expect(preview).toHaveText(
        'Done. The release notes file is written and saved in the release workspace.',
      );
    expect(problems).toEqual([]);
  },
);
