import { Check, X } from 'lucide-react';
import { shortTime, type CredentialRequest } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { useSettingsNavigation } from '@/routes';
import { credentialHome } from './credential-words';
import { Button } from '@/components/ui/button';

function settledWords(request: CredentialRequest, botName: string): string {
  if (request.status === 'saved') {
    if (request.retention === 'one_time') return 'Sent once (not saved)';
    return request.kind === 'grant'
      ? `You let ${botName} use ${request.label}`
      : 'Saved to your vault';
  }
  return request.status === 'cancelled' ? 'You cancelled the request' : 'Request expired';
}

export function CredentialRecord({ request }: { request: CredentialRequest }) {
  const { state, bot } = useWorkspace();
  const settings = useSettingsNavigation();
  const saved = request.status === 'saved';
  const oneTime = request.retention === 'one_time';
  const Mark = saved ? Check : X;
  return (
    <div
      id={`credential-${request.id}`}
      tabIndex={-1}
      className="mt-3 flex min-h-8 items-start gap-3 rounded-[10px] py-1 text-sm outline-none animate-rise focus-visible:ring-2 focus-visible:ring-ring/60"
    >
      <span className="flex w-5 shrink-0 justify-center pt-0.5">
        <Mark aria-hidden className="size-3.5 text-muted-foreground" strokeWidth={2} />
      </span>
      <p className="min-w-0 flex-1 text-muted-foreground">
        <span className="text-foreground/90">{settledWords(request, bot?.name ?? 'the bot')}</span>
        {saved && !oneTime ? (
          <>
            {': '}
            {request.label}
            {' · '}
            <Button
              onClick={() => settings.open(credentialHome(request.name))}
              variant="link"
              className="font-normal"
            >
              Manage
            </Button>
          </>
        ) : (
          `: ${request.label}`
        )}
        <span className="tabular"> · {shortTime(request.created, state.settings.timezone)}</span>
        {saved && ['pending', 'submitting'].includes(request.delivery ?? '') && (
          <span className="block text-xs">Waiting to continue the original task.</span>
        )}
      </p>
    </div>
  );
}
