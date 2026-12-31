import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Attention } from '@/data';
import { notifications } from '@/notifications';

const getNotifications = vi.fn();
const getSubscription = vi.fn();
const postMessage = vi.fn();
const showWindow = vi.fn();
let raised: { title: string; onclick?: () => void; close: () => void }[];

const attention = (...targets: string[]): Attention => ({
  context: 'session-1',
  count: targets.length,
  items: targets.map((target) => ({ chatId: 'chat-1', target, kind: 'input', eventId: null })),
  chats: [],
  received: [],
  unread: [],
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(async () => {
  raised = [];
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {
      getRegistration: async () => ({
        active: { postMessage },
        pushManager: { getSubscription },
        getNotifications,
      }),
    },
  });
  vi.stubGlobal(
    'Notification',
    Object.assign(
      function (this: (typeof raised)[number], title: string) {
        this.title = title;
        this.close = () => {};
        raised.push(this);
      },
      { permission: 'granted', requestPermission: async () => 'granted' },
    ),
  );
  await notifications.enable(null);
  notifications.notifyForAttention(attention());
  await notifications.enable('session-1');
  await settle();
  vi.clearAllMocks();
});

afterEach(() => {
  notifications.reset();
  delete window.botroomLinux;
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.unstubAllGlobals();
});

test('a device without a push subscription raises the alert and never reads the pushed ones', async () => {
  getSubscription.mockResolvedValue(null);
  notifications.notifyForAttention(attention('card-1'));
  await settle();
  expect(raised).toHaveLength(1);
  expect(getNotifications).not.toHaveBeenCalled();
  expect(postMessage).not.toHaveBeenCalled();
});

test('a device with a push subscription still clears the pushed alerts that no longer wait', async () => {
  const answered = { data: { kind: 'needs-you', cardId: 'old' }, close: vi.fn() };
  const open = { data: { kind: 'needs-you', cardId: 'card-1' }, close: vi.fn() };
  getSubscription.mockResolvedValue({ endpoint: 'https://push.example.test/1' });
  getNotifications.mockResolvedValue([answered, open]);
  notifications.notifyForAttention(attention('card-1'));
  await settle();
  expect(answered.close).toHaveBeenCalledOnce();
  expect(open.close).not.toHaveBeenCalled();
  expect(postMessage).toHaveBeenCalledOnce();
});

test('the Linux app notifies until someone turns it off, and a browser waits to be asked', () => {
  notifications.reset();
  expect(notifications.get().enabled).toBe(false);
  window.botroomLinux = {
    showWindow,
    setWaiting: () => {},
    onOpenPath: () => () => {},
    onWriteMessage: () => () => {},
  };
  notifications.reset();
  expect(notifications.get().enabled).toBe(true);
  notifications.disable();
  expect(JSON.parse(localStorage.getItem('botroom.notifications')!).enabled).toBe(false);
});

test('a start stays quiet about replies that already waited, and tells about the next one', () => {
  const reply = (target: string, eventId: number): Attention['items'][number] => ({
    chatId: 'chat-1',
    target,
    kind: 'result',
    eventId,
  });
  notifications.reset();
  window.botroomLinux = {
    showWindow,
    setWaiting: () => {},
    onOpenPath: () => () => {},
    onWriteMessage: () => () => {},
  };
  notifications.reset();
  notifications.notifyForAttention({ ...attention(), items: [reply('old', 1)] });
  expect(raised).toHaveLength(0);
  notifications.notifyForAttention({ ...attention(), items: [reply('old', 1), reply('new', 2)] });
  expect(raised).toHaveLength(1);
});

test('a start tells about a question that waits, also behind an old reply', () => {
  window.botroomLinux = {
    showWindow,
    setWaiting: () => {},
    onOpenPath: () => () => {},
    onWriteMessage: () => () => {},
  };
  const onOpen = vi.fn();
  notifications.reset();
  notifications.notifyForAttention(
    {
      ...attention(),
      items: [
        { chatId: 'chat-1', target: 'old', kind: 'result', eventId: 1 },
        ...attention('card-1').items,
      ],
    },
    { chats: [{ id: 'chat-1', botId: 'bot-1' }] as never, onOpen },
  );
  expect(raised).toHaveLength(1);
  raised[0]!.onclick!();
  expect(onOpen).toHaveBeenCalledWith('/b/bot-1/c/chat-1?card=card-1');
});

test('a click in the Linux app shows the window before it opens the conversation', () => {
  getSubscription.mockResolvedValue(null);
  window.botroomLinux = {
    showWindow,
    setWaiting: () => {},
    onOpenPath: () => () => {},
    onWriteMessage: () => () => {},
  };
  const onOpen = vi.fn();
  notifications.notifyForAttention(attention('card-1'), {
    chats: [{ id: 'chat-1', botId: 'bot-1' }] as never,
    onOpen,
  });
  raised[0]!.onclick!();
  expect(showWindow).toHaveBeenCalledOnce();
  expect(onOpen).toHaveBeenCalledWith('/b/bot-1/c/chat-1?card=card-1');
  expect(showWindow.mock.invocationCallOrder[0]).toBeLessThan(onOpen.mock.invocationCallOrder[0]!);
});
