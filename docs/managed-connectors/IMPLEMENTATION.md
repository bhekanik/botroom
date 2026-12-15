# App connections

Connect your Google or GitHub account in **Settings → Tools → App connections** (D-818, D-909, D-910). Composio holds the sign-ins (D-778). Google sign-in uses Botroom’s own OAuth client (D-911). Bots can read your connected accounts and make some changes directly. You approve email to other people and calendar changes that list any attendees.

## Turn it on

Set `BOTROOM_COMPOSIO_API_KEY` on the server and restart. See [deployment](../deployment.md#turn-on-app-connections). Without the key the page says app connections are not set up, and every read tool answers `not_connected`.

## Connect an account

1. Open **Settings → Tools → App connections**.
2. Choose **Connect Google**, or **Connect another Google** to add a second account.
3. Choose the Google services you want, then choose **Continue to Google**.
4. If the browser blocks the new tab, choose **Continue to sign-in**. Review the request in Google.
5. Return to Botroom. If the sign-in still shows as pending, choose **I’ve signed in**.

While a Google sign-in is pending, Botroom shows the services you requested and when you started it. After sign-in, the row shows the Google email address and the access you granted.

Botroom only requests the services you choose. It shows access that you both select in Botroom and grant in Google. To change your selection, choose **Manage access**, update the list, and confirm access in Google. If Google expires the account, choose **Reconnect** and sign in as the same user. When any connected account needs a new sign-in, Botroom raises one request on a bot's row and notifies you once. On the web it opens App connections. It clears when you sign in again or remove the account (D-1146).

For GitHub, choose **Connect GitHub** and continue to its sign-in page. Botroom shows your GitHub login after you return.

When you connect a Google address, Botroom stops using the older sign-ins for that address. It also stops using older Docs and Sheets sign-ins that have no verified address. Connect any other Google addresses you still use, and grant the permissions you want for each one. The earlier sign-ins stay listed for removal.

**Remove** stops bots from using the selected account and deletes its sign-in from Composio. If removal fails, Botroom keeps access off and you can try **Remove** again.

## Who can use an account

Any of the person's own bots, only in that person's own private conversation. Another person's bot, a shared conversation and a group chat are refused before Composio is called. There are no per-bot grants.

Bots can read your own accounts (`ownAccount: true`) without a card or grant (D-912). The [write policy](../../server/policy/connection-writes.ts) lets listed changes run directly unless the bot started the work on its own initiative or the run carries secrets. Scheduled runs can use this rule. It covers Gmail drafts, Docs, Sheets, GitHub issues, Notion pages, Todoist tasks and calendar creates or updates with no attendees in the request. Email qualifies only if every recipient address belongs to you.

Even if you are the only attendee, listing your address in a calendar change rules out direct approval. For changes that need your approval, use the bot's own conversation. An unattended run refuses an external send without opening a card.

## What bots can read

The Composio-backed read tools, slugs and input bounds live in `server/connectors/managed/catalog.ts` (`READ_TOOLS`), and `CONNECTION_READS` adds `gmail_search` and `mail_read` alongside them. `server/policy/tool-sinks.ts` and `server/policy/effects.ts` label every `CONNECTION_READS` entry automatically, verified by `npm run check:tool-governance`.

Each tool takes `account` (an address, login or label) when more than one account of that app is connected; with one it may be left out. A wrong or missing choice returns the connected names and never falls back to another account. Results are at most 30 KB inline, marked truncated when cut, and labelled untrusted private data.

## What bots can change

A watch on a connected Gmail inbox or Google Calendar is an arrival watch: see [Arrivals](../blueprint/07-work-and-autonomy.md#arrivals-something-new-in-a-signed-in-source-wakes-the-bot). It counts new items on an interval, wakes the bot, and the bot reads them itself. It gives no bot permission to send or change mail.

The registered write tools, Composio slugs and input bounds live in `server/connectors/managed/catalog.ts` (`WRITE_TOOLS`).

How one change runs:

1. The bot calls the tool. Botroom checks the bounds and picks the exact account, as for a read.
2. If the change qualifies for direct execution, the bot makes it now. For email to others or a calendar change with any attendees, an attended run raises one approval card in the conversation showing the account (**From** for an email), the fields that will leave, and who else the change reaches. A Gmail card offers **Send**, **Edit** and **Don’t send**. Other connected-app cards offer **Run once** and **Don’t run**.
3. After **Run once**, the bot calls the tool again with the same arguments. That call spends the card and sends the change once.
4. The same call again, a second approval or a replay is told the change was already used and sends nothing. A changed argument is a new card.

Each approved change is claimed in `app_writes` before it is sent. A send gets its own 120-second timeout and is never retried. If Botroom does not hear how it ended (no answer, a timeout, a server error, an unreadable reply, or the server stopping mid-send), it is marked `needs_review`: the bot is told not to retry, and the settled card says to check the app. A refusal by the app (Composio reports it unsuccessful, or a 4xx) is `failed`, and nothing was sent.

On the web Gmail card, use **Edit** to change To, Cc, Bcc, subject or body. The sending account stays fixed. The **⋯** menu lets you ask the bot to revise the email. Botroom declines the old card before sending the note to the bot. Review the new card before you send. This Gmail path supports plain text, not HTML or attachments.

The card is `kind: 'tool'` with `review.write`. `policy_card.decide` accepts `emailEdit` only on a pending Gmail send, as part of **Send**. Botroom keeps the original account and one-use approval, and the continuation sends the stored edit instead of the bot’s original text. Older clients can still approve or decline the unedited card. An old server rejects the new field rather than sending the old draft.

## App triggers (Composio webhooks)

Connected accounts can also wake a bot on push events through Composio v3.1 triggers (D-1209). Supported triggers live in `server/connectors/managed/composio-triggers.ts`:

- Gmail: `GOOGLESUPER_NEW_MESSAGE` (requires `gmail_read` on the connected Google account)
- Google Calendar: `GOOGLESUPER_GOOGLE_CALENDAR_EVENT_SYNC_TRIGGER` (requires `calendar_read`)
- GitHub: `GITHUB_PULL_REQUEST_EVENT`, `GITHUB_ISSUE_ADDED_EVENT`, `GITHUB_COMMIT_EVENT`
- Linear: `LINEAR_ISSUE_CREATED_TRIGGER`
- Slack: `SLACK_RECEIVE_MESSAGE`
- Notion: `NOTION_PAGE_CREATED`

Create, pause, resume, or delete an app trigger from a bot's **Details → Event triggers** panel. Botroom provisions and syncs the remote Composio trigger instance automatically. Incoming deliveries post to `POST /api/webhooks/composio` and verify Standard Webhooks signatures against `BOTROOM_COMPOSIO_WEBHOOK_SECRET` (see [Tailscale Funnel setup](../deployment.md#expose-webhooks-through-tailscale-funnel)).

Gmail push triggers drop `SENT`-only, `DRAFT`, `SPAM`, `TRASH`, own-sender, `Auto-Submitted`, and `X-Botroom-Loop` messages before queueing a wake (`hasGmailLoopMarker` in `server/work/webhooks/webhook-filter.ts`). Runs start with untrusted initiative guardrails by default unless the owner enables `trustedSource` on the trigger.

## Verify without connecting a real account

`test/support/app-connections-fixture.ts` stands in for Composio. No test reaches Composio.

```
node --test test/connectors/app-connections.test.ts test/http/app-connection-writes.test.ts test/connectors/mail-routing.test.ts test/application/settings-http.test.ts test/work/composio-triggers.test.ts
cd web && E2E_FIXTURES=managedgmail E2E_PORT_BASE=15400 node e2e/run.mjs managed-gmail.spec.ts --workers=1
```

The browser tests choose Calendar before sign-in, and connect two other Google accounts with Gmail access. The connector tests check that a Calendar-only request asks for no Gmail permissions and keeps an older Gmail connection off for the same address.

## Monthly limit

Botroom counts each Composio tool call before it runs. It warns in Settings from 7,500 calls and stops at 9,000, which is 90% of the free plan's 10,000 (D-782). Once a day it reads Composio's own count and keeps the larger number. At the limit a read answers `usage_cap`, and an approved change is recorded as failed without being sent.

## Known gaps

- Google blocked a Calendar-only sign-in after the service picker went live. The live link and its requested permissions passed the pre-consent check. A private Gmail test succeeded with Botroom’s Google client. Track the production consent and Calendar read checks in [Google blocks the Calendar-only sign-in](../issues/google-blocks-calendar-sign-in.md).

- Live proof is partial. On 2026-11-18 every Composio tool's arguments matched its published schema, and eight accounts had connected. No bot read or approved change had run through a live account. Ledger row 72 is that walk.
- No drafts, replies in a thread, attachments, event updates or deletes, and no Sheets append: each is a new catalog entry when needed.
