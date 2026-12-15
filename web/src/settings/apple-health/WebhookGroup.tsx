import { useState } from 'react';
import {
  ConfirmDialog,
  Group,
  InlineError,
  Row,
  destructiveButton,
  primaryButton,
  quietButton,
} from '@/forms';
import { cn } from '@/lib';
import type { AppleHealthSettings } from './apple-health-api';

function CopyUrl({ url }: { url: string }) {
  const [status, setStatus] = useState<'ready' | 'copied' | 'failed'>('ready');

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setStatus('copied');
    } catch {
      setStatus('failed');
    }
  }

  return (
    <>
      <button type="button" className={cn(quietButton, 'w-fit')} onClick={() => void copy()}>
        {status === 'copied' ? 'Copied' : 'Copy webhook URL'}
      </button>
      {status === 'failed' && (
        <InlineError message="Couldn’t copy the URL. Select it above and copy it manually." />
      )}
    </>
  );
}

export function WebhookGroup({
  data,
  busy,
  freshEndpoint,
  onRotate,
  onRevoke,
}: {
  data: AppleHealthSettings;
  busy: boolean;
  freshEndpoint: string | null;
  onRotate: () => void;
  onRevoke: () => void;
}) {
  const [change, setChange] = useState<'rotate' | 'revoke' | null>(null);

  return (
    <Group title="Push webhook (Health Auto Export or Shortcuts)">
      <Row
        label="Webhook token"
        help={
          data.webhook.configured
            ? `Active token ending ${data.webhook.last4 ?? '····'}. Accepts Health Auto Export REST JSON payloads.`
            : 'Generate a private URL to push Apple Health JSON from Health Auto Export or Apple Shortcuts.'
        }
      >
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={data.webhook.configured ? quietButton : primaryButton}
            disabled={busy}
            onClick={data.webhook.configured ? () => setChange('rotate') : onRotate}
          >
            {data.webhook.configured ? 'Rotate URL' : 'Generate URL'}
          </button>
          {data.webhook.configured && (
            <button
              type="button"
              className={destructiveButton}
              disabled={busy}
              onClick={() => setChange('revoke')}
            >
              Revoke
            </button>
          )}
        </div>
      </Row>
      {change && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setChange(null);
          }}
          title={
            change === 'rotate' ? 'Replace your Apple Health URL?' : 'Revoke your Apple Health URL?'
          }
          description={
            change === 'rotate'
              ? 'The old URL stops working immediately. Update Health Auto Export or Shortcuts with the new URL to keep sending data.'
              : 'Health Auto Export and Shortcuts can no longer send data to this URL. Your saved samples stay in Botroom.'
          }
          confirmLabel={change === 'rotate' ? 'Replace URL' : 'Revoke URL'}
          cancelLabel="Keep URL"
          onConfirm={() => {
            setChange(null);
            if (change === 'rotate') onRotate();
            else onRevoke();
          }}
        />
      )}
      {freshEndpoint && (
        <div className="flex flex-col gap-2 px-4 py-3">
          <p className="text-sm text-muted-foreground">
            Copy this URL now. For security it is only shown once.
          </p>
          <code className="block break-all rounded-[8px] border border-border bg-muted/40 px-3 py-2 text-xs">
            {freshEndpoint}
          </code>
          <CopyUrl key={freshEndpoint} url={freshEndpoint} />
        </div>
      )}
    </Group>
  );
}
