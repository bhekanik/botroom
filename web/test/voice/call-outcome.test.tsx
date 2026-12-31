import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { ChatHeader } from '@/chat/ChatHeader';
import * as callsApi from '@/data/calls-api';
import { startRealtimeVoiceClient } from '@/voice/realtime-voice-client';
import { RealtimeCallDetails } from '@/voice/RealtimeCallDetails';
import { voiceMode } from '@/voice/voice-mode-store';
import { BOT, renderInRouter, snapshot, v1, workspaceValue, stubFetch } from '../workspace/harness';

const callId = '11111111-1111-4111-8111-111111111111';

afterEach(() => {
  voiceMode.request(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('the header reports a dropped call as failed and a normal hangup as completed', async () => {
  stubFetch(v1(() => ({})));
  vi.spyOn(callsApi, 'startBotCall').mockResolvedValue({
    call: { id: callId },
  } as Awaited<ReturnType<typeof callsApi.startBotCall>>);
  const end = vi
    .spyOn(callsApi, 'endBotCall')
    .mockResolvedValue({} as Awaited<ReturnType<typeof callsApi.endBotCall>>);
  await renderInRouter(<ChatHeader />, workspaceValue(snapshot({})));

  for (const outcome of ['failed', 'completed'] as const) {
    fireEvent.click(screen.getByRole('button', { name: `Call ${BOT.name}` }));
    await waitFor(() => expect(voiceMode.snapshot().wanted).toBe(true));
    act(() => {
      voiceMode.request(false, outcome);
      voiceMode.request(false);
    });
    expect(end).toHaveBeenLastCalledWith(callId, outcome);
  }
  expect(end).toHaveBeenCalledTimes(2);
});

async function connectClient() {
  const node = () => ({ connect() {}, disconnect() {}, gain: { value: 1 }, onaudioprocess: null });
  class FakeAudioContext {
    currentTime = 0;
    sampleRate = 16_000;
    destination = {};
    resume = async () => {};
    close = async () => {};
    createMediaStreamSource = node;
    createScriptProcessor = node;
    createGain = node;
  }
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    static OPEN = 1;
    static CONNECTING = 0;
    readyState = 1;
    onclose: ((event: { code: number; reason: string }) => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      sockets.push(this);
    }
    send() {}
    close() {}
  }
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('navigator', {
    ...navigator,
    mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }) },
  });
  const errors: Array<[string, boolean]> = [];
  const quiet = () => {};
  const handle = await startRealtimeVoiceClient('chat-1', {
    onPhase: quiet,
    onReady: quiet,
    onLevel: quiet,
    onUserTranscript: quiet,
    onAssistantTranscript: quiet,
    onToolStatus: quiet,
    onError: (message, fatal) => errors.push([message, fatal]),
    onClosed: quiet,
  });
  return { socket: sockets[0]!, errors, handle };
}

test('an unexpected close is a dropped call, and it never hides the first error', async () => {
  const dropped = await connectClient();
  dropped.socket.onclose!({ code: 1006, reason: '' });
  expect(dropped.errors).toEqual([['The call dropped.', true]]);

  const refused = await connectClient();
  const message = 'Add a voice key first.';
  refused.socket.onmessage!({ data: JSON.stringify({ type: 'error', message, fatal: true }) });
  refused.socket.onclose!({ code: 1011, reason: message });
  expect(refused.errors).toEqual([[message, true]]);

  const ended = await connectClient();
  ended.socket.onclose!({ code: 1000, reason: 'Call ended.' });
  expect(ended.errors).toEqual([]);

  const hungUp = await connectClient();
  hungUp.handle.stop();
  hungUp.socket.onclose!({ code: 1005, reason: '' });
  expect(hungUp.errors).toEqual([]);
});

test('live captions follow new turns only while the reader is at the end', () => {
  const turn = (id: string) => ({ id, role: 'user' as const, text: `Said ${id}`, final: true });
  const show = (...ids: string[]) => (
    <RealtimeCallDetails botName={BOT.name} toolStatus={null} turns={ids.map(turn)} />
  );
  const view = render(show('1'));
  fireEvent.click(screen.getByRole('button', { name: /Transcript/ }));
  const list = screen.getByRole('log');
  Object.defineProperty(list, 'clientHeight', { value: 100 });
  Object.defineProperty(list, 'scrollHeight', { value: 500 });

  view.rerender(show('1', '2'));
  expect(list.scrollTop).toBe(500);

  list.scrollTop = 40;
  fireEvent.scroll(list);
  view.rerender(show('1', '2', '3'));
  expect(list.scrollTop).toBe(40);

  list.scrollTop = 390;
  fireEvent.scroll(list);
  view.rerender(show('1', '2', '3', '4'));
  expect(list.scrollTop).toBe(500);
});
