import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { z } from '../../contracts/schemas/schema';
import { expectLineHeld, tallMessage } from './reading-position';
import { checkRefusedMessage } from './refused-message';
import { workspace } from './workspace';
import { HOUSEHOLD_PORT } from '../playwright.config';
import type {
  GroupTranscriptClient,
  GroupWindowView,
} from '../../contracts/generated/api-types.generated.ts';

const BASE = `http://127.0.0.1:${HOUSEHOLD_PORT}`;
const EVIDENCE = join(
  process.env.E2E_EVIDENCE ?? join(import.meta.dirname, '../../evidence'),
  'design-gate/group-saw-20261125',
);
mkdirSync(EVIDENCE, { recursive: true });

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
async function as(page: Page, who: 'owner' | 'naledi') {
  await page.context().clearCookies();
  if (who === 'naledi')
    await page.context().addCookies([{ name: 'fixture-account', value: 'naledi', url: BASE }]);
}

test('the owner starts a group from +; the bot names Naledi; her row of the group opens the reply; she dismisses the reminder and can still answer', async ({
  page,
}, info) => {
  test.setTimeout(60_000);
  const problems = watch(page);
  const name = `Weekend ${info.project.name}`;
  await as(page, 'owner');
  await page.goto(BASE);
  await page.getByRole('button', { name: 'New bot or group' }).click();
  await page.getByRole('menuitem', { name: 'New group' }).click();
  await expect(page.getByRole('heading', { name: 'New group' })).toBeVisible();
  await page.getByRole('button', { name: /^Naledi/ }).click();
  await page
    .locator('section[aria-label="New group"]')
    .getByRole('button', { name: 'InvestBot', exact: true })
    .click();
  await expect(
    page.getByText(
      'Naledi will be able to talk to InvestBot in this group. It won’t use anything from your private chats.',
    ),
  ).toBeVisible();
  await page.getByLabel('Group name').fill(name);
  await page
    .getByLabel('First message')
    .fill('plan dinners for the week, four of us from Saturday');
  await page.getByRole('button', { name: 'Start the group' }).click();
  await expect(page).toHaveURL(/\/g\/[0-9a-f-]+$/);
  const groupUrl = page.url();
  await expect(page.getByText('mushroom risotto')).toBeVisible({ timeout: 20_000 });

  await page.getByRole('link', { name: `${name}: people, bots and settings` }).click();
  const panel = page.getByRole('complementary', { name: 'Group' });
  await expect(
    panel.getByText(
      'Whoever asks a bot pays for that run, and any work runs on their own computers.',
    ),
  ).toBeVisible();
  const details = page.getByRole('link', { name: 'Group panel', exact: true });
  await panel.getByRole('button', { name: 'Close group panel' }).press('Escape');
  await expect(panel).toBeHidden();
  await expect(
    page.getByRole('link', { name: `${name}: people, bots and settings` }),
  ).toBeFocused();
  await details.press('Enter');
  await expect(panel.getByRole('button', { name: 'Close group panel' })).toBeFocused();
  const add = panel.getByRole('button', { name: 'Add a bot' });
  await add.click();
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(add).toBeFocused();
  await panel.getByRole('switch', { name: 'Keep this group' }).click();
  await expect(page.getByText('This group is kept')).toBeVisible();
  await panel.getByRole('button', { name: 'Close group panel' }).click();
  await expect(details).toBeFocused();

  await page.getByLabel(`Message ${name}`).fill('which boiler quote should we take?');
  await page.getByLabel(`Message ${name}`).press('Enter');
  await expect(page.getByText('the two quotes disagree on the flue')).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText('Waiting on Naledi.')).toBeVisible();
  const owners = (await (await page.request.get(`${BASE}/api/v1/attention`)).json()) as {
    data: { items: { kind: string }[] };
  };
  expect(owners.data.items.filter((item) => item.kind === 'escalation')).toEqual([]);

  await as(page, 'naledi');
  await page.goto(BASE);
  const row = page
    .getByRole('list', { name: 'Groups' })
    .getByRole('button', { name: new RegExp(`${name}.*InvestBot asks you`) });
  await expect(row).toBeVisible();
  await expect(page).toHaveTitle('(1) Botroom');
  await row.click();
  await expect(page).toHaveURL(groupUrl);
  const asked = page.locator('li', { has: page.getByText('the two quotes disagree on the flue') });
  await expect(asked).toBeFocused();
  await expect(page.getByText('mushroom risotto')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Bots' }).getByText('InvestBot')).toHaveCount(0);

  const dismiss = page.getByRole('button', { name: 'Not now', exact: true });
  await dismiss.click();
  await expect(dismiss).toHaveCount(0);
  await expect(page).toHaveTitle('Botroom');
  await page.reload();
  await expect(asked).toBeVisible();
  await expect(dismiss).toHaveCount(0);
  await expect(page.getByLabel('InvestBot said')).toHaveCount(2);

  await page.getByLabel(`Message ${name}`).fill('swap Thursday for something quick');
  await page.getByLabel(`Message ${name}`).press('Enter');
  await expect(page.getByText('Thursday is now a 20-minute prawn stir-fry.')).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText('Waiting on Naledi.')).toHaveCount(0);

  await page.getByRole('button', { name: 'Stop asking InvestBot' }).click();
  await expect(page.getByText('People only · type @ to ask a bot')).toBeVisible();
  await page.getByLabel(`Message ${name}`).fill('Mum lands at 3');
  await page.getByLabel(`Message ${name}`).press('Enter');
  await expect(page.getByLabel('Messages').getByText('Mum lands at 3')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.getByLabel('InvestBot said')).toHaveCount(3);

  await expect(page).toHaveTitle('Botroom');
  await expect(page.getByText('InvestBot asks you')).toHaveCount(0);
  expect(problems).toEqual([]);
});

const LOOKS = [
  { size: { width: 1440, height: 900 }, scheme: 'dark' },
  { size: { width: 390, height: 844 }, scheme: 'dark' },
] as const;

async function createGroup(page: Page, name: string, botCount = 1) {
  const { bots, people } = await workspace<{ bots: { id: string }[]; people: { key: string }[] }>(
    page,
    '',
    BASE,
  );
  expect(bots.length).toBeGreaterThanOrEqual(botCount);
  const made = await page.request.post(BASE + '/api/v1/groups', {
    headers: { origin: BASE },
    data: {
      name,
      people: people.map(({ key }) => key),
      botIds: bots.slice(0, botCount).map(({ id }) => id),
      persistent: false,
      operationId: crypto.randomUUID(),
    },
  });
  expect(made.ok(), await made.text()).toBe(true);
  return z
    .string()
    .min(1)
    .parse((await made.json()).data.id);
}

async function addNote(page: Page, id: string, content: string) {
  const sent = await page.request.post(BASE + '/api/v1/groups/' + id + '/messages', {
    headers: { origin: BASE },
    data: { content, addressed: [], operationId: crypto.randomUUID() },
  });
  expect(sent.ok(), await sent.text()).toBe(true);
}

test('Details holds the same line in a long message in a group with two bots', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 835 });
  const id = await createGroup(page, 'Walking routes', 2);
  await addNote(page, id, tallMessage);
  await addNote(page, id, 'Take the early train?');
  await page.goto(BASE + '/g/' + id);
  const list = page.locator('#group-transcript');
  await expect(list.getByText('Take the early train?')).toBeInViewport();
  await expectLineHeld(
    page,
    list,
    page.getByRole('link', { name: /people, bots and settings/ }),
    page.getByRole('button', { name: 'Close group panel' }).first(),
  );
});

test('opening and closing Details keeps the latest message or the line being read in place', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  const id = await createGroup(page, 'Train times');
  for (let i = 1; i <= 12; i++) {
    await addNote(
      page,
      id,
      `Train ${i} leaves at noon. Can I bring a bicycle with me? I have two panniers and a day bag. Please check the rules for that route.`,
    );
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(BASE + '/g/' + id);
  const history = page.locator('#group-transcript');
  const open = page.getByRole('link', { name: /people, bots and settings/ });
  const close = page.getByRole('button', { name: 'Close group panel' }).first();
  await expect(history.getByText('Train 12 leaves')).toBeInViewport();
  await open.click();
  await expect(close).toBeVisible();
  await expect(page.locator('[data-panel-moving]')).toHaveCount(0);
  const gap = () => history.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  expect(await gap()).toBeLessThanOrEqual(1);
  await close.click();
  await expect(close).toHaveCount(0);
  expect(await gap()).toBeLessThanOrEqual(1);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await history.evaluate((el) => (el.scrollTop = el.scrollHeight / 3));
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
  const row = await history.evaluateHandle((el) =>
    [...el.querySelectorAll('[data-group-entry]')].find(
      (item) =>
        item.getBoundingClientRect().top >=
        document.querySelector('main header')!.getBoundingClientRect().bottom,
    )!,
  );
  const position = () => row.evaluate((item) => item.getBoundingClientRect().top);
  const before = await position();
  await open.click();
  await expect(close).toBeVisible();
  await expect(page.locator('[data-panel-moving]')).toHaveCount(0);
  expect(await position()).toBeCloseTo(before, 0);
  await close.click();
  await expect(close).toHaveCount(0);
  expect(await position()).toBeCloseTo(before, 0);
});

test('a member opens What this bot saw on a bot reply and sees the window it was given, what was cut and what memory it could use', async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await as(page, 'owner');
  const post = (path: string, data: unknown) =>
    page.request.post(`${BASE}${path}`, { data, headers: { origin: BASE } });
  const state = (await (await page.request.get(`${BASE}/api/v1/workspace`)).json()) as {
    data: { bots: { id: string; name: string }[]; people: { key: string; name: string }[] };
  };
  const bot = state.data.bots.find((candidate) => candidate.name === 'InvestBot')!;
  const naledi = state.data.people.find((person) => person.name === 'Naledi')!;
  const made = await post('/api/v1/groups', {
    name: `Window ${info.project.name}`,
    people: [naledi.key],
    botIds: [bot.id],
    persistent: false,
    operationId: crypto.randomUUID(),
  });
  const groupId = ((await made.json()) as { data: { id: string } }).data.id;
  const transcript = async () =>
    (
      (await (await page.request.get(`${BASE}/api/v1/groups/${groupId}/transcript`)).json()) as {
        data: GroupTranscriptClient;
      }
    ).data;
  await post(`/api/v1/groups/${groupId}/messages`, {
    content:
      '@InvestBot swap Thursday for something quick. Household rota: Mum needs the spare room.',
    addressed: [bot.id],
    operationId: crypto.randomUUID(),
  });
  await page.goto(`${BASE}/g/${groupId}`);
  await expect(
    page.getByText('Thursday is now a 20-minute prawn stir-fry.', { exact: false }),
  ).toBeVisible();
  const bootstrap = (await transcript()).items.find((item) => item.kind === 'bot')!;
  expect(bootstrap.chatId).toBeTruthy();
  const sourceView = (await (
    await page.request.get(`${BASE}/api/v1/workspace?chat=${bootstrap.chatId}`)
  ).json()) as {
    data: {
      view: {
        entries: {
          id: string | number;
          journalEntryId?: string | null;
          model: { role: string }[];
        }[];
      };
    };
  };
  const source = sourceView.data.view.entries.find((entry) =>
    entry.model.some((message) => message.role === 'user'),
  )!;
  expect(source).toBeTruthy();
  const note = await post(`/api/v1/chats/${bootstrap.chatId}/knowledge/notes`, {
    note: { title: 'Household rota', body: 'Mum needs the spare room.' },
    source: { entryId: source.journalEntryId ?? source.id },
  });
  expect(note.ok()).toBe(true);
  const noteText = (i: number) =>
    `Note ${i}: ${i % 2 ? 'Mum needs the spare room' : 'the car is booked on Sunday'}`;
  for (let i = 1; i <= 45; i++)
    await post(`/api/v1/groups/${groupId}/messages`, {
      content: noteText(i),
      addressed: [],
      operationId: crypto.randomUUID(),
    });
  const olderAsk = '@InvestBot plan dinners for the week, four of us from Saturday';
  await post(`/api/v1/groups/${groupId}/messages`, {
    content: olderAsk,
    addressed: [bot.id],
    operationId: crypto.randomUUID(),
  });
  await page.goto(`${BASE}/g/${groupId}`);
  await expect(page.getByText('mushroom risotto')).toBeVisible({ timeout: 20_000 });
  const older = (await transcript()).items.find(
    (item) => item.kind === 'bot' && item.body.includes('mushroom risotto'),
  )!;
  expect(older.runId).toBeTruthy();
  const windowPath = (runId: string) =>
    `/api/v1/groups/${groupId}/windows/${encodeURIComponent(runId)}`;
  const olderWindow = (
    (await (await page.request.get(`${BASE}${windowPath(older.runId!)}`)).json()) as {
      data: GroupWindowView;
    }
  ).data;
  const shown = [...Array.from({ length: 39 }, (_, i) => noteText(i + 7)), olderAsk];
  const leftOut = Array.from({ length: 6 }, (_, i) => noteText(i + 1));
  expect(olderWindow.shown.map((message) => message.text)).toEqual(shown);
  expect(olderWindow.leftOut.map((message) => message.text)).toEqual(leftOut);
  expect(olderWindow.memory.allowed.map((entry) => entry.title)).toEqual(['Household rota']);
  const history = page.locator('#group-transcript');
  const jump = page.getByRole('button', { name: 'Jump to latest' });
  await history.evaluate((element) => (element.scrollTop = 240));
  await expect(jump).toBeVisible();
  const reading = await history.evaluate((element) => element.scrollTop);
  const laterTraffic = 'Later traffic: the spare room is ready';
  const laterAsk = '@InvestBot which boiler quote should we take?';
  for (const [content, addressed] of [
    [laterTraffic, []],
    [laterAsk, [bot.id]],
  ] as const)
    await post(`/api/v1/groups/${groupId}/messages`, {
      content,
      addressed,
      operationId: crypto.randomUUID(),
    });
  await expect(
    page.getByText('the two quotes disagree on the flue', { exact: false }),
  ).toBeVisible();
  expect(await history.evaluate((element) => element.scrollTop)).toBe(reading);
  await jump.click();
  await expect(history).toBeFocused();
  await expect
    .poll(() =>
      history.evaluate(
        (element) => element.scrollHeight - element.scrollTop - element.clientHeight,
      ),
    )
    .toBeLessThanOrEqual(1);
  await expect(jump).toHaveCount(0);
  const field = page.locator('#group-composer');
  await field.fill('Keep writing');
  await history.getByRole('button', { name: 'Reply', exact: true }).last().click();
  await expect(field).toBeFocused();
  await page.getByRole('button', { name: 'Cancel reply' }).click();
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('Keep writing');
  await field.clear();
  const later = (await transcript()).items.find(
    (item) => item.kind === 'bot' && item.body.includes('the two quotes disagree on the flue'),
  )!;
  expect(later.runId).toBeTruthy();
  expect(later.runId).not.toBe(older.runId);
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes(`/groups/${groupId}/windows/`))
      requests.push(new URL(request.url()).pathname);
  });

  for (const { size, scheme } of LOOKS) {
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: scheme });
    const shot = async (name: string) => {
      await page.evaluate(() =>
        Promise.allSettled(document.getAnimations().map((a) => a.finished)),
      );
      await page.screenshot({ path: join(EVIDENCE, `${size.width}-${scheme}-${name}.png`) });
    };
    const reply = page.getByLabel('InvestBot said').filter({ hasText: 'mushroom risotto' });
    await reply.getByRole('button', { name: 'More actions' }).click();
    await shot('menu');
    await page
      .getByRole('menuitem', { name: 'What this bot saw' })
      .or(page.getByRole('button', { name: 'What this bot saw' }))
      .first()
      .click();
    const sheet = page.getByRole('dialog', { name: 'What this bot saw' });
    await expect(
      sheet.getByText('46 messages in range. 40 shown to InvestBot, 6 left out.'),
    ).toBeVisible();
    await expect(sheet.getByLabel('Messages given').getByRole('listitem')).toHaveCount(40);
    await expect(sheet.getByLabel('Messages left out').getByRole('listitem')).toHaveCount(6);
    await expect(sheet.getByLabel('Messages given').locator('li > p:last-child')).toHaveText(shown);
    await expect(sheet.getByLabel('Messages left out').locator('li > p:last-child')).toHaveText(
      leftOut,
    );
    await expect(sheet.getByText(laterTraffic, { exact: true })).toHaveCount(0);
    expect(requests).toContain(windowPath(older.runId!));
    expect(requests).not.toContain(windowPath(later.runId!));
    await expect(sheet.getByText('Asked InvestBot')).toBeVisible();
    await expect(sheet.getByText('About you', { exact: true })).toBeVisible();
    const allowed = sheet.locator('ul').filter({ hasText: 'Household rota' });
    await expect(allowed.getByRole('listitem')).toHaveText(['Household rota']);
    await expect(allowed.getByText('About you', { exact: true })).toHaveCount(0);
    const withheld = sheet.locator('ul').filter({ hasText: 'About you' });
    await expect(withheld.getByText('Household rota', { exact: true })).toHaveCount(0);
    await shot('sheet-top');
    await sheet.getByText('Left out', { exact: true }).scrollIntoViewIfNeeded();
    await shot('sheet-left-out');
    await sheet.getByText('Its own memory here').scrollIntoViewIfNeeded();
    await shot('sheet-memory');
    await page.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);
  }

  await page
    .getByLabel('InvestBot said')
    .filter({ hasText: 'the two quotes disagree on the flue' })
    .getByRole('button', { name: 'More actions' })
    .click();
  await page
    .getByRole('menuitem', { name: 'What this bot saw' })
    .or(page.getByRole('button', { name: 'What this bot saw' }))
    .first()
    .click();
  const laterSheet = page.getByRole('dialog', { name: 'What this bot saw' });
  await expect(laterSheet.getByLabel('Messages given').locator('li > p:last-child')).toHaveText([
    laterTraffic,
    laterAsk,
  ]);
  expect(requests).toContain(windowPath(later.runId!));
  await page.keyboard.press('Escape');
  await expect(laterSheet).toHaveCount(0);

  await as(page, 'naledi');
  await page.goto(`${BASE}/g/${groupId}`);
  await page
    .getByLabel('InvestBot said')
    .filter({ hasText: 'mushroom risotto' })
    .getByRole('button', { name: 'More actions' })
    .click();
  await page
    .getByRole('menuitem', { name: 'What this bot saw' })
    .or(page.getByRole('button', { name: 'What this bot saw' }))
    .first()
    .click();
  await expect(
    page.getByRole('dialog', { name: 'What this bot saw' }).getByText('asked by Sam Rivera'),
  ).toBeVisible();
  await expect(
    page
      .getByRole('dialog', { name: 'What this bot saw' })
      .getByLabel('Messages given')
      .locator('li > p:last-child'),
  ).toHaveText(shown);
  expect(problems).toEqual([]);
});

for (const reduced of [false, true]) {
  test(
    `a group quote and its unfinished entrance survive the receipt with ${reduced ? 'reduced' : 'standard'} motion`,
    { tag: '@phone' },
    async ({ page }, info) => {
      await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
      const id = await createGroup(page, `Delivery ${info.project.name} ${reduced}`);
      const path = `/api/v1/groups/${id}/messages`;
      const original = 'Take the early train?';
      const answer = 'Yes, the first one.';
      if (reduced) await addNote(page, id, 'An earlier departure.\n'.repeat(40));
      await addNote(page, id, original);
      await page.goto(`${BASE}/g/${id}`);
      const transcript = page.locator('#group-transcript');
      const own = transcript.locator('[data-sent-message]');
      await own
        .filter({ hasText: original })
        .getByRole('button', { name: 'Reply', exact: true })
        .click();
      const field = page.locator('#group-composer');
      await field.fill(answer);
      await transcript.evaluate((list) => {
        const observer = new MutationObserver(() => {
          const animation = list
            .querySelector('[data-pending-message]')
            ?.getAnimations()
            .find((item) => item.id === 'rise-in');
          if (!animation) return;
          animation.pause();
          animation.currentTime = 40;
          list.dataset.start = String(
            list.querySelector('[data-pending-message]')!.getBoundingClientRect().top,
          );
          observer.disconnect();
        });
        observer.observe(list, { childList: true, subtree: true });
      });
      let release!: () => void;
      const receipt = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route(
        '**' + path,
        async (route) => {
          await receipt;
          await route.continue();
        },
        { times: 1 },
      );
      const pending = transcript.locator('[data-pending-message]');
      const quoted = (message: Locator) =>
        message.getByRole('button', { name: /Go to the message/ });
      let before;
      try {
        await field.press('Enter');
        await expect(pending).toContainText(answer);
        await expect(quoted(pending)).toContainText(original);
        await expect(page.locator('[data-expansion][inert]')).toHaveCount(0);
        if (reduced)
          expect((await pending.boundingBox())?.y).toBeCloseTo(
            Number(await transcript.getAttribute('data-start')),
          );
        before = await quoted(pending).boundingBox();
      } finally {
        release();
      }
      await expect(pending).toHaveCount(0);
      const saved = own.filter({ hasText: answer });
      await expect(saved).toHaveCount(1);
      const after = await quoted(saved).boundingBox();
      expect(after?.height).toEqual(before?.height);
      expect(after?.width).toEqual(before?.width);
      expect(after?.x).toBeCloseTo(before!.x);
      expect(after?.y).toBeCloseTo(before!.y);
      expect(
        await saved.evaluate((row) => {
          const motion = row.getAnimations().find((item) => item.id === 'rise-in');
          motion?.play();
          return motion?.currentTime;
        }),
      ).toBe(40);
      await checkRefusedMessage(transcript, field, '**' + path);
    },
  );
}
