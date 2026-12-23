# Message your bots on WhatsApp

Link a second WhatsApp number to Botroom, then message your bots from your own number. They reply in the same WhatsApp chat.

You need two numbers: your own, and a separate one for your bots that is already registered in WhatsApp or WhatsApp Business. You cannot use your own number for both.

CAUTION: Use a number you can afford to lose. Botroom connects as a linked device, the way WhatsApp Web does. It does not use Meta's Business API. WhatsApp can log the device out or restrict the number.

## Link the number for your bots

1. In Botroom, open `Settings > Tools > WhatsApp`.
2. In `Your WhatsApp number`, enter your own number with its country code, for example `+447700900123`.
3. Choose `Scan QR code` or `Link with 8-character code`. For the code, also enter the number your bots will use.
4. Select `Connect WhatsApp`.
5. On the phone with the bots' number, open WhatsApp. Go to `Settings > Linked Devices > Link a Device`, then scan the QR code. To use the code, tap `Link with phone number instead` and enter the 8-character code.

You can switch between QR code and 8-character code while pairing without retyping your own number.

When the status changes to `Connected`, select `Send test`. The message arrives on your own number from the bots' number.

Each Botroom account links its own numbers.

## Choose which bot answers

Send a message that starts with the bot's name:

```text
@Scout is my train on time?
```

`Scout: is my train on time?` works too. If you mistype an `@BotName` prefix, Botroom suggests the closest matching bot instead of routing to the wrong one.

Without a name, Botroom uses the first match in this list:

1. The bot whose message you swipe-replied to in WhatsApp (quoted text is forwarded to the bot).
2. `Default bot for messages`, if you set one in `Settings > Tools > WhatsApp` or via `/default <bot>`.
3. The last bot that used this WhatsApp chat.
4. The first bot you own.

Botroom reacts with `👀` when it starts working, shows `typing…` while the bot runs, and marks your message `✅` when done (or `❌` if it failed). If a turn takes more than five seconds, it sends a short note such as `On it, Alex. I’ll send the answer here when it’s ready.` Multi-step turns wait until all steps finish, format Markdown cleanly for mobile, and include a link to Botroom when a reply is long or needs review.

## Send voice notes, photos, and documents

- **Voice notes:** Botroom downloads and transcribes voice notes using your configured server speech-to-text provider in `Settings > Voice`, then sends the transcript to your bot. If no server STT provider is configured, Botroom replies with setup instructions.
- **Photos and documents:** Botroom uploads inbound images and files as chat attachments (respecting the bot's attachment policy and size limits) so the bot can inspect them even without a caption.
- **Other media:** Stickers, contacts, and unsupported media receive a clear reply instead of being silently dropped.

## Answer approvals and questions on WhatsApp

When a bot pauses for approval (policy action, computer command, or schedule confirmation) or asks a structured question, Botroom forwards the ask to WhatsApp:

- Reply `approve` or `deny` (or swipe-reply to the ask message) to decide an approval or schedule.
- Reply with an option number (`1`, `2`, ...), `cancel`, or swipe-reply with text to answer a question.
- After you approve or answer, Botroom resumes the task and sends the finished result back to WhatsApp.
- Credential requests, setting changes, and app reconnects link you directly to Botroom so secrets stay off WhatsApp.

## Quick commands

- `/bots` lists your bots and aliases.
- `/default <bot>` sets your default WhatsApp bot (`/default auto` returns to the latest bot).
- `/pending` lists open approvals and questions across your bots.
- `/stop` (or `/stop <bot>`) stops active work in that bot's chat.
- `/status` reports connection status, default bot, and pending ask count.
- `/help` shows this command summary.

## Know what gets through

- Botroom accepts messages only from the number in `Your WhatsApp number` (including messages queued while offline within 15 minutes). It ignores other people and group chats.
- Bots can send only to that same number. They cannot use WhatsApp to contact anyone else.
- Secret-tainted replies are blocked from echoing to WhatsApp; Botroom sends a safe link to view them in Botroom instead.
- Tool sends (`whatsapp_send`) allow up to 6 messages per minute per account, separate from automatic replies (up to 12 per minute) and holding notes.

The link's credentials are encrypted with AES-256-GCM in the server's database. Routing metadata is pruned automatically after 90 days.

## Fix a connection

| What you see | What to do |
| --- | --- |
| `WhatsApp setup needs the server secret` | Set `BETTER_AUTH_SECRET` on the server and restart Botroom |
| `Logged out` | Link the number again from step 1 |
| `Reconnecting…` for several minutes | Check that the server can reach the internet, then disconnect and link again |
| `WhatsApp rate limit reached` | Wait a minute |
| Encryption warning while connected | Disconnect and pair again if messages stop decrypting cleanly |

Botroom asks WhatsApp for its current web version each time it connects. If the page says WhatsApp rejected the web protocol version, set `BOTROOM_WHATSAPP_WEB_VERSION` to one that works, as three numbers such as `2.3000.1234567890`, and restart the server.

To unlink the number, select `Disconnect` in `Settings > Tools > WhatsApp`. Botroom logs the device out and deletes the credentials.
