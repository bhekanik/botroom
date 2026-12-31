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

When the status changes to `Connected`, select `Send test`. The message arrives on your own number from the bots' number. A short welcome with the main gestures arrives once after you link.

Each Botroom account links its own numbers.

## Choose which bot answers

Send a message that starts with the bot's name:

```text
@Scout is my train on time?
```

`Scout: is my train on time?` works too. In a voice note, say the name first: "Hey Scout, is my train on time?" If you mistype an `@BotName` prefix, Botroom suggests the closest bot instead of asking the wrong one.

Without a name, Botroom uses the first match in this list:

1. The bot whose message you replied to in WhatsApp (quoted text is forwarded to the bot).
2. `Default bot for messages`, if you set one in `Settings > Tools > WhatsApp` or via `/default`.
3. The last bot that used this WhatsApp chat. This is fixed when your message arrives, so a bot that speaks while your voice note is read does not get it.
4. The first bot you own.

The bot's name starts a message when a different bot speaks, or after six quiet hours. In a voice note, the bot says its name.

## Send anything you would send a person

| You send | What the bot gets |
| --- | --- |
| Several messages in a row | One request. Botroom waits about a second after text and two and a half seconds after a photo or voice note |
| A voice note | Its words. This needs a speech-to-text provider in `Settings > Tools > Voice`, and that provider receives the audio |
| A photo, an album or a sticker | The pictures. More than four files go to the same request in parts, and the bot answers about all of them |
| A video or video note | Six frames, the words spoken in it, and the file |
| A document | The file, up to 25 MB. Plain text can be up to 256 KB |
| A location, contact, poll, event or group invite | The details as text |
| A forwarded message | The message, marked as forwarded so that the bot does not take it as your own words |
| A swipe-reply | Your message and the one you answered, with its photo or file |
| An edit | Your corrected message. If the bot already started, it gets the new version while it works. If you change the bot’s name, the new bot gets the message, with any others you sent in the same group. The first bot stops, unless it also works on something else. A file or a voice note stays with the first bot, so send it again |
| A deleted message | Nothing, if the bot has not started. Later, Botroom stops the work that the message started. If the message joined other work, the bot is told to ignore it |

Videos and stickers need `ffmpeg` on the server. Without it, a spoken reply also arrives as an audio file instead of a voice note. The Docker image includes it. On another server, install it with the package manager.

Botroom declines WhatsApp calls from your number and sends you a text, because bots cannot take calls there.

## See what is happening

Botroom reacts with `👀` when it reads your message and shows `typing…` while the bot works. The reaction changes to `✅` when the answer is there, `❌` if it failed and `⏹️` if you stopped it.

If the work takes a while, the bot first writes one line about what it will do, such as `I’ll check the live departures and tell you which train to catch.` On longer work, that same message shows the current step. A quick answer arrives without it.

If you sent something else in the meantime, the answer quotes the message it belongs to. If the bot sent you a file, a map pin or a voice note, its words still arrive after it. A long answer also links to the bot's chat in Botroom, where the whole conversation is saved.

Later results come to WhatsApp too: work that finishes after a break, reminders, scheduled results and approvals that a bot needs later. They arrive for a bot whose last message from you came through WhatsApp. If you continue that chat in Botroom, they stay in Botroom. Turn them off with `Send later updates` in `Settings > Tools > WhatsApp` or `/updates off`. You still get answers to your messages.

## Use the commands

| Command | What it does |
| --- | --- |
| `/help` | Shows what you can do |
| `/bots` | Lists your bots and marks the default |
| `/default Scout` | Makes Scout the default bot. `/default auto` goes back to the last bot you used |
| `/voice always` | Answers with voice notes every time. `/voice auto` does it only after your voice notes, and `/voice never` always uses text |
| `/updates off` | Stops reminders and later results on WhatsApp. `/updates on` starts them again |
| `/pending` | Sends you the approvals and questions that wait for you |
| `/stop` | Stops the bots that work on your messages, and drops messages that no bot has started. `/stop Scout` stops Scout. A plain `stop` works too |
| `/status` | Shows the connection, your settings, who is working and how many requests wait |

If you mistype a command, Botroom suggests the closest one.

## Answer an approval or a question

If a bot you own needs a decision, the request arrives in the same chat. Answer it there:

- **Approval:** react with `👍` or `👎`, or reply `approve` or `deny`.
- **Question:** tap an option if the bot sent a poll, type your own answer, or send a voice note. The bot reads a typed answer and matches it to its question. If the question came from scheduled or background work, you can also reply `cancel`. To be exact, swipe-reply to the question.

When you decide, Botroom changes the request to show the result. WhatsApp allows that for about 15 minutes, so for an older request you get a message instead. If more than one approval waits, react or swipe-reply to the one you mean.

A short word such as `yes` or `ok` counts only if the request is the last message in the chat from Botroom, including its notices. `approve` and `deny` also work when the chat moved on. If you swipe-reply to another message, your words go to that bot and decide nothing. No word can decide a request that WhatsApp has not shown you.

Botroom does not accept an approval from a voice note, from a forwarded message, or from a `yes` you sent before the request arrived.

Some requests must be finished in Botroom, and WhatsApp sends you a link: a password or key, a settings change, and a sign-in to ChatGPT or a connected app.

CAUTION: Anyone who can send messages from your WhatsApp number can approve a bot's action. Lock WhatsApp on your phone and unlink devices you do not use.

## Know what gets through

- Botroom accepts messages only from the number in `Your WhatsApp number`. It ignores other people and group chats.
- Bots can send only to that same number. They cannot use WhatsApp to contact anyone else.
- Bots can send you text, images (up to 16 MB as photos, larger images up to 25 MB as documents), PDFs, audio clips, and other files up to 25 MB from your chat, Library, or bot computer.
- Bots can also send you a map pin or a contact card.
- If you send a voice note, the bot answers with a voice note. Any links follow as text. Botroom sends text instead when the answer has code, a table, a formula or a visual card, or is longer than 2,000 characters. Voice replies need a server text-to-speech provider in `Settings > Tools > Voice`, and that provider receives the reply. If speech fails, you get the text. Change this with `Voice replies` in `Settings > Tools > WhatsApp`.
- If an answer used a saved secret, WhatsApp gets a short notice instead. Read the answer in Botroom. A request for approval in that work shows no details, and you decide it in Botroom.
- If the server or WhatsApp was offline, Botroom answers your messages when it is back. The bot knows how late a message is. Botroom does not act on a message that is more than 12 hours late. It marks each one with `❌` and tells you once.
- If WhatsApp is disconnected when an answer is ready, the answer arrives when the connection returns, up to 24 hours later. A long answer continues at the part that did not arrive.
- For each account, Botroom sends at most 12 replies a minute, and at most six messages a minute that a bot sends with its WhatsApp tool.

The link's credentials are encrypted in the server's database. Botroom keeps message IDs and an encrypted copy of what you sent for up to 90 days, so that it can answer after a restart and quote the right message. The message text also goes into the bot's normal chat. Clearing that chat removes both.

## Fix a connection

| What you see | What to do |
| --- | --- |
| `Botroom can’t save the WhatsApp session yet` | Set `BETTER_AUTH_SECRET` on the server and restart Botroom |
| `Logged out` | Link the number again from step 1 |
| `Reconnecting…` for several minutes | Botroom keeps trying. Check that the server can reach the internet, then disconnect and link again |
| `WhatsApp rate limit reached` | Wait a minute |
| Encryption warning while connected | Disconnect and pair again if messages stop decrypting cleanly |

Botroom asks WhatsApp for its current web version each time it connects. If the page says WhatsApp rejected the web protocol version, set `BOTROOM_WHATSAPP_WEB_VERSION` to one that works, as three numbers such as `2.3000.1234567890`, and restart the server.

To unlink the number, select `Disconnect` in `Settings > Tools > WhatsApp`. Botroom logs the device out and deletes the credentials.
