import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, LoaderCircle, Send } from 'lucide-react';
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
import { cn } from '@/lib';
import {
  Group,
  Help,
  InlineError,
  Row,
  SectionTitle,
  StatusDot,
  StorageNotice,
  destructiveButton,
  quietButton,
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
import { WhatsAppDefaultBotRow, WhatsAppRecipientRow, WhatsAppSetupForm } from './WhatsAppForms';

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
        <button
          type="button"
          className={cn(quietButton, 'inline-flex items-center gap-1.5')}
          disabled={busy}
          onClick={onTest}
        >
          {testing ? (
            <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
          ) : (
            <Send aria-hidden className="size-3.5" strokeWidth={1.75} />
          )}
          Send test
        </button>
        <button
          type="button"
          className={destructiveButton}
          disabled={busy}
          onClick={onAskDisconnect}
        >
          Disconnect
        </button>
      </>
    );
  }
  if (data.status === 'pairing') {
    return (
      <button type="button" className={quietButton} disabled={busy} onClick={onCancelPairing}>
        Cancel
      </button>
    );
  }
  if (data.status === 'connecting' || data.status === 'reconnecting') {
    return (
      <button type="button" className={destructiveButton} disabled={busy} onClick={onAskDisconnect}>
        Disconnect
      </button>
    );
  }
  return null;
}

export function WhatsAppSection() {
  const query = useWhatsAppSettings();
  const data = query.data;
  return (
    <div className="flex flex-col gap-7">
      <SectionTitle>WhatsApp</SectionTitle>
      {data ? (
        <Loaded data={data} />
      ) : (
        <Group title="Your WhatsApp">
          {query.isPending ? (
            <Row label="WhatsApp" help="Checking…" />
          ) : (
            <Row label="Couldn’t load your WhatsApp settings">
              <button type="button" className={quietButton} onClick={() => void query.refetch()}>
                Try again
              </button>
            </Row>
          )}
        </Group>
      )}
    </div>
  );
}

function Loaded({ data }: { data: WhatsAppSettings }) {
  const client = useQueryClient();
  const { state } = useWorkspace();
  const action = useAction();
  const [disconnecting, setDisconnecting] = useState(false);
  const [testSent, setTestSent] = useState<string | null>(null);
  const bots = (state?.bots ?? []).map((bot) => ({ id: bot.id, name: bot.name }));

  const busy = !!action.pending;
  const showSetupForm =
    data.status === 'disconnected' || data.status === 'logged_out' || data.status === 'error';

  const handlePair = (input: { ownerPhone: string; mode: 'qr' | 'code'; botPhone?: string }) => {
    setTestSent(null);
    void action.run('pair', async () => {
      client.setQueryData(whatsappKey, await pairWhatsApp(input));
    });
  };

  const handleSaveRecipient = async (ownerPhone: string) => {
    setTestSent(null);
    await action.run('recipient', async () => {
      client.setQueryData(whatsappKey, await setWhatsAppRecipient({ ownerPhone }));
    });
  };

  const handleDefaultBot = (defaultBotId: string | null) => {
    setTestSent(null);
    void action.run('defaultBot', async () => {
      client.setQueryData(whatsappKey, await setWhatsAppRecipient({ defaultBotId }));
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

          {data.status === 'pairing' && <WhatsAppQrCard data={data} />}

          {data.connected && (
            <>
              <WhatsAppRecipientRow
                ownerPhone={data.ownerPhone}
                busy={busy}
                onSave={handleSaveRecipient}
              />
              <WhatsAppDefaultBotRow
                defaultBotId={data.defaultBotId}
                bots={bots}
                busy={busy}
                onChange={handleDefaultBot}
              />
            </>
          )}

          {showSetupForm && (
            <WhatsAppSetupForm
              initialOwnerPhone={data.ownerPhone ?? ''}
              initialBotPhone={data.botPhone ?? ''}
              storage={data.storage}
              busy={busy}
              submitting={action.pending === 'pair'}
              onPair={handlePair}
            />
          )}
        </Group>

        <StorageNotice available={data.storage} what="the WhatsApp session" />

        {testSent && (
          <p role="status" className="inline-flex items-center gap-1.5 text-xs text-emerald-600">
            <Check aria-hidden className="size-3.5" />
            {testSent}
          </p>
        )}

        <Help>
          Register a dedicated mobile number in WhatsApp Business on your phone, then link it here
          under Linked Devices. Bots message only your personal WhatsApp number, and you can reply
          to any bot message or start a message with @BotName to talk to a specific bot. Messages
          from other numbers are ignored.
        </Help>

        <InlineError message={action.error} />
      </div>

      <AlertDialog open={disconnecting} onOpenChange={setDisconnecting}>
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
            <AlertDialogAction variant="destructive" onClick={handleDisconnect}>
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
