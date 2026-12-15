import { useEffect } from 'react';
import { reportPresence } from '@/data';

const REPEAT_MS = 30_000;
let queue: Promise<unknown> = Promise.resolve();
const send = (body: { chatId: string | null; viewId: string; context: string }) => {
  queue = queue.then(() => reportPresence(body)).catch(() => {});
};
const viewId =
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : String(Math.random()).slice(2);

export function usePresence(chatId: string | null | undefined, context: string): void {
  useEffect(() => {
    if (!chatId || !context) return;
    const watching = () => document.visibilityState === 'visible' && document.hasFocus();
    const report = () => {
      send({ chatId: watching() ? chatId : null, viewId, context });
    };
    report();
    const onChange = report;
    const timer = setInterval(() => {
      if (watching()) report();
    }, REPEAT_MS);
    document.addEventListener('visibilitychange', onChange);
    window.addEventListener('focus', onChange);
    window.addEventListener('blur', onChange);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onChange);
      window.removeEventListener('focus', onChange);
      window.removeEventListener('blur', onChange);
      send({ chatId: null, viewId, context });
    };
  }, [chatId, context]);
}
