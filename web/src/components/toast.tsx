import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

const TOAST_MS = 6000;
type Toast = {
  id: number;
  expiresAt: number;
  message: string;
  action: { label: string; run: () => void } | undefined;
};
type ToastApi = { show: (message: string, action?: Toast['action']) => void };

const ToastContext = createContext<ToastApi>({ show: () => {} });
type AttachViewport = (element: HTMLDivElement | null) => void | (() => void);
const ToastViewportContext = createContext<AttachViewport>(() => {});
export const useToast = () => useContext(ToastContext);

export function ModalToastViewport() {
  const attach = useContext(ToastViewportContext);
  return <div ref={attach} className="contents" />;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [hosts, setHosts] = useState<HTMLDivElement[]>([]);
  const host = hosts.at(-1);
  const attach = useCallback((element: HTMLDivElement | null) => {
    if (!element) return;
    setHosts((list) => [...list, element]);
    return () => setHosts((list) => list.filter((other) => other !== element));
  }, []);
  const viewport = useRef<HTMLDivElement>(null);
  const next = useRef(1);
  const dismiss = useCallback(
    (id: number) => setToasts((list) => list.filter((t) => t.id !== id)),
    [],
  );
  const extend = useCallback(
    (id: number, heldMs: number) =>
      setToasts((list) =>
        list.map((t) => (t.id === id ? { ...t, expiresAt: t.expiresAt + heldMs } : t)),
      ),
    [],
  );
  const show = useCallback((message: string, action?: Toast['action']) => {
    const id = next.current++;
    const expiresAt = Date.now() + TOAST_MS;
    setToasts((list) => [
      ...list.filter((toast, index) => toast.action || index >= list.length - 2),
      { id, expiresAt, message, action },
    ]);
  }, []);
  useEffect(() => {
    const focusAction = (event: KeyboardEvent) => {
      if (event.key !== 'F6' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
        return;
      const action = Array.from(viewport.current?.querySelectorAll('button') ?? []).at(-1);
      if (!action || action.closest('[inert], [data-base-ui-inert]')) return;
      event.preventDefault();
      action.focus();
    };
    window.addEventListener('keydown', focusAction);
    return () => window.removeEventListener('keydown', focusAction);
  }, []);
  const api = useMemo(() => ({ show }), [show]);
  const notices = (
    <div
      ref={viewport}
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+5rem)] z-[60] flex flex-col items-center gap-2 px-4"
    >
      {toasts.map((toast) => (
        <ToastRow key={toast.id} toast={toast} onDone={dismiss} onHeld={extend} />
      ))}
    </div>
  );
  return (
    <ToastContext.Provider value={api}>
      <ToastViewportContext.Provider value={attach}>{children}</ToastViewportContext.Provider>
      {host ? createPortal(notices, host) : notices}
    </ToastContext.Provider>
  );
}

function ToastRow({
  toast,
  onDone,
  onHeld,
}: {
  toast: Toast;
  onDone: (id: number) => void;
  onHeld: (id: number, heldMs: number) => void;
}) {
  const [hold, setHold] = useState<{ focused: boolean; hovered: boolean; since: number | null }>({
    focused: false,
    hovered: false,
    since: null,
  });
  const updateHold = (patch: Partial<{ focused: boolean; hovered: boolean }>) =>
    setHold((prev) => {
      const focused = patch.focused ?? prev.focused;
      const hovered = patch.hovered ?? prev.hovered;
      const active = focused || hovered;
      return {
        focused,
        hovered,
        since: active ? (prev.since ?? Date.now()) : null,
      };
    });
  const heldAt = hold.since;
  useEffect(() => {
    if (heldAt !== null) return;
    const timer = setTimeout(() => onDone(toast.id), Math.max(0, toast.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [onDone, toast.id, toast.expiresAt, heldAt]);
  useLayoutEffect(() => {
    if (heldAt === null) return;
    return () => onHeld(toast.id, Date.now() - heldAt);
  }, [onHeld, toast.id, heldAt]);
  return (
    <div
      role="status"
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch') updateHold({ hovered: true });
      }}
      onPointerLeave={(event) => {
        if (event.pointerType !== 'touch') updateHold({ hovered: false });
      }}
      className="animate-rise pointer-events-auto flex h-10 items-center gap-3 rounded-full bg-foreground pl-4 pr-1.5 text-sm text-background shadow-float"
    >
      <span>{toast.message}</span>
      {toast.action ? (
        <button
          type="button"
          aria-keyshortcuts="F6"
          onFocus={() => updateHold({ focused: true })}
          onBlur={() => updateHold({ focused: false })}
          onClick={() => {
            toast.action!.run();
            onDone(toast.id);
          }}
          className="h-7 rounded-full px-3 font-medium text-background/90 transition-colors duration-[120ms] hover:bg-background/15 focus-visible:outline-2"
        >
          {toast.action.label}
        </button>
      ) : (
        <span className="w-2" />
      )}
    </div>
  );
}
