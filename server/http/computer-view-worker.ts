type WorkerScope = MessagePort & { location: Location };

export function viewerWorker(
  relay: MessagePort,
  runWorker: (socket: unknown, scope: WorkerScope) => void,
): new () => MessagePort {
  class ViewerSocket extends EventTarget {
    static OPEN = 1;
    readyState = 0;
    port: MessagePort;

    constructor() {
      super();
      const channel = new MessageChannel();
      this.port = channel.port1;
      this.port.onmessage = ({ data }) => {
        if (data.type === 'open') {
          this.readyState = 1;
          this.dispatchEvent(new Event('open'));
        } else if (data.type === 'close') {
          this.readyState = 3;
          this.port.close();
          this.dispatchEvent(new Event('close'));
        } else if (data.type === 'message') {
          this.dispatchEvent(new MessageEvent('message', { data: data.data }));
          this.port.postMessage({ type: 'received', bytes: data.bytes });
        }
      };
      relay.postMessage('connect', [channel.port2]);
    }

    send(data: string | ArrayBuffer) {
      this.port.postMessage({ type: 'send', data }, data instanceof ArrayBuffer ? [data] : []);
    }

    close() {
      this.readyState = 2;
      this.port.postMessage({ type: 'close' });
    }
  }

  return class {
    constructor() {
      const { port1: page, port2: scope } = new MessageChannel();
      runWorker(ViewerSocket, Object.assign(scope, { location }));
      scope.start();
      page.start();
      return page;
    }
  } as new () => MessagePort;
}
