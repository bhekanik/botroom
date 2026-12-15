import { screen } from '@testing-library/react';
import { BotMessage } from '@/chat/MessageRows';
import { renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

vi.mock('@/faces/BotFace', () => ({ BotFace: () => null }));
afterEach(() => vi.unstubAllGlobals());

const SIG = 'b'.repeat(43);
const IMAGE = 'https://img.example.com/heron.png';
const POSTER = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg';
const TEXT = `A heron:\n\n![A grey heron standing in reeds](${IMAGE})\n\n[Herons fishing](https://www.youtube.com/watch?v=dQw4w9WgXcQ)`;
const state = () =>
  snapshot({
    chats: [
      {
        id: 'here',
        botId: 'bot',
        title: 'Birds',
        parentId: null,
        created: '2026-11-01T00:00:00Z',
        busy: false,
        lastRunStatus: 'completed',
        access: { mine: true },
      },
    ],
  });
const reply = (media?: Record<string, string>, text = TEXT) => (
  <BotMessage
    botId="bot"
    botName="Birder"
    chatId="here"
    text={text}
    date={null}
    receivedId={3}
    runStart
    entryId={4}
    media={media}
  />
);

test('video links open their provider and posters use the signed image proxy', async () => {
  stubFetch(async () => ({}));
  const { container } = await renderInRouter(
    reply({ [IMAGE]: SIG, [POSTER]: SIG }),
    workspaceValue(state()),
  );
  const video = await screen.findByRole('link', { name: 'Watch Herons fishing on YouTube' });
  expect(video.getAttribute('href')).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  expect(video.getAttribute('target')).toBe('_blank');
  expect(video.getAttribute('rel')).toBe('noopener noreferrer');
  expect(container.querySelector('iframe')).toBeNull();
  const sources = [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));
  expect(sources.length).toBe(2);
  for (const src of sources) expect(src).toMatch(/^\/api\/v1\/media\/image\?u=/);
  expect(screen.getByRole('img', { name: 'A grey heron standing in reeds' })).toBeTruthy();
});
