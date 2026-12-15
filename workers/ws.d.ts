declare module 'ws' {
  import type { ClientRequest, IncomingMessage } from 'node:http';
  import type { LookupFunction } from 'node:net';
  import type { Duplex } from 'node:stream';

  export type RawData = Buffer | ArrayBuffer | Buffer[];
  export type ClientOptions = {
    headers?: Record<string, string>;
    maxPayload?: number;
    handshakeTimeout?: number;
    followRedirects?: boolean;
    createConnection?: () => Duplex;
    lookup?: LookupFunction;
  };
  export type UpgradeResponse = IncomingMessage & { statusCode: number };

  export class WebSocket {
    static readonly CONNECTING: number;
    static readonly OPEN: number;
    constructor(address: URL | string, options?: ClientOptions);
    readyState: number;
    readonly bufferedAmount: number;
    send(data: string, callback?: (error?: Error) => void): void;
    send(
      data: string | RawData,
      options?: { binary?: boolean },
      callback?: (error?: Error) => void,
    ): void;
    ping(): void;
    terminate(): void;
    close(code?: number, reason?: string): void;
    on(event: 'open', listener: () => void): this;
    on(event: 'ping', listener: (data: Buffer) => void): this;
    on(event: 'message', listener: (data: RawData, isBinary: boolean) => void): this;
    on(
      event: 'unexpected-response',
      listener: (request: ClientRequest, response: UpgradeResponse) => void,
    ): this;
    on(event: 'error', listener: (error: Error) => void): this;
    on(event: 'close', listener: (code: number, reason: Buffer) => void): this;
    on(event: string, listener: (data: { toString(): string }) => void): this;
    off(event: 'message', listener: (data: RawData, isBinary: boolean) => void): this;
  }
  export class WebSocketServer {
    constructor(options: {
      noServer: true;
      maxPayload?: number;
      closeTimeout?: number;
      perMessageDeflate?: boolean;
    });
    clients: Set<WebSocket>;
    handleUpgrade(
      request: IncomingMessage,
      socket: Duplex,
      head: Buffer,
      done: (socket: WebSocket) => void,
    ): void;
    close(): void;
  }
  export default WebSocket;
}
