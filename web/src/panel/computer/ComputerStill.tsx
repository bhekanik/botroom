import { useEffect, useRef, useState } from 'react';
import { readBotComputerStill } from '../computer-still-api';

const MIN_GAP_MS = 1000;

type Frame = { botId: string; blob: Blob };

function useStill(botId: string, version: number | null): Frame | null {
  const [frame, setFrame] = useState<Frame | null>(null);
  const lastRead = useRef(0);
  useEffect(() => {
    if (version === null) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const read = async () => {
      if (document.hidden) return;
      lastRead.current = Date.now();
      try {
        const blob = await readBotComputerStill(botId, controller.signal);
        if (cancelled || !blob) return;
        setFrame({ botId, blob });
      } catch {}
    };
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () => void read(),
        Math.max(0, lastRead.current + MIN_GAP_MS - Date.now()),
      );
    };
    const shown = () => {
      if (!document.hidden) schedule();
    };
    document.addEventListener('visibilitychange', shown);
    schedule();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener('visibilitychange', shown);
    };
  }, [botId, version]);
  return frame && frame.botId === botId ? frame : null;
}

function useObjectUrl(frame: Frame | null): string | null {
  const [held, setHeld] = useState<{ botId: string; url: string } | null>(null);
  useEffect(() => {
    if (!frame) return;
    const url = URL.createObjectURL(frame.blob);
    setHeld({ botId: frame.botId, url });
    return () => URL.revokeObjectURL(url);
  }, [frame]);
  return frame && held?.botId === frame.botId ? held.url : null;
}

export function ComputerStill({
  botId,
  botName,
  version,
  line,
  waiting,
  working,
  needsYou = false,
}: {
  botId: string;
  botName: string;
  version: number | null;
  line: string | null;
  waiting: boolean;
  working: boolean;
  needsYou?: boolean;
}) {
  const src = useObjectUrl(useStill(botId, version));
  const words = [
    working
      ? line
        ? `${botName} is ${line}`
        : null
      : src
        ? `This is what ${botName} last saw`
        : null,
    needsYou ? 'Needs you at the keyboard' : waiting ? 'Waiting for you' : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <figure className="flex flex-col gap-2" data-computer-still>
      {version !== null && (
        <div className="overflow-hidden rounded-[10px] bg-background ring-1 ring-foreground/10">
          {src ? (
            <img
              src={src}
              alt={`What ${botName}’s computer last showed`}
              className="animate-still-settle block aspect-[4/3] w-full object-contain"
            />
          ) : (
            <div aria-hidden className="aspect-[4/3] w-full bg-muted/40" />
          )}
        </div>
      )}
      {words && (
        <figcaption role="status" className="text-sm text-muted-foreground">
          {words}
        </figcaption>
      )}
    </figure>
  );
}
