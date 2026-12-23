import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type FocusEvent,
  type ReactNode,
} from 'react';
import { createToaster } from '@ui-sdk/react/toast';
import { Toast, ToastAction, ToastRegion, ToastTitle } from '@/components/ui/toast';
import { cn } from '@/lib';

const TOAST_MS = 6000;
const PLAIN_TOASTS_KEPT = 2;
type ToastApi = {
  show: (message: string, action?: { label: string; run: () => void }) => void;
};

const ToastContext = createContext<ToastApi>({ show: () => {} });
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toaster] = useState(() => createToaster({ duration: TOAST_MS }));
  useEffect(() => () => toaster.dismiss(), [toaster]);
  const api = useMemo<ToastApi>(
    () => ({
      show: (message, action) => {
        const stale = toaster
          .toasts()
          .slice(PLAIN_TOASTS_KEPT)
          .filter((toast) => !toast.action);
        for (const toast of stale) toaster.dismiss(toast.id);
        toaster({
          title: message,
          ...(action ? { action: { label: action.label, onAction: action.run } } : {}),
        });
      },
    }),
    [toaster],
  );
  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastRegion toaster={toaster} maxVisible={Number.POSITIVE_INFINITY}>
        {(toast) => (
          <Toast className={cn(!toast.action && 'pr-4')} onFocus={passFocusToAction}>
            <ToastTitle />
            <ToastAction aria-keyshortcuts="F6" />
          </Toast>
        )}
      </ToastRegion>
    </ToastContext.Provider>
  );
}

function passFocusToAction(event: FocusEvent<HTMLElement>) {
  const toast = event.currentTarget;
  if (event.target !== toast || toast.contains(event.relatedTarget)) return;
  toast.querySelector<HTMLElement>('[data-slot="toast-action"]')?.focus();
}
