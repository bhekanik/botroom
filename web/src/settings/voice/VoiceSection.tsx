import { useEffect, useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { cn } from '@/lib';
import {
  errorMessage,
  removeVoiceKey,
  removeVoiceProvider,
  saveVoiceProvider,
  setVoiceKey,
  setVoiceSettings,
  formatMicros,
} from '@/data';
import { Switch } from '@/components/ui/switch';
import { Group, Help, InlineError, QuietSelect, Row, SectionTitle, quietButton } from '@/forms';
import { StorageNotice, useAction } from '@/forms';
import { useWorkspace } from '@/workspace-context';
import {
  player,
  RATES,
  fetchSpeech,
  keyStatus,
  savedBrowserVoice,
  saveBrowserVoice,
  usePlayerState,
  useVoiceSettings,
  voiceKey,
  type VoiceSettings,
} from '@/voice';
import { ChosenProviders, ProviderList } from './ProviderList';
import { ProviderSheet } from './ProviderSheet';
import type { Change } from './provider-change';
import { useSettingsNavigation } from '@/routes';

const SAMPLE = 'This is how I will read your replies.';

export function VoiceSection() {
  const query = useVoiceSettings();
  const client = useQueryClient();
  const action = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const data = query.data;
  const change = (key: string, next: Change) =>
    action.run(key, async () => {
      const body =
        next.kind === 'settings'
          ? await setVoiceSettings(next.body)
          : next.kind === 'key'
            ? await setVoiceKey({ provider: next.provider, key: next.key })
            : next.kind === 'removeKey'
              ? await removeVoiceKey({ provider: next.provider })
              : next.kind === 'provider'
                ? await saveVoiceProvider({
                    provider: next.provider,
                    config: next.config,
                    ...(next.token ? { token: next.token } : {}),
                  })
                : await removeVoiceProvider({ provider: next.provider });
      client.setQueryData(voiceKey, body);
    });
  const problem = open ? null : (action.error ?? (query.error ? query.error.message : null));
  const openProvider = (id: string) => {
    action.setError(null);
    setOpen(id);
  };
  const selected = data?.providers.find((provider) => provider.id === open) ?? null;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>Voice</SectionTitle>
      {!data ? (
        query.isError ? (
          <Group>
            <Row label="Couldn’t load your voice settings">
              <button type="button" className={quietButton} onClick={() => void query.refetch()}>
                Try again
              </button>
            </Row>
          </Group>
        ) : (
          <Group>
            <Row label="Voice" help={query.isPending ? 'Loading…' : undefined} />
          </Group>
        )
      ) : (
        <>
          <SpeechSpend data={data} />
          <div className="flex flex-col gap-2">
            <ChosenProviders providers={data.providers} onOpen={openProvider} />
            <Help>
              Live calls stream real-time audio with Gemini Live, OpenAI GPT-Live, Grok Voice, or
              Streaming Cascade (your bot’s own model + streaming STT/TTS). Read aloud and Dictation
              control message playback and mic input.
            </Help>
          </div>
          <Preferences data={data} action={action} change={change} />
          <ProviderList providers={data.providers} onOpen={openProvider} />
          <InlineError message={problem} />
          <StorageNotice available={data.storage} />
          <ProviderSheet
            provider={selected}
            data={data}
            onClose={() => {
              setOpen(null);
              action.setError(null);
            }}
            change={change}
            pending={action.pending}
            error={action.error}
          />
        </>
      )}
    </div>
  );
}

function Preferences({
  data,
  action,
  change,
}: {
  data: VoiceSettings;
  action: ReturnType<typeof useAction>;
  change: (key: string, next: Change) => Promise<boolean>;
}) {
  const { state, chatId } = useWorkspace();
  const client = useQueryClient();
  const [autoReadChoice, setAutoReadChoice] = useState<{ enabled: boolean; error?: string } | null>(
    null,
  );
  const [browserVoices, setBrowserVoices] = useState<string[]>([]);
  const [chosen, setChosen] = useState<string | null>(savedBrowserVoice);
  const autoId = useId();
  const busy = !!action.pending;
  const server = data.ttsEngine !== 'browser';
  const setAutoRead = (enabled: boolean) =>
    void action.run('auto', async () => {
      setAutoReadChoice({ enabled });
      try {
        const saved = await setVoiceSettings({ autoRead: enabled });
        await client.cancelQueries({ queryKey: voiceKey });
        client.setQueryData<VoiceSettings>(
          voiceKey,
          (current) => current && { ...current, autoRead: saved.autoRead },
        );
      } catch (error) {
        setAutoReadChoice({ enabled, error: errorMessage(error) });
        return;
      }
      setAutoReadChoice(null);
      await client.invalidateQueries({ queryKey: voiceKey });
    });

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const load = () =>
      setBrowserVoices(
        [...new Set(window.speechSynthesis.getVoices().map((voice) => voice.name))].sort(),
      );
    load();
    window.speechSynthesis.addEventListener('voiceschanged', load);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', load);
  }, []);

  const speeds = [...new Set<number>([...RATES, data.speed ?? 1])]
    .sort((a, b) => a - b)
    .map((rate) => ({ value: String(rate), label: `${rate}×` }));
  const playback = usePlayerState();
  const previewActive = playback.id === 'voice-preview' && playback.status !== 'idle';
  const context = state.attention?.context ?? null;
  const preview = () => {
    if (previewActive) {
      player.stop();
      return;
    }
    player.play({
      id: 'voice-preview',
      chrome: 'none',
      title: 'Preview',
      text: SAMPLE,
      rate: data.speed ?? 1,
      engine: server && context ? 'server' : 'browser',
      voiceName: chosen,
      preserveBookmark: false,
      ...(server && context
        ? {
            fetchAudio: (text: string, signal: AbortSignal) =>
              fetchSpeech(text, { context, chatId, signal }),
          }
        : {}),
    });
  };
  return (
    <Group title="Playback and language">
      <Row
        label="Browser voice"
        help={
          browserVoices.length
            ? 'Saved on this device only. Used whenever the browser reads.'
            : 'This browser has no voices to choose from.'
        }
      >
        <QuietSelect
          label="Browser voice"
          value={chosen ?? 'automatic'}
          disabled={!browserVoices.length}
          options={[
            { value: 'automatic', label: 'Automatic' },
            ...browserVoices.map((name) => ({ value: name, label: name })),
          ]}
          onChange={(value) => {
            const next = value === 'automatic' ? null : value;
            saveBrowserVoice(next);
            setChosen(next);
          }}
        />
      </Row>
      <Row label="Speed">
        <QuietSelect
          label="Reading speed"
          value={String(data.speed ?? 1)}
          options={speeds}
          disabled={busy}
          onChange={(value) =>
            void change('speed', { kind: 'settings', body: { speed: Number(value) } })
          }
        />
        <button type="button" className={cn(quietButton)} onClick={preview}>
          {previewActive ? 'Stop preview' : 'Preview'}
        </button>
      </Row>
      <Row
        label="Dictation language"
        help="Sent to providers that accept one. Automatic detection works for most."
      >
        <QuietSelect
          label="Dictation language"
          value={data.language || 'auto'}
          options={data.languages.map((l) => ({ value: l.value, label: l.label }))}
          disabled={busy}
          onChange={(value) =>
            void change('language', { kind: 'settings', body: { language: value } })
          }
        />
      </Row>
      <Row
        labelFor={autoId}
        label="Read replies aloud automatically"
        help="A new reply is read as it arrives in the chat you have open. Off unless you turn it on."
        below={
          <>
            {autoReadChoice?.error && (
              <div className="flex items-center gap-2">
                <InlineError message={autoReadChoice.error} />
                <button
                  type="button"
                  className={quietButton}
                  disabled={busy}
                  onClick={() => setAutoRead(autoReadChoice.enabled)}
                >
                  Try again
                </button>
              </div>
            )}
          </>
        }
      >
        <Switch
          id={autoId}
          checked={autoReadChoice && !autoReadChoice.error ? autoReadChoice.enabled : data.autoRead}
          disabled={busy}
          aria-busy={action.pending === 'auto'}
          onCheckedChange={setAutoRead}
        />
      </Row>
    </Group>
  );
}

function SpeechSpend({ data }: { data: VoiceSettings }) {
  const settings = useSettingsNavigation();
  const { capMicros, spentMicros, state } = data.cap;
  const hasKeys = data.providers.some(
    (p) => !p.selfHosted && p.credential !== null && keyStatus(data, p.credential).connected,
  );
  if (!hasKeys && capMicros === null && !(spentMicros && spentMicros > 0)) return null;
  const spent = spentMicros ?? 0;
  const usage = (
    <button
      type="button"
      onClick={() => settings.show('usage')}
      className="underline underline-offset-2 hover:text-foreground"
    >
      Usage & limits
    </button>
  );
  const help =
    capMicros === null ? (
      <>No monthly limit. Set one in {usage}.</>
    ) : state === 'reached' ? (
      <>
        Limit of {formatMicros(capMicros)} reached. Dictation and paid voices stop until next month
        or a higher limit in {usage}. The browser voice and your own servers keep working.
      </>
    ) : state === 'warning' ? (
      `Over 80% of your ${formatMicros(capMicros)} limit.`
    ) : (
      `Of your ${formatMicros(capMicros)} monthly limit.`
    );
  return (
    <Group title="This month">
      <Row label="Speech spend" help={help}>
        <span
          className={cn(
            'tabular text-sm',
            state === 'reached' ? 'text-destructive' : 'text-muted-foreground',
          )}
        >
          {formatMicros(spent)}
        </span>
      </Row>
    </Group>
  );
}
