# Botroom for Linux

This app opens your own Botroom server in its own window. It adds a tray icon, notifications while the window is closed, `botroom://` links, and a command that takes you straight to the message box. [The plan](../docs/blueprint/34-linux-app.md) explains the decisions.

The app needs a server that already runs. See [self-hosting](../docs/self-hosting.md).

## Install it on Arch Linux

You need Node.js 24 or later and the `base-devel` package group.

```sh
npm --prefix linux ci --ignore-scripts
npm --prefix linux run package:arch
sudo pacman -U linux/dist/packages/botroom-app-*.pkg.tar.zst
```

Start **Botroom** from your app launcher and enter your server address. To remove the app, run `sudo pacman -R botroom-app`. Your settings and sign-in stay in `~/.config/xyz.planetaryescape.Botroom`.

## Message a bot from any app

Add a shortcut in your desktop's settings that runs this command:

```sh
botroom-app --message
```

It opens your last conversation with the cursor in the message box. On desktops other than Hyprland, you can also choose the keys in the app: open **Settings…** from the tray icon.

## Work on the app

| Command, from `linux/` | What it does |
|---|---|
| `npm start` | Builds the app and runs it |
| `npm test` | Runs the unit tests |
| `npm run typecheck` | Checks the types |
| `npm run package` | Makes the app folder in `dist/packages/linux-unpacked` |
| `npm run test:packaged` | Tests that folder against the repository's test server |

`npm run test:packaged` opens windows on your screen. It needs the web app, so first run `npm ci --ignore-scripts`, `npm --prefix web ci --ignore-scripts` and `npm run build` in the repository root.
