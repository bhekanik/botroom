import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const OUT = process.env.GROUP_CANVAS_OUT;
const EVIDENCE = process.env.GROUP_EVIDENCE;
const BASE = process.env.GROUP_BASE ?? 'http://127.0.0.1:4471/dev/group-comps.html';
if (!OUT || !EVIDENCE) throw new Error('Set GROUP_CANVAS_OUT and GROUP_EVIDENCE');
mkdirSync(join(OUT, 'faces'), { recursive: true });
mkdirSync(EVIDENCE, { recursive: true });
for (const f of readdirSync(join(OUT, 'faces'))) rmSync(join(OUT, 'faces', f));

const ROWS = [
  {
    key: 'A',
    title: 'A: Group chat',
    boards: [
      {
        file: 'Main.dc.html',
        board: 'chat',
        theme: 'light',
        w: 1440,
        h: 900,
        title: 'A · Group chat, desktop light',
      },
      {
        file: 'A-chat-dark.dc.html',
        board: 'chat',
        theme: 'dark',
        w: 1440,
        h: 900,
        title: 'A · Group chat, desktop dark',
      },
      {
        file: 'A-chat-phone.dc.html',
        board: 'phone',
        theme: 'light',
        w: 390,
        h: 844,
        title: 'A · Group chat, phone light',
      },
    ],
  },
  {
    key: 'B',
    title: 'B: Making, sharing and keeping groups',
    boards: [
      {
        file: 'B-create.dc.html',
        board: 'create',
        theme: 'dark',
        w: 1440,
        h: 900,
        title: 'B · New group',
      },
      {
        file: 'B-share-bot.dc.html',
        board: 'share',
        theme: 'light',
        w: 1440,
        h: 900,
        title: 'B · Share a bot',
      },
      {
        file: 'B-group-settings.dc.html',
        board: 'settings',
        theme: 'light',
        w: 1440,
        h: 900,
        title: 'B · Group settings',
      },
      {
        file: 'B-tidy-notice.dc.html',
        board: 'tidy',
        theme: 'dark',
        w: 1440,
        h: 900,
        title: 'B · Tidied in 2 days',
      },
      {
        file: 'B-sidebar.dc.html',
        board: 'sidebar',
        theme: 'light',
        w: 680,
        h: 900,
        title: 'B · Sidebar with groups',
      },
    ],
  },
];

const selfClose = (html) => html.replace(/(<img [^>]*[^/])>/g, '$1 />');
const page_ = (title, w, h, bg, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet><style>body{margin:0}</style><link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&amp;display=swap"></helmet>
<div style="width: ${w}px; height: ${h}px; position: relative; overflow: hidden; background-color: ${bg}; font-family: 'Geist', ui-sans-serif, system-ui, sans-serif;">
${body}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":${w},"height":${h}}}'>
class Component extends DCLogic { renderVals() { return {}; } }
</script>
</body>
</html>
`;

const browser = await chromium.launch({ channel: 'chrome' });
const boards = {},
  order = [],
  notes = {},
  errors = [];
const faces = new Set();
const ROW_GAP = 500;

async function open(url, w, h, { reduced = true, dsf = 1 } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    deviceScaleFactor: dsf,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  const page = await ctx.newPage();
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${url}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`${url}: ${e.message}`));
  await page.goto(url);
  return { ctx, page };
}

for (const [row, r] of ROWS.entries()) {
  const y = row * (900 + ROW_GAP);
  notes[`row${r.key}`] = { x: 0, y: y - 260, text: r.title, kind: 'title1', maxW: 7500 };
  let x = 0;
  for (const b of r.boards) {
    const url = `${BASE}?board=${b.board}&theme=${b.theme}`;
    const { ctx, page } = await open(url, b.w, b.h);
    await page.waitForTimeout(2600);
    const { html, faces: cut } = await page.evaluate(() => window.__exportArtboard());
    await page.screenshot({ path: join(EVIDENCE, `${b.file.replace('.dc.html', '')}-still.png`) });
    await ctx.close();
    for (const [key, svg] of Object.entries(cut)) {
      writeFileSync(join(OUT, 'faces', `${key}.svg`), svg);
      faces.add(key);
    }
    const bg = b.theme === 'dark' ? '#0f0f11' : '#fafaf9';
    writeFileSync(join(OUT, b.file), page_(b.title, b.w, b.h, bg, selfClose(html)));
    boards[b.file] = { x, y, w: b.w, h: b.h, title: b.title };
    order.push(b.file);
    x += b.w + 80;
  }
}

writeFileSync(
  join(OUT, 'canvas.json'),
  JSON.stringify(
    {
      v: 3,
      createdOnFiles: { v: 1, at: new Date().toISOString() },
      title: 'Botroom group chats',
      launch: { view: 'canvas' },
      pages: [],
      boards,
      order,
      notes,
      designSystems: [],
    },
    null,
    2,
  ),
);

for (const r of ROWS)
  for (const b of r.boards) {
    const { ctx, page } = await open(`${BASE}?board=${b.board}&theme=${b.theme}`, b.w, b.h, {
      reduced: false,
      dsf: b.w < 500 ? 2 : 1,
    });
    await page.waitForTimeout(3000);
    await page.screenshot({ path: join(EVIDENCE, `${b.file.replace('.dc.html', '')}-live.png`) });
    await ctx.close();
  }
{
  const { ctx, page } = await open(`${BASE}?board=phone&theme=dark`, 390, 844, {
    reduced: false,
    dsf: 2,
  });
  await page.waitForTimeout(3000);
  await page.screenshot({ path: join(EVIDENCE, 'A-chat-phone-dark-live.png') });
  await ctx.close();
}
await browser.close();
console.log('faces', faces.size);
console.log(errors.length ? errors.join('\n') : 'no console errors');
