import { useState } from 'react';
import { useParams } from '@tanstack/react-router';
import { ArrowUpRight, X } from 'lucide-react';
import { useInstallState } from '@/pwa';

const HIDDEN = 'botroom.openInApp.hidden';

function appLink(botId: string, chatId?: string | null): string {
  const bot = encodeURIComponent(botId);
  return chatId ? `botroom://chat/${bot}/${encodeURIComponent(chatId)}` : `botroom://chat/${bot}`;
}

function wasHidden(): boolean {
  try {
    return sessionStorage.getItem(HIDDEN) === '1';
  } catch {
    return false;
  }
}

export function OpenInApp() {
  const { botId, chatId } = useParams({ strict: false }) as { botId?: string; chatId?: string };
  const { ios, installed } = useInstallState();
  const [hidden, setHidden] = useState(wasHidden);
  if (!botId || !ios || installed || hidden) return null;
  const hide = () => {
    setHidden(true);
    try {
      sessionStorage.setItem(HIDDEN, '1');
    } catch {}
  };
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-muted/55 px-3 py-2 text-sm">
      <a
        href={appLink(botId, chatId)}
        className="flex flex-1 items-center gap-1.5 font-medium text-foreground"
      >
        Open in the Botroom app
        <ArrowUpRight className="size-4" aria-hidden />
      </a>
      <button
        type="button"
        onClick={hide}
        aria-label="Hide the Botroom app link"
        className="flex size-8 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
