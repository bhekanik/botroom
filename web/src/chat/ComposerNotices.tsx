import type { ComposerFiles } from '@/data';
import type { Sending } from '@/workspace-context';
import type { retryableSend } from './composer-send';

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
}: ComposerNoticesProps) {
  return (
    <>
      {problem && (
        <div role="alert" className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 px-2 text-sm">
          <span className="text-destructive">{problem}</span>
          {retryable && (
            <button
              type="button"
              disabled={isSending}
              onClick={() => void send(retryable.words ? retryable.content : undefined)}
              className="font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-50"
            >
              Send again
            </button>
          )}
        </div>
      )}
      {elsewhere && hasText && (
        <p role="status" className="mb-2 px-2 text-sm text-muted-foreground">
          Send is waiting for your message to {elsewhereName} to go.
        </p>
      )}
      {recovery && (
        <p role="status" className="mb-2 px-2 text-sm text-muted-foreground">
          {recovery === 'checking' ? (
            'Checking whether your last message went through…'
          ) : recovery === 'not_landed' ? (
            'Your last message didn’t go through. It’s still here to send.'
          ) : (
            <>
              Your last message may have gone through.{' '}
              <button
                type="button"
                onClick={() => void recoverSend()}
                className="font-medium text-foreground underline-offset-4 hover:underline"
              >
                Check
              </button>
            </>
          )}
        </p>
      )}
    </>
  );
}
