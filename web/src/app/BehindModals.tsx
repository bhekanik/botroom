import { useRef, type CSSProperties, type ReactNode } from 'react';
import { useWorkspaceShell } from '@/components/ui/modal-open';

export function BehindModals({
  settingsOpen,
  style,
  children,
}: {
  settingsOpen: boolean;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const shell = useRef<HTMLDivElement>(null);
  useWorkspaceShell(shell, settingsOpen);
  return (
    <div
      ref={shell}
      className="bot-scope flex h-dvh overflow-hidden bg-background text-foreground"
      style={style}
    >
      {children}
    </div>
  );
}
