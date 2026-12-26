import type { ComposerFiles } from '@/data';
import type { Sending } from '@/workspace-context';
import type { retryableSend } from './composer-send';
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
  live,
}: ComposerNoticesProps) {
  return (
    <>
      {problem && (
        <div role="alert" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-sm">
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
        </div>
      )}
      {elsewhere && hasText && (
        <p role="status" className="mb-2 px-2 text-sm text-muted-foreground">
          Send is waiting for your message to {elsewhereName} to go.
        </p>
      )}
      {recovery && !(problem && !live) && (
        <p role="status" className="mb-2 px-2 text-sm text-muted-foreground">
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
      )}
    </>
  );
}
