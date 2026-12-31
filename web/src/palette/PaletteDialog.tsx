import { useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useKeyboardViewport } from '@/lib';
import { Command, CommandInput } from '@/components/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { Bot } from '@/data';
import { requestSearchFocus, useOpenResult } from '@/search';
import { useWorkspace } from '@/workspace-context';
import { askBot } from './ask';
import { paletteOrigin, setPaletteOpen } from './open';
import { PaletteList } from './PaletteList';
import { terms } from './search';
import { usePaletteActions } from './use-palette-actions';
import { usePaletteResults } from './use-palette-results';
import { usePaletteRun } from './use-palette-run';
import { FieldError } from '@/components/ui/field';

const close = () => setPaletteOpen(false);

export function PaletteDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const { state, openChat, refresh, narrow } = useWorkspace();
  const navigate = useNavigate();
  const field = useRef<HTMLInputElement>(null);
  const viewport = useKeyboardViewport(narrow, !open);
  const [query, setQuery] = useState('');
  const { busy, problem, setProblem, runAsync } = usePaletteRun(close);
  const [leaving, setLeaving] = useState(false);
  const top = viewport ? `calc(${viewport.top}px + max(8px, env(safe-area-inset-top)))` : '18dvh';

  const results = usePaletteResults(query, open);
  const actions = usePaletteActions(terms(query), runAsync);
  const openResult = useOpenResult(results.session);

  const sendAsk = (bot: Bot, message: string) =>
    void runAsync(async () => {
      const chatId = await askBot(state, bot.id, message);
      openChat(bot.id, chatId);
      void refresh();
    });
  const leave = () => {
    setLeaving(true);
    close();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => onOpenChange(next)}
      onOpenChangeComplete={(visible) => {
        if (visible) return;
        setQuery('');
        setProblem('');
        setLeaving(false);
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={() => field.current}
        data-palette
        style={{
          top,
          transformOrigin: paletteOrigin(top),
          maxHeight: viewport
            ? `calc(${viewport.height}px - max(8px, env(safe-area-inset-top)) - 8px)`
            : undefined,
        }}
        finalFocus={leaving ? 'none' : 'trigger'}
        className="translate-y-0 gap-0 overflow-hidden p-0 max-sm:flex max-sm:max-h-[80dvh] max-sm:flex-col sm:max-w-[560px]"
      >
        <DialogTitle className="sr-only">Search Botroom</DialogTitle>
        <DialogDescription className="sr-only">
          Search what you and your bots said and decided, find a bot or an action, or type @ and a
          bot’s name to ask it directly.
        </DialogDescription>
        <Command
          filter={false}
          query={query}
          onQueryChange={(value, details) => {
            if (details.reason === 'escape-key') {
              details.cancel();
              close();
              return;
            }
            setQuery(value);
            setProblem('');
          }}
          className="rounded-[14px]! max-sm:h-auto max-sm:[&_[data-slot=command-input-wrapper]]:shrink-0 max-sm:[&_[data-slot=input-group]]:h-auto!"
        >
          <CommandInput
            ref={field}
            className="max-sm:h-11 max-sm:min-w-0 max-sm:text-[16px]"
            aria-label="Search Botroom"
            placeholder="Search everything… or @bot to ask"
          />
          <PaletteList
            query={query}
            results={results}
            actions={actions}
            busy={busy}
            onQuery={setQuery}
            onSend={sendAsk}
            onOpen={(result) => {
              if (openResult(result)) leave();
            }}
            onSeeAll={(q) => {
              leave();
              requestSearchFocus();
              void navigate({ to: '/search', search: { q } });
            }}
          />
          {problem && (
            <FieldError className="border-t border-border px-3 py-2 max-sm:overflow-y-auto">
              {problem}
            </FieldError>
          )}
        </Command>
      </DialogContent>
    </Dialog>
  );
}
