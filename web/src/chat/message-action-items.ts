import {
  BookmarkPlus,
  Check,
  Copy,
  FilePlus2,
  Link2,
  Eye,
  ListChecks,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Volume2,
  CornerUpLeft,
  type LucideIcon,
} from 'lucide-react';
import { useSyncExternalStore } from 'react';
import type { MessageTarget } from '../../../contracts/generated/api-types.generated.ts';
import { libraryFileName, type EntryId } from '@/transcript';
import { formatClock, player, usePlayerState, useReadAloud, voiceMode } from '@/voice';
import type { MessageActionsApi as ChatMessageActionsApi } from './use-message-actions';

export type ReplyTarget = {
  role: 'bot';
  text: string;
  entryId: EntryId | null;
  receivedId: number | null;
  speechId: string;
  botName: string;
  latest: boolean;
  canRegenerate: boolean;
  onHow?: (() => void) | undefined;
  onSaw?: (() => void) | undefined;
  messageTarget?: MessageTarget | undefined;
};
export type OwnTarget = {
  role: 'user';
  text: string;
  entryId: EntryId | null;
  latest: boolean;
  canEdit: boolean;
  onEdit: () => void;
  messageTarget?: MessageTarget | undefined;
};
export type Target = ReplyTarget | OwnTarget;

export type MessageActionsApi = Pick<
  ChatMessageActionsApi,
  'canWrite' | 'inGroup' | 'copy' | 'reply'
> &
  Partial<
    Pick<
      ChatMessageActionsApi,
      | 'copyLink'
      | 'regenerate'
      | 'saveMemory'
      | 'saveToLibrary'
      | 'isBotOwner'
      | 'pending'
      | 'entries'
    >
  >;

export type Item = {
  id: string;
  label: string;
  aria?: string;
  icon: LucideIcon;
  run: () => void;
  hidden?: boolean;
  busy?: boolean;
  primary?: boolean;
};

function listenActionItem(
  bot: ReplyTarget | null,
  read: ReturnType<typeof useReadAloud>['read'],
  playback: ReturnType<typeof usePlayerState>,
  voiceModeOn: boolean,
): Item {
  if (!bot) {
    return { id: 'listen', label: 'Listen', icon: Volume2, run: () => {}, hidden: true };
  }
  const mine =
    playback.id === bot.speechId && playback.status !== 'idle' && playback.chrome !== 'none';
  const paused = mine && playback.status === 'paused';
  const saved = mine ? null : player.savedPosition(bot.speechId);
  const blocked = voiceModeOn && !mine;
  if (paused) {
    return {
      id: 'listen',
      label: 'Resume reading',
      icon: Play,
      run: () => player.resume(),
      busy: blocked,
    };
  }
  if (mine) {
    return {
      id: 'listen',
      label: 'Pause reading',
      icon: Pause,
      run: () => player.pause(),
      busy: blocked,
    };
  }
  return {
    id: 'listen',
    label: saved ? `Resume at ${formatClock(saved.globalSec)}` : 'Listen',
    icon: saved ? Play : Volume2,
    run: () => {
      if (!blocked) read(bot.speechId, bot.botName, bot.text);
    },
    busy: blocked,
  };
}

export function useActionItems(
  target: Target,
  api: MessageActionsApi,
  copied: boolean,
  onCopy: () => void,
): Item[] {
  const { read } = useReadAloud();
  const playback = usePlayerState();
  const voiceModeOn = useSyncExternalStore(voiceMode.subscribe, () => voiceMode.snapshot().wanted);
  return actionItems(target, api, copied, onCopy, read, playback, voiceModeOn);
}

function actionItems(
  target: Target,
  api: MessageActionsApi,
  copied: boolean,
  onCopy: () => void,
  read: ReturnType<typeof useReadAloud>['read'],
  playback: ReturnType<typeof usePlayerState>,
  voiceModeOn: boolean,
): Item[] {
  const bot = target.role === 'bot' ? target : null;
  const entryId = target.entryId;
  const ready = entryId !== null && !api.inGroup;
  return [
    {
      id: 'copy',
      label: copied ? 'Copied' : 'Copy',
      aria: copied ? 'Copied' : bot ? `Copy message from ${bot.botName}` : 'Copy message',
      icon: copied ? Check : Copy,
      run: onCopy,
      primary: true,
    },
    {
      id: 'how',
      label: 'How was this done?',
      icon: ListChecks,
      run: () => bot?.onHow?.(),
      hidden: !bot?.onHow,
    },
    {
      id: 'saw',
      label: 'What this bot saw',
      icon: Eye,
      run: () => bot?.onSaw?.(),
      hidden: !bot?.onSaw,
    },
    listenActionItem(bot, read, playback, voiceModeOn),
    {
      id: 'reply',
      label: 'Reply',
      icon: CornerUpLeft,
      run: () =>
        target.messageTarget &&
        api.reply(target.messageTarget, target.text, bot ? 'assistant' : 'user'),
      hidden: !target.messageTarget || !api.canWrite || api.inGroup,
      primary: true,
    },
    {
      id: 'regenerate',
      label: 'Regenerate',
      icon: RotateCcw,
      run: () => void api.regenerate?.(),
      hidden: !bot?.canRegenerate || !api.canWrite || !api.regenerate,
      busy: api.pending?.regenerate,
      primary: true,
    },
    {
      id: 'edit',
      label: 'Edit and resend',
      aria: 'Edit message',
      icon: Pencil,
      run: () => target.role === 'user' && target.onEdit(),
      hidden: target.role !== 'user' || !target.canEdit || !api.canWrite,
      primary: true,
    },
    {
      id: 'memory',
      label: 'Save as memory',
      icon: BookmarkPlus,
      run: () => entryId !== null && api.saveMemory?.({ entryId, text: target.text }),
      hidden: !bot || !ready || !api.isBotOwner || !api.saveMemory,
    },
    {
      id: 'library',
      label: 'Save to Library',
      icon: FilePlus2,
      run: () =>
        entryId !== null &&
        void api.saveToLibrary?.(
          entryId,
          target.text,
          libraryFileName({ kind: 'message', text: target.text }),
        ),
      hidden: !bot || !ready || !api.canWrite || !api.saveToLibrary,
      busy: api.pending?.library,
    },
    {
      id: 'link',
      label: 'Copy link to message',
      icon: Link2,
      run: () => void api.copyLink?.(bot?.receivedId ?? null),
      hidden: !bot || !api.copyLink,
    },
  ];
}
