import { useState } from 'react';
import { errorMessage } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { CardRecord } from './DecisionCard';
import { grantSentence } from './grant-words';
import { revokeCapabilities } from './revoke-capabilities';

export function GrantLine({
  id,
  crossing,
  expiresAt,
  since,
  task,
  capabilityIds,
  live,
  revoked,
  after,
}: {
  id: string;
  crossing: string;
  expiresAt: number | null;
  since: number;
  task?: boolean;
  capabilityIds: readonly string[];
  live?: boolean;
  revoked?: boolean;
  after?: React.ReactNode;
}) {
  const { bot, refresh } = useWorkspace();
  const [phase, setPhase] = useState<'idle' | 'undoing' | 'revoked'>('idle');
  const [problem, setProblem] = useState('');
  const sentence = grantSentence({
    bot: bot?.name ?? 'The bot',
    crossing,
    expiresAt,
    since,
    ...(task ? { task } : {}),
  });
  const undo = async () => {
    if (phase !== 'idle') return;
    setPhase('undoing');
    setProblem('');
    try {
      await revokeCapabilities(capabilityIds);
      setPhase('revoked');
      await refresh();
    } catch (error) {
      setPhase('idle');
      setProblem(errorMessage(error));
      void refresh().catch(() => {});
    }
  };
  if (phase === 'revoked' || revoked)
    return (
      <CardRecord
        id={id}
        verb=""
        what=""
        sentence={`${bot?.name ?? 'The bot'} can no longer ${crossing.charAt(0).toLowerCase()}${crossing.slice(1)}. You undid it.`}
        tone="declined"
      />
    );
  const canUndo = capabilityIds.length > 0 && live !== false;
  return (
    <CardRecord
      id={id}
      verb=""
      what=""
      sentence={sentence}
      tone="done"
      after={after}
      tail={
        <>
          {canUndo && (
            <>
              {' · '}
              <button
                type="button"
                onClick={() => void undo()}
                disabled={phase === 'undoing'}
                className="font-medium text-foreground underline underline-offset-3 hover:text-foreground/80 disabled:opacity-50"
              >
                {phase === 'undoing' ? 'Undoing…' : 'Undo'}
              </button>
            </>
          )}
          {problem && (
            <span role="alert" className="block text-destructive">
              {problem}
            </span>
          )}
        </>
      }
    />
  );
}
