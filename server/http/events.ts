import type { InvalidationValue } from '../../contracts/index.ts';

type Subscribe = (
  cursor: string | null,
  listener: (event: InvalidationValue) => void,
) => () => void;

export function eventResponse(
  request: Request,
  subscribe: Subscribe,
  revalidate: () => Promise<boolean>,
  { pingMs = 15000, backlogBytes = 256 * 1024 } = {},
): Response {
  let closed = false,
    unsubscribe = () => {},
    timer: ReturnType<typeof setInterval> | undefined;
  let finish = () => {};
  const encoder = new TextEncoder();
  const stop = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    if (timer) clearInterval(timer);
    request.signal.removeEventListener('abort', finish);
  };
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        finish = () => {
          if (!closed) {
            stop();
            controller.close();
          }
        };
        const push = (text: string) => {
          if (closed) return;
          const bytes = encoder.encode(text);
          if (controller.desiredSize === null || bytes.length > controller.desiredSize) {
            finish();
            return;
          }
          controller.enqueue(bytes);
        };
        request.signal.addEventListener('abort', finish, { once: true });
        if (request.signal.aborted) {
          finish();
          return;
        }
        push('retry: 3000\n\n');
        const off = subscribe(request.headers.get('last-event-id'), (event) => {
          if (closed) return;
          try {
            push(
              `id: ${event.epoch}:${event.cursor}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
            );
          } catch {
            finish();
          }
        });
        if (closed) {
          off();
          return;
        }
        unsubscribe = off;
        let validating = false;
        timer = setInterval(() => {
          if (validating) {
            finish();
            return;
          }
          validating = true;
          void Promise.resolve()
            .then(revalidate)
            .then((valid) => {
              validating = false;
              if (!valid) finish();
              else push(': ping\n\n');
            }, finish);
        }, pingMs);
        timer.unref?.();
      },
      cancel() {
        stop();
      },
    },
    { highWaterMark: backlogBytes, size: (bytes) => bytes.byteLength },
  );
  return new Response(body, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'X-Accel-Buffering': 'no',
    },
  });
}
