# Message your bots on WhatsApp

Link a second WhatsApp number to Botroom, then message your bots from your own number. They reply in the same WhatsApp chat.

You need two numbers: your own, and a separate one for your bots that is already registered in WhatsApp or WhatsApp Business. You cannot use your own number for both.

CAUTION: Use a number you can afford to lose. Botroom connects as a linked device, the way WhatsApp Web does. It does not use Meta's Business API. WhatsApp can log the device out or restrict the number.

## Link the number for your bots

1. In Botroom, open `Settings > Tools > WhatsApp`.
2. In `Your WhatsApp number`, enter your own number with its country code, for example `+447700900123`.
3. Choose `Scan QR code` or `Link with 8-character code`. For the code, also enter the number your bots will use.
4. Select `Connect WhatsApp`.
5. On the phone with the bots' number, open WhatsApp. Go to `Settings > Linked Devices > Link a Device`, then scan the QR code. To use the code, tap `Link with phone number instead`.

When the status changes to `Connected`, select `Send test`. The message arrives on your own number from the bots' number.

Each Botroom account links its own numbers.

## Choose which bot answers

Send a message that starts with the bot's name:

```text
@Scout is my train on time?
```

`Scout: is my train on time?` works too. Without a name, Botroom uses the first match in this list:

1. The bot whose message you replied to in WhatsApp.
2. `Default bot for messages`, if you set one in `Settings > Tools > WhatsApp`.
3. The last bot that used this WhatsApp chat.
4. The first bot you own.

You see `typing…` while the bot works. If it needs more than five seconds, it first sends a short note, such as `On it, Alex. I’ll send the answer here when it’s ready.` The name comes from your Botroom account, or from **About you** if you told Botroom what you like to be called. The answer starts with the bot's name and links to its chat in Botroom, where the whole conversation is saved.

## Know what gets through

- Botroom accepts messages only from the number in `Your WhatsApp number`. It ignores other people and group chats.
- Bots can send only to that same number. They cannot use WhatsApp to contact anyone else.
- Bots receive text, including the caption on a photo, video or document. They do not receive the file or a voice note.
- Botroom ignores a message that reaches it more than 15 minutes after you sent it. If the server was offline, send the message again.
- Botroom sends at most six messages a minute for each account.

The link's credentials are encrypted in the server's database. Botroom keeps message IDs for routing, and the message text goes into the bot's normal chat.

## Fix a connection

| What you see | What to do |
| --- | --- |
| `WhatsApp setup needs the server secret` | Set `BETTER_AUTH_SECRET` on the server and restart Botroom |
| `Logged out` | Link the number again from step 1 |
| `Reconnecting…` for several minutes | Check that the server can reach the internet, then disconnect and link again |
| `WhatsApp rate limit reached` | Wait a minute |

Botroom asks WhatsApp for its current web version each time it connects. If the page says WhatsApp rejected the web protocol version, set `BOTROOM_WHATSAPP_WEB_VERSION` to one that works, as three numbers such as `2.3000.1234567890`, and restart the server.

To unlink the number, select `Disconnect` in `Settings > Tools > WhatsApp`. Botroom logs the device out and deletes the credentials.
