import { request } from '@playwright/test';
import type { Page } from '@playwright/test';

export async function nerdView(page: Page, base: string, on: boolean) {
  const context = await request.newContext({ storageState: await page.context().storageState() });
  try {
    const response = await context.post(`${base}/api/v1/settings/view`, {
      data: { nerdView: on },
      headers: { origin: base },
    });
    if (!response.ok()) throw new Error(`Nerd view ${on ? 'on' : 'off'}: ${response.status()}`);
  } finally {
    await context.dispose();
  }
}
