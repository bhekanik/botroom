import { afterEach, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { VoiceSection } from '@/settings/voice/VoiceSection';
import { voiceKey } from '@/voice';
import {
  BOT,
  renderInRouter,
  renderWorkspace,
  snapshot,
  stubFetch,
  v1Error,
  workspaceValue,
} from '../../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => {
  vi.unstubAllGlobals();
});

type P = Record<string, unknown>;
const provider = (id: string, kind: 'tts' | 'stt', extra: P = {}): P => ({
  id,
  kind,
  optionalCredential: false,
  tokenHelp: null,
  deprecation: null,
  caveat: null,
  languages: null,
  label: id,
  price: `${id} costs money`,
  privacy: { status: 'dpa', note: 'Covered.' },
  ownerOnly: false,
  selfHosted: false,
  builtIn: false,
  credential: id,
  credentialLabel: `${id} key`,
  fields: [],
  setup: {
    steps: ['Open the console.', 'Create a key.', 'Copy it.'],
    keysUrl: `https://keys.example/${id}`,
    cost: 'Pennies.',
  },
  state: 'not-set-up',
  reason: `Add your ${id} key.`,
  config: {},
  isDefault: false,
  isFallback: false,
  ...extra,
});
function view(overrides: P = {}) {
  const providers = [
    provider('browser', 'tts', {
      label: 'Browser voice',
      builtIn: true,
      credential: null,
      state: 'ready',
      reason: null,
      isDefault: true,
      privacy: { status: 'no-processor', note: 'Stays on this device.' },
      setup: { steps: ['Nothing to set up.'], cost: 'Free.' },
    }),
    provider('gemini-tts', 'tts', {
      label: 'Gemini TTS',
      credential: 'gemini',
      credentialLabel: 'Gemini API key',
      caveat: 'Use a billed key; free-tier data may be used for training.',
      fields: [
        {
          name: 'voice',
          label: 'Voice',
          type: 'select',
          options: [
            { value: 'Kore', label: 'Kore' },
            { value: 'Puck', label: 'Puck' },
          ],
          default: 'Kore',
        },
      ],
      config: { voice: 'Kore' },
    }),
    provider('groq', 'stt', {
      label: 'Groq Whisper',
      credential: 'groq',
      credentialLabel: 'Groq API key',
      state: 'ready',
      reason: null,
      isDefault: true,
    }),
  ];
  return {
    storage: true,
    premiumAllowed: true,
    sttProvider: 'groq',
    ttsEngine: 'browser',
    callEngine: 'call-auto',
    sttFallback: null,
    ttsFallback: null,
    callFallback: null,
    language: 'auto',
    voice: 'aura-2-thalia-en',
    speed: 1,
    autoRead: false,
    voices: [],
    languages: [
      { value: 'auto', label: 'Detect automatically' },
      { value: 'zu', label: 'isiZulu' },
    ],
    providers,
    ready: {
      stt: { provider: 'groq', ok: true, state: 'ready', reason: null },
      tts: { provider: 'browser', ok: true, state: 'ready', reason: null },
      call: { provider: 'call-auto', ok: true, state: 'ready', reason: null },
    },
    keys: { groq: { connected: true, readable: true, last4: 'abcd' } },
    limits: { maxRecordingSeconds: 120, maxSpeakChars: 2000 },
    cap: { capMicros: null, spentMicros: 0, state: 'ok' },
    ...overrides,
  };
}
function render(
  respond: (path: string, body: unknown) => unknown = () => view(),
  initial: P = view(),
) {
  const stub = stubFetch((path, body) =>
    path === '/api/v1/voice' ? initial : respond(path, body),
  );
  renderWorkspace(<VoiceSection />, workspaceValue(snapshot({ bots: [BOT] })));
  return stub;
}
const row = async (name: RegExp) => {
  await screen.findByRole('region', { name: 'Dictation' });
  return screen
    .getAllByRole('button')
    .find((b) => b.hasAttribute('data-provider') && name.test(b.getAttribute('aria-label') ?? ''))!;
};

test('automatic reading sees only the server-confirmed setting and a refusal can be retried', async () => {
  let refuse!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => (refuse = resolve));
  let autoRead = false;
  let attempts = 0;
  const { calls } = stubFetch((path) => {
    if (path === '/api/v1/voice/settings') {
      if (++attempts === 1) return first;
      autoRead = true;
    }
    return view({ autoRead });
  });
  const { client } = renderWorkspace(<VoiceSection />, workspaceValue(snapshot()));
  const toggle = await screen.findByRole('switch', { name: 'Read replies aloud automatically' });
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(client.getQueryData(voiceKey)).toMatchObject({ autoRead: false });

  refuse(v1Error('Voice settings are unavailable.'));
  await screen.findByText('Voice settings are unavailable.');
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(toggle.getAttribute('aria-busy')).toBe('false'));
  expect(client.getQueryData(voiceKey)).toMatchObject({ autoRead: true });
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  expect(
    calls.filter((call) => call.path === '/api/v1/voice/settings').map((call) => call.body),
  ).toEqual([{ autoRead: true }, { autoRead: true }]);
});

test('saving a key sends its base credential once, then shows only its last four and never the key again', async () => {
  const KEY = 'AIza' + 'k'.repeat(35);
  let saved = false;
  const { posts } = render((path) => {
    if (path === '/api/v1/voice/keys') saved = true;
    return saved
      ? view({ keys: { gemini: { connected: true, readable: true, last4: 'kkkk' } } })
      : view();
  });
  fireEvent.click(await row(/Gemini TTS/));
  const sheet = await screen.findByRole('dialog');
  const field = within(sheet).getByLabelText('Gemini API key') as HTMLInputElement;
  expect(field.type).toBe('password');
  fireEvent.change(field, { target: { value: KEY } });
  const save = within(sheet).getByRole('button', { name: 'Check and save' });
  fireEvent.click(save);
  fireEvent.click(save);
  await waitFor(() =>
    expect(posts().filter((c) => c.path === '/api/v1/voice/keys')).toEqual([
      expect.objectContaining({ body: { provider: 'gemini', key: KEY } }),
    ]),
  );
  await waitFor(() => expect(within(sheet).queryByLabelText('Gemini API key')).toBeNull());
  expect(await within(sheet).findByText(/Gemini API key ending kkkk/)).toBeTruthy();
  expect(document.body.innerHTML.includes(KEY)).toBe(false);
  fireEvent.click(within(sheet).getByRole('button', { name: 'Replace' }));
  expect(within(sheet).getByLabelText<HTMLInputElement>('New gemini api key').value).toBe('');
});

test('removing a key asks first and posts the credential name', async () => {
  const connected = view({ keys: { gemini: { connected: true, readable: true, last4: 'wxyz' } } });
  const { posts } = render(
    (path) => (path === '/api/v1/voice/keys/remove' ? view({ keys: {} }) : connected),
    connected,
  );
  fireEvent.click(await row(/Gemini TTS/));
  const sheet = await screen.findByRole('dialog');
  fireEvent.click(within(sheet).getByRole('button', { name: 'Remove' }));
  expect(posts().filter((c) => c.path === '/api/v1/voice/keys/remove')).toEqual([]);
  fireEvent.click(await screen.findByRole('button', { name: 'Remove key' }));
  await waitFor(() =>
    expect(posts().filter((c) => c.path === '/api/v1/voice/keys/remove')).toEqual([
      expect.objectContaining({ body: { provider: 'gemini' } }),
    ]),
  );
});

test('opening Usage from Voice replaces the current settings page', async () => {
  stubFetch(() => view({ cap: { capMicros: null, spentMicros: 100, state: 'ok' } }));
  const { router } = await renderInRouter(
    <VoiceSection />,
    workspaceValue(snapshot()),
    '/?settings=voice',
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Usage & limits' }));
  await waitFor(() => expect(router.state.location.href).toBe('/?settings=usage'));
  expect(router.history.length).toBe(1);
});
