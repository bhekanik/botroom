import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PhoneCall, PhoneForwarded, ShieldCheck, Trash2 } from 'lucide-react';
import {
  errorMessage,
  readPhoneSettings,
  removePhoneApiKey,
  setPhoneApiKey,
  updatePhoneSettings,
  type OutboundPhoneProviderId,
  type OutboundPhoneSettings,
} from '@/data';
import {
  ConfirmDialog,
  Group,
  Help,
  InlineError,
  Row,
  SectionTitle,
  quietButton,
  useAction,
} from '@/forms';
import { AgentPhoneQuickStart, VapiNumbersCard } from './PhoneProviderCards';

const PROVIDER_LABELS: Record<OutboundPhoneProviderId, { name: string; detail: string }> = {
  agentphone: {
    name: 'AgentPhone',
    detail: 'Start with a US or Canadian number. Your bot can make calls and leave voicemail.',
  },
  vapi: {
    name: 'Vapi',
    detail: 'Listen live, take over on your mobile, or give your bot instructions during a call.',
  },
  twilio: {
    name: 'Twilio Direct',
    detail: 'Botroom can’t place calls through Twilio Direct. Select AgentPhone or Vapi.',
  },
};

function ProviderCard({
  settings,
  busy,
  onSelect,
}: {
  settings: OutboundPhoneSettings;
  busy: boolean;
  onSelect: (provider: OutboundPhoneProviderId) => void;
}) {
  const current = settings.provider;
  return (
    <Group title="Provider">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-col gap-1">
          <label htmlFor="phone-provider" className="text-xs font-medium text-muted-foreground">
            Active calling provider
          </label>
          <select
            id="phone-provider"
            value={current}
            disabled={busy}
            onChange={(e) => {
              const id = e.target.value;
              if (id === 'agentphone' || id === 'vapi') onSelect(id);
            }}
            className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground"
          >
            {(['agentphone', 'vapi', 'twilio'] as const).map((id) => (
              <option key={id} value={id} disabled={id === 'twilio'}>
                {PROVIDER_LABELS[id].name}
                {id === 'twilio' && ' (unavailable)'}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground">{PROVIDER_LABELS[current].detail}</p>
        </div>
      </div>
    </Group>
  );
}

function connectionStatus(settings: OutboundPhoneSettings) {
  if (!settings.connected)
    return {
      label: 'Not connected',
      help:
        settings.provider === 'agentphone'
          ? 'Paste your key or sign up below.'
          : 'Paste your private key from Vapi.',
    };
  if (settings.readable === false && settings.provider !== 'twilio')
    return {
      label: 'Saved key',
      help: 'Botroom can’t read the saved key. Enter it again to reconnect.',
    };
  return {
    label: settings.provider === 'twilio' ? 'Saved key' : 'Connected',
    help: `Key ending in ••••${settings.keyLast4 ?? ''}${settings.phoneNumber ? ` · Caller ID ${settings.phoneNumber}` : ''}`,
  };
}

function ConnectionCard({
  settings,
  busy,
  onSaveKey,
  onRemoveKey,
}: {
  settings: OutboundPhoneSettings;
  busy: boolean;
  onSaveKey: (apiKey: string) => Promise<boolean>;
  onRemoveKey: () => void;
}) {
  const [keys, setKeys] = useState<Partial<Record<OutboundPhoneProviderId, string>>>({});
  const apiKeyInput = keys[settings.provider] ?? '';
  function setApiKeyInput(value: string) {
    setKeys((current) => ({ ...current, [settings.provider]: value }));
  }
  async function submit() {
    if (!apiKeyInput.trim()) return;
    if (await onSaveKey(apiKeyInput.trim())) setApiKeyInput('');
  }

  return (
    <Group title="Connection & API key">
      <Row {...connectionStatus(settings)}>
        {settings.connected ? (
          <button
            type="button"
            className={quietButton}
            disabled={busy}
            onClick={() => void onRemoveKey()}
          >
            <Trash2 aria-hidden className="size-3.5" />
            Disconnect
          </button>
        ) : (
          <PhoneCall aria-hidden className="size-4 text-muted-foreground" />
        )}
      </Row>
      {settings.provider !== 'twilio' && (
        <div className="flex flex-wrap items-end gap-2 border-t border-border/70 p-4">
          <div className="flex min-w-52 flex-1 flex-col gap-1">
            <label htmlFor="phone-api-key" className="text-xs font-medium text-muted-foreground">
              {settings.provider === 'agentphone'
                ? 'AgentPhone API key (sk_live_...)'
                : 'Vapi Private API key (from dashboard.vapi.ai)'}
            </label>
            <input
              id="phone-api-key"
              type="password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={settings.provider === 'vapi' ? 'vapi private key…' : 'sk_live_...'}
              disabled={busy}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-primary"
            />
          </div>
          <button
            type="button"
            className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            disabled={busy || apiKeyInput.trim().length < 8}
            onClick={() => void submit()}
          >
            Save key
          </button>
        </div>
      )}
    </Group>
  );
}

function PreferencesCard({
  transferInput,
  disclosureInput,
  savedNotice,
  busy,
  onTransferChange,
  onDisclosureChange,
  onSave,
}: {
  transferInput: string;
  disclosureInput: string;
  savedNotice: string | null;
  busy: boolean;
  onTransferChange: (value: string) => void;
  onDisclosureChange: (value: string) => void;
  onSave: () => void;
}) {
  return (
    <Group title="Handoff & disclosure">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="phone-transfer-number"
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
          >
            <PhoneForwarded aria-hidden className="size-3.5" />
            Your mobile number for transfers, including the country code
          </label>
          <input
            id="phone-transfer-number"
            type="tel"
            value={transferInput}
            onChange={(e) => onTransferChange(e.target.value)}
            placeholder="+14155551234"
            disabled={busy}
            className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-primary"
          />
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor="phone-disclosure"
            className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
          >
            <ShieldCheck aria-hidden className="size-3.5" />
            AI disclosure line
          </label>
          <input
            id="phone-disclosure"
            type="text"
            value={disclosureInput}
            onChange={(e) => onDisclosureChange(e.target.value)}
            disabled={busy}
            className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-primary"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">{savedNotice ?? ''}</span>
          <button
            type="button"
            className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
            disabled={busy}
            onClick={onSave}
          >
            Save preferences
          </button>
        </div>
      </div>
    </Group>
  );
}

export function PhoneSection() {
  const query = useQuery({
    queryKey: ['phone-settings'],
    queryFn: readPhoneSettings,
    gcTime: 0,
    networkMode: 'always',
    retry: false,
    refetchOnWindowFocus: false,
  });
  const settings = query.data;
  return (
    <div className="flex flex-col gap-6">
      <SectionTitle>Outbound phone calling</SectionTitle>
      {query.isError && (
        <Group>
          <Row label="Couldn’t load phone settings" help={errorMessage(query.error)}>
            <button type="button" className={quietButton} onClick={() => void query.refetch()}>
              Try again
            </button>
          </Row>
        </Group>
      )}
      {query.isPending && (
        <Group>
          <p className="px-4 py-6 text-sm text-muted-foreground">Loading phone settings…</p>
        </Group>
      )}
      {settings && <LoadedPhone settings={settings} />}
    </div>
  );
}

function LoadedPhone({ settings }: { settings: OutboundPhoneSettings }) {
  const client = useQueryClient();
  const action = useAction();
  const [signingUp, setSigningUp] = useState(false);
  const busy = !!action.pending || signingUp;
  const [disconnecting, setDisconnecting] = useState<OutboundPhoneProviderId | null>(null);
  const [transfer, setTransfer] = useState<string | null>(null);
  const [disclosure, setDisclosure] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const transferInput = transfer ?? settings.transferNumber ?? '';
  const disclosureInput = disclosure ?? settings.disclosurePrefix ?? '';

  function runAction(change: () => Promise<OutboundPhoneSettings>, notice: string) {
    setSavedNotice(null);
    return action.run('save', async () => {
      client.setQueryData(['phone-settings'], await change());
      setSavedNotice(notice);
    });
  }

  return (
    <>
      <InlineError message={action.error} />
      <ProviderCard
        settings={settings}
        busy={busy}
        onSelect={(provider) =>
          void runAction(() => updatePhoneSettings({ provider }), 'Phone calling provider updated.')
        }
      />
      {(settings.provider !== 'twilio' || settings.connected) && (
        <ConnectionCard
          settings={settings}
          busy={busy}
          onSaveKey={(apiKey) =>
            runAction(async () => {
              const next = await setPhoneApiKey({ provider: settings.provider, apiKey });
              if (next.provider === 'vapi')
                await client.invalidateQueries({ queryKey: ['vapi-numbers'] });
              return next;
            }, 'API key saved.')
          }
          onRemoveKey={() => setDisconnecting(settings.provider)}
        />
      )}
      {disconnecting && (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDisconnecting(null);
          }}
          title={`Disconnect ${PROVIDER_LABELS[disconnecting].name}?`}
          description={`Botroom removes your saved ${PROVIDER_LABELS[disconnecting].name} key. Your bots will lose access to this provider.`}
          confirmLabel="Disconnect"
          cancelLabel="Keep key"
          onConfirm={() => {
            setDisconnecting(null);
            void runAction(() => removePhoneApiKey(disconnecting), 'API key removed.');
          }}
        />
      )}
      {settings.provider === 'vapi' && settings.connected && settings.readable !== false && (
        <VapiNumbersCard
          settings={settings}
          busy={busy}
          onSelectNumber={(phoneNumberId, phoneNumber) =>
            void runAction(
              () => updatePhoneSettings({ phoneNumberId, phoneNumber }),
              `Caller ID set to ${phoneNumber}.`,
            )
          }
          onSaveVoice={(voiceId) =>
            void runAction(() => updatePhoneSettings({ voiceId }), 'Voice setting updated.')
          }
        />
      )}
      {settings.provider === 'agentphone' && !settings.connected && (
        <AgentPhoneQuickStart
          working={signingUp}
          setWorking={setSigningUp}
          busy={busy}
          onVerified={(next) => {
            client.setQueryData(['phone-settings'], next);
            action.setError(null);
          }}
          onError={action.setError}
        />
      )}
      <PreferencesCard
        transferInput={transferInput}
        disclosureInput={disclosureInput}
        savedNotice={savedNotice}
        busy={busy}
        onTransferChange={setTransfer}
        onDisclosureChange={setDisclosure}
        onSave={async () => {
          if (
            await runAction(
              () =>
                updatePhoneSettings({
                  transferNumber: transferInput.trim() || null,
                  disclosurePrefix: disclosureInput.trim(),
                }),
              'Phone calling preferences saved.',
            )
          ) {
            setTransfer(null);
            setDisclosure(null);
          }
        }}
      />
      <Help>
        Each call needs your approval. Check the number, the goal and what your bot can share or
        agree to before you approve.
      </Help>
    </>
  );
}
