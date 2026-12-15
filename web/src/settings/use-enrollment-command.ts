import { useEffect, useMemo, useRef, useState } from 'react';
import { enrollComputer, settingsState } from '@/data';
import type { ComputerEnrollment } from '../../../contracts/generated/api-types.generated.ts';
import { useWorkspace } from '@/workspace-context';
import { useAction } from '@/forms';
import { type AccessLevel } from '@/trust';
import { useEnrollmentProgress } from './use-enrollment-progress';

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

export function useEnrollmentCommand({
  capabilities,
  botIds,
  access,
}: {
  capabilities: string[];
  botIds: string[];
  access: AccessLevel;
}) {
  const { state } = useWorkspace();
  const { workers } = useMemo(() => settingsState(state), [state]);
  const action = useAction();
  const [enrollment, setEnrollment] = useState<ComputerEnrollment | null>(null);
  const progress = useEnrollmentProgress(enrollment?.id);
  const now = useNow(!!enrollment);

  const create = () =>
    action.run('code', async () => {
      setEnrollment(await enrollComputer({ capabilities, botIds, ...(access ? { access } : {}) }));
    });
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      void create();
    }
  });

  const steps = progress.data?.steps ?? [];
  const arrived = progress.data?.workerId
    ? workers.find((worker) => worker.id === progress.data!.workerId)
    : undefined;
  const remaining = enrollment?.expires ? Math.max(0, enrollment.expires - now) : 0;
  const installerStarted = steps.length > 0;
  const expired = !!enrollment && remaining === 0 && !installerStarted;
  return { action, create, enrollment, steps, arrived, remaining, installerStarted, expired };
}
