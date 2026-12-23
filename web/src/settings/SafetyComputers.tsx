import { useMemo } from 'react';
import type { TrustComputers } from '../../../contracts/generated/api-types.generated.ts';
import { settingsState } from '@/data';
import type { SectionId } from '@/routes';
import { useWorkspace } from '@/workspace-context';
import { BOUNDARY_COPY, accessLabel, verifiedLine, workerAccess } from '@/trust';
import { Group, LinkRow, Row } from '@/forms';
import { Button } from '@/components/ui/button';

export function SafetyComputers({
  boundaries,
  retry,
  go,
}: {
  boundaries: TrustComputers | null;
  retry?: (() => void) | undefined;
  go: (section: SectionId) => void;
}) {
  const { state } = useWorkspace();
  const { workers } = useMemo(() => settingsState(state), [state]);
  const live = workers.filter((worker) => !worker.revoked);
  if (!live.length && !retry) return null;
  return (
    <Group title="Computers">
      {retry && (
        <Row label="Couldn’t check computer access details.">
          <Button variant="outline" onClick={retry}>
            Try again
          </Button>
        </Row>
      )}
      {!live.length && <LinkRow label="Open Computers" onClick={() => go('computers')} />}
      {live.map((worker) => {
        const entry = boundaries?.computers.find((computer) => computer.id === worker.id);
        const lines = entry?.boundaries.map((boundary) => BOUNDARY_COPY[boundary]) ?? [];
        return (
          <LinkRow
            key={worker.id}
            label={worker.name || 'Unnamed computer'}
            value={accessLabel(workerAccess(worker).level)}
            help={
              lines.length
                ? `${lines.join(' ')} ${verifiedLine(entry?.verifiedAt)}`
                : 'Change its access level under Computers.'
            }
            onClick={() => go('computers')}
          />
        );
      })}
    </Group>
  );
}
