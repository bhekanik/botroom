import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const OUT = join(import.meta.dirname, '..', 'public', 'icons');
const SITE = join(import.meta.dirname, '..', '..', 'site');
const PORT = Number(process.env.ICON_PORT ?? 4600);
const ICONS = [
  { file: 'favicon.svg', size: 16, kind: 'any' },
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
    if (file === 'favicon.svg') {
      const svg = await icon.locator('svg').evaluate((node) => {
        for (const attr of ['class', 'role', 'aria-label', 'width', 'height'])
          node.removeAttribute(attr);
        return node.outerHTML;
      });
      writeFileSync(join(OUT, '..', file), svg + '\n');
      copyFileSync(join(OUT, '..', file), join(SITE, file));
    } else {
      await icon.screenshot({ path: join(OUT, file), omitBackground: true });
      if (file === 'icon-192.png')
        copyFileSync(join(OUT, file), join(SITE, 'assets', 'favicon.png'));
      if (kind === 'apple') copyFileSync(join(OUT, file), join(SITE, 'assets', file));
    }
    await context.close();
    console.log('wrote', file);
  }
} finally {
  await browser.close();
  await server.close();
}
