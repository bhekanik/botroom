import { useState } from 'react';
import { addSecret, updateSecret } from '@/data';
import { fieldClass, primaryButton, quietButton, type useAction } from '@/forms';
import type { Vault } from './secrets-data';

type Props = {
  vault: Vault;
  action: ReturnType<typeof useAction>;
  apply: (change: Promise<Vault>) => Promise<void>;
};

export function StarlingAccess({ vault, action, apply }: Props) {
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<string | null>(null);
  const saved = vault.savedStarling;
  const savedBot = vault.bots.find((item) => item.id === saved?.botId);
  if (!vault.canConnectStarling) return null;
  const dedicated = vault.secrets.some((s) => s.name === 'starling_server_read');
  if (saved && savedBot && (saved.approved || (review === saved.fingerprint && vault.available))) {
    return (
      <SavedStarlingReview
        saved={saved}
        botName={savedBot.name}
        action={action}
        apply={apply}
        onDone={() => setReview(null)}
      />
    );
  }
  if (!vault.available || dedicated) return null;
  if (!open)
    return (
      <div className="flex flex-wrap gap-2">
        {saved && savedBot && (
          <button
            type="button"
            className={quietButton}
            onClick={() => setReview(saved.fingerprint)}
          >
            Use saved Starling key
          </button>
        )}
        <button type="button" className={quietButton} onClick={() => setOpen(true)}>
          {saved && savedBot ? 'Use a new Starling token' : 'Connect Starling'}
        </button>
      </div>
    );
  return (
    <NewStarlingToken vault={vault} action={action} apply={apply} onDone={() => setOpen(false)} />
  );
}

function SavedStarlingReview({
  saved,
  botName,
  action,
  apply,
  onDone,
}: Pick<Props, 'action' | 'apply'> & {
  saved: NonNullable<Vault['savedStarling']>;
  botName: string;
  onDone: () => void;
}) {
  const change = () => {
    void action.run('starling', async () => {
      await apply(
        updateSecret('starling_read_token', {
          starling: {
            action: saved.approved ? 'revoke' : 'approve',
            botId: saved.botId,
            fingerprint: saved.fingerprint,
          },
        }),
      );
      onDone();
    });
  };
  return (
    <section className="flex flex-col gap-3 rounded-xl border p-4">
      <h3 className="font-medium">
        {saved.approved ? 'Starling read access' : 'Use your saved Starling key?'}
      </h3>
      <p className="text-sm">
        {botName} {saved.approved ? 'can' : 'will be able to'} list accounts, read balances and read
        settled transactions in private chat without MacBook.
      </p>
      <p className="text-sm text-muted-foreground">
        Botroom uses <code>starling_read_token</code> only at api.starlingbank.com for these reads.
        Revoking server access keeps the key and MacBook’s access.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        {!saved.approved && (
          <button
            type="button"
            className={quietButton}
            disabled={!!action.pending}
            onClick={() => onDone()}
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          className={saved.approved ? quietButton : primaryButton}
          disabled={!!action.pending}
          onClick={change}
        >
          {saved.approved ? 'Revoke server access' : 'Allow read access'}
        </button>
      </div>
    </section>
  );
}

function NewStarlingToken({ vault, action, apply, onDone }: Props & { onDone: () => void }) {
  const [botId, setBotId] = useState('');
  const bot = vault.bots.find((item) => item.id === botId);
  return (
    <form
      className="flex flex-col gap-3 rounded-xl border p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!bot || action.pending) return;
        const form = event.currentTarget;
        const value = String(new FormData(form).get('token') ?? '');
        void action.run('starling', async () => {
          await apply(
            addSecret({
              connector: 'starling_read',
              name: 'starling_server_read',
              label: 'Starling read access',
              botIds: [bot.id],
              values: { value },
            }),
          );
          onDone();
        });
      }}
    >
      <h3 className="font-medium">Read Starling from Botroom</h3>
      <label className="grid gap-1 text-sm">
        Bot
        <select
          required
          className={fieldClass}
          value={botId}
          onChange={(event) => setBotId(event.target.value)}
        >
          <option value="">Choose a bot</option>
          {vault.bots.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        Dedicated read-only Starling token
        <input
          required
          className={fieldClass}
          type="password"
          name="token"
          autoComplete="new-password"
          maxLength={8192}
          spellCheck={false}
        />
      </label>
      <p className="text-sm text-muted-foreground">
        Use a new token separate from MacBook. Select account:read, account-list:read, balance:read
        and transaction:read. Botroom saves it as <code>starling_server_read</code> in your
        encrypted vault and sends it only to api.starlingbank.com.
      </p>
      <p className="text-sm">
        {bot?.name ?? 'The selected bot'} can list accounts, read balances and read settled
        transactions in private chat. You can revoke access here at any time.
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          className={quietButton}
          onClick={() => onDone()}
          disabled={!!action.pending}
        >
          Cancel
        </button>
        <button type="submit" className={primaryButton} disabled={!bot || !!action.pending}>
          Allow read access
        </button>
      </div>
    </form>
  );
}
