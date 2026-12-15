import { KeyRound } from 'lucide-react';
import type { Passkey } from '@/data';
import { Row, destructiveButton, quietButton } from '@/forms';
import { passkeyHelp } from './account-passkey-words';

export function PasskeyList({
  loading,
  error,
  onRetry,
  keys,
  several,
  busy,
  onRemove,
}: {
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  keys: readonly Passkey[];
  several: boolean;
  busy: boolean;
  onRemove: (key: Passkey) => void;
}) {
  if (loading) return <Row label="Loading passkeys…" />;
  if (error)
    return (
      <Row label="Couldn’t load your passkeys" help={error.message}>
        <button type="button" className={quietButton} onClick={onRetry}>
          Try again
        </button>
      </Row>
    );
  if (!keys.length)
    return (
      <Row
        label="No passkey yet"
        help="Add one to sign in with Face ID, Touch ID or your device PIN."
      />
    );
  return keys.map((key) => (
    <PasskeyRow
      key={key.id}
      passkey={key}
      several={several}
      busy={busy}
      onRemove={() => onRemove(key)}
    />
  ));
}

function PasskeyRow({
  passkey,
  several,
  busy,
  onRemove,
}: {
  passkey: Passkey;
  several: boolean;
  busy: boolean;
  onRemove: () => void;
}) {
  return (
    <Row
      label={
        <span className="flex items-center gap-2">
          <KeyRound aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
          {passkey.name || 'Passkey'}
        </span>
      }
      help={passkeyHelp(passkey, several)}
    >
      <button type="button" className={destructiveButton} disabled={busy} onClick={onRemove}>
        Remove
      </button>
    </Row>
  );
}

export function MissingPasskeyRow({
  host,
  disabled,
  onAdd,
}: {
  host: string;
  disabled: boolean;
  onAdd: () => void;
}) {
  return (
    <Row
      className="max-sm:flex-col max-sm:items-start"
      label={`No passkey for ${host}`}
      help="A passkey works only on the address it was made on. Add one here to sign in with it on this address."
    >
      <button type="button" className={quietButton} disabled={disabled} onClick={onAdd}>
        Add a passkey for {host}
      </button>
    </Row>
  );
}
