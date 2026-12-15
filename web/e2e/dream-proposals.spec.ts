import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './fresh-bot';
import { DREAMPROPOSALS_PORT } from '../playwright.config';

const BASE = `http://127.0.0.1:${DREAMPROPOSALS_PORT}`;
const REPLY_WAIT = { timeout: 20_000 };
const EVIDENCE = join(
  process.env.E2E_EVIDENCE ?? join(import.meta.dirname, '../../evidence'),
  'design-gate/dream-proposals-20261125',
);
mkdirSync(EVIDENCE, { recursive: true });

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  return problems;
}
const post = (page: Page, path: string, body: unknown) =>
  page.request.post(`${BASE}${path}`, { data: body, headers: { origin: BASE } });
async function send(page: Page, botName: string, text: string) {
  const field = page.getByLabel(`Message ${botName}`);
  await field.fill(text);
  await field.press('Enter');
}
async function dream(page: Page, chatId: string, requestId: string) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const response = await post(page, `/api/v1/chats/${chatId}/dream`, { requestId });
    const job = ((await response.json()) as { data: { status: string } }).data;
    if (job.status !== 'running') return job.status;
    await page.waitForTimeout(250);
  }
  throw new Error('The dream pass did not end.');
}
const messages = (page: Page) => page.getByRole('region', { name: 'Messages' });

function attemptNoun(noun: string, { retry, repeatEachIndex }: TestInfo) {
  return retry || repeatEachIndex ? `${noun}_${repeatEachIndex}_${retry}` : noun;
}

const LOOKS = [
  { size: { width: 1440, height: 900 }, scheme: 'dark', noun: 'daughter' },
  { size: { width: 390, height: 844 }, scheme: 'dark', noun: 'niece' },
] as const;

test('the bot asks about something dreaming noticed as a friend would, and a yes keeps it with its source and an Undo', async ({
  page,
  freshBot,
}, info) => {
  test.setTimeout(120_000);
  const problems = watch(page);
  for (const { size, scheme, noun: baseNoun } of LOOKS) {
    const noun = attemptNoun(baseNoun, info);
    const fact = `Does the school run for their ${noun}`;
    const shot = async (name: string) => {
      await page.evaluate(() =>
        Promise.allSettled(document.getAnimations().map((a) => a.finished)),
      );
      await page.screenshot({ path: join(EVIDENCE, `${size.width}-${scheme}-${name}.png`) });
    };
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: scheme });
    const bot = await freshBot(BASE, { prefix: 'ButlerBot' });
    const { chatId } = bot;
    await page.goto(`${BASE}/b/${bot.id}/c/${chatId}`);
    await send(
      page,
      bot.name,
      `I do the school run for my ${noun} every weekday, and my wife is on nights.`,
    );
    await expect(messages(page).getByText('That sounds like a full morning.')).toBeVisible(
      REPLY_WAIT,
    );

    expect(await dream(page, chatId, `night-${noun}`)).toBe('completed');
    await expect(messages(page)).not.toContainText('I noticed you');
    const before = (await (await page.request.get(`${BASE}/api/v1/about-you`)).json()) as {
      data: { entries: { text: string }[] };
    };
    expect(before.data.entries.map((e) => e.text)).not.toContain(fact);

    await send(page, bot.name, 'Hello again');
    const ask = messages(page).getByText(/I noticed you do the school run most mornings/);
    await expect(ask).toBeVisible(REPLY_WAIT);
    await expect(ask).toContainText('Is that right?', REPLY_WAIT);
    await shot('asks');

    await send(page, bot.name, 'Yes, that is right');
    const line = page
      .locator('[id^="about-you-"]')
      .filter({ hasText: `Remembered about you: ${fact}` });
    await expect(line).toBeVisible(REPLY_WAIT);
    await expect(line.getByRole('button', { name: 'Undo' })).toBeVisible();
    await shot('accepted');

    await page.goto(`${BASE}/b/${bot.id}/c/${chatId}?settings=about`);
    const settings = page.getByRole('dialog');
    const entry = settings.getByRole('group', { name: fact });
    await expect(entry).toBeVisible();
    await expect(entry).toContainText('Dreaming noticed it, and you said yes');
    await entry.getByRole('button', { name: 'Why does it think that?' }).focus();
    await page.keyboard.press('Enter');
    await expect(entry).toContainText('noticed this while dreaming and asked you');
    await expect(entry).toContainText(
      `It rests on your words: “I do the school run for my ${noun} every weekday”`,
    );
    await shot('why');
  }
  expect(problems).toEqual([]);
});

test('Not true ends it: the line is never written, and a later night does not ask again', async ({
  page,
  freshBot,
}, info) => {
  test.setTimeout(120_000);
  const problems = watch(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const noun = attemptNoun('grandson', info);
  const bot = await freshBot(BASE, { prefix: 'ButlerBot' });
  const { chatId } = bot;
  await page.goto(`${BASE}/b/${bot.id}/c/${chatId}`);
  await send(page, bot.name, `I do the school run for my ${noun} every weekday.`);
  await expect(messages(page).getByText('That sounds like a full morning.')).toBeVisible(
    REPLY_WAIT,
  );
  expect(await dream(page, chatId, `night-${noun}-1`)).toBe('completed');
  await send(page, bot.name, 'Hello again');
  await expect(messages(page).getByText(/I noticed you do the school run/)).toBeVisible(REPLY_WAIT);
  await send(page, bot.name, 'No, that is not true');
  await expect(messages(page).getByText('I will not suggest it again.')).toBeVisible(REPLY_WAIT);
  await expect(
    page.locator('[id^="about-you-"]').filter({ hasText: 'Remembered about you' }),
  ).toHaveCount(0);

  await send(page, bot.name, `I do the school run for my ${noun} every weekday. Again.`);
  await expect(messages(page).getByText('That sounds like a full morning.').nth(1)).toBeVisible(
    REPLY_WAIT,
  );
  expect(await dream(page, chatId, `night-${noun}-2`)).toBe('completed');
  await send(page, bot.name, 'Hello again');
  await expect(messages(page).getByText('Hello. What can I do for you?')).toBeVisible(REPLY_WAIT);
  const stored = (await (await page.request.get(`${BASE}/api/v1/about-you`)).json()) as {
    data: { entries: { text: string }[] };
  };
  expect(stored.data.entries.map((e) => e.text)).not.toContain(
    `Does the school run for their ${noun}`,
  );
  expect(problems).toEqual([]);
});

test('dreaming moves a fact from the bot’s own note into About you, says which notes, and Forget removes it', async ({
  page,
  freshBot,
}) => {
  test.setTimeout(60_000);
  const problems = watch(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  const bot = await freshBot(BASE, { prefix: 'HeadBot' });
  const { chatId } = bot;
  const note = await post(page, `/api/v1/chats/${chatId}/knowledge/notes`, {
    note: { title: 'About BK', body: 'BK is married to Claire. He walks every evening.' },
  });
  expect(note.ok()).toBe(true);
  expect(await dream(page, chatId, 'night-notes')).toBe('completed');

  await page.goto(`${BASE}/b/${bot.id}/c/${chatId}?settings=about`);
  const settings = page.getByRole('dialog');
  const entry = settings.getByRole('group', { name: 'Is married to Claire' });
  await expect(entry).toContainText(`From ${bot.name}’s notes`);
  await entry.getByRole('button', { name: 'Why does it think that?' }).click();
  await expect(entry).toContainText('had this in its own notes and moved it here while dreaming');
  await expect(entry).toContainText('The note says: “BK is married to Claire.”');
  await entry.getByRole('button', { name: 'Forget' }).click();
  const confirm = entry.getByRole('group', { name: 'Forget Is married to Claire?' });
  await expect(confirm).toContainText('the note’s words “BK is married to Claire.”');
  await confirm.getByRole('button', { name: 'Forget', exact: true }).click();
  await expect(entry).toHaveCount(0);

  const stored = (await (await page.request.get(`${BASE}/api/v1/about-you`)).json()) as {
    data: { entries: { text: string }[] };
  };
  expect(stored.data.entries.map((e) => e.text)).not.toContain('Is married to Claire');
  expect(problems).toEqual([]);
});
