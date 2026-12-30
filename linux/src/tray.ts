import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { Menu, nativeImage, Tray } from 'electron';

const WATCHER = 'org.kde.StatusNotifierWatcher';
const WATCHER_TIMEOUT_MS = 2_000;

export const trayIsVisible = () =>
  new Promise<boolean>((resolve) => {
    execFile(
      'gdbus',
      [
        'call',
        '--session',
        `--dest=${WATCHER}`,
        '--object-path=/StatusNotifierWatcher',
        '--method=org.freedesktop.DBus.Properties.Get',
        WATCHER,
        'IsStatusNotifierHostRegistered',
      ],
      { timeout: WATCHER_TIMEOUT_MS },
      (error, stdout) => resolve(!error && stdout.includes('true')),
    );
  });

export type TrayActions = {
  open: () => void;
  message: () => void;
  settings: () => void;
  quit: () => void;
};

export function createTray(assets: string, actions: TrayActions) {
  const quiet = nativeImage.createFromPath(join(assets, 'tray.png'));
  const waiting = nativeImage.createFromPath(join(assets, 'tray-waiting.png'));
  const tray = new Tray(quiet);
  tray.setToolTip('Botroom');
  tray.on('click', actions.open);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Botroom', click: actions.open },
      { label: 'Message a bot…', click: actions.message },
      { type: 'separator' },
      { label: 'Settings…', click: actions.settings },
      { label: 'Quit', click: actions.quit },
    ]),
  );
  let shown = 0;
  return {
    setWaiting(count: number) {
      if (count === shown) return;
      if (count > 0 !== shown > 0) tray.setImage(count > 0 ? waiting : quiet);
      shown = count;
      tray.setToolTip(count > 0 ? `Botroom: ${count} waiting for you` : 'Botroom');
    },
  };
}
