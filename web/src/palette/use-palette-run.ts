import { useState } from 'react';
import { errorMessage } from '@/data';
import { AskBusyError } from './ask';

export function usePaletteRun(onDone: () => void) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const runAsync = async (work: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      await work();
      onDone();
    } catch (error) {
      if (!(error instanceof AskBusyError)) setProblem(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return { busy, problem, setProblem, runAsync };
}
