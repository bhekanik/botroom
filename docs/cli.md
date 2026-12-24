# Run Botroom from the terminal

A standalone or source install includes the CLI, for the account running Botroom. A Docker install does not. To install the CLI and guide on another computer, including a Mac, open **Settings → Computers → Terminal** in your server’s web app. Copy the install command and run it with Node.js 24 or later and npm. If you used the command inside an older Mac app, install the CLI this way before you update. Run `botroom guide` to read [the skill bots load](../server/skills/botroom/SKILL.md) offline.

The CLI does not pair your computer. To give bots access, choose **Use this Mac** or **Add a computer** in Computers and confirm the helper installation. You can sign in to the CLI independently.

For a source install, run these commands from the repository root with Node.js 24 or later.

```sh
npm ci
npm run cli:install
botroom use https://YOUR-HOST
botroom login --email you@example.org
botroom account read
botroom bot list
```

The installer bundles the CLI and a copy of the API contract with esbuild. npm installs the private `@botroom/cli` package offline and puts `botroom` in `~/.local/bin`. Add that directory to your PATH if needed. To choose a different prefix, run `npm run cli:install -- /path/to/prefix`. After you update the checkout, run both installation commands again. The first upgrade replaces the old executable link and keeps your coordinator and saved sessions. To run directly from the checkout, use `npm run --silent cli -- bot list`.

Replace `https://YOUR-HOST` with the coordinator origin. For a local server, use `http://localhost:4310`. Set `BOTROOM_URL` to override the saved origin for a script. The password prompt masks your input. Press Ctrl+C to cancel. Check that `account read` shows the right email before you make changes.

The CLI stores the origin and a private session file per origin in `$XDG_CONFIG_HOME/botroom`, or `~/.config/botroom` by default. The CLI respects cookie paths and expiry dates. Older session files contain only names and values. The CLI can read them, but only new cookies include their original expiry and path. Keep these files away from untrusted programs. Run `botroom logout` to end the session.

For a scoped script, set `BOTROOM_TOKEN` or point `BOTROOM_HEADER_FILE` at the [Bearer header file](api/conversation-with-curl.md). Either setting overrides the saved session. Unset both for sign-in, settings and approvals. For a server that requires a setup token, supply `BOTROOM_SETUP_TOKEN` when you run `account read` and `account register`.

## Find a command and check its inputs

```sh
botroom commands
botroom commands schedule
botroom bot
botroom bot create --name Chef --help
botroom help schedule create
botroom schedule create --schema
botroom bot create --name Chef --greet false --dry-run
```

Use `botroom bot` to list that group’s commands. Use `botroom commands bot` to search names and descriptions across groups. You can put `--help` after other options.

The CLI takes its commands from the server you selected, so a new server feature needs no CLI update. It saves the server's list for ten minutes. Without a network or a session, it uses the saved list, or the one it was installed with. `guide`, `use`, `login` and `logout` do not ask the server.

Command names follow the API. For example, `botroom group message reaction set` and `botroom group.message.reaction.set` select the same operation. Use hyphens for field names, as in `--expected-revision 2`. Give arrays and objects as JSON. For a complete request body, use the original API field names with `--json @file.json` or `--json -` for stdin. Use stdin for secrets. Keep path, query and header values in separate flags.

`--dry-run` checks parameters and JSON bodies against the saved API contract, including nested fields and required alternatives. It shows the route and field names without sending a request or opening an upload. The server still checks permissions and current state. `--schema` includes the nested input definitions. Use [the HTTP guide](http-api.md) for the meaning of individual fields and [the approval rules](action-policy.md) before you act on a request.

## Chat and recover a message

Use a bot ID from `botroom bot list`. For an interactive conversation, run `botroom chat --bot-id "$BOT"`. Type `/exit` to leave. For a single message, run one of these commands.

```sh
botroom ask "$BOT" "What needs my attention?"
botroom ask "$BOT" - < question.txt
```

`ask` waits up to five minutes. It prints the receipt and exits with a nonzero status unless the operation succeeds. If a message needs approval, inspect `botroom attention read` and `botroom approval read --approval-id "$APPROVAL"`.

To send without waiting, open the desk and use the returned chat ID. The CLI prints generated IDs to stderr before it sends the request. If the connection drops, look up the operation ID before you send again.

```sh
botroom desk open --bot-id "$BOT" --data
botroom chat submit --chat-id "$CHAT" --text "Plan dinner"
botroom operation read --operation-id "$OP"
botroom transcript read --chat-id "$CHAT" --view default
```

JSON output keeps the server envelope by default. Use `--data` to extract the data field. Use `--timeout 30` to limit a request to 30 seconds. A timeout ends the local wait. Use `run stop` to cancel a run on the server.

## Transfer files and preview schedules

```sh
botroom attachment upload --chat-id "$CHAT" --upload notes.txt
botroom resource read --resource-id "$RESOURCE" --output copy.txt
botroom schedule preview --spec '{"type":"interval","minutes":60}'
```

Use the upload receipt's `resourceId` for the download. For a message, pass the upload UUID in `--attachment-ids '["UUID"]'`. For piped uploads use `--upload - --mime text/plain --name notes.txt`. Downloads refuse to overwrite an existing file.

## Connect to live services

```sh
botroom events observe --presence nearby
botroom voice live --chat-id "$CHAT" --audio
botroom phone listen --call-id "$CALL" --audio
botroom bot-computer live --chat-id "$CHAT" --job-id "$JOB" --mode watch
```

Events use the server event stream. To resume, pass `--last-event-id` with the last ID you received. Live connections stay open until you interrupt them, the server closes them or a timeout you set expires.

For device audio, install `ffmpeg` and `ffplay`. With `--audio`, voice starts recording from the first Mac audio input or the default Linux PulseAudio input when the server signals that it is ready. Use headphones to avoid feedback. Phone listening only plays audio. Press Ctrl+C to disconnect.

Without `--audio`, voice, phone and computer sockets use one JSON frame per line. Binary frames use `{"base64":"..."}`. Pass `--raw` to pipe binary output to a decoder and send control messages to stderr. For voice input, `--pcm` accepts a live stream of 16 kHz mono PCM16 samples. With JSON input, send `{"type":"commit"}` to finish speaking or `{"type":"end"}` to hang up. For voice and meeting requests that need `--x-botroom-context`, use `attention.context` from `botroom workspace read --chat "$CHAT" --data`.

For a still image use `botroom bot-computer still --bot-id "$BOT" --output frame.jpg`. For live control, use the computer viewer protocol with `--mode control` after takeover. The CLI transports frames. You need a decoder for live video and an audio device for sound.

If a device receives a call notification, `botroom calls ring-receipt --call-id "$CALL" --json -` accepts its `ringReceipt` and the device result in `status`. Use the actual device result. This command does not answer the call.

Passkey commands exchange options and responses with an authenticator. A passkey still needs device verification. Provider sign-in can require a browser visit. Push registration needs a device subscription. The CLI does not create those credentials.

## Check command coverage after an API change

```sh
node --test --test-concurrency=2 test/cli/*.test.ts
```

The tests compare commands with the HTTP router and exercise an installed copy against a temporary coordinator. An installed copy reads new commands from the server. If a change adds a route outside the contract, update `scripts/cli/catalog.ts` and its tests.
