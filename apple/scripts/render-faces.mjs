import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const root = join(import.meta.dirname, '..', '..');
const web = join(root, 'web');
const require = createRequire(join(web, 'package.json'));
const { chromium } = require('@playwright/test');
const { createServer } = await import(require.resolve('vite'));
const ASSETS = join(root, 'apple', 'Botroom', 'Assets.xcassets');
const WATCH_ASSETS = join(root, 'apple', 'BotroomWatch', 'Assets.xcassets');
const PORT = Number(process.env.ICON_PORT ?? 4601);

const macSlots = [16, 32, 128, 256, 512].flatMap((points) =>
  [1, 2].map((scale) => ({ points, scale, pixels: points * scale })),
);
const uniqueMacSizes = [...new Set(macSlots.map((slot) => slot.pixels))];

const jobs = [
  {
    rootDir: ASSETS,
    dir: 'AppIcon.appiconset',
    file: 'AppIcon-1024.png',
    size: 1024,
    kind: 'apple',
    mode: 'default',
    theme: 'dark',
    omitBackground: false,
  },
  {
    rootDir: ASSETS,
    dir: 'AppIcon.appiconset',
    file: 'AppIcon-dark-1024.png',
    size: 1024,
    kind: 'apple',
    mode: 'dark',
    theme: 'dark',
    omitBackground: false,
  },
  {
    rootDir: ASSETS,
    dir: 'AppIcon.appiconset',
    file: 'AppIcon-tinted-1024.png',
    size: 1024,
    kind: 'apple',
    mode: 'tinted',
    theme: 'dark',
    omitBackground: false,
  },
  {
    rootDir: WATCH_ASSETS,
    dir: 'AppIcon.appiconset',
    file: 'AppIcon.png',
    size: 1024,
    kind: 'watch',
    mode: 'default',
    theme: 'dark',
    omitBackground: false,
  },
  ...uniqueMacSizes.map((pixels) => ({
    rootDir: ASSETS,
    dir: 'AppIcon.appiconset',
    file: `AppIcon-mac-${pixels}.png`,
    size: pixels,
    kind: 'macos',
    mode: 'default',
    theme: 'dark',
    omitBackground: true,
  })),
];

for (const theme of ['light', 'dark']) {
  for (const scale of [1, 2, 3]) {
    jobs.push({
      rootDir: ASSETS,
      dir: 'WelcomeFace.imageset',
      file: `WelcomeFace-${theme}@${scale}x.png`,
      size: 96 * scale,
      kind: 'face',
      mode: 'default',
      theme,
      omitBackground: true,
    });
  }
}

async function launchBrowser() {
  try {
    return await chromium.launch({ channel: 'chrome' });
  } catch {
    return await chromium.launch();
  }
}

const server = await createServer({
  root: web,
  configFile: join(web, 'vite.config.ts'),
  server: { port: PORT, strictPort: true, host: '127.0.0.1' },
  logLevel: 'error',
});
await server.listen();
const browser = await launchBrowser();
try {
  for (const job of jobs) {
    const out = join(job.rootDir, job.dir);
    mkdirSync(out, { recursive: true });
    const context = await browser.newContext({
      viewport: { width: job.size, height: job.size },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
      colorScheme: job.theme,
    });
    const page = await context.newPage();
    await page.goto(
      `http://127.0.0.1:${PORT}/dev/pwa-icon.html?size=${job.size}&kind=${job.kind}&mode=${job.mode}&theme=${job.theme}`,
    );
    await page.waitForSelector('[data-icon] svg');
    await page.waitForTimeout(job.kind === 'face' ? 600 : 200);
    await page.locator('[data-icon]').screenshot({
      path: join(out, job.file),
      omitBackground: job.omitBackground,
    });
    await context.close();
    console.log('wrote', job.dir, job.file);
  }
} finally {
  await browser.close();
  await server.close();
}

const iconDir = join(ASSETS, 'AppIcon.appiconset');
writeFileSync(
  join(iconDir, 'Contents.json'),
  JSON.stringify(
    {
      images: [
        { filename: 'AppIcon-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' },
        {
          appearances: [{ appearance: 'luminosity', value: 'dark' }],
          filename: 'AppIcon-dark-1024.png',
          idiom: 'universal',
          platform: 'ios',
          size: '1024x1024',
        },
        {
          appearances: [{ appearance: 'luminosity', value: 'tinted' }],
          filename: 'AppIcon-tinted-1024.png',
          idiom: 'universal',
          platform: 'ios',
          size: '1024x1024',
        },
        ...macSlots.map(({ points, scale, pixels }) => ({
          filename: `AppIcon-mac-${pixels}.png`,
          idiom: 'mac',
          scale: `${scale}x`,
          size: `${points}x${points}`,
        })),
      ],
      info: { author: 'xcode', version: 1 },
    },
    null,
    2,
  ),
);
writeFileSync(
  join(ASSETS, 'WelcomeFace.imageset', 'Contents.json'),
  JSON.stringify(
    {
      images: ['light', 'dark'].flatMap((theme) =>
        [1, 2, 3].map((scale) => ({
          filename: `WelcomeFace-${theme}@${scale}x.png`,
          idiom: 'universal',
          scale: `${scale}x`,
          ...(theme === 'dark' ? { appearances: [{ appearance: 'luminosity', value: 'dark' }] } : {}),
        })),
      ),
      info: { author: 'xcode', version: 1 },
    },
    null,
    2,
  ),
);
