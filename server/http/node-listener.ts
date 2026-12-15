import { getRequestListener, type HttpBindings, type Http2Bindings } from '@hono/node-server';

export type NodeRequestBindings = HttpBindings | Http2Bindings;

export function nodeRequestListener(
  handleRequest: (request: Request, bindings: NodeRequestBindings) => Response | Promise<Response>,
): ReturnType<typeof getRequestListener> {
  return getRequestListener(
    (request, bindings) => {
      const init: RequestInit & { duplex?: 'half' } = {
        method: request.method,
        headers: request.headers,
        signal: request.signal,
      };
      const body = request.body;
      if (body !== null) {
        init.body = body;
        init.duplex = 'half';
      }
      return handleRequest(new Request(request.url, init), bindings);
    },
    { overrideGlobalObjects: false },
  );
}
