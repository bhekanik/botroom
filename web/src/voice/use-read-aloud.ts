import { useCallback, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { setVoiceSettings } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { player, type PlayerChrome, type PlayerState } from './player';
import { needsServerPreparation, speakableText } from './speech-text';
import { fetchSpeech, prepareSpeech } from './voice-api';
import { savedBrowserVoice, useVoiceSettings, voiceKey } from './voice-data';

export type ReadOptions = {
  alreadyPrepared?: boolean;
  fromStart?: boolean;
  preserveBookmark?: boolean;
  botId?: string | null;
  chrome?: PlayerChrome;
};

export function usePlayerState(): PlayerState {
  return useSyncExternalStore(player.subscribe, player.snapshot);
}

export function useReadAloud() {
  const { state, chatId, bot } = useWorkspace();
  const settings = useVoiceSettings().data;
  const client = useQueryClient();
  const context = state.attention?.context ?? null;

  const read = useCallback(
    (id: string, title: string, markdown: string, options: ReadOptions = {}) => {
      const premium = !!settings && settings.ttsEngine !== 'browser';
      const fallbackText = options.alreadyPrepared ? markdown : speakableText(markdown);
      const shouldPrepare =
        !options.alreadyPrepared && !!context && needsServerPreparation(markdown);
      player.play({
        id,
        botId: options.botId !== undefined ? options.botId : (bot?.id ?? null),
        chrome: options.chrome ?? 'bar',
        title,
        text: fallbackText,
        rate: settings?.speed ?? 1,
        engine: premium ? 'server' : 'browser',
        voiceName: savedBrowserVoice(),
        fromStart: options.fromStart,
        preserveBookmark: options.preserveBookmark ?? !options.alreadyPrepared,
        ...(shouldPrepare
          ? {
              prepare: async (signal: AbortSignal) => {
                const prepared = await prepareSpeech(markdown, {
                  context,
                  chatId,
                  mode: 'full',
                  signal,
                });
                return { text: prepared.text, adapted: prepared.specialBlocks > 0 };
              },
            }
          : {}),
        ...(premium && context
          ? {
              fetchAudio: (text: string, signal: AbortSignal) =>
                fetchSpeech(text, { context, chatId, signal }),
            }
          : {}),
      });
    },
    [settings, context, chatId, bot?.id],
  );

  const setSpeed = useCallback(
    async (rate: number) => {
      player.setRate(rate);
      try {
        client.setQueryData(voiceKey, await setVoiceSettings({ speed: rate }));
      } catch {}
    },
    [client],
  );

  return { read, setSpeed, settings };
}
