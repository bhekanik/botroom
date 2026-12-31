# 34: The Linux app

> Status: steps 0 and 1 are done (D-1298). The code is in `linux/`, and `linux/README.md` says how to build and install it. Step 2 is next.

The Linux app is a small Electron shell that opens the web app from the person's own Botroom server. It adds what a browser tab cannot do: a tray icon, a global shortcut, and `botroom://` links that open the app. The web app stays the only interface to build and maintain on Linux.

The app is a client. It never runs a bot, never acts as a worker, and never holds a model key or a connector credential. This is the same rule as the Mac app (D-041, D-NAT-031).

## Why Electron, and what it costs

| Option | Result | Reason |
|---|---|---|
| Installed web app | Keep, and recommend it to people who need only a window | It has no tray icon and no global shortcut |
| Electron | Chosen | The shell is TypeScript. It uses Chromium, which the web tests already cover. |
| Tauri | Rejected | It renders with WebKitGTK on Linux. Tauri documents [blank windows and rendering faults](https://v2.tauri.app/develop/debug/linux-graphics/), most often on NVIDIA. |
| Native GTK or Qt | Rejected | It adds a third interface to maintain |

Electron has three costs:

- The download and the memory use are larger, because each copy includes Chromium.
- Electron supports only its latest three major versions, and a new major version ships every eight weeks. Someone must update the app regularly.
- Electron has [no built-in updater on Linux](https://www.electronjs.org/docs/latest/api/auto-updater).

D-NAT-001 rejected Electron and web wrappers for the iPhone and Mac. That decision stands. It does not cover Linux, where SwiftUI and AppKit do not run.

## How the app behaves

### The window opens your server

On first start, the app asks for the server address. It accepts `https` addresses, and `http` only for loopback. This matches `botroom://connect` on the Apple apps. The app then opens that address and saves it.

If the server is out of reach, the app shows the address, **Try again** and **Change server**. It also tries again every 10 seconds. After the first visit, the web app's own offline page usually appears instead. **Settings…** in the tray menu changes the server from there.

### Sign-in uses the web page first

Password sign-in works on the normal web page inside the window. The session cookie stays in the app's own profile, separate from the browser.

Passkeys use the handoff that the Apple apps use (`server/access/app-handoff.ts`). The default browser opens `/app-sign-in`, and the page returns a one-use code through `botroom://signed-in`.

That page needs one change before it works on Linux. It refuses a browser that is already signed in, because the Apple apps open a private sheet. A Linux app opens the person's normal browser, which is often signed in. The page must offer a fresh sign-in for the app and keep the browser's own session.

### Closing the window keeps Botroom in the tray

- The tray icon shows whether something waits. Its menu has **Open Botroom**, **Message a bot…**, **Settings…** and **Quit**.
- If the desktop has no tray host, closing the window quits the app. Otherwise a hidden app would have no visible control.
- A second start shows the window that is already open.

### Notifications work only while the app runs

The web page already raises a notification when something needs the person (`web/src/notifications/notifications.ts`). In the app, these notifications are on until the person turns them off. In a browser, they stay off until the person turns them on. The app keeps that page connected while the window is hidden. A click opens the right conversation.

Electron 45 has no web push service. A subscription fails with "Registration failed - push service not available" (step 0). Nothing arrives after **Quit**. The app removes web push from the page, and the settings row explains the tray instead.

### The global shortcut has a fallback

The person chooses the keys. The Mac's Ctrl+Alt+Space is not a safe default, because another app already used it on the test computer.

On Wayland, Electron asks the desktop's [GlobalShortcuts portal](https://www.electronjs.org/docs/latest/api/global-shortcut) for the shortcut, so the app needs a `.desktop` file with a matching name. The desktop decides whether the keys work. `register()` returned `true` on Hyprland, but `hyprctl binds` showed no key for it. The app must not say that a shortcut is ready because `register()` succeeded.

The app also accepts `botroom-app --message`. A person can bind that command to any key in their desktop's own settings. The app's settings always show it, and on Hyprland they show only it. The command is not `botroom`, because that name belongs to the Botroom CLI (`scripts/install-cli.ts`).

The shortcut opens the main window with the cursor in the message box. If no conversation is open, it returns to the last one. If there is no last one, it opens the search, where the person picks a bot. Step 2 adds the small panel.

### Links reuse the Apple shapes

| Link | Opens |
|---|---|
| `botroom://home` | The bot list |
| `botroom://chat/<bot>/<chat>?card=<id>` | That conversation, at that card |
| `botroom://connect?server=<address>` | A confirmation, then that server |
| `botroom://signed-in?code=…&state=…` | The end of a passkey sign-in |

A link never sends a message and never changes the server without a confirmation.

The application ID is `xyz.planetaryescape.Botroom`, the same as the Apple apps. The desktop ties shortcuts, links and the window icon to it, so it must not change.

## The server's page gets no access to the computer

The window shows a remote page, so the app follows Electron's [security checklist](https://www.electronjs.org/docs/latest/tutorial/security):

- Node.js integration is off. Context isolation and the sandbox are on.
- The page can call only a short list of named actions, such as "set the waiting count". The app checks the sender of each call.
- Electron approves every permission request by default. The app allows the microphone, notifications, full screen and clipboard writes for the server's own origin, and refuses everything else. Only the main window gets the microphone and notifications.
- The main window stays on the server's origin. Other `https`, `http` and `mailto` links open in the default browser or mail app. All other link types are refused.
- App connections open a blank window first and then load the provider's sign-in page (`web/src/app-connections/AccountsSection.tsx`). The app must send that page to the default browser.

## Steps

### Step 0: a throwaway test proves the risky parts

Run on 2026-12-30 with Electron 45.8.2 (Chromium 156), Hyprland 0.57.2, Wayland and an NVIDIA RTX 2080 Ti. The app opened the repository's test server. The test shell is not in the repository.

| Question | Result |
|---|---|
| Does a live call work? | Yes, with a simulated call engine and virtual audio devices. In a two-minute call from a hidden window, four replies played in full and two interruptions stopped the bot in about 0.5 seconds. |
| Does echo cancellation work? | Yes. The bot's voice reached the microphone at about -20 dB and the app sent less than -75 dB. With cancellation off, the bot interrupted itself 20 times in 30 seconds. |
| Do notifications arrive while the window is hidden? | Yes, after one change to the web app. The unchanged web app lost most alerts. With the change, all five test alerts arrived. |
| Does a click on a notification open its conversation? | Yes, but the hidden window stays hidden until the shell shows it. |
| Does web push work? | No. `Registration failed - push service not available`. |
| Does the tray icon work? | Yes. The icon registers with the Omarchy bar. A click and a menu item both opened the hidden window. |
| Does the global shortcut work? | In part. The app reacts when Hyprland triggers the shortcut, and the `--message` command works. A real key press is not tested, because the simulated keyboard triggered no Hyprland binding at all. |
| Does a small fixed-size window float and take focus? | Yes, without a window rule. Hyprland centred it, and its text field had focus. |
| Can the app finish the sign-in handoff? | Yes. The link reached the running app, and the window was signed in after the exchange. |
| Do links and sign-in popups leave the app safely? | Yes. Other sites went to the external list, and the page had no Node.js access. Camera and location requests were refused. |

One copy used about 280 MB of memory while hidden. The unpacked Electron files take 275 MB.

A window that stayed hidden for 30 minutes still received the server's updates. The change below was tested after that period, with new alerts to the hidden window. The two were not repeated together as one 30-minute run.

Step 1 had to handle these results:

- In Electron, `ServiceWorkerRegistration.getNotifications()` never answers, and an alert raised at the same moment fails with an `error` event. This happened five times out of five. The same calls work in Chrome. `web/src/notifications/notifications.ts` makes that call before each alert. It must make the call only when the device has a push subscription, because Electron has none.
- The page must tell the shell when a person clicks an alert, so that the shell can show the window.
- Electron adds a File, Edit, View and Window menu bar. The app must hide it.
- The first long call had one 3.7-second pause in the audio that reached the server. No audio was lost, and the pause did not return in a second two-minute call. The cause is unknown. Watch for it in calls with a real engine.
- The test did not cover a real call engine, a real microphone and speakers, suspend and resume, or GNOME and KDE.

### Step 1: Botroom lives in the tray

Built on 2026-12-30: the server address screen, password sign-in, the tray icon, notifications, links, external-link handling, and the shortcut that opens the main window. `linux/arch/PKGBUILD` makes the Arch Linux package.

Checked with the packaged app. All rows except the live server one used the repository's test server:

| Where | What passed |
|---|---|
| Hyprland, on the test computer | Connect, sign in, close to the tray, an alert from the hidden window, a click on that alert, the `--message` command, links, and **Settings…** and **Quit** in the tray menu |
| The installed package on Hyprland, with a live server, on 2026-12-31 | Start from the desktop entry, an alert from the hidden window, a click on an alert, the `--message` command with the cursor in the message box, a `botroom://chat` link, and **Quit** in the tray menu. The tray icon stayed plain, because nothing needed the person |
| A hidden Sway session, and Ubuntu with Xvfb | `linux/test/packaged/app.test.ts`, which CI also runs |
| A clean Arch Linux container | The package installs, finds its libraries and is removed again |

Known limits:

- A start shows no alert for replies that already waited, so a reply that arrived while the app was closed shows only as unread in the bot list. Approvals, questions and failed tasks still alert at a start.
- The waiting tray icon has been seen only with the test server. It counts what needs the person, so unread replies do not change it.
- A real key press for the shortcut, a real call engine, a real microphone and speakers, suspend and resume, GNOME and KDE are not tested.
- Passkeys do not work until step 2, so the app removes them from the page.
- Electron crashes when the system stops all of the app's processes at the same moment, as a logout can. An Electron app with only one empty window does the same. **Quit**, and a stop signal to the main process, end the app normally.
- Electron does not send `ready-to-show` for a window every time. The app shows its windows at once and does not wait for that event.

### Step 2: the quick panel and passkeys

Add a small web route that holds the bot picker and the message box. It uses the same send path and drafts as the main composer. Follow the behaviour in [the Mac's quick panel](../native-apps/blueprint/08-the-mac-app.md#the-quick-panel-is-one-keystroke-away-n7). Wayland does not let an app choose its position, so the desktop places the panel.

Change `/app-sign-in` as described above, then add **Sign in with a passkey**.

### Step 3: other people can install it

Add AppImage and `deb` packages, a release workflow with checksums, and a notice inside the app when a new version exists. Test on GNOME and KDE.

## Where the code is

- The shell is in `linux/`, beside `apple/` and `web/`, with its own `package.json` and npm lockfile.
- The quick panel route, the sign-in change and the push setting stay in `web/`.
- The page and the shell share one type, `web/src/lib/linux-app.ts`.
- `scripts/ci-scope.ts` treats `linux/` as an app folder, so a shell change does not run all the server tests. A change in `linux/` or `web/` runs the Linux app job.
- Unit tests cover links, permissions, navigation and the server address. One Playwright test starts the packaged app against the test server.

## Left out

- Windows. No one has asked for it.
- A bundled Botroom server.
- Access to the computer for bots. A paired worker already does that.
- A separate window for each bot.

## Unresolved questions

1. Can the app stay out of public releases until step 3? The repository has no GitHub release today.
