import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import {
  errorMessage,
  listPhoneNumbers,
  startAgentPhoneSignUp,
  verifyAgentPhoneSignUp,
  type OutboundPhoneSettings,
} from '@/data';
import { Group, quietButton } from '@/forms';

export function AgentPhoneQuickStart({
  busy,
  onVerified,
  onError,
  working,
  setWorking,
}: {
  busy: boolean;
  onVerified: (settings: OutboundPhoneSettings) => void;
  onError: (message: string) => void;
  working: boolean;
  setWorking: (value: boolean) => void;
}) {
  const [email, setEmail] = useState('');
  const [verificationId, setVerificationId] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [info, setInfo] = useState<string | null>(null);

  async function requestCode() {
    if (!email.trim()) return;
    setWorking(true);
    setInfo(null);
    try {
      const receipt = await startAgentPhoneSignUp({ email: email.trim(), agentName: 'botroom' });
      setVerificationId(receipt.verificationId);
      setInfo(receipt.message);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setWorking(false);
    }
  }

  async function submitCode() {
    if (!verificationId || !otpCode.trim()) return;
    setWorking(true);
    try {
      const updated = await verifyAgentPhoneSignUp({
        verificationId,
        otpCode: otpCode.trim(),
      });
      setVerificationId(null);
      setOtpCode('');
      setInfo('Starter number provisioned and API key saved encrypted.');
      onVerified(updated);
    } catch (err) {
      onError(errorMessage(err));
    } finally {
      setWorking(false);
    }
  }

  return (
    <Group title="Get an AgentPhone number">
      <div className="flex flex-col gap-3 p-4">
        {!verificationId ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex min-w-52 flex-1 flex-col gap-1">
              <label
                htmlFor="agentphone-email"
                className="text-xs font-medium text-muted-foreground"
              >
                Your email for AgentPhone verification
              </label>
              <input
                id="agentphone-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                disabled={busy || working}
                className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-primary"
              />
            </div>
            <button
              type="button"
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              disabled={busy || working || !email.trim()}
              onClick={() => void requestCode()}
            >
              {working ? 'Sending…' : 'Send 6-digit code'}
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex min-w-40 flex-1 flex-col gap-1">
              <label htmlFor="agentphone-otp" className="text-xs font-medium text-muted-foreground">
                6-digit verification code from your email
              </label>
              <input
                id="agentphone-otp"
                type="text"
                inputMode="numeric"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                placeholder="123456"
                disabled={busy || working}
                className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-primary"
              />
            </div>
            <button
              type="button"
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
              disabled={busy || working || otpCode.trim().length < 4}
              onClick={() => void submitCode()}
            >
              {working ? 'Verifying…' : 'Verify & activate'}
            </button>
            <button
              type="button"
              className={quietButton}
              disabled={working}
              onClick={() => setVerificationId(null)}
            >
              Start over
            </button>
          </div>
        )}
        {info && <p className="text-xs text-muted-foreground">{info}</p>}
      </div>
    </Group>
  );
}

export function VapiNumbersCard({
  settings,
  busy,
  onSelectNumber,
  onSaveVoice,
}: {
  settings: OutboundPhoneSettings;
  busy: boolean;
  onSelectNumber: (phoneNumberId: string, phoneNumber: string) => void;
  onSaveVoice: (voiceId: string | null) => void;
}) {
  const [voiceInput, setVoiceInput] = useState(settings.voiceId ?? '');
  const {
    data: numbers = [],
    isError: failed,
    isFetching: loading,
    refetch,
  } = useQuery({
    queryKey: ['vapi-numbers'],
    queryFn: async () => {
      const res = await listPhoneNumbers();
      if (!Array.isArray(res?.numbers)) throw new Error('Missing phone numbers');
      return res.numbers;
    },
    gcTime: 0,
    networkMode: 'always',
    refetchOnWindowFocus: false,
    retry: false,
  });

  return (
    <Group title="Vapi caller ID">
      <div className="flex flex-col gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            {loading
              ? 'Loading Vapi numbers…'
              : failed
                ? 'Couldn’t load Vapi numbers.'
                : numbers.length > 0
                  ? 'Choose the number that people see when your bot calls.'
                  : 'Import a Twilio/Telnyx number (or add a Vapi number) in dashboard.vapi.ai, then refresh.'}
          </span>
          <button
            type="button"
            className={quietButton}
            disabled={busy || loading}
            onClick={() => void refetch()}
          >
            <RefreshCw aria-hidden className="size-3.5" />
            {failed ? 'Try again' : 'Refresh'}
          </button>
        </div>
        {numbers.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {numbers.map((item) => {
              const selected = settings.phoneNumberId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={busy || loading || failed}
                  onClick={() => onSelectNumber(item.id, item.number)}
                  className={
                    selected
                      ? 'flex items-center justify-between rounded-md border border-primary bg-primary/10 px-3 py-2 text-left text-sm text-foreground'
                      : 'flex items-center justify-between rounded-md border border-border bg-background px-3 py-2 text-left text-sm text-foreground hover:bg-muted/40'
                  }
                >
                  <span className="font-medium">
                    {item.number}
                    {item.label ? ` · ${item.label}` : ''}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {item.provider ?? 'vapi'}
                    {selected ? ' · Active' : ''}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2 border-t border-border/70 pt-3">
          <div className="flex min-w-52 flex-1 flex-col gap-1">
            <label htmlFor="vapi-voice" className="text-xs font-medium text-muted-foreground">
              Voice override (optional, e.g. openai:shimmer or 11labs:&lt;voiceId&gt;)
            </label>
            <input
              id="vapi-voice"
              type="text"
              value={voiceInput}
              onChange={(e) => setVoiceInput(e.target.value)}
              placeholder="openai:shimmer"
              disabled={busy}
              className="rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-foreground outline-none focus:border-primary"
            />
          </div>
          <button
            type="button"
            className={quietButton}
            disabled={busy}
            onClick={() => onSaveVoice(voiceInput.trim() || null)}
          >
            Save voice
          </button>
        </div>
      </div>
    </Group>
  );
}
