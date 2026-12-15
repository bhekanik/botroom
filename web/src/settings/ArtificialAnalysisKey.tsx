import { useState } from 'react';
import { removeRankingsKey, type OpenRouterSettings, type Rankings } from '@/data';
import {
  Row,
  StatusDot,
  destructiveButton,
  primaryButton,
  quietButton,
  StorageNotice,
  type Tone,
  type useAction,
} from '@/forms';
import { AaKeyForm } from './ArtificialAnalysisKeyForm';
import { updated } from './ranking-help';

type Action = ReturnType<typeof useAction>;
type Apply = (send: () => Promise<OpenRouterSettings>) => Promise<void>;
type Key = NonNullable<Rankings['key']>;

function keyStatus(rankings: Rankings, key: Key): string {
  if (!key.connected) return 'Free key. Botroom reads the model list about once a day.';
  if (!key.readable) return 'The saved key can’t be read. Remove it and add it again.';
  const day = updated(rankings.fetched ?? null);
  return `Key ending ${key.last4 ?? '····'} · ${rankings.models ?? 0} models${day ? ` · updated ${day}` : ''}`;
}

function keyTone(rankings: Rankings, key: Key): Tone {
  if (!key.connected) return 'off';
  return key.readable && !rankings.error ? 'online' : 'attention';
}

export function AaKey({
  rankings,
  aaKey: key,
  action,
  apply,
}: {
  rankings: Rankings;
  aaKey: Key;
  action: Action;
  apply: Apply;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Row
        label={
          <span className="flex items-center gap-2">
            <StatusDot tone={keyTone(rankings, key)} />
            Artificial Analysis
          </span>
        }
        help={keyStatus(rankings, key)}
      >
        {!editing && (
          <KeyActions aaKey={key} action={action} apply={apply} onEdit={() => setEditing(true)} />
        )}
      </Row>
      <StorageNotice available={key.storage} className="px-4" />
      {editing && (
        <AaKeyForm
          replacing={key.connected}
          action={action}
          apply={apply}
          onDone={() => setEditing(false)}
        />
      )}
    </>
  );
}

function KeyActions({
  aaKey: key,
  action,
  apply,
  onEdit,
}: {
  aaKey: Key;
  action: Action;
  apply: Apply;
  onEdit: () => void;
}) {
  const busy = !!action.pending;
  if (!key.connected)
    return (
      <button
        type="button"
        className={primaryButton}
        disabled={busy || !key.storage}
        onClick={onEdit}
      >
        Add key
      </button>
    );
  return (
    <>
      <button type="button" className={quietButton} disabled={busy} onClick={onEdit}>
        Replace
      </button>
      <button
        type="button"
        className={destructiveButton}
        disabled={busy}
        onClick={() => void action.run('aa-remove', () => apply(removeRankingsKey))}
      >
        Remove
      </button>
    </>
  );
}
