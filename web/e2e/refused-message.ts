import { expect, type Locator } from '@playwright/test';

export async function checkRefusedMessage(transcript: Locator, field: Locator, endpoint: string) {
  const page = field.page();
  const error = 'This message could not be sent.';
  const text = 'Should we change the time?';
  await field.fill(text);
  await transcript.evaluate((list) => {
    const observer = new MutationObserver(() => {
      const motion = list.querySelector('[data-returning]')?.firstElementChild?.getAnimations()[0];
      if (!motion) return;
      observer.disconnect();
      motion.pause();
      motion.currentTime = Number(motion.effect!.getTiming().duration) / 2;
    });
    observer.observe(list, { childList: true });
  });
  let release!: () => void;
  const receipt = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    endpoint,
    async (route) => {
      await receipt;
      await route.fulfill({
        status: 400,
        json: { error: { code: 'invalid_input', message: error } },
      });
    },
    { times: 1 },
  );
  const pending = transcript.locator('[data-pending-message]');
  try {
    await field.press('Enter');
    await expect(pending).toContainText(text);
    await pending.evaluate(async (row) => {
      await Promise.all(row.getAnimations().map((motion) => motion.finished));
    });
  } finally {
    release();
  }
  await expect(page.getByRole('alert').filter({ hasText: error })).toBeVisible();
  await expect(pending).toHaveCount(0);
  await expect(field).toHaveValue(text);
  const returning = transcript.locator('[data-returning][inert][aria-hidden=true]');
  await expect(returning).toHaveText(text);
  await returning.evaluate((row) => row.firstElementChild!.getAnimations()[0]!.play());
  await expect(returning).toHaveCount(0);
  await expect(transcript.getByText(text)).toHaveCount(0);
}
