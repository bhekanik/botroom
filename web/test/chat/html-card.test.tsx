import { act, waitFor } from '@testing-library/react';
import { HtmlCard } from '@/chat/cards/HtmlCard';
import { composerKey, drafts } from '@/data';
import { renderInRouter, snapshot, stubFetch, workspaceValue } from '../workspace/harness';

afterEach(() => {
  drafts.clear();
  vi.unstubAllGlobals();
});

const chatState = (canSend = true) =>
  snapshot({
    chats: [
      {
        id: 'here',
        botId: 'bot',
        title: 'Cards',
        parentId: null,
        created: '2026-11-01T00:00:00Z',
        busy: false,
        lastRunStatus: 'completed',
        access: { mine: true, canSend },
      },
    ],
  });

test('scripted cards can prefill the composer draft without auto-sending', async () => {
  const { posts } = stubFetch(async (path) =>
    path.startsWith('/api/v1/pages?')
      ? { pages: [], expiryDays: 30, networkAllowed: true, pagesHost: null }
      : {},
  );
  const { container } = await renderInRouter(
    <HtmlCard
      chatId="here"
      callId="c1"
      entryId={2}
      title="Budget"
      html="<button data-prompt='Break down groceries'>Details</button>"
      height={null}
      scripts
    />,
    workspaceValue(chatState(true)),
  );
  await waitFor(() => expect(container.querySelector('iframe[data-html-frame]')).toBeTruthy());
  const frame = container.querySelector('iframe[data-html-frame]') as HTMLIFrameElement;

  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', {
        source: frame.contentWindow,
        data: { type: 'botroom-card-prompt', prompt: 'Break down groceries' },
      }),
    );
  });

  expect(drafts.get(composerKey('here'))).toBe('Break down groceries');
  expect(posts().filter((call) => call.path.includes('/messages'))).toEqual([]);
});
