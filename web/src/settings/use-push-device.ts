import { useEffect, useState } from 'react';
import { disablePush, enablePush, renewPush, sendTestPush } from '@/notifications';

type Phase = 'checking' | 'off' | 'on';

type Refusal = Extract<Awaited<ReturnType<typeof enablePush>>, { ok: false }>['reason'];

const ENABLE_PROBLEMS: Record<Refusal, string> = {
  denied:
    'Notifications are blocked for Botroom. Allow them in your browser or phone settings, then try again.',
  unavailable: 'Botroom isn’t ready to send notifications yet. Reload the page and try again.',
  failed: 'Couldn’t turn notifications on. Try again.',
};

export function usePushDevice() {
  const [phase, setPhase] = useState<Phase>('checking');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tested, setTested] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void renewPush()
      .then((on) => {
        if (live) setPhase(on ? 'on' : 'off');
      })
      .catch(() => {
        if (live) setPhase('off');
      });
    return () => {
      live = false;
    };
  }, []);

  const run = async (problem: string, work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setTested(null);
    try {
      await work();
    } catch {
      setError(problem);
    } finally {
      setBusy(false);
    }
  };
  const enable = () =>
    run(ENABLE_PROBLEMS.failed, async () => {
      const result = await enablePush();
      if (result.ok) setPhase('on');
      else setError(ENABLE_PROBLEMS[result.reason]);
    });
  const disable = () =>
    run('Couldn’t turn notifications off. Try again.', async () => {
      await disablePush();
      setPhase('off');
    });
  const test = () =>
    run('Couldn’t send a test. Try again.', async () => {
      setTested(
        (await sendTestPush())
          ? 'Sent. It should arrive in a moment.'
          : 'The notification service didn’t accept it. Turn notifications off and on again.',
      );
    });

  return { phase, busy, error, tested, enable, disable, test };
}
