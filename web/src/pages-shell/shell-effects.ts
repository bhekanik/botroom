import { useEffect, useRef, useState } from 'react';
import { frameMessage, navigation, pulse, type ShellData } from './shell-api';

export type Notice = { kind: 'link'; href: string } | { kind: 'info' | 'error'; text: string };

const POLL_MS = 10_000;

export function usePageBarVisibility() {
  const [hidden, setHidden] = useState(false);
  const toggled = useRef(false);
  useEffect(() => {
    if (!toggled.current) return;
    document.getElementById(hidden ? 'page-bar-show' : 'page-bar-hide')?.focus();
  }, [hidden]);
  const setBar = (hide: boolean) => {
    toggled.current = true;
    setHidden(hide);
  };

  return { hidden, setBar };
}

export function usePagePulse(data: ShellData) {
  const { prefix } = data;
  const shown = data.version;
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.hidden) return;
      pulse(prefix).then(
        (heard) => {
          if (heard.reload || (!data.pinned && heard.version !== null && heard.version !== shown))
            navigation.reload();
        },
        () => undefined,
      );
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [prefix, data.pinned, shown]);
}

export function usePageFrame(scriptsOff: boolean, setNotice: (notice: Notice) => void) {
  const port = useRef<MessagePort | null>(null);
  useEffect(() => {
    const element = document.getElementById('frame');
    if (!(element instanceof HTMLIFrameElement)) return;
    const connect = () => {
      port.current?.close();
      port.current = null;
      if (scriptsOff || !element.contentWindow || !element.src) return;
      const channel = new MessageChannel();
      channel.port1.onmessage = (message) => {
        const heard = frameMessage(message.data);
        if (heard?.kind === 'link') setNotice({ kind: 'link', href: heard.href });
        else if (heard?.kind === 'escape') document.getElementById('page-bar-menu')?.focus();
      };
      port.current = channel.port1;
      element.contentWindow.postMessage({ type: 'botroom-page-port' }, '*', [channel.port2]);
    };
    element.addEventListener('load', connect);
    if (!element.getAttribute('src') && element.dataset.src) element.src = element.dataset.src;
    return () => {
      element.removeEventListener('load', connect);
      port.current?.close();
      port.current = null;
    };
  }, [scriptsOff, setNotice]);
}
