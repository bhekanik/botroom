import { app, clipboard, Menu, shell, type Session, type WebContents } from 'electron';
import { PAGE_ORIGIN } from './bridge.ts';
import { destinationOf } from './navigation.ts';
import { allowed, originOf } from './permissions.ts';

export type PolicyContext = {
  server: () => string | null;
  isMainWindow: (contents: WebContents) => boolean;
  openLink: (link: string) => void;
};

export function applyPermissions(session: Session, context: PolicyContext) {
  const origins = () => [context.server(), PAGE_ORIGIN];
  session.setPermissionRequestHandler((contents, permission, answer, details) => {
    answer(
      allowed(
        {
          permission,
          origin: originOf(details.requestingUrl),
          mainWindow: context.isMainWindow(contents),
          mainFrame: details.isMainFrame,
          media: 'mediaTypes' in details ? (details.mediaTypes ?? []) : [],
        },
        origins(),
      ),
    );
  });
  session.setPermissionCheckHandler((contents, permission, origin, details) =>
    allowed(
      {
        permission,
        origin: originOf(origin),
        mainWindow: contents !== null && context.isMainWindow(contents),
        mainFrame: details.isMainFrame,
        media: details.mediaType ? [details.mediaType] : [],
      },
      origins(),
    ),
  );
}

function showContextMenu(contents: WebContents) {
  contents.on('context-menu', (_event, params) => {
    const { editFlags, isEditable, linkURL, selectionText, dictionarySuggestions } = params;
    const menu = Menu.buildFromTemplate([
      ...dictionarySuggestions.map((word) => ({
        label: word,
        click: () => void contents.replaceMisspelling(word),
      })),
      { type: 'separator' },
      { role: 'cut', visible: isEditable, enabled: editFlags.canCut },
      { role: 'copy', visible: isEditable || !!selectionText, enabled: editFlags.canCopy },
      { role: 'paste', visible: isEditable, enabled: editFlags.canPaste },
      { role: 'selectAll', visible: isEditable, enabled: editFlags.canSelectAll },
      { label: 'Copy link', visible: !!linkURL, click: () => void clipboard.writeText(linkURL) },
    ]);
    if (isEditable || selectionText || linkURL) menu.popup();
  });
}

export function applyNavigation(context: PolicyContext) {
  const leave = (url: string) => {
    const destination = destinationOf(url, context.server());
    if (destination === 'browser') void shell.openExternal(url);
    if (destination === 'link') context.openLink(url);
    return destination;
  };
  app.on('web-contents-created', (_created, contents) => {
    showContextMenu(contents);
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('will-prevent-unload', (event) => event.preventDefault());
    const guard = (event: { url: string; isMainFrame: boolean; preventDefault: () => void }) => {
      if (event.isMainFrame && destinationOf(event.url, context.server()) !== 'here') {
        event.preventDefault();
        leave(event.url);
      }
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    contents.setWindowOpenHandler(({ url }) => {
      const blank = url === 'about:blank';
      if (!blank && leave(url) !== 'here') return { action: 'deny' };
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { show: !blank, webPreferences: { preload: '' } },
      };
    });
    contents.on('did-create-window', (child, { url }) => {
      if (url !== 'about:blank') return;
      const hand = (event: { url: string }) => {
        if (destinationOf(event.url, context.server()) === 'here') child.show();
        else setImmediate(() => child.isDestroyed() || child.destroy());
      };
      child.webContents.on('will-navigate', hand);
      child.webContents.on('will-redirect', hand);
    });
  });
}
