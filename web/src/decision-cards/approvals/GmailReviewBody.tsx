import type { ToolReview } from '@/trust';
import { deadlineWords, type PolicyCard } from '@/data';
import { useWorkspace } from '@/workspace-context';
import type { GmailDraftReview } from './gmail-draft';
import type { Draft, OutgoingMessage } from './message-view';
import { AskToChange } from './SendCardMenu';
import { EditedLine, SendMessage } from './SendMessage';
import { SendMessageEditor } from './SendMessageEditor';
import type { EmailRevision } from './use-email-revision';

function DraftProblem({ edited }: { edited: GmailDraftReview }) {
  if (edited.hasNames) return <p role="alert">Use email addresses without display names.</p>;
  if (!edited.invalid || Object.keys(edited.check.errors).length) return null;
  return (
    <p role="alert">
      Use up to 20 recipients, a one-line subject of up to 200 characters, and a message of up to 32
      KiB. Remove spaces at the ends of the subject.
    </p>
  );
}

function Message({
  botName,
  message,
  edited,
  onDraftChange,
}: {
  botName: string;
  message: OutgoingMessage;
  edited: GmailDraftReview | null;
  onDraftChange: (draft: Draft) => void;
}) {
  if (!edited) return <SendMessage message={message} />;
  return (
    <>
      <SendMessageEditor
        botName={botName}
        base={message}
        draft={edited.draft}
        check={edited.check}
        onChange={onDraftChange}
      />
      <DraftProblem edited={edited} />
      {edited.check.changed && !edited.invalid && <EditedLine />}
    </>
  );
}

export function GmailReviewBody({
  card,
  review,
  message,
  edited,
  asking,
  revision,
  requested,
  busy,
  onDraftChange,
  onRevise,
  onCancelAsk,
}: {
  card: PolicyCard;
  review: ToolReview;
  message: OutgoingMessage;
  edited: GmailDraftReview | null;
  asking: boolean;
  revision: EmailRevision | null;
  requested: boolean;
  busy: boolean;
  onDraftChange: (draft: Draft) => void;
  onRevise: (note: string) => void;
  onCancelAsk: () => void;
}) {
  const { bot, state } = useWorkspace();
  return (
    <>
      {review.read.names.length > 0 && (
        <p className="text-sm text-muted-foreground">
          Read: {[...new Set(review.read.names)].join(', ')} · Private
        </p>
      )}
      <Message
        botName={bot!.name}
        message={message}
        edited={edited}
        onDraftChange={onDraftChange}
      />
      {asking && (!revision || requested) && (
        <AskToChange bot={bot!.name} sent={requested} onSubmit={onRevise} onCancel={onCancelAsk} />
      )}
      {revision && !requested && (
        <p role="status">
          {busy
            ? 'Requesting a new draft…'
            : 'Couldn’t confirm the revision request. Check the conversation or retry the request.'}
        </p>
      )}
      <p className="text-xs">
        Valid until {deadlineWords(card.deadline, state.settings.timezone) ?? 'the reply ends'}.
      </p>
    </>
  );
}
