import { createHash, randomBytes } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { PASSKEY_REGISTRATION_PORT, REALAUTH_PORT } from '../playwright.config';

const BASE = `http://127.0.0.1:${REALAUTH_PORT}`;
const EMAIL = 'owner@example.test';
const PASSWORD = 'correct horse battery';
const APP_AGENT = 'Botroom/1.0 (iPhone; iOS 27.0)';
const MAC_AGENT = 'Botroom/1.0 (Mac; macOS 27.0)';

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return {
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
    state: randomBytes(12).toString('base64url'),
  };
}

async function signInOnPage(page: Page) {
  await page.getByLabel('Email').fill(EMAIL);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function signedIn(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/access');
    return ((await response.json()) as { user: unknown }).user !== null;
  });
}

test.describe('the app signs in through the web', () => {
  test('the sheet signs in, asks, and hands over one code', async ({ page }) => {
    const keys = pkce();
    await page.goto(`${BASE}/app-sign-in?challenge=${keys.challenge}&state=${keys.state}`);
    await expect(page).toHaveURL(/\/sign-in\?next=/);
    await expect(
      page.getByText('Sign in here first. The Botroom app asks you next.'),
    ).toBeVisible();
    await signInOnPage(page);
    await expect(page.getByRole('heading', { name: 'Sign in to the app?' })).toBeVisible();
    await expect(
      page.getByText('The Botroom app is asking to sign in as Sam Rivera.'),
    ).toBeVisible();
    const handoff = page.waitForResponse(`${BASE}/api/auth/app-handoff`);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const { code } = (await (await handoff).json()) as { code: string };
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const exchanged = await fetch(`${BASE}/api/auth/app-exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE, 'user-agent': APP_AGENT },
      body: JSON.stringify({ code, verifier: keys.verifier }),
    });
    expect(exchanged.status).toBe(200);
    expect(((await exchanged.json()) as { user: { email: string } }).user.email).toBe(EMAIL);
    expect(await signedIn(page)).toBe(false);

    const again = await fetch(`${BASE}/api/auth/app-exchange`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE },
      body: JSON.stringify({ code, verifier: keys.verifier }),
    });
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({
      message: 'This sign-in link has expired. Try again from the app.',
    });
  });

  test('Cancel signs the sheet out and gives no code', async ({ page }) => {
    const keys = pkce();
    await page.goto(`${BASE}/app-sign-in?challenge=${keys.challenge}&state=${keys.state}`);
    await signInOnPage(page);
    await expect(page.getByRole('heading', { name: 'Sign in to the app?' })).toBeVisible();
    const signOut = page.waitForResponse(`${BASE}/api/auth/sign-out`);
    await page.getByRole('button', { name: 'Cancel' }).click();
    expect((await signOut).status()).toBe(200);
    expect(await signedIn(page)).toBe(false);
  });

  test('a browser signed in before the link came keeps its sign-in and hands nothing over', async ({
    page,
  }) => {
    await page.goto(`${BASE}/sign-in`);
    await signInOnPage(page);
    await page.waitForURL(`${BASE}/`);
    const keys = pkce();
    let handoffs = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/api/auth/app-handoff')) handoffs++;
    });
    await page.goto(`${BASE}/app-sign-in?challenge=${keys.challenge}&state=${keys.state}`);
    await expect(page.getByRole('heading', { name: 'Sign in from the app' })).toBeVisible();
    await expect(page.getByText(/choose Sign in with a passkey/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCount(0);
    expect(await signedIn(page)).toBe(true);
    expect(handoffs).toBe(0);
  });

  test('a link without a challenge says it has expired', async ({ page }) => {
    await page.goto(`${BASE}/app-sign-in?state=abc`);
    await expect(
      page.getByRole('heading', { name: 'This sign-in link has expired' }),
    ).toBeVisible();
    await expect(page.getByText('Try again from the app.')).toBeVisible();
  });
});

test('the app’s registration sheet adds an origin-bound passkey', async ({ page }) => {
  const origin = `http://localhost:${PASSKEY_REGISTRATION_PORT}`;
  const signedInApp = await fetch(`${origin}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, 'user-agent': APP_AGENT },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  expect(signedInApp.status).toBe(200);
  const { user } = (await signedInApp.json()) as { user: { id: string } };
  const appCookie = signedInApp.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');
  const existingKeys = async () => {
    const response = await fetch(`${origin}/api/auth/passkey/list-user-passkeys`, {
      headers: { cookie: appCookie },
    });
    expect(response.status).toBe(200);
    return (await response.json()) as { id: string; origin: string }[];
  };
  const before = await existingKeys();

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const keys = pkce();
  const query = new URLSearchParams({
    challenge: keys.challenge,
    state: keys.state,
    addPasskeyFor: user.id,
  });
  await page.goto(`${origin}/app-sign-in?${query}`);
  await signInOnPage(page);
  await expect(page.getByRole('heading', { name: 'Add a passkey?' })).toBeVisible();
  expect(await existingKeys()).toEqual(before);
  const registered = page.waitForResponse(`${origin}/api/auth/passkey/verify-registration`);
  const signedOut = page.waitForResponse(`${origin}/api/auth/sign-out`);
  await page.getByRole('button', { name: 'Add passkey' }).click();
  expect((await registered).status()).toBe(200);
  expect((await signedOut).status()).toBe(200);
  const added = (await existingKeys()).filter((key) => !before.some((old) => old.id === key.id));
  expect(added).toHaveLength(1);
  expect(added[0]?.origin).toBe(origin);
  expect(await signedIn(page)).toBe(false);
});

test('Devices lists each sign-in and signs out another one', async ({ page }) => {
  const mac = await fetch(`${BASE}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE, 'user-agent': MAC_AGENT },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  expect(mac.status).toBe(200);
  const macCookie = mac.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ');

  await page.goto(`${BASE}/sign-in`);
  await signInOnPage(page);
  await page.waitForURL(`${BASE}/`);
  await page.getByRole('button', { name: /Account and more/ }).click();
  await page.getByRole('menuitem', { name: /^Settings/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog
    .getByRole('navigation', { name: 'Settings sections' })
    .getByRole('button', { name: 'Account' })
    .click();
  await expect(dialog.getByText('Devices', { exact: true })).toBeVisible();
  await expect(dialog.getByText('This device')).toBeVisible();
  const macRow = dialog.getByRole('button', { name: 'Sign out Mac · Botroom app' });
  await expect(macRow).toHaveCount(1);

  await macRow.click();
  const confirm = page.getByRole('alertdialog', { name: 'Sign out Mac · Botroom app?' });
  await expect(confirm.getByText(/stops getting notifications/)).toBeVisible();
  const revoked = page.waitForResponse(/\/api\/v1\/account\/sessions\/[a-f0-9]{64}\/revoke$/);
  await confirm.getByRole('button', { name: 'Sign out' }).click();
  expect((await revoked).status()).toBe(200);
  await expect(macRow).toHaveCount(0);
  const after = await fetch(`${BASE}/api/v1/account/sessions`, { headers: { cookie: macCookie } });
  expect(after.status).toBe(401);
});
