import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { CallTranscriptDisclosure } from '@/chat/CallTranscriptDisclosure';
import * as callsApi from '@/data/calls-api';
import { voiceMode } from '@/voice/voice-mode-store';
import { VoiceModeBar } from '@/voice/VoiceModeUi';
import { WorkspaceContext } from '@/workspace-context';
import { BOT, snapshot, workspaceValue } from '../workspace/harness';

afterEach(() => {
  voiceMode.request(false);
  vi.restoreAllMocks();
});

test('realtime VoiceModeBar renders elapsed timer, lookup pill, and user + assistant live transcript', () => {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <WorkspaceContext.Provider value={workspaceValue(snapshot({}))}>
        <VoiceModeBar botName={BOT.name} />
      </WorkspaceContext.Provider>
    </QueryClientProvider>,
  );

  act(() => {
    voiceMode.request(true);
    voiceMode.setRealtime(true);
    voiceMode.publish({
      phase: 'speaking',
      mic: 'live',
      heard: false,
      paused: null,
      turns: 1,
      interruptible: true,
      stopped: null,
    });
    voiceMode.setToolStatus('Checking your calendar');
    voiceMode.pushTranscriptTurn('assistant', 'Hi, got a few minutes for your briefing?', true);
    voiceMode.pushTranscriptTurn('user', 'Yes, check my evening meetings too.', true);
  });

  expect(screen.getByText('Checking your calendar')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('log', { name: 'Live call transcript' })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: /Transcript \(2\)/i }));
  expect(screen.getByRole('log', { name: 'Live call transcript' })).toBeTruthy();
  expect(screen.getByText('Hi, got a few minutes for your briefing?')).toBeTruthy();
  expect(screen.getByText('Yes, check my evening meetings too.')).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: /Transcript \(2\)/i }));
  expect(screen.queryByRole('log', { name: 'Live call transcript' })).toBeNull();
});

test('CallTranscriptDisclosure loads saved transcript on expand and recovers from fetch error', async () => {
  const client = new QueryClient();
  const readSpy = vi
    .spyOn(callsApi, 'readBotCall')
    .mockRejectedValueOnce(new Error('Network unavailable'))
    .mockResolvedValueOnce({
      call: {
        id: '11111111-1111-4111-8111-111111111111',
        botId: BOT.id,
        botName: BOT.name,
        chatId: 'chat-1',
        trigger: 'schedule',
        target: 'sched-1',
        status: 'ended',
        endReason: 'completed',
        answeredDevice: null,
        reason: 'Noon briefing',
        createdAt: 1_700_000_000_000,
        ringingAt: null,
        answeredAt: 1_700_000_001_000,
        endedAt: 1_700_000_061_000,
        engine: 'openai-live',
        durationSec: 60,
        turnCount: 2,
        hasTranscript: true,
      },
      transcript: [
        { role: 'assistant', text: 'First item is your evening sync.', at: 1_700_000_010_000 },
        { role: 'user', text: 'Please move it to tomorrow.', at: 1_700_000_020_000 },
      ],
    });

  render(
    <QueryClientProvider client={client}>
      <CallTranscriptDisclosure callId="11111111-1111-4111-8111-111111111111" botName={BOT.name} />
    </QueryClientProvider>,
  );

  fireEvent.click(screen.getByRole('button', { name: 'View transcript' }));
  await waitFor(() => expect(screen.getByText('Network unavailable')).toBeTruthy());

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByText('Please move it to tomorrow.')).toBeTruthy());
  expect(screen.getByText('First item is your evening sync.')).toBeTruthy();
  expect(readSpy).toHaveBeenCalledTimes(2);
});
