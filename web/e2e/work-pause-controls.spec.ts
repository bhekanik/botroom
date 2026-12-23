import { expect, test } from '@playwright/test';

test('Work pause controls keep honest states and inline recovery @visual', async ({
  page,
}, info) => {
  let status = 'open';
  let revision = 7;
  let refuse = false;
  const commands: { action: string; body: unknown }[] = [];
  const work = () => ({
    id: 'visual-work',
    title: 'Compare train fares',
    kind: 'goal',
    status,
    revision,
    canControl: true,
    doneWhen: 'Save the comparison for the weekend trip',
    nextAction: 'Check the remaining fares',
    authority: 'read',
    updated: Date.now(),
    evidence: 'First comparison saved',
    goal: {
      state: 'working',
      lines: [],
      endsAt: Date.now() + 86400000,
      spentMicros: 1000000,
      spendLimitMicros: 5000000,
    },
    watch: { url: 'https://example.test/fares', everyMinutes: 5, failures: 0 },
  });
  await page.route('**/api/v1/workspace*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.data.work = [work()];
    await route.fulfill({ response, json: body });
  });
  await page.route('**/api/v1/work-items/visual-work/*', async (route) => {
    const action = new URL(route.request().url()).pathname.split('/').at(-1)!;
    commands.push({ action, body: route.request().postDataJSON() });
    if (refuse) {
      await route.fulfill({
        status: 403,
        json: {
          error: {
            code: 'operation_denied',
            outcome: 'not_accepted',
            message: 'Access expired. Ask for a new approval in the conversation.',
          },
        },
      });
      return;
    }
    status = action === 'pause' ? 'pausing' : 'open';
    revision++;
    await route.fulfill({ json: { data: { item: work() } } });
  });
  await page.goto('/');
  await page
    .locator('[data-bot-row]')
    .filter({ has: page.getByText('PA', { exact: true }) })
    .click();
  await page.waitForURL(/\/b\/[^/]+\/c\//);
  const url = new URL(page.url());
  url.searchParams.set('panel', 'work');
  await page.goto(url.toString());
  const pause = page.getByRole('button', { name: 'Pause Compare train fares' });
  await expect(pause).toBeVisible();
  await expect(page.getByText('Evidence: First comparison saved')).toBeHidden();
  await page.getByRole('button', { name: 'Details', exact: true }).click();
  await expect(page.getByText('Evidence: First comparison saved')).toBeVisible();
  await page.screenshot({ path: info.outputPath('work-open.png'), fullPage: true });
  await pause.focus();
  await pause.press('Enter');
  await expect(page.getByText('Pausing', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pausing… Compare train fares' })).toBeFocused();
  await expect(page.getByRole('button', { name: /^Resume Compare/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('work-pausing.png'), fullPage: true });
  status = 'paused';
  revision++;
  await page.reload();
  const resume = page.getByRole('button', { name: 'Resume Compare train fares' });
  await expect(resume).toBeVisible();
  await expect(page.getByText('Working on its own')).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('work-paused.png'), fullPage: true });
  refuse = true;
  await resume.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Access expired.' })).toBeVisible();
  await expect(page.getByText('Paused', { exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('work-refused.png'), fullPage: true });
  expect(commands.map((command) => command.action)).toEqual(['pause', 'resume']);
  expect(commands[0]!.body).toMatchObject({ operationId: expect.any(String), expectedRevision: 7 });
});
