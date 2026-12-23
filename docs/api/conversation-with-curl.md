# Talk to a bot with curl

You can hold a whole conversation with one of your bots from a terminal. You need `curl` (version 7.55 or newer) and `jq`. You do not need any Botroom code.

You will make a token, put it in a file only you can read, and run the commands below. At the end you revoke the token.

## 1. Make a token

1. Open Botroom in your browser and go to Settings, then General. Turn on Nerd view, then open Advanced.
2. Under Tokens, press **New token**. If Botroom asks you to sign in again, do that: it asks when your sign-in is more than five minutes old.
3. Name it `curl`. Under "What it can do", choose **Read and chat**. Choose the bot you will talk to, or all your bots. Leave "How long it lasts" at 7 days.
4. Press the button that makes the token, then press **Copy token**. Botroom shows the value once. If you lose it, revoke the token and make another.

## 2. Put the token in a file only you can read

A command line is visible to every program on your computer. A file is not, so the token never goes on a command line.

```sh
umask 077
printf 'Authorization: Bearer %s\n' 'PASTE-YOUR-TOKEN-HERE' > ~/.botroom-token
chmod 600 ~/.botroom-token
export BOTROOM_URL=https://botroom.example.com
export BOTROOM_HEADER_FILE=~/.botroom-token
```

Use your own Botroom address if it is not this one. In every command below, `-H @"$BOTROOM_HEADER_FILE"` makes curl read the header from the file.

A bot's job on your computer runs as you, so it can read this file. Keep the token on a computer where no bot runs, or give it only to the bots you trust with this much. A token can read and chat as you, and it cannot approve a card or change a setting.

## 3. Run the whole conversation at once

The script is `scripts/examples/conversation.sh` in the Botroom repository. Copy it to an empty folder and run it:

```sh
bash conversation.sh
```

It prints one line for each step and ends with "All 13 steps passed." It talks to the first bot your token reaches. To choose another, set `BOTROOM_BOT` to the bot's name or id. The rest of this page runs the same steps by hand.

## 4. Run each step by hand

Each command uses the same first words. Set them once:

```sh
api() { curl -sS -H @"$BOTROOM_HEADER_FILE" -H 'Accept: application/json' "$@"; }
```

**Check that Botroom answers.** You should see `"1"` and a list of operations that includes `desk.open`, `transcript.read` and `chat.submit`.

```sh
api "$BOTROOM_URL/api/v1/capabilities" | jq '.data.contractVersion, .data.operations'
```

**List your bots.** You should see each bot's id and name. Copy one id.

```sh
api "$BOTROOM_URL/api/v1/state" | jq '.data.bots[] | {id, name}'
```

**Open the bot's conversation.** A bot has one conversation. You should see a `chatId`. Opening it again gives the same one.

```sh
BOT=PASTE-A-BOT-ID
CHAT=$(api -X POST -H 'Content-Type: application/json' -d "{\"botId\":\"$BOT\"}" "$BOTROOM_URL/api/v1/desks" | jq -r .data.chatId)
echo "$CHAT"
```

**Send a message.** You choose the operation id, so a lost answer is safe to ask about again. You should see `"execution": "queued"` or `"running"`.

```sh
OP=$(uuidgen | tr A-Z a-z)
api -X POST -H 'Content-Type: application/json' -d "{\"operationId\":\"$OP\",\"text\":\"What is on my list today?\"}" "$BOTROOM_URL/api/v1/chats/$CHAT/messages" | jq .data
```

**Wait for the reply.** Ask the operation until `execution` is no longer `queued` or `running`. You should see `"succeeded"`.

```sh
until api "$BOTROOM_URL/api/v1/operations/$OP" | jq -e '.data.execution | IN("queued","running") | not' >/dev/null; do sleep 1; done
api "$BOTROOM_URL/api/v1/operations/$OP" | jq '.data.execution'
```

If the command that sent your message never printed anything, run the `until` line anyway. The operation id is all it needs.

**Read the reply.** You should see the bot's words.

```sh
api "$BOTROOM_URL/api/v1/chats/$CHAT/transcript?view=default" | jq -r '[.data.entries[].model[] | select(.role=="assistant") | .content[] | select(.type=="text") | .text] | last'
```

**Send a file and ask about it.** You can upload any type of file up to 25 MiB. A PNG or JPEG can be up to 4 MiB, and plain text up to 256 KiB. You should see a `resourceId` that starts with `attachment:`.

```sh
echo 'The codeword is pelican.' > notes.txt
FILE=$(uuidgen | tr A-Z a-z)
api -X POST -H 'Content-Type: text/plain' --data-binary @notes.txt "$BOTROOM_URL/api/v1/chats/$CHAT/attachments?operationId=$FILE&name=notes.txt" | jq .data.resourceId
OP=$(uuidgen | tr A-Z a-z)
api -X POST -H 'Content-Type: application/json' -d "{\"operationId\":\"$OP\",\"text\":\"What is the codeword in the file?\",\"attachmentIds\":[\"$FILE\"]}" "$BOTROOM_URL/api/v1/chats/$CHAT/messages" | jq .data.execution
```

Wait and read the reply as above. It should say "pelican".

**Download a file.** Any file in the conversation has a resource id. Fetch the one you sent and compare:

```sh
api -o back.txt "$BOTROOM_URL/api/v1/resources/attachment%3A$FILE/content" && cmp notes.txt back.txt && echo "same bytes"
```

A file a bot made has a resource id that starts with `artifact:`. Fetch it the same way, with `artifact%3A` and its id.

**Start a long run and stop it.** You should see `"status": "cancellation_requested"`.

```sh
OP=$(uuidgen | tr A-Z a-z)
RUN=$(api -X POST -H 'Content-Type: application/json' -d "{\"operationId\":\"$OP\",\"text\":\"Count from 1 to 3000, one number per line.\"}" "$BOTROOM_URL/api/v1/chats/$CHAT/messages" | jq -r .data.native.runId)
api -X POST -H 'Content-Type: application/json' -d "{\"operationId\":\"$(uuidgen | tr A-Z a-z)\"}" "$BOTROOM_URL/api/v1/runs/$RUN/stop" | jq .data.status
```

Open the app. The same conversation is there, with the same messages.

## 5. Revoke the token

In Settings, General, Advanced, under Tokens, press **Revoke** on the `curl` row. The next call with the token says "This token was revoked". Anything still running with it stops. Delete the header file too:

```sh
rm ~/.botroom-token
```

## What a token can and cannot do

- It reads and writes only the conversations of the bots you named, and a bot you did not name looks as if it does not exist.
- `Read only` opens no conversation and sends nothing. Opening a conversation, sending a message, adding a file and Stop need `Chat`. Reading a transcript, downloading a file and reading the state need `Read`.
- It cannot approve a card, change a setting, make or revoke a token, or write in a conversation that someone else also reads.
- What a token sends is your message, but it carries no authority: it cannot give a bot an address, set a goal or save a fact about you. Your bot asks you in the app.
