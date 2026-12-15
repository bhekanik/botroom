import test from 'node:test';
import assert from 'node:assert/strict';
import { Type } from '@earendil-works/pi-ai';
import { everydayTools } from '../../server/tools/tools.ts';
import { fake } from '../support/fake.ts';
import { runTools } from '../support/run-tools-fixture.ts';

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const FORECAST = {
  timezone: 'Europe/London',
  current: {
    time: '2026-11-05T13:45',
    temperature_2m: 11.1,
    apparent_temperature: 7.8,
    relative_humidity_2m: 81,
    weather_code: 3,
    wind_speed_10m: 13.3,
    precipitation: 0,
  },
  daily: {
    time: ['2026-11-05'],
    weather_code: [61],
    temperature_2m_max: [11],
    temperature_2m_min: [9],
    precipitation_sum: [3],
    precipitation_probability_max: [80],
  },
};
const weatherFetch = (urls: string[]) => async (url: string | URL | Request) => {
  urls.push(String(url));
  return new URL(url as string).pathname === '/v1/search'
    ? jsonResponse({
        results: [
          {
            name: 'London',
            latitude: 51.5,
            longitude: -0.12,
            admin1: 'England',
            country: 'United Kingdom',
          },
        ],
      })
    : jsonResponse(FORECAST);
};

test('weather answers the owner, names the place it resolved, and sends only the place name outside', async (t) => {
  const urls: string[] = [];
  const { parsed } = await runTools(t, [['weather', { place: 'London', days: 1 }]], {
    everyday: { fetch: weatherFetch(urls) },
  });
  assert.match((parsed[0] as { summary: string }).summary, /^Weather for London, England/);
  assert.deepEqual(
    urls.map((u) => new URL(u).hostname),
    ['geocoding-api.open-meteo.com', 'api.open-meteo.com'],
  );
  assert.ok(
    urls.every((u) => !/Please|work it out/.test(u)),
    'nothing from the conversation is sent',
  );
});

test('public_research returns the completed report and trims helpers even if cloud cleanup fails', async () => {
  let trimmed = 0;
  let closed = 0;
  const warned: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warned.push(args.map(String).join(' '));
  };
  try {
    const tools = everydayTools({
      tool: (_name, _description, _parameters, run) => run as unknown,
      Type,
      deps: fake<Parameters<typeof everydayTools>[0]['deps']>({
        accountOf: () => 'owner',
        policy: { card: () => ({ id: 'card-1' }) },
        startHelperChat: async () => ({ id: 'helper-chat-1' }),
        publicResearch: { bind: () => ({}), assertCurrent: () => ({}) },
        helpers: {
          open: () => {},
          forChat: () => ({ summary: 'Public summary', findings: [], artifacts: [] }),
          closeUnreported: () => {
            closed++;
          },
          trim: () => {
            trimmed++;
          },
        },
        record: { deskOf: () => 'desk-1' },
        submit: async () => ({ wait: async () => {} }),
        cloud: {
          cancelChat: async () => {
            throw new Error('provider pause failed');
          },
        },
      }),
    });
    const handler = tools.publicResearch[0] as unknown as (
      args: { brief: string },
      api: unknown,
      context: unknown,
      chat: { id: string; parentId: null; lineage: string[] },
      bot: { id: string },
      capture: {
        run: { id: string; rootRunId: string; chatId: string; deadline: number };
        taskId: string;
        crossing: { cardId: string };
      },
    ) => Promise<{ summary?: string; integrity?: string; confidentiality?: string }>;
    const result = await handler(
      { brief: 'Check public docs' },
      {},
      {},
      { id: 'desk-1', parentId: null, lineage: [] },
      { id: 'bot-1' },
      {
        run: { id: 'run-1', rootRunId: 'run-1', chatId: 'desk-1', deadline: Date.now() + 60_000 },
        taskId: 'task-1',
        crossing: { cardId: 'card-1' },
      },
    );
    assert.equal(result.summary, 'Public summary');
    assert.equal(result.integrity, 'untrusted');
    assert.equal(result.confidentiality, 'public');
    assert.equal(closed, 1);
    assert.equal(trimmed, 1);
    assert.equal(warned.length, 1);
    assert.match(warned[0]!, /provider pause failed/);
  } finally {
    console.warn = originalWarn;
  }
});
