import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';

type ActiveBridge = {
  context: string;
  client: WebSocket;
  upstream: WebSocket;
};

export class OutboundPhoneListenRelay {
  private server = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024,
  });
  private active = new Set<ActiveBridge>();

  connect(
    req: IncomingMessage,
    socket: Duplex,
    head: Buffer,
    context: string,
    listenUrl: string,
  ): void {
    this.server.handleUpgrade(req, socket, head, (client) => {
      let upstream: WebSocket;
      try {
        upstream = new WebSocket(listenUrl);
      } catch {
        client.close(1011, 'Unable to open live listen stream.');
        return;
      }
      const bridge: ActiveBridge = { context, client, upstream };
      this.active.add(bridge);
      const teardown = (code = 1000, reason = 'Call listen stream ended.') => {
        if (!this.active.delete(bridge)) return;
        try {
          if (
            upstream.readyState === WebSocket.OPEN ||
            upstream.readyState === WebSocket.CONNECTING
          ) {
            upstream.close();
          }
        } catch {}
        try {
          if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
            client.close(code, reason);
          }
        } catch {}
      };
      upstream.on('message', (data, isBinary) => {
        if (client.readyState !== WebSocket.OPEN) return;
        try {
          client.send(data, { binary: isBinary });
        } catch {
          teardown();
        }
      });
      upstream.on('close', () => teardown(1000, 'Live audio stream ended.'));
      upstream.on('error', () => teardown(1011, 'Live audio stream failed.'));
      client.on('close', () => teardown());
      client.on('error', () => teardown());
    });
  }

  endContext(context: string): void {
    for (const bridge of [...this.active]) {
      if (bridge.context !== context) continue;
      try {
        bridge.upstream.close();
      } catch {}
      try {
        bridge.client.close(1008, 'Session ended.');
      } catch {}
      this.active.delete(bridge);
    }
  }

  close(): void {
    for (const bridge of [...this.active]) {
      try {
        bridge.upstream.close();
      } catch {}
      try {
        bridge.client.close(1001, 'Server closing.');
      } catch {}
      this.active.delete(bridge);
    }
    this.server.close();
  }
}
