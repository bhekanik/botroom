import { useRef, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';
import { newRequestId, clearBotComputer, type Bot } from '@/data';
import { ownsBot } from '@/sharing';
import type { BotComputerClearReceipt } from '../../../../contracts/generated/api-types.generated.ts';
import { Confirm } from '../Confirm';
import { PanelSheet, Problem } from '@/forms';
import { useBusyAction as useAction } from '@/forms';

export function ComputerDetails({ bot }: { bot: Bot }) {
  const { state, refresh } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [receipt, setReceipt] = useState<BotComputerClearReceipt | null>(null);
  const action = useAction();
  const command = useRef<string | null>(null);
  if (!ownsBot(state, bot)) return null;
  const unfinished = command.current !== null && receipt?.status !== 'cleared';
  const clear = async () => {
    if (!command.current) command.current = newRequestId();
    const result = await clearBotComputer(bot.id, {
      operationId: command.current,
      confirmed: true,
    });
    setReceipt(result);
    await refresh();
  };
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-11 w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-sm transition-colors hover:bg-accent/60"
      >
        <span className="font-medium text-foreground">Computer details</span>
        <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
      </button>
      <PanelSheet
        open={open}
        onOpenChange={setOpen}
        title="Computer details"
        description={`${bot.name}’s saved files and website sign-ins.`}
      >
        <div className="flex flex-col items-start gap-4">
          <h2 className="text-base font-medium">Saved files and sign-ins</h2>
          <p className="text-sm leading-6 text-muted-foreground">
            {bot.name} keeps its files and website sign-ins between tasks.
          </p>
          <p className="text-sm leading-6">
            Clearing stops its computer and removes those files and sign-ins. Your chats and saved
            Library copies stay.
          </p>
          {receipt && (
            <p role="status" className="text-sm leading-6">
              {receipt.message}
            </p>
          )}
          <Problem>{action.problem}</Problem>
          <Button
            variant="outline"
            disabled={action.busy}
            onClick={() => {
              if (unfinished) {
                void action.run(clear);
                return;
              }
              command.current = null;
              setReceipt(null);
              setConfirm(true);
            }}
          >
            {action.busy ? 'Checking…' : unfinished ? 'Check clearing' : 'Clear files and sign-ins'}
          </Button>
        </div>
      </PanelSheet>
      <Confirm
        open={confirm}
        onOpenChange={setConfirm}
        title="Clear files and sign-ins?"
        confirmLabel="Clear files and sign-ins"
        description={`This stops ${bot.name}’s computer, removes its files and signs it out of websites. The files cannot be restored. Your chats and saved Library copies stay.`}
        onConfirm={clear}
      />
    </>
  );
}
