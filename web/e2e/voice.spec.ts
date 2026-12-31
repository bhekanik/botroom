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

async function closeIntoComposer(page: Page, button: Locator, content = button) {
  const firstFrame = await content.evaluateHandle((element) => {
    const strip = element.closest<HTMLElement>('[data-expansion]')!;
    const view = document.querySelector('#transcript')!;
    const stamp = [...view.querySelectorAll('article time')].at(-1)!;
    let gap: number | undefined;
    const resize = new ResizeObserver(() => {
      if (!strip.inert) return;
      resize.disconnect();
      gap = strip.getBoundingClientRect().top - stamp.getBoundingClientRect().bottom;
    });
    resize.observe(view);
    const observer = new MutationObserver(() => {
      if (!strip.inert) return;
      observer.disconnect();
      const motion = strip.getAnimations()[0]!;
      motion.pause();
      motion.currentTime = Number(motion.effect!.getTiming().duration) / 2;
    });
    observer.observe(strip, { attributes: true, attributeFilter: ['inert'] });
    return () => gap;
  });
  await button.click();
  const closing = page.locator('[data-expansion][inert]');
  await expect(closing).toHaveCount(1);
  await expect(closing).toBeInViewport({ ratio: 0.25 });
  expect.soft(await firstFrame.evaluate((gap) => gap())).toBeGreaterThanOrEqual(0);
  await firstFrame.dispose();
  const opacity = await closing.evaluate((strip) => {
    const current = Number(getComputedStyle(strip).opacity);
    for (const motion of strip.getAnimations()) motion.finish();
    return current;
  });
  expect(opacity).toBeGreaterThan(0);
  expect(opacity).toBeLessThan(1);
  await expect(closing).toHaveCount(0);
}

async function trackTimestamp(page: Page) {
  const stamp = page.locator('#transcript article time').last();
  await expect(stamp).toBeInViewport({ ratio: 1 });
  const sample = await stamp.evaluateHandle((element) => {
    const ratios: number[] = [];
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) ratios.push(entry.intersectionRatio);
      },
      { threshold: [0.99999, 1] },
    );
    observer.observe(element);
    return { observer, ratios };
  });
  return async () => {
    const ratios = await sample.evaluate(({ observer, ratios }) => {
      observer.disconnect();
      return ratios;
    });
    expect.soft(Math.min(...ratios)).toBeCloseTo(1, 5);
    await sample.dispose();
  };
}

async function trackVoiceControls(page: Page) {
  const stop = strip(page).getByRole('button', { name: 'Stop', exact: true });
  const sample = await stop.evaluateHandle(async (button) => {
    const field = button.closest('form')!.querySelector('textarea')!;
    const slot = button.closest('[data-expansion]')!;
    await Promise.allSettled(slot.getAnimations().map((animation) => animation.finished));
    const positions = new Set<string>();
    let frame: number;
    function record() {
      const { x, y } = button.getBoundingClientRect();
      positions.add([x, y, field.getBoundingClientRect().y].join(','));
      frame = requestAnimationFrame(record);
    }
    record();
    return () => {
      cancelAnimationFrame(frame);
      return [...positions];
    };
  });
  return async () => {
    const positions = await sample.evaluate((finish) => finish());
    await sample.dispose();
    expect(positions).toHaveLength(1);
  };
}

async function checkVoiceLayout(bar: Locator) {
  const issues = await bar.evaluate((element) => {
    const buttons = [...element.querySelectorAll('button')].map((b) => b.getBoundingClientRect());
    const bounds = element.getBoundingClientRect();
    const clipped = [...element.querySelectorAll<HTMLElement>('[role="status"], .tabular')].filter(
      (text) => {
        const box = text.getBoundingClientRect();
        return (
          text.scrollWidth > text.clientWidth + 1 ||
          box.width === 0 ||
          buttons.some(
            (b) =>
              b.left < box.right && b.right > box.left && b.top < box.bottom && b.bottom > box.top,
          )
        );
      },
    );
    return {
      clipped: clipped.map((text) => text.innerText),
      overflow: buttons.some((b) => b.left < bounds.left || b.right > bounds.right),
    };
  });
  expect.soft(issues).toEqual({ clipped: [], overflow: false });
}

test(
  'Listen keeps playback controls in reach, even at 320 pixels',
  { tag: '@phone' },
  async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
    await reset(page);
    await fakeSpeech(page);
    await openChat(page, 'InvestBot');
    const field = page.getByLabel('Message InvestBot');
    const before = await field.boundingBox();
    const message = page.getByRole('article', { name: 'InvestBot said' }).last();
    if (isMobile) {
      const actions = message.locator('[data-message-actions]').getByRole('button');
      const rows = await actions.evaluateAll((buttons) =>
        buttons.map((button) => button.getBoundingClientRect().y),
      );
      expect(new Set(rows).size).toBe(1);
    }
    const check = await trackTimestamp(page);
    await message.getByRole('button', { name: /Read the message .* aloud/ }).click();
    const bar = page.getByRole('region', { name: 'Read aloud' });
    await bar.getByRole('button', { name: 'Pause reading' }).click();
    const resume = bar.getByRole('button', { name: 'Resume reading' });
    await expect(resume).toBeVisible();
    const paused = await resume.boundingBox();
    await bar.getByRole('button', { name: /Playback speed/ }).click();
    await page.getByRole('button', { name: '1.25×', exact: true }).click();
    await expect(bar.getByRole('button', { name: /Playback speed 1.25×/ })).toBeVisible();
    expect(await resume.boundingBox()).toEqual(paused);
    expect(await bar.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    const controls = bar.getByRole('button');
    await expect(controls).toHaveCount(6);
    for (const button of await controls.all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
      if (isMobile) {
        const target = await button.boundingBox();
        expect(Math.min(target!.height, target!.width)).toBeGreaterThanOrEqual(44);
      }
    }
    await bar.getByRole('button', { name: 'Show spoken script' }).click();
    const script = bar.getByText('Spoken script', { exact: true });
    await expect(script).toBeVisible();
    expect(await resume.boundingBox()).toEqual(paused);
    await closeIntoComposer(page, bar.getByRole('button', { name: 'Hide spoken script' }), script);
    expect(await resume.boundingBox()).toEqual(paused);
    await bar.getByRole('button', { name: 'Show spoken script' }).click();
    await expect(script).toBeVisible();
    await closeIntoComposer(page, bar.getByRole('button', { name: 'Stop reading' }));
    await expect(bar).toHaveCount(0);
    expect(await field.boundingBox()).toEqual(before);
    await check();
  },
);

test(
  'closing dictation and voice mode leaves the field in place and releases the microphone',
  { tag: '@phone' },
  async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
    await reset(page);
    await addKey(page, 'groq', GROQ);
    await fakeSpeech(page);
    await openChat(page, 'InvestBot');
    await micSilent(page);
    const field = page.getByLabel('Message InvestBot');
    const before = await field.boundingBox();
    const posts = countMessages(page);
    const check = await trackTimestamp(page);
    await page.getByRole('button', { name: 'Dictate', exact: true }).click();
    await expect.poll(() => micOpen(page)).toBe(1);
    expect(await field.boundingBox()).toEqual(before);
    const bar = page.getByRole('region', { name: 'Voice dictation' });
    await expect(bar.getByText('Listening')).toBeVisible();
    await checkVoiceLayout(bar);
    await closeIntoComposer(page, page.getByRole('button', { name: 'Cancel dictation' }));
    await expect.poll(() => micOpen(page)).toBe(0);
    await page.getByRole('button', { name: 'Start voice mode' }).click();
    await expect.poll(() => micOpen(page)).toBe(1);
    expect(await field.boundingBox()).toEqual(before);
    await closeIntoComposer(page, strip(page).getByRole('button', { name: 'Stop', exact: true }));
    await expect.poll(() => micOpen(page)).toBe(0);
    expect(await field.boundingBox()).toEqual(before);
    await check();
    expect(posts).toHaveLength(0);
  },
);

test(
  'voice mode: it listens, sends when you pause, reads the reply, listens again, and Esc ends it with the microphone off',
  { tag: '@phone' },
  async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 568 });
    test.setTimeout(90_000);
    const problems = watch(page);
    await reset(page);
    await addKey(page, 'groq', GROQ);
    await fakeSpeech(page);
    await openChat(page, 'InvestBot');
    await micSilent(page);
    const posts = countMessages(page);
    const workers = new Set(page.workers());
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
    await checkVoiceLayout(strip(page, 'listening'));
    const checkPositions = await trackVoiceControls(page);
    deliver();
    await expect(strip(page, 'listening').getByText('Listening', { exact: true })).toBeVisible({
      timeout: LOAD_WAIT_MS + 5_000,
    });
    expect(await micOpen(page)).toBe(1);
    const detectors = page.workers().filter((worker) => !workers.has(worker));
    expect(detectors.map((worker) => new URL(worker.url()).origin)).toEqual([BASE]);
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
    await checkVoiceLayout(strip(page, 'speaking'));
    const pause = strip(page).getByRole('button', { name: 'Pause', exact: true });
    const resume = strip(page).getByRole('button', { name: 'Resume', exact: true });
    await pause.focus();
    await page.keyboard.press('Enter');
    await expect(resume).toBeFocused();
    expect(await micOpen(page)).toBe(0);
    const startMic = await page.evaluateHandle(() => {
      const devices = navigator.mediaDevices;
      const open = devices.getUserMedia.bind(devices);
      const gate = Promise.withResolvers<void>();
      devices.getUserMedia = async (constraints) => {
        await gate.promise;
        return open(constraints);
      };
      return gate.resolve;
    });
    await page.keyboard.press('Enter');
    await expect(pause).toBeFocused();
    await expect(strip(page, 'speaking').getByText('Starting microphone…')).toBeVisible();
    expect(await micOpen(page)).toBe(0);
    await startMic.evaluate((start) => start());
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
    await expect(strip(page, 'listening').getByText('Listening', { exact: true })).toBeVisible();
    expect(await micOpen(page)).toBe(1);
    await checkPositions();
    await page.keyboard.press('Escape');
    await expect(strip(page)).toHaveCount(0);
    expect(await micOpen(page)).toBe(0);
    expect(posts.length).toBe(1);
    await reset(page);
    expect(problems).toEqual([]);
  },
);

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

test('a live call plays the reply outside desk chat and Esc closes the microphone', async ({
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
  const turns: string[] = [];
  page.on('websocket', (socket) => {
    if (new URL(socket.url()).pathname !== '/api/v1/voice/realtime/ws') return;
    socket.on('framereceived', ({ payload }) => {
      if (typeof payload !== 'string') return;
      const event = JSON.parse(payload);
      if (event.final && ['transcript.user', 'transcript.assistant'].includes(event.type))
        turns.push(event.text);
    });
  });
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      start.apply(this, args);
      if (!this.loop && this.buffer?.getChannelData(0).some((sample) => sample !== 0))
        this.addEventListener('ended', () => {
          document.documentElement.dataset.replyPlayed = 'yes';
        });
    };
  });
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
  const heard = 'Call the plumber about the leak.';
  await expect
    .poll(() => turns, { timeout: 20_000 })
    .toEqual([heard, expect.stringMatching(/report back\./)]);
  await expect(page.locator('html')).toHaveAttribute('data-reply-played', 'yes');
  await expect(page.getByText(heard)).toHaveCount(0);
  await expect(replies).toHaveCount(before);
  await expect(strip(page, 'listening')).toBeVisible({ timeout: 10_000 });
  expect(await micOpen(page)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(strip(page)).toHaveCount(0);
  await expect.poll(() => micOpen(page)).toBe(0);
  await reset(page);
  expect(problems).toEqual([]);
});
