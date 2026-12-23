import { useMutation, useQueryClient } from '@tanstack/react-query';
import { postV1 } from '@/data';
import { parseQuestionFeedbackReceipt } from '../../../contracts/generated/client.generated.mjs';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';

export function QuestionFeedback({
  chatId,
  requestId,
  unneeded,
}: {
  chatId: string;
  requestId: string;
  unneeded: boolean;
}) {
  const client = useQueryClient();
  const mutation = useMutation({
    mutationFn: async () =>
      parseQuestionFeedbackReceipt(
        await postV1(`/api/v1/chats/${encodeURIComponent(chatId)}/question-feedback`, {
          requestId,
        }),
      ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['logs-requests'] });
      void client.invalidateQueries({ queryKey: ['user-requests'] });
    },
  });
  const saved = unneeded || mutation.isSuccess;
  return (
    <div className="px-4 pb-3 pl-11">
      <Button
        disabled={saved || mutation.isPending}
        onClick={() => mutation.mutate()}
        variant="link"
        className="rounded px-1 py-1 text-xs text-muted-foreground font-normal"
      >
        {saved
          ? 'Feedback saved'
          : mutation.isPending
            ? 'Saving feedback…'
            : 'You could have found this'}
      </Button>
      {saved && (
        <p role="status" className="text-xs text-muted-foreground">
          This does not answer or cancel the question.
        </p>
      )}
      {mutation.error && (
        <FieldError className="text-xs">
          Feedback could not save. {mutation.error.message}
        </FieldError>
      )}
    </div>
  );
}
