import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test } from './fresh-bot';
import type { UserSkill } from '../../contracts/generated/api-types.generated.ts';

const EVIDENCE = join(
  process.env.E2E_EVIDENCE ?? join(import.meta.dirname, '../../evidence'),
  'design-gate/skills-20261125',
);
mkdirSync(EVIDENCE, { recursive: true });

const LOOKS = [
  { size: { width: 1440, height: 900 }, scheme: 'dark', tag: 'desktopdark' },
  { size: { width: 390, height: 844 }, scheme: 'dark', tag: 'phonedark' },
] as const;

async function send(page: Page, botName: string, text: string) {
  const field = page.getByLabel(`Message ${botName}`);
  await field.fill(text);
  await field.press('Enter');
}

test('a draft that names a skill you have shows what changes, and saving writes the next version', async ({
  page,
  freshBot,
  baseURL,
}, { repeatEachIndex, retry }) => {
  test.setTimeout(90_000);
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  const origin = baseURL as string;
  for (const { size, scheme, tag } of LOOKS) {
    const attempt = repeatEachIndex || retry ? `${tag}_${repeatEachIndex}_${retry}` : tag;
    const skillName = `Weekly review ${attempt}`;
    await page.setViewportSize(size);
    await page.emulateMedia({ colorScheme: scheme });
    const bot = await freshBot(origin, { prefix: 'ButlerBot' });
    const beforeBody =
      '1. List what shipped.\n2. List what is blocked and why.\n3. Name one thing to do first next week.\n\nRead references/template.md for the layout.';
    const beforeFiles = [
      { path: 'references/template.md', text: '# Weekly review\n\nShipped / Blocked / Next' },
    ];
    const afterBody =
      '1. List what shipped.\n2. List what is blocked and why.\n3. Name one thing to do first next week.\n4. Keep the whole review under one screen.';
    const afterFiles = [
      {
        path: 'references/template.md',
        text: '# Weekly review\n\nShipped / Blocked / Next / Risks',
      },
    ];
    const scope = { all: false, bots: { [bot.id]: true } };
    const seeded = await page.request.post(`${origin}/api/v1/skills/mine`, {
      data: {
        actionId: `seed-${attempt}-${Date.now()}`,
        name: skillName,
        description: 'Use when asked to run the weekly review or to summarise the week.',
        body: beforeBody,
        files: beforeFiles,
        scope,
      },
      headers: { origin },
    });
    expect(seeded.status()).toBe(201);
    const { data: original } = (await seeded.json()) as { data: UserSkill };
    expect(original).toMatchObject({ version: 1, body: beforeBody, fileText: beforeFiles, scope });
    const readSkill = async () => {
      const response = await page.request.get(`${origin}/api/v1/skills/mine/${original.id}`);
      expect(response.status()).toBe(200);
      return ((await response.json()) as { data: UserSkill }).data;
    };
    await page.goto(`${origin}/b/${bot.id}/c/${bot.chatId}`);
    await send(page, bot.name, `Tighten the weekly review for ${attempt}`);
    const card = page.locator('[id^="skill-"]').filter({ hasText: 'Review this change' });
    await expect(card).toBeVisible();
    await expect(card.getByRole('region', { name: 'What changes' })).toContainText(
      'Keep the whole review under one screen.',
    );
    const diff = card.getByRole('region', { name: 'What changes' });
    await expect(
      diff
        .locator('p')
        .filter({ hasText: 'Removed: ' })
        .filter({ hasText: 'Read references/template.md for the layout.' }),
    ).toHaveCount(1);
    await expect(
      diff
        .locator('p')
        .filter({ hasText: 'Added: ' })
        .filter({ hasText: '4. Keep the whole review under one screen.' }),
    ).toHaveCount(1);
    await expect(diff.getByRole('listitem')).toHaveText([/Changed\s*references\/template\.md/]);
    await expect(card.getByRole('button', { name: 'Choose bots' })).toHaveCount(0);
    const beforeConsent = await readSkill();
    expect(beforeConsent).toMatchObject({
      id: original.id,
      version: 1,
      body: beforeBody,
      fileText: beforeFiles,
      scope,
    });
    expect(beforeConsent.scope).toEqual(scope);
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)));
    await card.evaluate((element) => {
      element.style.scrollMarginTop = '80px';
      element.scrollIntoView({ block: 'start' });
    });
    await page.screenshot({
      path: join(EVIDENCE, `${size.width}-${scheme}-change-card.png`),
    });
    await card.getByRole('button', { name: 'Save skill' }).click();
    await expect(page.getByText('Skill updated')).toBeVisible();
    await page.screenshot({
      path: join(EVIDENCE, `${size.width}-${scheme}-change-saved.png`),
    });
    const skills = (await (await page.request.get(`${origin}/api/v1/skills/mine`)).json()) as {
      data: { skills: { id: string; name: string; version: number }[] };
    };
    expect(skills.data.skills.filter((s) => s.name === skillName)).toEqual([
      expect.objectContaining({ id: original.id, version: 2 }),
    ]);
    const updated = await readSkill();
    expect(updated).toMatchObject({ id: original.id, version: 2, body: afterBody, scope });
    expect(updated.scope).toEqual(scope);
    expect(updated.fileText).toEqual(afterFiles);
  }
  expect(problems).toEqual([]);
});
