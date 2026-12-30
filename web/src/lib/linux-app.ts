export type LinuxApp = {
  setWaiting: (count: number) => void;
  showWindow: () => void;
  onOpenPath: (listener: (path: string) => void) => () => void;
  onWriteMessage: (listener: (conversation: string | null) => void) => () => void;
};

declare global {
  interface Window {
    botroomLinux?: LinuxApp;
  }
}

export const linuxApp = (): LinuxApp | undefined =>
  typeof window === 'undefined' ? undefined : window.botroomLinux;
