import { useState } from 'react';
import { markSeen } from '@/data';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';

export function DismissReminder({ chatId, target }: { chatId: string; target: string }) {
  const { state, refresh } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const dismiss = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const context = state.attention?.context;
      if (!context) throw new Error('Missing attention context');
      const receipt = await markSeen({ context, chatId, runId: target });
      await refresh();
      setFailed(!receipt.saved);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button variant="ghost" disabled={busy} onClick={() => void dismiss()}>
        Not now
      </Button>
      {failed && <p role="alert">Couldn’t dismiss this item. Try again.</p>}
    </>
  );
}
