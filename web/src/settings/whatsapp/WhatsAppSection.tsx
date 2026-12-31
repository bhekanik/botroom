import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, LoaderCircle, Send } from 'lucide-react';
import { useWorkspace } from '@/workspace-context';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Group,
  Help,
  InlineError,
  Row,
  SectionTitle,
  StatusDot,
  StorageNotice,
  useAction,
} from '@/forms';
import {
  disconnectWhatsApp,
  pairWhatsApp,
  setWhatsAppRecipient,
  testWhatsApp,
  useWhatsAppSettings,
  whatsappKey,
  type WhatsAppSettings,
} from './whatsapp-api';
import { WhatsAppQrCard } from './WhatsAppQrCard';
import {
  WhatsAppDefaultBotRow,
  WhatsAppFollowUpsRow,
  WhatsAppRecipientRow,
  WhatsAppSetupForm,
  WhatsAppVoiceRepliesRow,
} from './WhatsAppForms';
import { Button } from '@/components/ui/button';

const TIMESTAMP_FORMAT = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatTimestamp(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : TIMESTAMP_FORMAT.format(date);
}

function statusTone(status: WhatsAppSettings['status']): 'online' | 'attention' | 'off' {
  if (status === 'connected') return 'online';
  if (status === 'disconnected') return 'off';
  return 'attention';
}

function statusHeading(data: WhatsAppSettings): string {
  switch (data.status) {
    case 'connected':
      return data.botPhone ? `Connected (${data.botPhone})` : 'Connected';
    case 'pairing':
      return data.pairingMode === 'code' ? 'Enter pairing code' : 'Scan QR code';
    case 'connecting':
      return 'Connecting…';
    case 'reconnecting':
      return 'Reconnecting…';
    case 'logged_out':
      return 'Logged out';
    case 'error':
      return 'Needs attention';
    default:
      return 'Not connected';
  }
}

function statusSummary(data: WhatsAppSettings): string {
  if (data.status === 'connected') {
    return data.ownerPhone
      ? `Messages go only to ${data.ownerPhone}.`
      : 'Connected and ready to send.';
  }
  if (data.status === 'pairing') {
    return data.ownerPhone
      ? `Linking bot WhatsApp account. Bots will message ${data.ownerPhone}.`
      : 'Waiting for WhatsApp pairing.';
  }
  if (data.status === 'connecting' || data.status === 'reconnecting') {
    return data.lastError || 'Restoring the WhatsApp session…';
  }
  if (data.lastError) return data.lastError;
  return 'Link a dedicated WhatsApp account so your bots can message your personal WhatsApp.';
}

function StatusActions({
  data,
  busy,
  testing,
  onTest,
  onCancelPairing,
  onAskDisconnect,
}: {
  data: WhatsAppSettings;
  busy: boolean;
  testing: boolean;
  onTest: () => void;
  onCancelPairing: () => void;
  onAskDisconnect: () => void;
}) {
  if (data.connected) {
    return (
      <>
        <Button type="button" variant="outline" disabled={busy} onClick={onTest}>
          {testing ? (
            <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
          ) : (
            <Send aria-hidden className="size-3.5" strokeWidth={1.75} />
          )}
          Send test
        </Button>
        <Button type="button" variant="destructive" disabled={busy} onClick={onAskDisconnect}>
          Disconnect
        </Button>
      </>
    );
  }
  if (data.status === 'pairing') {
    return (
      <Button type="button" variant="outline" disabled={busy} onClick={onCancelPairing}>
        Cancel
      </Button>
    );
  }
  if (data.status === 'connecting' || data.status === 'reconnecting') {
    return (
      <Button type="button" variant="destructive" disabled={busy} onClick={onAskDisconnect}>
        Disconnect
      </Button>
    );
  }
  return null;
}

type PreferenceChange = Partial<
  Pick<WhatsAppSettings, 'defaultBotId' | 'voiceReplies' | 'followUps'>
>;

function ConnectedRows({
  data,
  bots,
  busy,
  savingRecipient,
  onSaveRecipient,
  onChange,
}: {
  data: WhatsAppSettings;
  bots: ReadonlyArray<{ id: string; name: string }>;
  busy: boolean;
  savingRecipient: boolean;
  onSaveRecipient: (phone: string) => Promise<boolean>;
  onChange: (change: PreferenceChange) => void;
}) {
  const activity = [
    formatTimestamp(data.lastConnectedAt)
      ? `Connected ${formatTimestamp(data.lastConnectedAt)}`
      : null,
    formatTimestamp(data.lastMessageAt)
      ? `Last message ${formatTimestamp(data.lastMessageAt)}`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      {data.lastError && (
        <div
          role="alert"
          className="flex items-start gap-2 border-t border-border px-4 py-3 text-xs text-destructive"
        >
          <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>{data.lastError}</span>
        </div>
      )}
      <WhatsAppRecipientRow
        ownerPhone={data.ownerPhone}
        busy={busy}
        saving={savingRecipient}
        onSave={onSaveRecipient}
      />
      <WhatsAppDefaultBotRow
        defaultBotId={data.defaultBotId}
        bots={bots}
        busy={busy}
        onChange={(defaultBotId) => onChange({ defaultBotId })}
      />
      <WhatsAppVoiceRepliesRow
        voiceReplies={data.voiceReplies}
        busy={busy}
        onChange={(voiceReplies) => onChange({ voiceReplies })}
      />
      <WhatsAppFollowUpsRow
        followUps={data.followUps}
        busy={busy}
        onChange={(followUps) => onChange({ followUps })}
      />
      {activity && (
        <Row label="Connection activity" help={activity} className="border-t border-border" />
      )}
    </>
  );
}

function QuickTipsCard() {
  return (
    <Group title="Using WhatsApp">
      <div className="px-4 py-3 text-xs text-muted-foreground">
        <ul className="list-disc space-y-1.5 pl-4">
          <li>
            Start a message with <span className="font-mono text-foreground">@BotName</span> or
            swipe-reply to talk to a specific bot.
          </li>
          <li>
            Send voice notes, photos, videos, files, contacts or your location. Messages sent in a
            row are read together.
          </li>
          <li>Edit a message to correct it, or delete it to stop the work.</li>
          <li>
            When a bot asks for approval, react with a thumbs up or down, or reply{' '}
            <span className="font-mono text-foreground">approve</span> or{' '}
            <span className="font-mono text-foreground">deny</span>. Tap a poll option to answer a
            question.
          </li>
          <li>
            Send <span className="font-mono text-foreground">/bots</span>,{' '}
            <span className="font-mono text-foreground">/pending</span>,{' '}
            <span className="font-mono text-foreground">/default</span>,{' '}
            <span className="font-mono text-foreground">/voice</span>,{' '}
            <span className="font-mono text-foreground">/updates</span>,{' '}
            <span className="font-mono text-foreground">/stop</span>, or{' '}
            <span className="font-mono text-foreground">/help</span> for quick controls.
          </li>
        </ul>
      </div>
    </Group>
  );
}

function DisconnectDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect WhatsApp?</AlertDialogTitle>
          <AlertDialogDescription>
            Botroom will unlink this device and delete the saved WhatsApp session keys. Bots will
            stop sending WhatsApp messages until you pair again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep connected</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={onConfirm}>
            Disconnect
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function StatusFootnotes({
  storage,
  pollFailed,
  testSent,
  error,
  onRetry,
}: {
  storage: boolean;
  pollFailed: boolean;
  testSent: string | null;
  error: string | null;
  onRetry: () => void;
}) {
  return (
    <>
      <StorageNotice available={storage} what="the WhatsApp session" />
      {pollFailed && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
        >
          <span>Lost touch while refreshing WhatsApp status.</span>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
        </div>
      )}
      {testSent && (
        <p role="status" className="inline-flex items-center gap-1.5 text-xs text-foreground">
          <Check aria-hidden className="size-3.5" />
          {testSent}
        </p>
      )}
      <Help>
        Register a dedicated mobile number in WhatsApp Business on your phone, then link it here
        under Linked Devices. Bots message only your personal WhatsApp number. Messages from other
        numbers and group chats are ignored.
      </Help>
      <InlineError message={error} />
    </>
  );
}

export function WhatsAppSection() {
  const query = useWhatsAppSettings();
  const data = query.data;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>WhatsApp</SectionTitle>
      {data ? (
        <Loaded data={data} pollFailed={query.isError} onRetry={() => void query.refetch()} />
      ) : (
        <Group title="Your WhatsApp">
          {query.isPending ? (
            <Row label="WhatsApp" help="Checking…" />
          ) : (
            <Row label="Couldn’t load your WhatsApp settings">
              <Button type="button" variant="outline" onClick={() => void query.refetch()}>
                Try again
              </Button>
            </Row>
          )}
        </Group>
      )}
    </div>
  );
}

function Loaded({
  data,
  pollFailed,
  onRetry,
}: {
  data: WhatsAppSettings;
  pollFailed: boolean;
  onRetry: () => void;
}) {
  const client = useQueryClient();
  const { state } = useWorkspace();
  const action = useAction();
  const [disconnecting, setDisconnecting] = useState(false);
  const [testSent, setTestSent] = useState<string | null>(null);
  const [preferredMode, setPreferredMode] = useState<'qr' | 'code'>(
    data.pairingMode === 'code' ? 'code' : 'qr',
  );
  const bots = (state?.bots ?? []).map((bot) => ({ id: bot.id, name: bot.name }));
  const busy = !!action.pending;
  const showSetupForm =
    data.status === 'disconnected' || data.status === 'logged_out' || data.status === 'error';

  const handlePair = (input: { ownerPhone: string; mode: 'qr' | 'code'; botPhone?: string }) => {
    setTestSent(null);
    setPreferredMode(input.mode);
    void action.run('pair', async () => {
      client.setQueryData(whatsappKey, await pairWhatsApp(input));
    });
  };

  const handleSwitchMode = (nextMode: 'qr' | 'code') => {
    setTestSent(null);
    setPreferredMode(nextMode);
    if (nextMode === 'qr' && data.ownerPhone) {
      handlePair({ ownerPhone: data.ownerPhone, mode: 'qr' });
      return;
    }
    void action.run('disconnect', async () => {
      client.setQueryData(whatsappKey, await disconnectWhatsApp({ logout: false }));
    });
  };

  const handleSaveRecipient = (ownerPhone: string): Promise<boolean> => {
    setTestSent(null);
    return action.run('recipient', async () => {
      client.setQueryData(whatsappKey, await setWhatsAppRecipient({ ownerPhone }));
    });
  };

  const handlePreference = (change: PreferenceChange) => {
    setTestSent(null);
    void action.run('preference', async () => {
      client.setQueryData(whatsappKey, await setWhatsAppRecipient(change));
    });
  };

  const handleTest = () => {
    setTestSent(null);
    void action.run('test', async () => {
      const result = await testWhatsApp();
      setTestSent(`Test message sent to ${result.to}.`);
      await client.invalidateQueries({ queryKey: whatsappKey });
    });
  };

  const handleDisconnect = () => {
    setDisconnecting(false);
    setTestSent(null);
    void action.run('disconnect', async () => {
      client.setQueryData(whatsappKey, await disconnectWhatsApp({ logout: true }));
    });
  };

  return (
    <>
      <div className="flex flex-col gap-2">
        <Group title="Your WhatsApp">
          <div aria-live="polite">
            <Row
              label={
                <span className="flex items-center gap-2">
                  <StatusDot tone={statusTone(data.status)} />
                  {statusHeading(data)}
                </span>
              }
              help={statusSummary(data)}
            >
              <StatusActions
                data={data}
                busy={busy}
                testing={action.pending === 'test'}
                onTest={handleTest}
                onCancelPairing={handleDisconnect}
                onAskDisconnect={() => setDisconnecting(true)}
              />
            </Row>
          </div>

          {data.status === 'pairing' && (
            <WhatsAppQrCard data={data} busy={busy} onSwitchMode={handleSwitchMode} />
          )}

          {data.connected && (
            <ConnectedRows
              data={data}
              bots={bots}
              busy={busy}
              savingRecipient={action.pending === 'recipient'}
              onSaveRecipient={handleSaveRecipient}
              onChange={handlePreference}
            />
          )}

          {showSetupForm && (
            <WhatsAppSetupForm
              key={`${preferredMode}:${data.ownerPhone ?? ''}:${data.botPhone ?? ''}`}
              initialOwnerPhone={data.ownerPhone ?? ''}
              initialBotPhone={data.botPhone ?? ''}
              initialMode={preferredMode}
              storage={data.storage}
              busy={busy}
              submitting={action.pending === 'pair'}
              onModeChange={setPreferredMode}
              onPair={handlePair}
            />
          )}
        </Group>

        {data.connected && <QuickTipsCard />}

        <StatusFootnotes
          storage={data.storage}
          pollFailed={pollFailed}
          testSent={testSent}
          error={action.error}
          onRetry={onRetry}
        />
      </div>

      <DisconnectDialog
        open={disconnecting}
        onOpenChange={setDisconnecting}
        onConfirm={handleDisconnect}
      />
    </>
  );
}
