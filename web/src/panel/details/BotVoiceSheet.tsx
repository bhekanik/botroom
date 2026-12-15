import { useEffect, useRef, useState } from 'react';
import { Check, Volume2 } from 'lucide-react';
import { errorMessage, updateBotVoice, type Bot } from '@/data';
import { cn } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { fetchSpeech, player, savedBrowserVoice, usePlayerState } from '@/voice';
import { Group, InlineError, PanelSheet, quietButton } from '@/forms';
import { VOICE_OPTIONS, voiceLabel } from './bot-voices';

export function BotVoiceSheet({
  bot,
  open,
  onOpenChange,
}: {
  bot: Bot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, chatId, refresh } = useWorkspace();
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [problem, setProblem] = useState('');
  const previewAbort = useRef<AbortController | null>(null);
  const selected = bot.voice ?? '';

  useEffect(() => () => previewAbort.current?.abort(), []);

  const choose = async (next: string) => {
    if (next === selected || saving) return;
    setSaving(true);
    setProblem('');
    try {
      await updateBotVoice(bot.id, next || null);
      await refresh();
    } catch (error) {
      setProblem(errorMessage(error, 'Could not update voice.'));
    } finally {
      setSaving(false);
    }
  };

  const playback = usePlayerState();
  const playingPreview =
    playback.id?.startsWith(`bot-voice:${bot.id}:`) === true && playback.status !== 'idle';

  const preview = async () => {
    if (playingPreview) {
      previewAbort.current?.abort();
      player.stop();
      return;
    }
    previewAbort.current?.abort();
    const controller = new AbortController();
    previewAbort.current = controller;
    setPreviewing(true);
    setProblem('');
    const sample = `Hi, this is ${bot.name}. Ready whenever you want to talk.`;
    const context = state.attention?.context ?? '';
    try {
      if (!context) throw new Error('browser');
      const blob = await fetchSpeech(sample, {
        context,
        chatId,
        signal: controller.signal,
        voice: selected || null,
      });
      player.play({
        id: `bot-voice:${bot.id}:${selected || 'default'}`,
        chrome: 'none',
        title: bot.name,
        text: sample,
        rate: 1,
        engine: 'server',
        preserveBookmark: false,
        fetchAudio: async () => blob,
      });
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') return;
      player.play({
        id: `bot-voice:${bot.id}:browser`,
        chrome: 'none',
        title: bot.name,
        text: sample,
        rate: 1,
        engine: 'browser',
        preserveBookmark: false,
        voiceName: savedBrowserVoice(),
      });
    } finally {
      setPreviewing(false);
    }
  };

  return (
    <PanelSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Voice"
      description={`Spoken voice for calls and read-aloud replies from ${bot.name}.`}
    >
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2 px-1">
          <span className="text-sm text-muted-foreground">Current: {voiceLabel(bot.voice)}</span>
          <button
            type="button"
            className={quietButton}
            disabled={previewing && !playingPreview}
            onClick={() => void preview()}
          >
            <span className="inline-flex items-center gap-1.5">
              <Volume2 aria-hidden className="size-3.5" strokeWidth={1.75} />
              {playingPreview ? 'Stop preview' : previewing ? 'Loading…' : 'Preview voice'}
            </span>
          </button>
        </div>
        <Group>
          {VOICE_OPTIONS.map((option) => {
            const active = option.id === selected;
            return (
              <button
                key={option.id || 'default'}
                type="button"
                disabled={saving}
                aria-pressed={active}
                onClick={() => void choose(option.id)}
                className={cn(
                  'flex min-h-12 w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/60 disabled:opacity-50',
                  active && 'bg-accent/40',
                )}
              >
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-base">{option.label}</span>
                  <span className="text-sm text-muted-foreground">{option.help}</span>
                </span>
                {active && (
                  <Check aria-hidden className="size-4 shrink-0 text-foreground" strokeWidth={2} />
                )}
              </button>
            );
          })}
        </Group>
        <InlineError message={problem} />
      </div>
    </PanelSheet>
  );
}
