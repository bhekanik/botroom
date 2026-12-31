import { useEffect, useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { preferenceRevision, undoFailure, type Bot } from '@/data';
import { ownsBot } from '@/sharing';
import { SheetTitle } from '@/components/ui/sheet';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { renameBot, undoChange, type Mention } from './name-api';
import { useBusyAction as useAction } from '@/forms';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export type RenamedMentions = { formerName: string; mentions: Mention[] };

export function BotName({
  bot,
  sheet,
  onRenamed,
}: {
  bot: Bot;
  sheet?: boolean;
  onRenamed: (result: RenamedMentions | null) => void;
}) {
  const { state, refresh } = useWorkspace();
  const toast = useToast();
  const owner = ownsBot(state, bot);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  if (saved !== null && saved === bot.name) setSaved(null);
  useEffect(() => {
    if (saved === null) return;
    const timer = setTimeout(() => setSaved(null), 5000);
    return () => clearTimeout(timer);
  }, [saved]);
  const name = saved ?? bot.name;
  const Title = sheet ? SheetTitle : 'h2';
  const heading = 'max-w-full truncate text-[17px] leading-tight font-semibold tracking-tight';
  if (!owner) return <Title className={heading}>{name}</Title>;
  if (editing) {
    return (
      <>
        <Title className="sr-only">{name}</Title>
        <NameField
          bot={{ ...bot, name }}
          revision={preferenceRevision(state, `name:${bot.id}`)}
          onCancel={() => setEditing(false)}
          onSaved={(result) => {
            setEditing(false);
            setSaved(result.name);
            void refresh();
            onRenamed(
              result.formerName && result.mentions.some((m) => m.editable)
                ? { formerName: result.formerName, mentions: result.mentions }
                : null,
            );
            const { auditId, revision } = result;
            toast.show(
              `Renamed to ${result.name}`,
              auditId !== null
                ? {
                    label: 'Undo',
                    run: () => {
                      onRenamed(null);
                      setSaved(null);
                      void undoChange(bot.id, auditId, revision).then(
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
          }}
        />
      </>
    );
  }
  return (
    <Title className="flex max-w-full min-w-0 justify-start">
      <Button
        onClick={() => setEditing(true)}
        title={`Rename ${name}`}
        variant="ghost"
        className="group -ml-1.5 max-sm:-mt-1.5 max-sm:min-h-11 pointer-coarse:-mt-1.5 pointer-coarse:min-h-11 max-w-full min-w-0 px-1.5 text-[17px] text-foreground leading-tight font-semibold tracking-tight"
      >
        <span className="truncate">{name}</span>
        <Pencil
          aria-hidden
          className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-[120ms] group-hover:opacity-100 group-focus-visible:opacity-100"
          strokeWidth={1.75}
        />
      </Button>
    </Title>
  );
}

type Saved = {
  name: string;
  auditId: number | null;
  revision: number | null;
  formerName: string | null;
  mentions: Mention[];
};

function NameField({
  bot,
  revision,
  onCancel,
  onSaved,
}: {
  bot: Bot;
  revision: number | undefined;
  onCancel: () => void;
  onSaved: (result: Saved) => void;
}) {
  const [value, setValue] = useState(bot.name);
  const input = useRef<HTMLInputElement>(null);
  const action = useAction();
  const opened = useRef({ botId: bot.id, name: bot.name, revision });
  const failed = useRef<string | null>(null);
  const saving = useRef(false);
  useEffect(() => {
    input.current?.select();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.target !== input.current) return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onCancel]);

  const save = async () => {
    const name = value.trim();
    if (!name || name === opened.current.name) {
      onCancel();
      return;
    }
    if (failed.current === name || saving.current) return;
    saving.current = true;
    const result = await action
      .run(() => renameBot(opened.current.botId, name, opened.current.revision))
      .finally(() => {
        saving.current = false;
      });
    if (!result) {
      failed.current = name;
      return;
    }
    onSaved({
      name,
      auditId: result.auditId,
      revision: result.revision,
      formerName: result.formerName,
      mentions: result.mentions,
    });
  };
  return (
    <div className="mt-2 flex w-full max-w-72 flex-col items-center gap-1">
      <Input
        ref={input}
        value={value}
        maxLength={80}
        aria-label="Bot name"
        readOnly={action.busy}
        aria-invalid={!!action.problem}
        aria-describedby={action.problem ? `name-problem-${bot.id}` : undefined}
        onChange={(e) => {
          setValue(e.target.value);
          failed.current = null;
          action.setProblem('');
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            failed.current = null;
            void save();
          }
        }}
        onBlur={() => void save()}
        className="h-8 border-transparent bg-accent text-center text-lg font-semibold"
      />
      {action.problem ? (
        <p
          id={`name-problem-${bot.id}`}
          role="alert"
          className="text-center text-sm text-destructive"
        >
          {action.problem}
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Enter to save · Esc to cancel</p>
      )}
    </div>
  );
}
