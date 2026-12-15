import { errorMessage, type ComposerFiles } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Attachments } from './ComposerAttachments';

export function ComposerAttachmentList({
  files,
  setProblem,
}: {
  files: ComposerFiles;
  setProblem: (message: string) => void;
}) {
  const { chatId, bot, state } = useWorkspace();
  const context = state.attention?.context ?? null;
  const attached = files.files(chatId);
  if (!attached.length) return null;

  return (
    <Attachments
      files={attached}
      chatId={chatId}
      context={context}
      onRemove={async (item) => {
        if (!chatId || !context || !bot) return;
        try {
          await files.remove({ chatId, botId: bot.id, context }, item);
        } catch (error) {
          setProblem(errorMessage(error));
        }
      }}
      onRetry={(item) => {
        if (chatId && context && bot) void files.upload({ chatId, botId: bot.id, context }, item);
      }}
    />
  );
}
