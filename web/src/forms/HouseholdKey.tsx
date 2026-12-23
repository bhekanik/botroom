import { parseWorkspaceOwnerName } from '../../../contracts/generated/client.generated.mjs';
import { useWorkspace } from '@/workspace-context';
import { Row } from './ui';
import { Button } from '@/components/ui/button';

export function useOwnerName(): string {
  const { state } = useWorkspace();
  return parseWorkspaceOwnerName(state);
}

export function UsingHouseholdKey({
  what,
  onAddOwn,
  disabled,
}: {
  what: string;
  onAddOwn?: () => void;
  disabled?: boolean;
}) {
  const owner = useOwnerName();
  return (
    <Row
      label={`Using ${owner}’s ${what}`}
      help={`Your requests run on it and show in your usage. ${owner} sees how many calls and what they cost, never what you asked.`}
    >
      {onAddOwn && (
        <Button variant="outline" disabled={disabled} onClick={onAddOwn}>
          Add your own
        </Button>
      )}
    </Row>
  );
}
