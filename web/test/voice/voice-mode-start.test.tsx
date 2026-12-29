import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { Recorder } from '@/voice/recorder';
import { SpeechDetector } from '@/voice/speech-detector';
import { voiceKey } from '@/voice/voice-data';
import { voiceMode } from '@/voice/voice-mode-store';
import { VoiceModeDriver } from '@/voice/VoiceModeUi';
import { WorkspaceContext } from '@/workspace-context';
import { BOT, CHAT, snapshot, workspaceValue } from '../workspace/harness';
import { voiceView } from './voice-fixture';

afterEach(() => {
  voiceMode.request(false);
  vi.restoreAllMocks();
});

test('the first tap starts voice mode once and leaving the chat ends it', async () => {
  const client = new QueryClient();
  client.setQueryData(voiceKey, voiceView({ callEngine: 'call-classic' }));
  const start = vi.spyOn(Recorder.prototype, 'start').mockResolvedValue();
  const cancel = vi.spyOn(Recorder.prototype, 'cancel');
  vi.spyOn(SpeechDetector.prototype, 'load').mockResolvedValue(null);
  const chat = render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <WorkspaceContext.Provider value={workspaceValue(snapshot({}))}>
          <VoiceModeDriver
            rows={[]}
            chatId={CHAT.id}
            botName={BOT.name}
            busy={false}
            draftKey={CHAT.id}
          />
        </WorkspaceContext.Provider>
      </QueryClientProvider>
    </StrictMode>,
  );
  act(() => voiceMode.request(true));
  await waitFor(() => expect(voiceMode.snapshot().session.mic).toBe('live'));
  expect(start).toHaveBeenCalledTimes(1);
  expect(voiceMode.snapshot().wanted).toBe(true);
  chat.unmount();
  expect(cancel).toHaveBeenCalled();
  expect(voiceMode.snapshot()).toMatchObject({
    wanted: false,
    session: { phase: 'idle', mic: 'closed' },
  });
});
