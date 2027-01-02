import { RUNG1_CONTROL_PORTS, RUNG1_PORTS } from '../playwright.config';
import { expect, test } from './fresh-bot';

test('synthetic clipboard image paste uploads to the server, previews, removes, enforces type limits, and sends attachmentIds', async ({
  page,
  freshBot,
}) => {
  const origin = new URL((await page.goto('/'))!.url()).origin;
  const bot = await freshBot(origin, { prefix: 'Paste' });
  await page.reload();

  await page.locator('[data-bot-row]').filter({ hasText: bot.name }).click();
  await page.waitForURL(/\/b\/[^/]+\/c\//);

  const field = page.getByLabel(`Message ${bot.name}`, { exact: true });
  await expect(field).toBeVisible();
  await field.focus();

  const uploads: { url: string; status: number }[] = [];
  page.on('response', (response) => {
    if (/\/api\/v1\/chats\/[^/]+\/attachments\?/.test(response.url())) {
      uploads.push({ url: response.url(), status: response.status() });
    }
  });

  let sentPayload: { text: string; attachmentIds: string[] } | null = null;
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/api\/v1\/chats\/[^/]+\/messages$/.test(request.url())) {
      sentPayload = request.postDataJSON() as { text: string; attachmentIds: string[] };
    }
  });

  await field.evaluate(async (textarea) => {
    const makeImage = (mime: 'image/png' | 'image/jpeg', fill: string) =>
      new Promise<Blob>((resolve, reject) => {
        const canvas = document.createElement('canvas');
        canvas.width = 4;
        canvas.height = 4;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.fillStyle = fill;
        ctx.fillRect(0, 0, 4, 4);
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Blob creation failed'));
        }, mime);
      });

    const pngBlob = await makeImage('image/png', '#22aa66');
    const jpgBlob = await makeImage('image/jpeg', '#3366cc');
    const dt = new DataTransfer();
    dt.items.add(new File([pngBlob], '', { type: 'image/png' }));
    dt.items.add(new File([jpgBlob], 'image.png', { type: 'image/jpeg' }));
    const paste = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    textarea.dispatchEvent(paste);
  });

  const pngPreview = page.getByRole('img', { name: 'Preview of pasted-photo.png' });
  const jpgPreview = page.getByRole('img', { name: 'Preview of image.jpg' });
  await expect(pngPreview).toBeVisible();
  await expect(jpgPreview).toBeVisible();
  await expect
    .poll(() =>
      pngPreview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    )
    .toBe(true);
  await expect
    .poll(() =>
      jpgPreview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0),
    )
    .toBe(true);
  expect(uploads).toHaveLength(2);
  expect(uploads.every((entry) => entry.status === 201)).toBe(true);

  await page.getByRole('button', { name: 'Remove and delete image.jpg' }).click();
  await expect(jpgPreview).toHaveCount(0);
  await expect(pngPreview).toBeVisible();

  await field.fill('Describe the pasted photo');
  await field.evaluate((textarea) => {
    const dt = new DataTransfer();
    dt.items.add(new File(['webp-bytes'], 'anim.webp', { type: 'image/webp' }));
    const paste = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: dt,
    });
    textarea.dispatchEvent(paste);
  });
  await expect(page.getByText('Only PNG and JPEG photos can be pasted here.')).toBeVisible();
  await expect(field).toHaveValue('Describe the pasted photo');
  expect(uploads).toHaveLength(2);

  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(field).toHaveValue('');
  await expect(pngPreview).toHaveCount(0);
  expect(sentPayload).not.toBeNull();
  expect(sentPayload!.text).toBe('Describe the pasted photo');
  expect(sentPayload!.attachmentIds).toHaveLength(1);

  await page.reload();
  const sentPhoto = page
    .getByRole('article', { name: 'Your message', exact: true })
    .getByRole('img', { name: 'pasted-photo.png' });
  await expect(sentPhoto).toBeVisible();
  await expect
    .poll(() => sentPhoto.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
});

test('pasting and queueing a photo while a bot is working uploads without stopping the run and queues the follow-up', async ({
  page,
  freshBot,
  request,
}, info) => {
  test.setTimeout(45_000);
  const base = `http://127.0.0.1:${RUNG1_PORTS[info.project.name]}`;
  const control = `http://127.0.0.1:${RUNG1_CONTROL_PORTS[info.project.name]}`;
  const release = async (hold: 'think' | 'teammate') =>
    expect((await request.post(`${control}/hold/release/${hold}`)).status()).toBe(204);

  await page.goto(`${base}/`);
  const bot = await freshBot(base, { prefix: 'BusyPaste' });
  await page.reload();
  await page.locator('[data-bot-row]').filter({ hasText: bot.name }).click();
  await page.waitForURL(/\/b\/[^/]+\/c\//);

  const field = page.getByLabel(`Message ${bot.name}`, { exact: true });
  await expect(field).toBeVisible();
  await field.fill('Please write the release notes file for 1.4');
  await field.press('Enter');

  const stopButton = page.getByRole('button', { name: 'Stop working' });
  await expect(stopButton).toBeVisible();

  const uploads: { url: string; status: number }[] = [];
  let queuedPayload: { text: string; attachmentIds: string[] } | null = null;
  page.on('response', (response) => {
    if (/\/api\/v1\/chats\/[^/]+\/attachments\?/.test(response.url())) {
      uploads.push({ url: response.url(), status: response.status() });
    }
  });
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/api\/v1\/chats\/[^/]+\/messages$/.test(req.url())) {
      const payload = req.postDataJSON() as { text: string; attachmentIds: string[] };
      if (payload.text === 'Also inspect this screenshot') queuedPayload = payload;
    }
  });

  await field.focus();
  await field.evaluate(async (textarea) => {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 4;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#dd5522';
    ctx.fillRect(0, 0, 4, 4);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Blob failed'))),
        'image/png',
      );
    });
    const dt = new DataTransfer();
    dt.items.add(new File([pngBlob], '', { type: 'image/png' }));
    textarea.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt }),
    );
  });

  const preview = page.getByRole('img', { name: 'Preview of pasted-photo.png' });
  await expect(preview).toBeVisible();
  await expect
    .poll(() => preview.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
  expect(uploads).toHaveLength(1);
  expect(uploads[0]!.status).toBe(201);
  await expect(stopButton).toBeVisible();

  await page
    .getByRole('article', { name: 'Your message', exact: true })
    .getByRole('button', { name: 'Reply', exact: true })
    .click();
  await field.fill('Also inspect this screenshot');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(field).toHaveValue('');
  await expect(preview).toHaveCount(0);
  const queued = page.getByLabel('Your queued message');
  await expect(queued).toBeVisible();
  await expect(queued).toContainText('Also inspect this screenshot');
  await expect(queued).not.toContainText('Attached private sources');
  await expect(queued.getByRole('button', { name: /Go to the message/ })).toContainText(
    'Please write the release notes file for 1.4',
  );
  expect(queuedPayload).not.toBeNull();
  expect(queuedPayload!.attachmentIds).toHaveLength(1);

  await release('think');
  await release('teammate');
});
