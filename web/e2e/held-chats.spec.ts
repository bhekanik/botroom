import { expect, test, type Page } from '@playwright/test';
import { expectLineHeld, tallMessage } from './reading-position';
import { checkRefusedMessage } from './refused-message';
import { DELETEBOT_PORT } from '../playwright.config';

test.use({ baseURL: `http://127.0.0.1:${DELETEBOT_PORT}` });

async function newBot(page: Page, headers: { origin: string }, name: string) {
  const created = await page.request.post('/api/v1/bots', { headers, data: { name } });
  expect(created.status()).toBe(201);
  const { id } = (await created.json()).data;
  const desk = await page.request.post('/api/v1/desks', { headers, data: { botId: id } });
  return (await desk.json()).data.chatId as string;
}

test(
  'the first message and a quoted reply keep their bounds through confirmation',
  { tag: '@phone' },
  async ({ page, baseURL }, info) => {
    const name = `Send ${info.project.name} ${info.retry}`;
    await newBot(page, { origin: new URL(baseURL!).origin }, name);
    await page.goto('/');
    await page.locator('[data-bot-row]').filter({ hasText: name }).click();
    const field = page.getByLabel('Message ' + name, { exact: true });
    const transcript = page.locator('#transcript');
    const messages = transcript.locator('[data-message] [data-accent="bubble"]');
    for (const text of ['What time is the train?', 'Which platform?']) {
      const reply = text === 'Which platform?';
      if (reply) {
        await page
          .getByRole('article', { name: name + ' said' })
          .last()
          .getByRole('button', { name: 'Reply', exact: true })
          .click();
      }
      await field.fill(text);
      let release!: () => void;
      const receipt = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(
        '**/chats/*/messages',
        async (route) => {
          await receipt;
          await route.continue();
        },
        { times: 1 },
      );
      const pending = transcript.locator('[data-pending-message]');
      const bubble = pending.locator('[data-accent="bubble"]');
      let bounds;
      if (!reply) {
        await transcript.evaluate((list) => {
          const observer = new MutationObserver(() => {
            const row = list.querySelector('[data-pending-message]');
            const bubble = row?.querySelector('[data-accent="bubble"]');
            const rise = row?.getAnimations().find((item) => item.id === 'rise-in');
            if (!rise || !bubble) return;
            observer.disconnect();
            rise.currentTime = 0;
            const gap = list.getBoundingClientRect().bottom - bubble.getBoundingClientRect().bottom;
            list.dataset.launchGap = String(Math.round(Math.abs(gap)));
          });
          observer.observe(list, { childList: true, subtree: true });
        });
      }
      try {
        await field.press('Enter');
        await expect(bubble).toContainText(text);
        if (!reply) await expect(transcript).toHaveAttribute('data-launch-gap', /^[01]$/);
        await expect(transcript.getByRole('separator')).toHaveCount(1);
        if (reply)
          await expect(bubble.getByRole('button', { name: /Go to the message/ })).toBeVisible();
        await pending.evaluate(async (item) => {
          await Promise.all(item.getAnimations().map((animation) => animation.finished));
        });
        bounds = await bubble.boundingBox();
      } finally {
        release();
      }
      await expect(pending).toHaveCount(0);
      const saved = messages.filter({ hasText: text });
      await expect(saved).toHaveCount(1);
      expect(await saved.boundingBox()).toEqual(bounds);
      await expect(transcript.getByRole('separator')).toHaveCount(1);
    }
    await checkRefusedMessage(transcript, field, '**/chats/*/messages');
  },
);

test(
  'a long conversation stays at the bottom when the list measures a saved quote',
  { tag: '@phone' },
  async ({ page, baseURL, isMobile }, info) => {
    const name = `History ${info.project.name} ${info.retry}`;
    const headers = { origin: new URL(baseURL!).origin };
    const chat = await newBot(page, headers, name);
    const seed = await page.request.post('/api/v1/chats/' + chat + '/messages', {
      headers,
      data: { text: 'An earlier train.\n'.repeat(45), operationId: crypto.randomUUID() },
    });
    expect(seed.ok()).toBe(true);
    if (!isMobile) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    await page.locator('[data-bot-row]').filter({ hasText: name }).click();
    const transcript = page.locator('#transcript');
    await transcript
      .getByRole('article', { name: name + ' said' })
      .last()
      .getByRole('button', { name: 'Reply', exact: true })
      .click();
    const field = page.getByLabel('Message ' + name, { exact: true });
    const answer = 'Yes, the first one.';
    await field.fill(answer);
    const reservation = await transcript.evaluateHandle((list, text) => {
      const samples: number[] = [];
      const observer = new MutationObserver(() => {
        const saved = list.querySelectorAll('[data-sent-message]');
        const row = saved[saved.length - 1]?.closest('[data-row-key]');
        if (!row?.textContent?.includes(text)) return;
        const edge = row.parentElement!.getBoundingClientRect().bottom;
        samples.push(Math.round(row.getBoundingClientRect().bottom - edge));
      });
      observer.observe(list, { childList: true, subtree: true, attributeFilter: ['style'] });
      return { samples, observer };
    }, answer);
    await field.press('Enter');
    const saved = transcript.locator('[data-sent-message]').filter({ hasText: answer });
    await expect(saved).toHaveCount(1);
    await expect(page.locator('[data-expansion]')).toHaveCount(0);
    await expect(saved.getByRole('button', { name: /Go to the message/ })).toBeVisible();
    const bottom = await transcript.evaluate(async (list) => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      return { top: list.scrollTop, gap: list.scrollHeight - list.clientHeight - list.scrollTop };
    });
    const clips = await reservation.evaluate(({ samples, observer }) => {
      observer.disconnect();
      return samples;
    });
    expect(clips.length).toBeGreaterThan(0);
    expect(Math.max(...clips)).toBeLessThanOrEqual(1);
    expect(bottom.top).toBeGreaterThan(0);
    expect(bottom.gap).toBeLessThanOrEqual(1);
  },
);

test('Details keeps the line being read inside a message taller than the screen', async ({
  page,
  baseURL,
}, info) => {
  await page.setViewportSize({ width: 1024, height: 835 });
  const headers = { origin: new URL(baseURL!).origin };
  const name = `Long message ${info.retry}`;
  const chat = await newBot(page, headers, name);
  const seed = await page.request.post('/api/v1/chats/' + chat + '/messages', {
    headers,
    data: { text: tallMessage, operationId: crypto.randomUUID() },
  });
  expect(seed.ok()).toBe(true);
  await page.goto('/');
  await page.locator('[data-bot-row]').filter({ hasText: name }).click();
  const list = page.locator('#transcript');
  await expect(list.getByRole('article', { name: name + ' said' }).last()).toBeInViewport();
  await expectLineHeld(
    page,
    list,
    page.getByRole('button', { name: 'Show bot panel', exact: true }),
    page.getByRole('button', { name: 'Close panel', exact: true }).first(),
  );
});

test('a reply that arrived while another bot was open is on screen before the chat reads anything', async ({
  page,
}, testInfo) => {
  test.setTimeout(45_000);
  await page.goto('/');
  const headers = { origin: new URL(page.url()).origin };
  const away = `Away bot ${testInfo.retry}`;
  const open = `Open bot ${testInfo.retry}`;
  const chatId = await newBot(page, headers, away);
  await newBot(page, headers, open);
  const row = (name: string) => page.locator('[data-bot-row]').filter({ hasText: name });

  await row(away).click();
  await expect(page).toHaveURL(new RegExp(chatId));
  await row(open).click();
  await expect(page).not.toHaveURL(new RegExp(chatId));

  const sent = await page.request.post(`/api/v1/chats/${chatId}/messages`, {
    headers,
    data: { operationId: crypto.randomUUID(), text: 'Said while away' },
  });
  expect(sent.status()).toBe(202);
  await expect
    .poll(
      async () => {
        const answer = await page.request.get(`/api/v1/attention?chat=${chatId}`);
        const { data } = await answer.json();
        return data.chats.find((chat: { chatId: string }) => chat.chatId === chatId)?.unread ?? 0;
      },
      { timeout: 12_000 },
    )
    .toBe(1);
  await page.waitForTimeout(1500);

  await page.route(/\/api\/v1\/(workspace|chats\/[^/]+\/transcript)/, () => {});
  await row(away).click();
  await expect(page.getByRole('article', { name: away + ' said' }).last()).toBeInViewport();
  await expect(page.getByText('Said while away').last()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('opened.png') });
});

test(
  'Back returns to the bot you opened in a scrolled phone roster',
  { tag: '@phone' },
  async ({ page, isMobile }) => {
    await page.setViewportSize({ width: 390, height: 568 });
    if (!isMobile) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/');
    const roster = page.locator('.home-roster');
    const last = roster.locator('[data-bot-row]').last();
    await expect(last).toBeVisible();
    await last.evaluate((row) => row.scrollIntoView({ block: 'center' }));
    const position = await last.evaluate((row) => row.getBoundingClientRect().top);
    expect(await roster.evaluate((list) => list.scrollTop)).toBeGreaterThan(0);
    const name = await last.innerText();
    if (isMobile) await last.tap();
    else await last.click();
    const back = page.getByRole('link', { name: 'Back to bots' });
    await expect(back).toBeVisible();
    if (isMobile) await back.tap();
    else await page.goBack();
    await expect(roster).toBeVisible();
    const opened = roster.locator('[data-bot-row]').filter({ hasText: name.split('\n')[0]! });
    await expect(opened).toBeFocused();
    await expect.poll(async () => (await opened.boundingBox())?.y).toBe(position);
  },
);

test('switching bots moves Details with the conversation and keeps the draft', async ({
  page,
  baseURL,
}, info) => {
  const headers = { origin: new URL(baseURL!).origin };
  const first = 'Departures ' + info.retry;
  const second = 'Arrivals ' + info.retry;
  await newBot(page, headers, first);
  await newBot(page, headers, second);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const row = (name: string) => page.locator('[data-bot-row]').filter({ hasText: name });
  await row(first).click();
  const field = page.getByLabel('Message ' + first, { exact: true });
  await field.fill('Keep this draft');
  await page.getByRole('button', { name: 'Show bot panel', exact: true }).click();
  const panel = page.locator('[data-bot-panel]');
  await expect(panel).toHaveAttribute(
    'data-bot-panel',
    (await row(first).getAttribute('data-bot-row'))!,
  );
  await expect(page.locator('[data-panel-moving]')).toHaveCount(0);
  const switches = await page.evaluateHandle(() => {
    const linked: boolean[] = [];
    document.addEventListener('animationstart', (event) => {
      if (
        event.animationName !== 'switch-desk' ||
        event.pseudoElement !== '::view-transition-new(desk)'
      )
        return;
      let parent = document.querySelector('#main');
      while (parent && getComputedStyle(parent).viewTransitionName !== 'desk')
        parent = parent.parentElement;
      linked.push(!!parent?.querySelector('[data-bot-panel]'));
    });
    return linked;
  });
  await row(second).click();
  await expect(page.getByLabel('Message ' + second, { exact: true })).toHaveValue('');
  await expect(panel).toHaveAttribute(
    'data-bot-panel',
    (await row(second).getAttribute('data-bot-row'))!,
  );
  await expect.poll(() => switches.jsonValue()).toEqual([true]);
  await row(first).click();
  await expect(field).toHaveValue('Keep this draft');
  await expect.poll(() => switches.jsonValue()).toEqual([true, true]);
});
