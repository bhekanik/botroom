import { viewerIsOwner } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Help } from './ui';
import { useOwnerName } from './HouseholdKey';

export function StorageNotice({
  available,
  what = 'keys',
  className,
}: {
  available: boolean;
  what?: string;
  className?: string;
}) {
  const { state } = useWorkspace();
  const owner = useOwnerName();
  if (available) return null;
  return viewerIsOwner(state) ? (
    <Help className={className}>
      Botroom can’t save {what} yet because the server has no secret to encrypt them with. Set
      BETTER_AUTH_SECRET to a random string of at least 16 characters in the server’s environment,
      then restart Botroom.
    </Help>
  ) : (
    <Help className={className}>
      {owner} needs to finish setting up Botroom before it can save {what}.
    </Help>
  );
}
