import type { ComposerFiles } from '@/data';
import type { Sending } from '@/workspace-context';
import type { retryableSend } from './composer-send';
import { DismissButton } from '@/components';
import { Button } from '@/components/ui/button';

type ComposerNoticesProps = {
  problem: string;
  retryable: ReturnType<typeof retryableSend>;
  isSending: boolean;
  send: (words?: string) => Promise<boolean>;
  elsewhere: Sending | null;
  hasText: boolean;
  elsewhereName: string;
  recovery: ReturnType<ComposerFiles['recovery']> | null;
  recoverSend: () => Promise<void>;
  dismissProblem: () => void;
  dismissRecovery: () => void;
  live: boolean;
};

export function composerNotices({
  problem,
  retryable,
  isSending,
  send,
  elsewhere,
  hasText,
  elsewhereName,
  recovery,
  recoverSend,
  dismissProblem,
  dismissRecovery,
  live,
}: ComposerNoticesProps) {
  return (
    <>
      {problem && (
        <div
          role="alert"
          className="send-problem mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-sm"
        >
          <span className="text-destructive">{problem}</span>
          {retryable && (
            <Button
              disabled={isSending}
              onClick={() => void send(retryable.words ? retryable.content : undefined)}
              variant="link"
              className="no-underline hover:underline text-foreground"
            >
              Send again
            </Button>
          )}
          <DismissButton
            label="Dismiss this problem"
            className="ml-auto"
            onClick={dismissProblem}
          />
        </div>
      )}
      {elsewhere && hasText && (
        <p role="status" className="mb-2 px-2 text-sm text-muted-foreground">
          Send is waiting for your message to {elsewhereName} to go.
        </p>
      )}
      {recovery && !(problem && !live) && (
        <div className="mb-2 flex items-center gap-3 px-2">
          <p role="status" className="min-w-0 flex-1 text-sm text-muted-foreground">
            {recovery === 'checking' ? (
              'Checking whether your last message went through…'
            ) : recovery === 'not_landed' ? (
              'Your last message didn’t go through. It’s still here to send.'
            ) : !live ? (
              'Your last message may have gone through. Botroom checks when you’re back.'
            ) : (
              <>
                Your last message may have gone through.{' '}
                <Button
                  onClick={() => void recoverSend()}
                  variant="link"
                  className="no-underline hover:underline text-foreground"
                >
                  Check
                </Button>
              </>
            )}
          </p>
          <DismissButton label="Dismiss this notice" onClick={dismissRecovery} />
        </div>
      )}
    </>
  );
}
