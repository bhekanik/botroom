import { useId, useState } from 'react';
import { addSecret, updateSecret } from '@/data';
import { SelectField, type useAction } from '@/forms';
import type { Vault } from './secrets-data';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';

type Props = {
  vault: Vault;
  action: ReturnType<typeof useAction>;
  apply: (change: Promise<Vault>) => Promise<void>;
};

function savedStarlingBotLabel(vault: Vault, fallbackName: string): string {
  const secret = vault.secrets.find((item) => item.name === 'starling_read_token');
  return secret?.botNames.length ? secret.botNames.join(', ') : fallbackName;
}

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
        botName={savedStarlingBotLabel(vault, savedBot.name)}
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
          <Button variant="outline" onClick={() => setReview(saved.fingerprint)}>
            Use saved Starling key
          </Button>
        )}
        <Button variant="outline" onClick={() => setOpen(true)}>
          {saved && savedBot ? 'Use a new Starling token' : 'Connect Starling'}
        </Button>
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
    <Card variant="outline" render={<section />}>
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
          <Button variant="outline" disabled={!!action.pending} onClick={() => onDone()}>
            Cancel
          </Button>
        )}
        <Button
          variant={saved.approved ? 'outline' : 'default'}
          disabled={!!action.pending}
          onClick={change}
        >
          {saved.approved ? 'Revoke server access' : 'Allow read access'}
        </Button>
      </div>
    </Card>
  );
}

function NewStarlingToken({ vault, action, apply, onDone }: Props & { onDone: () => void }) {
  const [botId, setBotId] = useState('');
  const botFieldId = useId();
  const bot = vault.bots.find((item) => item.id === botId);
  return (
    <Card
      variant="outline"
      render={
        <form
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
        />
      }
    >
      <h3 className="font-medium">Read Starling from Botroom</h3>
      <div className="grid gap-1.5">
        <Label htmlFor={botFieldId}>Bot</Label>
        <SelectField
          id={botFieldId}
          required
          value={botId}
          onChange={setBotId}
          placeholder="Choose a bot"
          options={vault.bots.map((item) => ({ value: item.id, label: item.name }))}
        />
      </div>
      <Label className="flex-col items-stretch gap-1.5">
        Dedicated read-only Starling token
        <Input
          required
          type="password"
          name="token"
          autoComplete="new-password"
          maxLength={8192}
          spellCheck={false}
        />
      </Label>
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
        <Button variant="outline" onClick={() => onDone()} disabled={!!action.pending}>
          Cancel
        </Button>
        <Button type="submit" disabled={!bot || !!action.pending}>
          Allow read access
        </Button>
      </div>
    </Card>
  );
}
