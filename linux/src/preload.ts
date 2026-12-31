import { contextBridge, ipcRenderer } from 'electron';
import type { LinuxApp } from '../../web/src/lib/linux-app.ts';
import type { BotroomSetup } from './bridge.ts';

function listen<T extends unknown[]>(channel: string, listener: (...values: T) => void) {
  const receive = (_event: unknown, ...values: unknown[]) => listener(...(values as T));
  ipcRenderer.on(channel, receive);
  return () => {
    ipcRenderer.off(channel, receive);
  };
}

if (location.protocol === 'botroom-page:') {
  contextBridge.exposeInMainWorld('botroomSetup', {
    state: () => ipcRenderer.invoke('setup:state'),
    onChange: (listener) => void listen('setup:changed', listener),
    connect: (address) => ipcRenderer.invoke('setup:connect', address),
    setShortcut: (keys) => ipcRenderer.invoke('setup:shortcut', keys),
    retry: () => ipcRenderer.send('setup:retry'),
    openSettings: () => ipcRenderer.send('setup:open'),
  } satisfies BotroomSetup);
} else {
  let pathListeners = 0;
  ipcRenderer.on('open-path', (_event, path: string) => {
    if (!pathListeners) location.assign(path);
  });
  let writeListeners = 0;
  let unanswered: { conversation: string | null } | null = null;
  ipcRenderer.on('write-message', (_event, conversation: string | null) => {
    if (!writeListeners) unanswered = { conversation };
  });
  contextBridge.exposeInMainWorld('botroomLinux', {
    setWaiting: (count) => ipcRenderer.send('page:waiting', count),
    showWindow: () => ipcRenderer.send('page:show'),
    onOpenPath: (listener) => {
      pathListeners += 1;
      const stop = listen('open-path', listener);
      return () => {
        pathListeners -= 1;
        stop();
      };
    },
    onWriteMessage: (listener) => {
      writeListeners += 1;
      const stop = listen('write-message', listener);
      if (unanswered) listener(unanswered.conversation);
      unanswered = null;
      return () => {
        writeListeners -= 1;
        stop();
      };
    },
  } satisfies LinuxApp);
}
