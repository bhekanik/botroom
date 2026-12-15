# Check the workspace API with curl

```sh
bash workspace-conformance.sh --read-only
```

Copy `scripts/examples/workspace-conformance.sh` into an empty folder. Install bash, curl and jq.
The script needs no Botroom code, client SDK or web app.
It prints each operation's HTTP result and stops when a check fails.

## Provide a token and a session

Follow [the conversation how-to](conversation-with-curl.md) to create a token and protect its header file.
Choose all your bots because the account-wide usage read requires `bots:null`.
Choose Read for metadata checks. Full mode also requires Chat.

Session-only reads need a curl cookie jar from your own signed-in session.
The token and session must belong to the same account. Keep the cookie jar private like the token.
The script accepts credential files with mode `0600` or `0400` and passes their paths to curl.

```sh
export BOTROOM_URL=https://botroom.example.com
export BOTROOM_HEADER_FILE="$HOME/.botroom-token"
export BOTROOM_SESSION_COOKIE_FILE="$HOME/.botroom-cookies"
export BOTROOM_BOT_ID=YOUR-BOT-ID
chmod 600 "$BOTROOM_HEADER_FILE" "$BOTROOM_SESSION_COOKIE_FILE"
bash workspace-conformance.sh --read-only
```

Choose an existing bot with an open conversation. The script uses the first reachable bot when `BOTROOM_BOT_ID` is absent.
Read-only mode reads metadata and the selected conversation's knowledge and procedures. It sends no model request.
The script checks published operation IDs and visits the workspace slices, including session-only providers, Trust, Secrets and token metadata.
An owner gets Doctor data. A member receives 404 because the Doctor is hidden from other accounts.
If the account has no group, the script checks a missing-group refusal. That result does not prove positive group behavior.

## Check a schedule from creation to removal

```sh
bash workspace-conformance.sh --schedule-demo
```

This mode changes the chosen bot's schedules. It sends no model request.
The session creates one future schedule, pauses it, changes its next time while paused, resumes it, and removes it.
The token must be refused at each write. The script reads back each change through the token and checks that the schedule is gone at the end.
If the script stops after a write, cleanup searches for this invocation's unique prompt. It does not repeat creation.
If cleanup fails, inspect that prompt before another run.

## Include the existing conversation journey

```sh
bash workspace-conformance.sh --full-demo
```

Copy `scripts/examples/conversation.sh` beside the workspace script first.
For another location, set `BOTROOM_CONVERSATION_SCRIPT` to its absolute path.
Full mode also sends real model requests, uploads a file, downloads it, and stops a long run.
It can incur provider charges. The conversation and its file remain available after the script ends.
The [conversation how-to](conversation-with-curl.md) explains those steps and token revocation.

The same commands work against a coordinator started with `BOTROOM_SERVE_WEB=0`.
Successful reads prove API access to each slice. They do not prove every mutation, provider outcome or UI flow.
