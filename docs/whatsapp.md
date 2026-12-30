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

1. The bot whose message you replied to in WhatsApp (quoted text is forwarded to the bot).
2. `Default bot for messages`, if you set one in `Settings > Tools > WhatsApp` or via `/default`.
3. The last bot that used this WhatsApp chat.
4. The first bot you own.

Botroom reacts with `👀` while it works, shows `typing…`, and marks your message `✅` when done (or `❌` if it failed). If the work takes a while, the bot first writes one line about what it will do, such as `I’ll check the live departures and tell you which train to catch.` Botroom sends that line straight away, as text, even when you sent a voice note. A quick answer arrives without it. The answer starts with the bot's name. A long answer also links to the bot's chat in Botroom, where the whole conversation is saved.

You can also send one of these commands:

| Command | What it does |
| --- | --- |
| `/help` | Shows the shortcuts |
| `/bots` | Lists your bots and marks the default |
| `/default Scout` | Makes Scout the default bot. `/default auto` goes back to the last bot you used |
| `/pending` | Shows the approvals and questions that wait for you |
| `/stop` | Stops the default bot's work. `/stop Scout` stops Scout |
| `/status` | Shows the connection, the default bot and how many requests wait |

## Answer an approval or a question

If a bot you own needs a decision while it answers you on WhatsApp, the request arrives in the same chat. Reply to it there:

- **Approval:** reply `approve` or `deny`.
- **Question:** reply with the number of an option, swipe-reply with your own answer, or reply `cancel`.

If more than one approval waits, swipe-reply to the one you mean.

Some requests must be finished in Botroom, and WhatsApp sends you a link: a password or key, a settings change, and a sign-in to ChatGPT or a connected app.

CAUTION: Anyone who can send messages from your WhatsApp number can approve a bot's action. Lock WhatsApp on your phone and unlink devices you do not use.

## Know what gets through

- Botroom accepts messages only from the number in `Your WhatsApp number`. It ignores other people and group chats.
- Bots can send only to that same number. They cannot use WhatsApp to contact anyone else.
- Bots can send you text, images (up to 16 MB as photos, larger images up to 25 MB as documents), PDFs, audio clips, and other files up to 25 MB from your chat, Library, or bot computer.
- Bots receive text, photos and documents, with their captions. A photo in PNG or JPEG can be up to 4 MB, a plain text file up to 256 KB, and any other file up to 25 MB.
- Bots receive the transcript of a voice note. This needs a speech-to-text provider in `Settings > Tools > Voice`, and that provider receives the audio.
- If you send a voice note, the bot answers with a voice note. Any links follow as text. Botroom sends text instead when the answer has code, a table, a formula or a visual card, or is longer than 2,000 characters. Voice replies need a server text-to-speech provider in `Settings > Tools > Voice`, and that provider receives the reply. If speech fails, you get the text.
- Botroom does not accept videos, stickers, contacts or locations. It replies that the type is not supported.
- If an answer used a saved secret, WhatsApp gets a short notice instead. Read the answer in Botroom.
- Botroom ignores a message that reaches it more than 15 minutes after you sent it. If the server was offline, send the message again.
- For each account, Botroom sends at most 12 replies a minute, and at most six messages a minute that a bot sends with its WhatsApp tool.

The link's credentials are encrypted in the server's database. Botroom keeps message IDs for routing (pruned automatically after 90 days), and the message text goes into the bot's normal chat.

## Fix a connection

| What you see | What to do |
| --- | --- |
| `Botroom can’t save the WhatsApp session yet` | Set `BETTER_AUTH_SECRET` on the server and restart Botroom |
| `Logged out` | Link the number again from step 1 |
| `Reconnecting…` for several minutes | Check that the server can reach the internet, then disconnect and link again |
| `WhatsApp rate limit reached` | Wait a minute |
| Encryption warning while connected | Disconnect and pair again if messages stop decrypting cleanly |

Botroom asks WhatsApp for its current web version each time it connects. If the page says WhatsApp rejected the web protocol version, set `BOTROOM_WHATSAPP_WEB_VERSION` to one that works, as three numbers such as `2.3000.1234567890`, and restart the server.

To unlink the number, select `Disconnect` in `Settings > Tools > WhatsApp`. Botroom logs the device out and deletes the credentials.
