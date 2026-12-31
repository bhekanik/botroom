import type { RefObject } from 'react';
import type { WorkspaceState } from '@/data';
import {
  modelValue,
  splitModelValue,
  PAY_PER_USE,
  dataNote,
  errorMessage,
  changePreference,
  undoPreference,
  undoFailure,
  ACCEPT,
  MAX_FILES,
  type DraftFile,
  type FileScope,
} from '@/data';
import { ModelCombobox, modelEntries } from '@/models';
import { useState } from 'react';
import {
  Brain,
  CalendarClock,
  ChevronDown,
  FileText,
  Mic,
  Monitor,
  Paperclip,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { IconTip, useToast } from '@/components';
import { useSettingsNavigation } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';
import { HiddenFileInput } from '@/components/ui/input';

export const LIMITS =
  'Four files max. PNG/JPEG: 4 MiB, 16 MP. UTF-8 text: 256 KiB, first 16k characters. Other files: 25 MiB, opened on the bot’s computer.';

export const SHARING =
  'When you send a message, the model gets attached photos and plain text. For other files it gets the name, type and size.';

function useConversationModel() {
  const { state, bot, chat } = useWorkspace();
  const selected =
    chat?.conversationModel?.effective ??
    (bot ? { provider: bot.provider, model: bot.model } : null);
  const override = chat?.conversationModel?.override ?? null;
  const name = (provider: string, id: string) =>
    state.models.find((m) => m.provider === provider && m.id === id)?.name ??
    id.replace(/^gpt-/, 'GPT-');
  const label = selected ? name(selected.provider, selected.model) : 'Choose a model';
  return { state, bot, chat, selected, override, label };
}

function ModelMenuItem({ onPick }: { onPick: () => void }) {
  const { override, label } = useConversationModel();
  return (
    <DropdownMenuItem onClick={onPick} className="items-start py-1.5">
      <SlidersHorizontal className="mt-0.5" strokeWidth={1.75} />
      <span className="flex flex-col">
        <span>Model for this chat…</span>
        <span className="text-xs text-muted-foreground">
          {override ? `${label}, changed for this chat` : `${label}, the bot’s default`}
        </span>
      </span>
    </DropdownMenuItem>
  );
}

const THINKING = [
  { value: 'auto', label: 'Automatic', help: 'Medium, and deeper for hard requests' },
  { value: 'low', label: 'Low', help: 'Fastest, and uses the least' },
  { value: 'medium', label: 'Medium', help: 'The same for every request' },
  { value: 'high', label: 'High', help: 'Slowest, and uses the most' },
] as const;

function ThinkingMenuItem({
  ensureChat,
  onProblem,
}: {
  ensureChat: () => Promise<FileScope>;
  onProblem: (p: string) => void;
}) {
  const { state, chat, refresh } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const chosen = chat?.conversationThinking?.override ?? 'auto';
  async function choose(value: string) {
    const next = THINKING.find((level) => level.value === value);
    if (!next || next.value === chosen || busy) return;
    setBusy(true);
    onProblem('');
    try {
      const scope = await ensureChat();
      const current = state.chats.find((c) => c.id === scope.chatId);
      await changePreference({
        botId: scope.botId,
        chatId: scope.chatId,
        setting: 'chat_thinking',
        expectedRevision: current?.conversationThinking?.revision ?? 0,
        value: next.value === 'auto' ? null : next.value,
      });
      await refresh();
    } catch (error) {
      onProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="items-start py-1.5">
        <Brain className="mt-0.5" strokeWidth={1.75} />
        <span className="flex flex-col">
          <span>Thinking level for this chat</span>
          <span className="text-xs text-muted-foreground">
            {THINKING.find((level) => level.value === chosen)?.label}
          </span>
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-64">
        <DropdownMenuRadioGroup value={chosen} onValueChange={(value) => void choose(value)}>
          {THINKING.map((level) => (
            <DropdownMenuRadioItem
              key={level.value}
              value={level.value}
              disabled={busy}
              className="min-h-11 items-start py-1.5 sm:min-h-10"
            >
              <span className="flex flex-col">
                <span>{level.label}</span>
                <span className="text-xs text-muted-foreground">{level.help}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <p className="px-1.5 pt-1.5 pb-1 text-xs text-muted-foreground">
          Only this chat changes. Applies to the next turn.
        </p>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function ModelChoice({
  open,
  onOpenChange,
  ensureChat,
  onProblem,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  ensureChat: () => Promise<FileScope>;
  onProblem: (p: string) => void;
}) {
  const { state, bot, selected, override, label } = useConversationModel();
  const { refresh } = useWorkspace();
  const settings = useSettingsNavigation();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  async function choose(value: { provider: string; model: string } | null) {
    if (!bot || busy) return;
    setBusy(true);
    onProblem('');
    try {
      const scope = await ensureChat();
      const current = state.chats.find((c) => c.id === scope.chatId);
      const result = await changePreference({
        botId: scope.botId,
        chatId: scope.chatId,
        setting: 'chat_model',
        expectedRevision: current?.conversationModel?.revision ?? 0,
        value,
      });
      await refresh();
      if (value === null && override) {
        const id = result.revision;
        toast.show(
          `Using ${bot.name}’s default model`,
          typeof id === 'number'
            ? {
                label: 'Undo',
                run: () => {
                  void undoPreference({
                    botId: scope.botId,
                    chatId: scope.chatId,
                    id,
                    expectedRevision: id,
                  }).then(
                    () => refresh(),
                    (error) => {
                      toast.show(undoFailure(error));
                      void refresh();
                    },
                  );
                },
              }
            : undefined,
        );
      }
    } catch (error) {
      onProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  const entries = modelEntries(state.models, {
    current: [override ? { provider: override.provider, model: override.model } : null, selected],
    orchestrator: true,
  });
  const DEFAULT = '__bot_default__';
  const emptyHint = !state.models.length ? (
    <>
      No working subscription login.{' '}
      <Button onClick={() => settings.open('models')} variant="link" className="font-normal">
        Sign in in Settings → Models
      </Button>
      .
    </>
  ) : (
    'Only this chat changes. Applies to the next turn.'
  );
  const where =
    selected?.provider === 'openrouter'
      ? `${dataNote(selected.model, state.models)} ${PAY_PER_USE}, from your OpenRouter key.`
      : null;
  const chosen = selected
    ? entries.find((e) => e.value === modelValue(selected.provider, selected.model))
    : undefined;
  return (
    <ModelCombobox
      label="Model for this chat"
      entries={entries}
      specials={[{ value: DEFAULT, label: 'Use bot default' }]}
      value={override ? modelValue(override.provider, override.model) : DEFAULT}
      open={open}
      onOpenChange={onOpenChange}
      anchorOnly={!override}
      onSelect={(value) => void choose(value === DEFAULT ? null : splitModelValue(value))}
      disabled={!bot || busy}
      side="top"
      align="start"
      note={
        <>
          {emptyHint}
          {where && <span className="mt-1 block">{where}</span>}
        </>
      }
      triggerClassName={
        override
          ? 'max-w-48 shrink rounded-full max-sm:min-h-11 pointer-coarse:min-h-11 bg-accent px-3 text-foreground sm:px-3'
          : 'pointer-events-none size-0 min-w-0 overflow-hidden border-0 p-0'
      }
      triggerContent={
        override ? (
          <>
            <span className="truncate">{label}</span>
            {chosen?.price.kind === 'paid' && (
              <span className="hidden text-xs text-muted-foreground sm:inline">
                {chosen.price.input} / {chosen.price.output}
              </span>
            )}
            <span className="sr-only"> — model for this chat</span>
            <ChevronDown aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
          </>
        ) : null
      }
    />
  );
}

type ComposerToolsProps = {
  picker: RefObject<HTMLInputElement | null>;
  attached: readonly DraftFile[];
  isSending: boolean;
  addFiles: (files: File[]) => Promise<void>;
  setFilesOpen: (open: boolean) => void;
  setPicking: (open: boolean) => void;
  setFlow: (flow: 'run' | 'schedule' | 'meeting' | null) => void;
  state: WorkspaceState;
  picking: boolean;
  ensureScope: () => Promise<FileScope>;
  setProblem: (problem: string) => void;
};

export function composerTools({
  picker,
  attached,
  isSending,
  addFiles,
  setFilesOpen,
  setPicking,
  setFlow,
  state,
  picking,
  ensureScope,
  setProblem,
}: ComposerToolsProps) {
  return (
    <>
      <HiddenFileInput
        ref={picker}
        accept={ACCEPT}
        multiple
        aria-label="Choose files"
        onChange={(e) => {
          const list = Array.from(e.target.files ?? []);
          e.target.value = '';
          void addFiles(list);
        }}
      />
      <DropdownMenu>
        <IconTip label="Attach, run or schedule">
          <DropdownMenuTrigger
            render={
              <Button
                aria-label="Add"
                data-composer-add
                variant="ghost"
                size="icon-lg"
                className="rounded-full pointer-coarse:size-11"
              >
                <Plus className="size-[18px]" strokeWidth={1.75} />
              </Button>
            }
          />
        </IconTip>
        <DropdownMenuContent side="top" align="start" sideOffset={8} className="w-80 p-1.5">
          <DropdownMenuItem
            disabled={attached.length >= MAX_FILES || isSending}
            onClick={() => picker.current?.click()}
            className="items-start py-1.5"
          >
            <Paperclip className="mt-0.5" strokeWidth={1.75} />
            <span className="flex flex-col">
              <span>Attach files</span>
              <span className="text-xs text-muted-foreground">
                {LIMITS} {SHARING}
              </span>
            </span>
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setFilesOpen(true)}>
            <FileText strokeWidth={1.75} />
            Files & retention…
          </DropdownMenuItem>
          <ModelMenuItem onPick={() => setPicking(true)} />
          <ThinkingMenuItem ensureChat={ensureScope} onProblem={setProblem} />
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setFlow('run')}>
            <Monitor strokeWidth={1.75} />
            Run on a computer…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setFlow('schedule')}>
            <CalendarClock strokeWidth={1.75} />
            Schedule a task…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => setFlow('meeting')}>
            <Mic strokeWidth={1.75} />
            Capture meeting…
          </DropdownMenuItem>
          {state.aboutYou?.reason === 'shared' && (
            <p className="px-2.5 pt-1.5 pb-1 text-xs text-muted-foreground">
              About you isn’t used here because others can see this chat.
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ModelChoice
        open={picking}
        onOpenChange={setPicking}
        ensureChat={ensureScope}
        onProblem={setProblem}
      />
    </>
  );
}
