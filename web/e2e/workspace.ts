import type { Page } from '@playwright/test';

export async function workspace<T = unknown>(page: Page, query = '', base = ''): Promise<T> {
  const response = await page.request.get(`${base}/api/v1/workspace${query}`, { maxRetries: 1 });
  return ((await response.json()) as { data: T }).data;
}
