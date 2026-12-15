import { undoFailure, preferenceRevision, type Bot } from '@/data';
import { ownsBot } from '@/sharing';
import { useToast } from '@/components';
import { useWorkspace } from '@/workspace-context';
import { Problem, Row } from '@/forms';
import { TextAction } from '../rows';
import { releaseName, undoChange } from '../name-api';
import { useBusyAction as useAction } from '@/forms';

export function FormerName({ bot, name }: { bot: Bot; name: string }) {
  const { state, refresh } = useWorkspace();
  const toast = useToast();
  const action = useAction();
  const owner = ownsBot(state, bot);
  const release = async () => {
    const result = await action.run(() =>
      releaseName(bot.id, name, preferenceRevision(state, `name:${bot.id}`)),
    );
    if (!result) return;
    await refresh();
    const { auditId, revision } = result;
    toast.show(
      `Released “${name}”`,
      auditId !== null
        ? {
            label: 'Undo',
            run: () => {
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
  };
  return (
    <Row
      label={
        <>
          <span className="text-muted-foreground">Formerly: </span>
          {name}
        </>
      }
      help={
        action.problem ? <Problem>{action.problem}</Problem> : 'Messages to it still arrive here'
      }
    >
      {owner ? (
        <TextAction
          onClick={() => void release()}
          disabled={action.busy}
          aria-label={`Release old name ${name}`}
        >
          {action.busy ? 'Releasing…' : 'Release old name'}
        </TextAction>
      ) : undefined}
    </Row>
  );
}
