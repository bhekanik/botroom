import { Row, StatusDot, UsingHouseholdKey } from '@/forms';
import type { WebSearchSettings } from '@/web-search';
import { KeyRowActions } from '../KeyRowActions';
import { onHouseholdKey, searchProviderStatus } from './search-provider-words';

export function SearchProviderRow({
  data,
  busy,
  editing,
  onEdit,
  onRemove,
}: {
  data: WebSearchSettings;
  busy: boolean;
  editing: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { tone, words } = searchProviderStatus(data);
  return (
    <>
      <Row
        label={
          <span className="flex items-center gap-2">
            <StatusDot tone={tone} />
            {data.label}
          </span>
        }
        help={
          <>
            {words}
            <br />
            {data.price}
          </>
        }
      >
        {!editing && (
          <KeyRowActions
            saved={data.connected}
            busy={busy}
            addLabel="Add key"
            canAdd={data.storage}
            onEdit={onEdit}
            onRemove={onRemove}
          />
        )}
      </Row>
      {onHouseholdKey(data) && !editing && (
        <UsingHouseholdKey
          what={`${data.label} key`}
          disabled={busy || !data.storage}
          onAddOwn={onEdit}
        />
      )}
    </>
  );
}
