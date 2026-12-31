import { useId, useState, type FormEvent } from 'react';
import { QrCode } from 'lucide-react';
import { Row, SelectField } from '@/forms';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import type { WhatsAppSettings } from './whatsapp-api';

function normalizeDigits(value: string): string {
  return value.replace(/[^0-9]/g, '');
}

function phoneValidationHint(value: string, label: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith('+') && !trimmed.startsWith('00')) {
    return `${label} needs a country code starting with + (for example +447700900123).`;
  }
  const digits = normalizeDigits(trimmed);
  if (digits.length < 8 || digits.length > 15) {
    return `${label} looks incomplete. Include the full country code and number.`;
  }
  return null;
}

function PhoneField({
  label,
  name,
  value,
  placeholder,
  autoComplete,
  help,
  error,
  disabled,
  onBlur,
  onChange,
}: {
  label: string;
  name: string;
  value: string;
  placeholder: string;
  autoComplete: string;
  help: string;
  error: string | null;
  disabled: boolean;
  onBlur: () => void;
  onChange: (next: string) => void;
}) {
  const fieldId = useId();
  const hintId = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={fieldId}>{label}</Label>
      <Input
        id={fieldId}
        name={name}
        type="tel"
        inputMode="tel"
        autoComplete={autoComplete}
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        aria-describedby={hintId}
        aria-invalid={error ? true : undefined}
        onBlur={onBlur}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        required
      />
      <p
        id={hintId}
        className={error ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
      >
        {error ?? help}
      </p>
    </div>
  );
}

function PairingModeToggle({
  mode,
  disabled,
  onSelect,
}: {
  mode: 'qr' | 'code';
  disabled: boolean;
  onSelect: (mode: 'qr' | 'code') => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Pairing method">
      <Button
        type="button"
        variant={mode === 'qr' ? 'default' : 'outline'}
        aria-pressed={mode === 'qr'}
        disabled={disabled}
        onClick={() => onSelect('qr')}
      >
        <span className="inline-flex items-center gap-1.5">
          <QrCode aria-hidden className="size-3.5" strokeWidth={1.75} />
          Scan QR code
        </span>
      </Button>
      <Button
        type="button"
        variant={mode === 'code' ? 'default' : 'outline'}
        aria-pressed={mode === 'code'}
        disabled={disabled}
        onClick={() => onSelect('code')}
      >
        Link with 8-character code
      </Button>
    </div>
  );
}

function resolveBotPhoneError(
  ownerPhone: string,
  botPhone: string,
  mode: 'qr' | 'code',
  show: boolean,
): { sameNumber: boolean; error: string | null } {
  const sameNumber =
    mode === 'code' &&
    normalizeDigits(ownerPhone).length >= 8 &&
    normalizeDigits(ownerPhone) === normalizeDigits(botPhone);
  if (!show) return { sameNumber, error: null };
  if (sameNumber) {
    return {
      sameNumber: true,
      error: 'Use a separate dedicated number for your bots, not your personal WhatsApp number.',
    };
  }
  return { sameNumber: false, error: phoneValidationHint(botPhone, 'Bot WhatsApp number') };
}

export function WhatsAppSetupForm({
  initialOwnerPhone,
  initialBotPhone,
  initialMode,
  storage,
  busy,
  submitting,
  onModeChange,
  onPair,
}: {
  initialOwnerPhone: string;
  initialBotPhone: string;
  initialMode: 'qr' | 'code';
  storage: boolean;
  busy: boolean;
  submitting: boolean;
  onModeChange: (mode: 'qr' | 'code') => void;
  onPair: (input: { ownerPhone: string; mode: 'qr' | 'code'; botPhone?: string }) => void;
}) {
  const [ownerPhone, setOwnerPhone] = useState(initialOwnerPhone);
  const [botPhone, setBotPhone] = useState(initialBotPhone);
  const [mode, setMode] = useState<'qr' | 'code'>(initialMode);
  const [ownerTouched, setOwnerTouched] = useState(false);
  const [botTouched, setBotTouched] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const ownerError =
    ownerTouched || submitted ? phoneValidationHint(ownerPhone, 'Your WhatsApp number') : null;
  const botValidation = resolveBotPhoneError(ownerPhone, botPhone, mode, botTouched || submitted);
  const hasRequiredPhones =
    Boolean(ownerPhone.trim()) && (mode === 'qr' || Boolean(botPhone.trim()));
  const canSubmit = !busy && storage && hasRequiredPhones && !botValidation.sameNumber;

  const selectMode = (next: 'qr' | 'code') => {
    setMode(next);
    onModeChange(next);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!canSubmit) return;
    onPair({
      ownerPhone: ownerPhone.trim(),
      mode,
      ...(mode === 'code' ? { botPhone: botPhone.trim() } : {}),
    });
  };

  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4 border-t border-border px-4 py-4"
      data-whatsapp-form
    >
      <PhoneField
        label="Your WhatsApp number"
        name="ownerPhone"
        value={ownerPhone}
        placeholder="+447700900123"
        autoComplete="tel"
        help="Include the country code. Bots can send WhatsApp messages only to this number."
        error={ownerError}
        disabled={busy || !storage}
        onBlur={() => setOwnerTouched(true)}
        onChange={setOwnerPhone}
      />

      <PairingModeToggle mode={mode} disabled={busy} onSelect={selectMode} />

      {mode === 'code' && (
        <PhoneField
          label="Bot WhatsApp number"
          name="botPhone"
          value={botPhone}
          placeholder="+447700900456"
          autoComplete="off"
          help="The dedicated number already registered in WhatsApp or WhatsApp Business."
          error={botValidation.error}
          disabled={busy || !storage}
          onBlur={() => setBotTouched(true)}
          onChange={setBotPhone}
        />
      )}

      <div className="flex items-center gap-2">
        <Button type="submit" disabled={!canSubmit}>
          {submitting ? 'Starting…' : 'Connect WhatsApp'}
        </Button>
      </div>
    </form>
  );
}

export function WhatsAppRecipientRow({
  ownerPhone,
  busy,
  saving,
  onSave,
}: {
  ownerPhone: string | null;
  busy: boolean;
  saving: boolean;
  onSave: (phone: string) => Promise<boolean>;
}) {
  const inputId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(ownerPhone ?? '');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void onSave(draft.trim()).then((ok) => {
      if (ok) setEditing(false);
    });
  };

  return (
    <Row
      label="Your WhatsApp number"
      labelFor={editing ? inputId : undefined}
      help="Bots can send messages only to this number."
      className="border-t border-border"
    >
      {editing ? (
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <Input
            id={inputId}
            name="ownerPhone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="+447700900123"
            className="w-44"
            disabled={busy}
            required
          />
          <Button type="submit" disabled={busy || !draft.trim()}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setDraft(ownerPhone ?? '');
              setEditing(false);
            }}
          >
            Cancel
          </Button>
        </form>
      ) : (
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs text-muted-foreground">{ownerPhone ?? 'Not set'}</span>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setDraft(ownerPhone ?? '');
              setEditing(true);
            }}
          >
            Change
          </Button>
        </div>
      )}
    </Row>
  );
}

export function WhatsAppDefaultBotRow({
  defaultBotId,
  bots,
  busy,
  onChange,
}: {
  defaultBotId: string | null;
  bots: ReadonlyArray<{ id: string; name: string }>;
  busy: boolean;
  onChange: (botId: string | null) => void;
}) {
  const selectId = useId();
  const missingSaved = Boolean(defaultBotId && !bots.some((bot) => bot.id === defaultBotId));
  const value = missingSaved ? '' : (defaultBotId ?? '');
  return (
    <Row
      label="Default bot for messages"
      help={
        missingSaved
          ? 'Your previously chosen bot is no longer available. Plain messages fall back to your last active bot.'
          : 'Used when you message WhatsApp without replying to a bot or starting with @BotName.'
      }
      className="border-t border-border"
    >
      <SelectField
        id={selectId}
        label="Default bot for WhatsApp messages"
        value={value}
        saving={busy}
        onChange={(next) => onChange(next || null)}
        options={[
          { value: '', label: 'Last active bot' },
          ...bots.map((bot) => ({ value: bot.id, label: bot.name })),
        ]}
        className="w-48"
      />
    </Row>
  );
}

const VOICE_REPLY_OPTIONS = [
  { value: 'auto', label: 'When I send a voice note' },
  { value: 'always', label: 'Always' },
  { value: 'never', label: 'Never' },
] as const;

export function WhatsAppVoiceRepliesRow({
  voiceReplies,
  busy,
  onChange,
}: {
  voiceReplies: WhatsAppSettings['voiceReplies'];
  busy: boolean;
  onChange: (voiceReplies: WhatsAppSettings['voiceReplies']) => void;
}) {
  const selectId = useId();
  return (
    <Row
      label="Voice replies"
      help="Tables, code and very long answers still arrive as text."
      className="border-t border-border"
    >
      <SelectField
        id={selectId}
        label="When bots answer with a voice note"
        value={voiceReplies}
        saving={busy}
        onChange={(next) => {
          const chosen = VOICE_REPLY_OPTIONS.find((option) => option.value === next);
          if (chosen) onChange(chosen.value);
        }}
        options={[...VOICE_REPLY_OPTIONS]}
        className="w-48"
      />
    </Row>
  );
}

export function WhatsAppFollowUpsRow({
  followUps,
  busy,
  onChange,
}: {
  followUps: boolean;
  busy: boolean;
  onChange: (followUps: boolean) => void;
}) {
  return (
    <Row
      label="Send later updates"
      help="Reminders, scheduled results and follow-ups from bots you talk to on WhatsApp arrive there too."
      className="border-t border-border"
    >
      <Switch
        aria-label="Send later updates to WhatsApp"
        checked={followUps}
        disabled={busy}
        onCheckedChange={onChange}
      />
    </Row>
  );
}
