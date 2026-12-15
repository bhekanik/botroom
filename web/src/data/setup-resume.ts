import { useSyncExternalStore } from 'react';
import { stepOnboarding } from '@/data/settings-api';
import type { Onboarding } from '@/data/schema';

const resumed = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

export function resumeSetup(botId: string) {
  if (resumed.has(botId)) return;
  resumed.add(botId);
  version++;
  for (const listener of listeners) listener();
}
export function isSetupResumed(botId: string | null | undefined): boolean {
  return !!botId && resumed.has(botId);
}
export function useSetupResumed(botId: string | null | undefined): boolean {
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => version,
  );
  return isSetupResumed(botId);
}

export async function continueSetup(
  setup: Onboarding,
  chatId: string,
  refresh: () => Promise<void>,
): Promise<void> {
  if (setup.status === 'paused' || setup.status === 'available') {
    await stepOnboarding(chatId, {
      botId: setup.botId,
      expectedRevision: setup.revision,
      action: 'resume',
    });
    await refresh();
  }
  resumeSetup(setup.botId);
}
