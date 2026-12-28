import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
// @ts-expect-error The worker is plain ESM without types; the journey runs a real one.
import { fixtureWorker } from './fixture-worker';

function watch(page: Page, expected: RegExp[] = []): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (
      /Failed to load resource: the server responded with a status of 4\d\d/.test(text) &&
      expected.length
    )
      return;
    problems.push(`console: ${text}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  void page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) =>
      console.error(`CSP violation: ${event.violatedDirective} ${event.blockedURI}`),
    );
  });
  return problems;
}

async function openSettings(page: Page, section: string) {
  await page.getByRole('button', { name: /Account and more/ }).click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  if (section !== 'General') {
    await dialog
      .getByRole('navigation', { name: 'Settings sections' })
      .getByRole('button', { name: section })
      .click();
  }
  await expect(dialog.getByRole('heading', { level: 2, name: section })).toBeVisible();
  return dialog;
}

async function home(page: Page) {
  await page.goto('/');
  await page.locator('[data-bot-row]', { hasText: 'Researcher' }).click();
  await page.waitForURL(/\/b\/[^/]+\/c\//);
}

test('Settings keeps Undo reachable and F6 focuses it', async ({ page }) => {
  await home(page);
  const dialog = await openSettings(page, 'Models');
  const picker = dialog.getByRole('combobox', { name: 'New bots model', exact: true });
  const original = await picker.innerText();
  const other = original.includes('GPT-5.5') ? /Built-in default/ : /^GPT-5\.5\b(?! mini)/;
  await picker.click();
  await expect(page.getByRole('option', { name: /GPT-5\.5 mini/ })).toHaveAttribute(
    'aria-disabled',
    'true',
  );
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname === '/api/v1/model-settings/new_bot',
  );
  await page.getByRole('option', { name: other }).first().click();
  expect((await saved).status()).toBe(200);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await expect(undo).toBeVisible();
  await expect(picker).toBeFocused();
  await page.keyboard.press('F6');
  await expect(undo).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(picker).toHaveText(original);
  await expect(dialog).toBeVisible();
});

test('A setting that saves from a dropdown keeps the keyboard focus on it', async ({ page }) => {
  await home(page);
  await page.goto(new URL('/?settings=phone', page.url()).href);
  const provider = page.getByRole('combobox', { name: 'Active calling provider' });
  await expect(provider).toHaveText('AgentPhone');
  await page.route('**/api/v1/**', async (route) => {
    if (route.request().method() !== 'GET') await new Promise((done) => setTimeout(done, 500));
    await route.continue();
  });
  await provider.focus();
  for (const [key, name] of [
    ['ArrowDown', 'Vapi'],
    ['ArrowUp', 'AgentPhone'],
  ] as const) {
    await page.keyboard.press('Enter');
    await expect(page.getByRole('listbox')).toBeVisible();
    await page.keyboard.press(key);
    await page.keyboard.press('Enter');
    await expect(provider).toHaveAttribute('aria-readonly', 'true');
    await expect(provider).toBeFocused();
    await expect(provider).not.toHaveAttribute('aria-readonly', 'true');
    await expect(provider).toHaveText(name);
    await expect(provider).toBeFocused();
  }
});

for (const mode of ['normal', 'app', 'system'] as const) {
  test(`Settings dialog motion follows the ${mode} preference`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: mode === 'system' ? 'reduce' : 'no-preference' });
    if (mode === 'app')
      await page.addInitScript(() => localStorage.setItem('botroom.motion', 'reduce'));
    await home(page);
    const motion = await page.evaluateHandle(() => {
      const transitions: Record<string, { duration: number; from: string; to: string }> = {};
      document.addEventListener('transitionrun', ({ target }) => {
        if (!(target instanceof HTMLElement) || !target.matches('[role="dialog"]')) return;
        for (const transition of target.getAnimations()) {
          const effect = transition.effect;
          if (!(transition instanceof CSSTransition) || !(effect instanceof KeyframeEffect))
            continue;
          const frames = effect.getKeyframes();
          const property = transition.transitionProperty;
          transitions[property] = {
            duration: Number(effect.getTiming().duration),
            from: String(frames[0]![property]),
            to: String(frames.at(-1)![property]),
          };
        }
      });
      return transitions;
    });
    await openSettings(page, 'General');
    const opacity = { duration: mode === 'normal' ? 160 : 80, from: '0', to: '1' };
    const scale = { duration: 200, from: '0.98', to: 'none' };
    await expect
      .poll(() => motion.jsonValue())
      .toEqual(mode === 'normal' ? { opacity, scale } : { opacity });
  });
}

test('Reduce motion applies to tabs that are already open', async ({ page, context }) => {
  const other = await context.newPage();
  await other.goto('/');
  await page.goto('/?settings=general');
  const motion = page.getByRole('combobox', { name: 'Reduce motion' });
  await motion.click();
  await page.getByRole('option', { name: 'On', exact: true }).click();

  await expect(page.locator('html')).toHaveClass(/\breduce-motion\b/);
  await expect(other.locator('html')).toHaveClass(/\breduce-motion\b/);

  await other.goto('/?settings=general');
  await other.getByRole('combobox', { name: 'Reduce motion' }).click();
  await other.getByRole('option', { name: 'Follow system', exact: true }).click();
  await expect(page.locator('html')).not.toHaveClass(/\breduce-motion\b/);
  await expect(motion.getByText('Follow system', { exact: true })).toBeVisible();
});

test('Computers: list, add one with a one-use code that a real computer uses, then revoke it', async ({
  page,
}, info) => {
  const problems = watch(page);
  await home(page);
  const dialog = await openSettings(page, 'Computers');
  const row = (name: string) => dialog.locator('[data-computer-row]', { hasText: name });
  await expect(row('Office Mac')).toContainText('Online');
  await expect(row('Build machine')).toContainText('Online');
  await expect(row('Office Mac')).toContainText('Codex, signed in');

  await dialog.getByRole('button', { name: 'Add a computer' }).first().click();
  await expect(
    dialog.getByRole('heading', { name: 'What should this computer do?' }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  const name = `Spare ${info.project.name}`;
  await dialog.getByLabel('Folders').fill('spare');
  await dialog.getByRole('switch', { name: 'Codex' }).click();
  await dialog.getByRole('button', { name: 'Continue' }).click();
  await dialog.getByRole('switch', { name: 'All bots' }).click();
  await dialog.getByRole('button', { name: /DevBot/ }).click();
  await dialog.getByRole('button', { name: 'Get the command' }).click();
  const command = dialog.getByLabel('Command to run');
  await expect(command).toContainText('/install/computer.sh | sh -s -- ');
  await expect(dialog.getByText(/code expires in \d+:\d\d/)).toBeVisible();
  const code = (await command.textContent())!.split('sh -s -- ')[1]!.trim();

  const directory = await mkdtemp(join(tmpdir(), 'botroom-settings-worker-'));
  await mkdir(join(directory, 'spare'));
  const worker = fixtureWorker({
    coordinatorUrl: new URL(page.url()).origin,
    name,
    stateDir: join(directory, 'state'),
    workspaces: { spare: join(directory, 'spare') },
  });
  try {
    await worker.start({ enroll: code });
    await expect(dialog.getByText(`${name} is ready`)).toBeVisible();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(row(name)).toContainText('Online');
    await expect(row(name)).toContainText('Folder “spare”');

    await row(name)
      .getByRole('button', { name: `More for ${name}` })
      .click();
    await page.getByRole('menuitem', { name: 'Revoke…' }).click();
    const confirm = page.getByRole('alertdialog');
    await expect(confirm).toContainText(`Revoke ${name}?`);
    await confirm.getByRole('button', { name: 'Revoke access' }).click();
    await expect(row(name)).toContainText('Revoked');
  } finally {
    await worker.close();
    await rm(directory, { recursive: true, force: true });
  }
  expect(problems).toEqual([]);
});
