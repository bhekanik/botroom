import { Row, StatusDot, UsingHouseholdKey } from '@/forms';
import { KeyRowActions } from './KeyRowActions';
import { firecrawlStatus } from './job-search-data';
import type { Vault } from './secrets-data';
import type { jobSearchTool } from './tool-status';

export function JobSearchKeyStatus({
  secret,
  tool,
  available,
  busy,
  editing,
  onEdit,
  onRemove,
}: {
  secret: Vault['secrets'][number] | undefined;
  tool: ReturnType<typeof jobSearchTool>;
  available: boolean;
  busy: boolean;
  editing: boolean;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const household = !!tool?.usingHouseholdKey;
  const { tone, help } = firecrawlStatus(secret, household);
  return (
    <>
      <Row
        label={
          <span className="flex items-center gap-2">
            <StatusDot tone={tone} />
            Firecrawl
          </span>
        }
        help={help}
      >
        {!editing && (
          <KeyRowActions
            saved={!!secret}
            busy={busy}
            addLabel="Add key"
            canAdd={available}
            onEdit={onEdit}
            onRemove={onRemove}
          />
        )}
      </Row>
      {household && !secret && !editing && (
        <UsingHouseholdKey what="Firecrawl key" disabled={busy || !available} onAddOwn={onEdit} />
      )}
    </>
  );
}
