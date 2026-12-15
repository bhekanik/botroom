import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Info, Phone } from 'lucide-react';
import { endBotCall, errorMessage, startBotCall, type Bot } from '@/data';
import { cn } from '@/lib';
import { IconTip, useToast } from '@/components';
import { SHORTCUTS, ariaKeys, keyText } from '@/shortcuts';
import { voiceMode } from '@/voice';
import { Face, useWorkspace } from '@/workspace-context';
import { usePanelRoute } from '@/routes';
import { chatGroup } from '@/sharing';
import { prefetchPanel } from '@/panel';

function HeaderCallButton({ bot, chatId }: { bot: Bot; chatId: string | null }) {
  const toast = useToast();
  const [calling, setCalling] = useState(false);
  const voiceOn = useSyncExternalStore(voiceMode.subscribe, () => voiceMode.snapshot().wanted);
  const activeCallId = useRef<string | null>(null);
  useEffect(() => {
    return voiceMode.subscribe(() => {
      const callId = activeCallId.current;
      if (!callId) return;
      const view = voiceMode.snapshot();
      if (!view.wanted && view.session.phase === 'idle') {
        activeCallId.current = null;
        void endBotCall(callId, 'completed').catch(() => {});
      }
    });
  }, []);
  const callNow = async () => {
    if (voiceOn) {
      voiceMode.request(false);
      return;
    }
    setCalling(true);
    try {
      const started = await startBotCall(bot.id, chatId ?? undefined);
      activeCallId.current = started.call.id;
      voiceMode.request(true);
    } catch (error) {
      toast.show(errorMessage(error, `Could not call ${bot.name}.`));
    } finally {
      setCalling(false);
    }
  };
  const label = voiceOn ? `End call with ${bot.name}` : `Call ${bot.name}`;
  return (
    <IconTip label={label} side="bottom">
      <button
        type="button"
        disabled={calling}
        onClick={() => void callNow()}
        aria-label={label}
        aria-pressed={voiceOn}
        className={cn(
          'flex size-9 max-md:size-11 pointer-coarse:size-11 items-center justify-center rounded-full transition-colors duration-[120ms] disabled:opacity-50',
          voiceOn
            ? 'bg-destructive/15 text-destructive hover:bg-destructive/25'
            : 'text-muted-foreground hover:bg-accent hover:text-foreground',
        )}
      >
        <Phone className="size-4" strokeWidth={1.75} />
      </button>
    </IconTip>
  );
}

function NarrowBackLink({ group }: { group: { id: string; title: string } | null }) {
  const className =
    'pointer-events-auto -ml-1 flex size-11 justify-self-start items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground';
  if (group) {
    return (
      <Link
        to="/g/$groupId"
        params={{ groupId: group.id }}
        aria-label={`Back to ${group.title}`}
        className={className}
      >
        <ChevronLeft className="size-5" strokeWidth={1.75} />
      </Link>
    );
  }
  return (
    <Link to="/" aria-label="Back to bots" className={className}>
      <ChevronLeft className="size-5" strokeWidth={1.75} />
    </Link>
  );
}

function ThreadReturnPill({ bot }: { bot: Bot }) {
  const { state, chat, openChat, openGroup } = useWorkspace();
  const parent = chat?.parentId ? state.chats.find((c) => c.id === chat.parentId) : null;
  const parentBot = parent ? state.bots.find((b) => b.id === parent.botId) : null;
  const group = chatGroup(state, chat);
  if (parent && parentBot) {
    return (
      <button
        type="button"
        onClick={() => openChat(parentBot.id, parent.id)}
        className="pointer-events-auto absolute top-full mt-[-6px] text-xs text-muted-foreground hover:text-foreground"
      >
        ↳ from {parentBot.name} · back
      </button>
    );
  }
  if (!parent && group) {
    return (
      <button
        type="button"
        onClick={() => openGroup(group.id)}
        className="pointer-events-auto absolute top-full mt-[-6px] text-xs text-muted-foreground hover:text-foreground"
      >
        ↳ in {group.title} · back
      </button>
    );
  }
  const desk = state.chats.find((c) => c.botId === bot.id && c.kind === 'desk') ?? null;
  if (!chat || !desk || chat.id === desk.id) return null;
  return (
    <button
      type="button"
      onClick={() => openChat(bot.id, desk.id)}
      className="pointer-events-auto absolute top-full mt-[-6px] rounded-full border border-border bg-card/95 px-2.5 py-0.5 text-xs text-foreground shadow-sm transition-colors hover:bg-accent"
    >
      ← Back to {bot.name}
    </button>
  );
}

export function ChatHeader() {
  const { state, bot, chat, chatId, narrow } = useWorkspace();
  const panel = usePanelRoute();
  const client = useQueryClient();
  if (!bot) return null;
  const intent = () => void prefetchPanel(client, bot.id, chatId);
  const toggleIntent = { onPointerEnter: intent, onFocus: intent, onPointerDown: intent };
  const group = chatGroup(state, chat);
  return (
    <header
      className={cn(
        'absolute inset-x-0 top-0 z-20 h-16 items-center justify-center px-3 pt-[env(safe-area-inset-top)]',
        narrow
          ? 'grid grid-cols-[1fr_minmax(0,max-content)_1fr] justify-items-center gap-x-2 border-b border-border bg-background [--spacing:4px]'
          : 'pointer-events-none flex',
      )}
    >
      {narrow && <NarrowBackLink group={group} />}
      <div
        className={cn(
          'pointer-events-auto flex h-10 min-w-0 items-center rounded-full border border-border bg-card/95 pl-1.5 pr-1 shadow-float',
          narrow ? 'max-w-full' : 'max-w-[min(560px,calc(100%-200px))]',
        )}
      >
        <button
          type="button"
          {...toggleIntent}
          onClick={() => panel.toggle('details')}
          aria-expanded={!!panel.tab}
          aria-label={`${bot.name} details`}
          className="flex min-w-0 max-md:min-h-11 pointer-coarse:min-h-11 items-center gap-2 rounded-full pr-2 transition-colors duration-[120ms] hover:bg-accent"
        >
          <Face botId={bot.id} size={28} className="shrink-0" />
          <span className="max-w-40 truncate text-base font-medium">{bot.name}</span>
        </button>
      </div>
      <div
        className={cn(
          'pointer-events-auto flex items-center gap-1',
          narrow ? 'justify-self-end' : 'absolute right-3',
        )}
      >
        <HeaderCallButton bot={bot} chatId={chatId} />
        <IconTip label="Bot panel" keys={keyText(SHORTCUTS.panel.keys[0])} side="bottom">
          <button
            type="button"
            {...toggleIntent}
            onClick={() => panel.toggle('details')}
            aria-label={panel.tab ? 'Hide bot panel' : 'Show bot panel'}
            aria-pressed={!!panel.tab}
            aria-keyshortcuts={ariaKeys(SHORTCUTS.panel.keys[0])}
            className="flex size-9 max-md:size-11 pointer-coarse:size-11 items-center justify-center rounded-full text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground"
          >
            <Info className="size-4" strokeWidth={1.75} />
          </button>
        </IconTip>
      </div>
      <ThreadReturnPill bot={bot} />
    </header>
  );
}
