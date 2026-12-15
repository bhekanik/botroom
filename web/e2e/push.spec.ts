import { createECDH, randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { PUSH_CONTROL_PORT, PUSH_PORT } from '../playwright.config';

const APP = `http://127.0.0.1:${PUSH_PORT}`;
const CONTROL = `http://127.0.0.1:${PUSH_CONTROL_PORT}`;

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

const control = async (path: string) =>
  (await (await fetch(`${CONTROL}${path}`, { method: 'POST' })).json()) as unknown[];
type Sent = { endpoint: string; payload: Record<string, string> };
const sentTo = async (endpoint: string) =>
  ((await control('/push/log')) as Sent[]).filter((entry) => entry.endpoint === endpoint);

function fakeDevice() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/e2e-${randomBytes(6).toString('hex')}`,
    p256dh: ecdh.getPublicKey().toString('base64url'),
    auth: randomBytes(16).toString('base64url'),
  };
}

async function stubPushManager(page: Page, device: ReturnType<typeof fakeDevice>) {
  await page.addInitScript(({ endpoint, p256dh, auth }) => {
    const bytes = (b64: string) =>
      Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const KEY = 'e2e-push-subscription';
    const make = (applicationServerKey: ArrayBuffer | null | undefined) =>
      ({
        endpoint,
        options: { applicationServerKey },
        toJSON: () => ({ endpoint, keys: { p256dh, auth } }),
        unsubscribe: async () => {
          sessionStorage.removeItem(KEY);
          return true;
        },
      }) as unknown as PushSubscription;
    PushManager.prototype.getSubscription = async () =>
      sessionStorage.getItem(KEY) ? make(bytes(sessionStorage.getItem(KEY)!).buffer) : null;
    PushManager.prototype.subscribe = async function (options?: PushSubscriptionOptionsInit) {
      const key = options?.applicationServerKey as ArrayBuffer | Uint8Array;
      sessionStorage.setItem(
        KEY,
        btoa(String.fromCharCode(...new Uint8Array(key instanceof Uint8Array ? key : key)))
          .replace(/\+/g, '-')
          .replace(/\//g, '_')
          .replace(/=+$/, ''),
      );
      return make(new Uint8Array(key instanceof Uint8Array ? key : key).buffer);
    };
  }, device);
}

async function openNotifications(page: Page) {
  await page.getByRole('button', { name: /Account and more/ }).click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'General', exact: true }).click();
  const group = dialog.getByRole('region', { name: 'Notifications' });
  await group.scrollIntoViewIfNeeded();
  await expect(group).toBeVisible();
  return { dialog, group };
}

test('turning it on registers this device, a test arrives, a real waiting item sends the bot, the message and a link, and turning it off removes the device', async ({
  page,
  context,
}) => {
  test.setTimeout(45_000);
  const problems = watch(page);
  const device = fakeDevice();
  await context.grantPermissions(['notifications'], { origin: APP });
  await stubPushManager(page, device);
  await page.goto(`${APP}/`);
  await expect(page.locator('[data-bot-row]')).toHaveCount(8);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });

  const { dialog, group } = await openNotifications(page);
  await group.getByRole('button', { name: 'Enable' }).click();
  await expect(group.getByRole('button', { name: 'Turn off' })).toBeVisible();
  await expect(group).toContainText('On for this device');
  expect(await control('/push/devices')).toContainEqual({
    endpoint: device.endpoint,
    account: expect.any(String),
    sessionContext: expect.any(String),
  });

  await group.getByRole('button', { name: 'Send a test' }).click();
  await expect(group).toContainText('Sent.');
  await expect.poll(async () => (await sentTo(device.endpoint)).length).toBe(1);
  expect(await sentTo(device.endpoint)).toEqual([
    {
      endpoint: device.endpoint,
      payload: { v: 1, kind: 'test', botName: '', url: '/', tag: 'test' },
    },
  ]);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await control('/push/legacy');
  const owner = async () =>
    (
      (await control('/push/devices')) as { endpoint: string; sessionContext: string | null }[]
    ).find((row) => row.endpoint === device.endpoint)?.sessionContext;
  expect(await owner()).toBeNull();
  await page.reload();
  await expect(page.locator('[data-bot-row]')).toHaveCount(8);
  await expect.poll(owner).toEqual(expect.any(String));
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();

  const rows = page.locator('[data-bot-row]');
  await rows.filter({ hasText: 'DevBot' }).click();
  await page.waitForURL(/\/b\/[^/]+\/c\//);
  const field = page.getByLabel('Message DevBot');
  await field.fill('Please write the release notes file for 1.4');
  await field.press('Enter');
  await expect(page.getByRole('article', { name: 'Write the release notes file' })).toBeVisible({
    timeout: 15_000,
  });

  await expect
    .poll(async () => (await sentTo(device.endpoint)).length, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(2);
  const sent = await sentTo(device.endpoint);
  const needsYou = sent.find((entry) => entry.payload.kind === 'needs-you');
  expect(needsYou).toBeTruthy();
  expect(needsYou!.payload).toMatchObject({ v: 1, kind: 'needs-you', botName: 'DevBot', asks: 1 });
  expect(needsYou!.payload.url).toMatch(/^\/b\/[^/]+\/c\/[^/?]+\?card=approval-/);
  expect(needsYou!.payload.cardId).toMatch(/^approval-/);
  expect(needsYou!.payload.body).toMatch(/release notes/i);
  await page.goto(`${APP}${needsYou!.payload.url}`);
  await expect(page.getByRole('article', { name: 'Write the release notes file' })).toBeVisible();

  const card = page.getByRole('article', { name: 'Write the release notes file' });
  await card.getByRole('button', { name: 'Run once' }).click();
  await expect(card).toHaveCount(0);

  await page.goto(`${APP}/`);
  await expect(page.locator('[data-bot-row]')).toHaveCount(8);
  const again = await openNotifications(page);
  await again.group.getByRole('button', { name: 'Turn off' }).click();
  await expect(again.group.getByRole('button', { name: 'Enable' })).toBeVisible();
  expect(
    ((await control('/push/devices')) as { endpoint: string }[]).map((d) => d.endpoint),
  ).not.toContain(device.endpoint);
  expect(problems).toEqual([]);
});
