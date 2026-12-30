export const PAGE_ORIGIN = 'botroom-page://app';
export const MESSAGE_COMMAND = 'botroom-app --message';

export type SetupState = {
  server: string | null;
  proposed: string | null;
  shortcut: string | null;
  command: string;
  picksKeys: boolean;
};
export type Outcome = { ok: true } | { ok: false; message: string };

export type BotroomSetup = {
  state: () => Promise<SetupState>;
  onChange: (listener: () => void) => void;
  connect: (address: string) => Promise<Outcome>;
  setShortcut: (keys: string | null) => Promise<Outcome>;
  retry: () => void;
  openSettings: () => void;
};
