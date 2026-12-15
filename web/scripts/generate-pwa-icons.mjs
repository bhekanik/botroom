import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const OUT = join(import.meta.dirname, '..', 'public', 'icons');
const PORT = Number(process.env.ICON_PORT ?? 4600);
const ICONS = [
  { file: 'icon-192.png', size: 192, kind: 'any' },
  { file: 'icon-512.png', size: 512, kind: 'any' },
  { file: 'icon-maskable-512.png', size: 512, kind: 'maskable' },
  { file: 'apple-touch-icon.png', size: 180, kind: 'apple' },
];

async function launchBrowser() {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return await chromium.launch();
  }
}

mkdirSync(OUT, { recursive: true });
const server = await createServer({
  root: join(import.meta.dirname, '..'),
  configFile: join(import.meta.dirname, '..', 'vite.config.ts'),
  server: { port: PORT, strictPort: true, host: '127.0.0.1' },
  logLevel: 'error',
});
await server.listen();
const browser = await launchBrowser();
try {
  for (const { file, size, kind } of ICONS) {
    const context = await browser.newContext({
      viewport: { width: size, height: size },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
      colorScheme: 'dark',
    });
    const page = await context.newPage();
    await page.goto(`http://127.0.0.1:${PORT}/dev/pwa-icon.html?size=${size}&kind=${kind}`);
    const icon = page.locator('[data-icon]');
    await icon.waitFor();
    await page.waitForSelector('[data-icon] svg');
    await page.waitForTimeout(300);
    await icon.screenshot({ path: join(OUT, file), omitBackground: true });
    await context.close();
    console.log('wrote', file);
  }
} finally {
  await browser.close();
  await server.close();
}
