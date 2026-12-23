import { useId, useState, type FormEvent } from 'react';
import { QrCode } from 'lucide-react';
import { Row, SelectField } from '@/forms';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';

export function WhatsAppSetupForm({
  initialOwnerPhone,
  initialBotPhone,
  storage,
  busy,
  submitting,
  onPair,
}: {
  initialOwnerPhone: string;
  initialBotPhone: string;
  storage: boolean;
  busy: boolean;
  submitting: boolean;
  onPair: (input: { ownerPhone: string; mode: 'qr' | 'code'; botPhone?: string }) => void;
}) {
  const ownerFieldId = useId();
  const botFieldId = useId();
  const [ownerPhone, setOwnerPhone] = useState(initialOwnerPhone);
  const [botPhone, setBotPhone] = useState(initialBotPhone);
  const [mode, setMode] = useState<'qr' | 'code'>('qr');

  const submit = (event: FormEvent) => {
    event.preventDefault();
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
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={ownerFieldId}>Your WhatsApp number</Label>
        <Input
          id={ownerFieldId}
          type="tel"
          value={ownerPhone}
          onChange={(event) => setOwnerPhone(event.target.value)}
          placeholder="+447700900123"
          disabled={busy || !storage}
          required
        />
        <p className="text-xs text-muted-foreground">
          Include the country code. Bots can send WhatsApp messages only to this number.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={mode === 'qr' ? 'default' : 'outline'}
          disabled={busy}
          onClick={() => setMode('qr')}
        >
          <span className="inline-flex items-center gap-1.5">
            <QrCode aria-hidden className="size-3.5" strokeWidth={1.75} />
            Scan QR code
          </span>
        </Button>
        <Button
          variant={mode === 'code' ? 'default' : 'outline'}
          disabled={busy}
          onClick={() => setMode('code')}
        >
          Link with 8-character code
        </Button>
      </div>

      {mode === 'code' && (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={botFieldId}>Bot WhatsApp number</Label>
          <Input
            id={botFieldId}
            type="tel"
            value={botPhone}
            onChange={(event) => setBotPhone(event.target.value)}
            placeholder="+447700900456"
            disabled={busy || !storage}
            required
          />
          <p className="text-xs text-muted-foreground">
            The dedicated number already registered in WhatsApp or WhatsApp Business.
          </p>
        </div>
      )}

      <div className="flex items-center gap-2">
        <Button
          type="submit"

          disabled={busy || !storage || !ownerPhone.trim()}
        >
          {submitting ? 'Starting…' : 'Connect WhatsApp'}
        </Button>
      </div>
    </form>
  );
}

export function WhatsAppRecipientRow({
  ownerPhone,
  busy,
  onSave,
}: {
  ownerPhone: string | null;
  busy: boolean;
  onSave: (phone: string) => Promise<void>;
}) {
  const inputId = useId();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(ownerPhone ?? '');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void onSave(draft.trim()).then(() => setEditing(false));
  };

  return (
    <Row
      label="Your WhatsApp number"
      help="Bots can send messages only to this number."
      className="border-t border-border"
    >
      {editing ? (
        <form onSubmit={submit} className="flex items-center gap-2">
          <Input
            id={inputId}
            type="tel"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="+447700900123"
            className="w-44"
            disabled={busy}
            required
          />
          <Button type="submit" disabled={busy}>
            Save
          </Button>
          <Button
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
  return (
    <Row
      label="Default bot for messages"
      help="Used when you message WhatsApp without replying to a bot or starting with @BotName."
      className="border-t border-border"
    >
      <SelectField
        id={selectId}
        label="Default bot for WhatsApp messages"
        value={defaultBotId ?? ''}
        disabled={busy}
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
