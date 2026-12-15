import { useId } from 'react';
import { shortTime, type CredentialRequest } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { DecisionCard, type CardAction } from '@/decision-cards';
import { CredentialFields, HowTo, StorageNote } from './CredentialDetails';
import { CredentialRecord } from './CredentialRecord';
import { useCredentialAnswer, type CredentialAction } from './use-credential-answer';

function credentialActions(
  request: CredentialRequest,
  botName: string | undefined,
  busy: boolean,
  answer: (action: CredentialAction) => void,
): CardAction[] {
  const grant = request.kind === 'grant';
  const oneTime = request.retention === 'one_time';
  const armed = request.autoFillArmed === true;
  const submitLabel = oneTime
    ? busy
      ? 'Submitting…'
      : armed
        ? 'Submit & sign in'
        : 'Submit once'
    : busy
      ? armed
        ? 'Signing in…'
        : 'Saving…'
      : armed
        ? 'Save & sign in'
        : 'Save to vault';
  return [
    { label: 'Cancel', tone: 'quiet', disabled: busy, onClick: () => answer('cancel') },
    grant
      ? {
          label: `Let ${botName ?? 'it'} use this`,
          tone: 'primary',
          disabled: busy,
          onClick: () => answer('allow'),
        }
      : {
          label: submitLabel,
          tone: 'primary',
          type: 'submit',
          disabled: busy,
          onClick: () => answer('save'),
        },
  ];
}

export function CredentialCard({ request }: { request: CredentialRequest }) {
  const { state, bot } = useWorkspace();
  const { decision, values, setValue, answer } = useCredentialAnswer(request);
  const formId = useId();
  const grant = request.kind === 'grant';
  const oneTime = request.retention === 'one_time';

  if (request.status !== 'pending') return <CredentialRecord request={request} />;

  return (
    <DecisionCard
      id={`credential-${request.id}`}
      botId={request.botId}
      form={!grant}
      onSubmit={() => answer('save')}
      eyebrow={
        oneTime
          ? `${bot?.name ?? 'A bot'} needs a one-time code`
          : `${bot?.name ?? 'A bot'} needs a credential`
      }
      time={shortTime(request.created, state.settings.timezone)}
      title={grant ? `Let ${bot?.name ?? 'this bot'} use ${request.label}?` : request.label}
      problem={decision.problem}
      actions={credentialActions(request, bot?.name, decision.busy, answer)}
      request={{
        instruction: grant
          ? 'Choose whether to allow access to the saved details.'
          : oneTime
            ? 'Enter the one-time code below. It will be used once and not saved.'
            : 'Enter your own details in the fields below.',
        purpose: request.purpose,
      }}
    >
      {request.howTo && <HowTo howTo={request.howTo} />}
      {!grant && (
        <CredentialFields
          formId={formId}
          fields={request.fields}
          values={values}
          oneTime={oneTime}
          onChange={setValue}
        />
      )}
      <StorageNote request={request} botName={bot?.name ?? 'the bot'} />
    </DecisionCard>
  );
}
