import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { VOICE_PORT } from '../playwright.config';
import { LOAD_WAIT_MS } from '../src/voice/speech-detector';
import { workspace } from './workspace';

const SPEECH = readFileSync(new URL('./fixtures/speech.wav', import.meta.url)).toString('base64');

test.beforeEach(async ({ page }) => {
  await page.addInitScript((speech: string) => {
    const gains: GainNode[] = [],
      voices: GainNode[] = [],
      streams: MediaStream[] = [];
    const clip = Uint8Array.from(atob(speech), (c) => c.charCodeAt(0)).buffer;
    const mic = {
      level: 0.3,
      talking: false,
      gains,
      streams,
      talk() {
        mic.talking = true;
        for (const gain of mic.gains) gain.gain.value = 0.05;
        for (const voice of voices) voice.gain.value = 1;
      },
      pause() {
        mic.talking = false;
        for (const gain of mic.gains) gain.gain.value = mic.level;
        for (const voice of voices) voice.gain.value = 0;
      },
      silent() {
        mic.level = 0;
        for (const gain of mic.gains) gain.gain.value = 0;
      },
      open() {
        return mic.streams.reduce(
          (n, stream) =>
            n + stream.getTracks().filter((track) => track.readyState === 'live').length,
          0,
        );
      },
    };
    Object.assign(window, { __mic: mic });
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const gain = context.createGain();
      gain.gain.value = mic.talking ? 0.05 : mic.level;
      const destination = context.createMediaStreamDestination();
      tone.connect(gain).connect(destination);
      tone.start();
      const voice = context.createGain();
      voice.gain.value = mic.talking ? 1 : 0;
      const source = context.createBufferSource();
      source.buffer = await context.decodeAudioData(clip.slice(0));
      source.loop = true;
      source.connect(voice).connect(destination);
      source.start();
      voices.push(voice);
      mic.gains.push(gain);
      mic.streams.push(destination.stream);
      return destination.stream;
    };
  }, SPEECH);
});
const BASE = `http://127.0.0.1:${VOICE_PORT}`;
const GROQ = 'gsk_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    if (
      /Failed to load resource: the server responded with a status of (400|402|409)/.test(
        message.text(),
      )
    )
      return;
    problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  void page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) =>
      console.error(`CSP violation: ${event.violatedDirective} ${event.blockedURI}`),
    );
  });
  return problems;
}
async function reset(page: Page) {
  for (const provider of ['groq', 'deepgram'])
    expect(
      (
        await page.request.post(`${BASE}/api/v1/voice/keys/remove`, { data: { provider } })
      ).status(),
    ).toBe(200);
  expect(
    (
      await page.request.post(`${BASE}/api/v1/voice/settings`, {
        data: {
          ttsEngine: 'browser',
          callEngine: 'call-classic',
          speed: 1,
          autoRead: false,
          voice: 'aura-2-thalia-en',
        },
      })
    ).status(),
  ).toBe(200);
  expect(
    (
      await page.request.post(`${BASE}/api/v1/budgets`, {
        data: { source: 'speech', monthlyUsd: null },
      })
    ).status(),
  ).toBe(200);
}
const addKey = async (page: Page, provider: string, key: string) =>
  expect(
    (await page.request.post(`${BASE}/api/v1/voice/keys`, { data: { provider, key } })).status(),
  ).toBe(200);

async function fakeSpeech(page: Page) {
  await page.addInitScript(() => {
    const spoken: { text: string; rate: number }[] = [];
    let current: {
      onend: (() => void) | null;
      onerror: ((e: { error: string }) => void) | null;
    } | null = null;
    const state = { paused: false };
    const synth = {
      getVoices: () => [{ name: 'Fixture Voice', lang: 'en-GB', default: true }],
      speak(u: {
        text: string;
        rate: number;
        onend: (() => void) | null;
        onerror: ((e: { error: string }) => void) | null;
      }) {
        spoken.push({ text: u.text, rate: u.rate });
        current = u;
      },
      cancel() {
        const c = current;
        current = null;
        c?.onerror?.({ error: 'canceled' });
      },
      pause() {
        state.paused = true;
      },
      resume() {
        state.paused = false;
      },
      addEventListener() {},
      removeEventListener() {},
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    (window as unknown as Record<string, unknown>).SpeechSynthesisUtterance = function (
      this: Record<string, unknown>,
      text: string,
    ) {
      Object.assign(this, { text, rate: 1, voice: null, lang: '', onend: null, onerror: null });
    };
    Object.assign(window, {
      __spoken: spoken,
      __speech: state,
      __finishSpeech: () => {
        const c = current;
        current = null;
        c?.onend?.();
      },
    });
  });
}
const spokenOf = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __spoken: { text: string; rate: number }[] }).__spoken,
  );

type State = {
  bots: { id: string; name: string }[];
  chats: { id: string; botId: string; parentId: string | null }[];
};
async function openChat(page: Page, name = 'ButlerBot') {
  const state = await workspace<State>(page, '', BASE);
  const bot = state.bots.find((b) => b.name === name)!;
  const chat = state.chats.find((c) => c.botId === bot.id && !c.parentId)!;
  await page.goto(`${BASE}/b/${bot.id}/c/${chat.id}`);
  if (name === 'ButlerBot')
    await expect(page.getByRole('article', { name: /said$/ }).first()).toBeVisible();
  else await expect(page.getByLabel(`Message ${name}`)).toBeVisible();
  return { bot, chat };
}

type Mic = { talk(): void; pause(): void; silent(): void; open(): number };
const micOpen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __mic: Mic }).__mic.open());
async function talkUntil(page: Page, heard: Locator) {
  await page.evaluate(() => (window as unknown as { __mic: Mic }).__mic.talk());
  await expect(heard).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => (window as unknown as { __mic: Mic }).__mic.pause());
}
const micSilent = (page: Page) =>
  page.evaluate(() => (window as unknown as { __mic: Mic }).__mic.silent());
const finishSpeech = (page: Page) =>
  page.evaluate(() => (window as unknown as { __finishSpeech: () => void }).__finishSpeech());
const strip = (page: Page, phase?: string) =>
  page.locator(phase ? `[data-voice-mode="${phase}"]` : '[data-voice-mode]');
function countMessages(page: Page): string[] {
  const posts: string[] = [];
  page.on('request', (r) => {
    if (
      r.method() === 'POST' &&
      /^\/api\/v1\/chats\/[^/]+\/messages$/.test(new URL(r.url()).pathname)
    )
      posts.push(r.postData() ?? '');
  });
  return posts;
}

test('voice mode: it listens, sends when you pause, reads the reply, listens again, and Esc ends it with the microphone off', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await reset(page);
  await addKey(page, 'groq', GROQ);
  await fakeSpeech(page);
  await openChat(page, 'InvestBot');
  await micSilent(page);
  const posts = countMessages(page);
  let deliver = () => {};
  const held = new Promise<void>((resolve) => (deliver = resolve));
  await page.route('**/vad/*.onnx', async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Start voice mode' }).click();
  await expect(strip(page, 'listening')).toBeVisible();
  await expect.poll(() => micOpen(page)).toBe(1);
  await expect(strip(page, 'listening').getByText('Waiting for the microphone')).toBeVisible();
  deliver();
  await expect(strip(page, 'listening').getByText('Listening', { exact: true })).toBeVisible({
    timeout: LOAD_WAIT_MS + 5_000,
  });
  expect(await micOpen(page)).toBe(1);
  await talkUntil(page, strip(page, 'listening').getByText(/sends when you pause/));
  await expect.poll(() => posts.length, { timeout: 20_000 }).toBe(1);
  expect(JSON.parse(posts[0]!).text).toBe('Book the dentist for Tuesday.');
  await expect(page.getByText('Book the dentist for Tuesday.').first()).toBeVisible({
    timeout: 20_000,
  });
  await expect
    .poll(
      async () => {
        const spoken = (await spokenOf(page)).map((s) => s.text).join(' ');
        if (!spoken.includes('Got it') && spoken.trim().length > 0) await finishSpeech(page);
        return spoken;
      },
      { timeout: 30_000 },
    )
    .toContain('Got it');
  await expect(strip(page, 'speaking').getByText(/talk to interrupt/)).toBeVisible();
  expect(await micOpen(page)).toBe(1);
  await expect
    .poll(
      async () => {
        await finishSpeech(page);
        return strip(page, 'listening').count();
      },
      { timeout: 10_000 },
    )
    .toBe(1);
  expect((await spokenOf(page)).map((s) => s.text).join(' ')).toContain('report back.');
  expect(await micOpen(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(strip(page)).toHaveCount(0);
  expect(await micOpen(page)).toBe(0);
  expect(posts.length).toBe(1);
  await reset(page);
  expect(problems).toEqual([]);
});

test('voice mode: talking over the reply stops it, and the new words are sent', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await reset(page);
  await addKey(page, 'groq', GROQ);
  await fakeSpeech(page);
  await openChat(page, 'InvestBot');
  await micSilent(page);
  const posts = countMessages(page);
  await page.getByRole('button', { name: 'Start voice mode' }).click();
  await expect(strip(page, 'listening').getByText('Listening', { exact: true })).toBeVisible({
    timeout: LOAD_WAIT_MS + 5_000,
  });
  await talkUntil(page, strip(page, 'listening').getByText(/sends when you pause/));
  await expect.poll(() => posts.length, { timeout: 20_000 }).toBe(1);
  await expect(strip(page, 'speaking').getByText(/talk to interrupt/)).toBeVisible({
    timeout: 30_000,
  });
  await talkUntil(page, strip(page, 'listening').getByText(/sends when you pause/));
  await expect.poll(() => posts.length, { timeout: 20_000 }).toBe(2);
  await page.keyboard.press('Escape');
  await expect(strip(page)).toHaveCount(0);
  expect(await micOpen(page)).toBe(0);
  await reset(page);
  expect(problems).toEqual([]);
});

test('a live call hears you, asks the bot through the chat, says the reply, and Esc hangs up with the microphone off', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await reset(page);
  expect(
    (
      await page.request.post(`${BASE}/api/v1/voice/settings`, {
        data: { callEngine: 'call-cascade' },
      })
    ).status(),
  ).toBe(200);
  await openChat(page, 'InvestBot');
  await micSilent(page);
  const replies = page.getByText(/report back\./);
  const before = await replies.count();
  await page.getByRole('button', { name: 'Start voice mode' }).click();
  await expect(strip(page, 'listening')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => micOpen(page)).toBe(1);
  await page.evaluate(() => (window as unknown as { __mic: Mic }).__mic.talk());
  await page.waitForTimeout(1_000);
  await page.evaluate(() => (window as unknown as { __mic: Mic }).__mic.pause());
  await expect(page.getByText('Call the plumber about the leak.')).toBeVisible({
    timeout: 20_000,
  });
  await expect.poll(() => replies.count(), { timeout: 20_000 }).toBeGreaterThan(before);
  await expect(strip(page, 'listening')).toBeVisible({ timeout: 10_000 });
  expect(await micOpen(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(strip(page)).toHaveCount(0);
  await expect.poll(() => micOpen(page)).toBe(0);
  await reset(page);
  expect(problems).toEqual([]);
});
