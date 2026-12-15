# 21: Accounts and privacy

This document specifies who may get into Botroom, what each person owns, what the other person can see, and what happens to a conversation that must leave no trace. It covers the two accounts, the invitation, sign-in, ownership, requester rules, sharing a bot, per-person credentials, export and delete, and how every table is classified for a workspace reset.

The rule underneath all of it: **two people share a house, not a diary**. The house is shared, one app, one room, one roster of colleagues at the edge of each person's view. The diary is not. Each person's bots, conversations, computers, keys, secrets and memory are theirs, and nothing crosses without an explicit act by the person who owns it.

## The boundary in one paragraph

A Botroom deployment belongs to one household: one owner and at most one invited person, one workspace, one coordinator, one database, one set of paired computers (D-003, D-354). Between those two people, privacy is enforced in the app: a bot, a conversation, a paired computer, a key, a secret, a cost limit and a personal memory each belong to one account, and the other account reaches them only through sharing. Between two unrelated people the app makes no such promise, so unrelated people get their own deployment and bring their own runner, never a second account here (D-003). The word "tenant" never appears in the product or the docs, because two accounts in one database is not isolation and must never be described as if it were (D-354).

**What this boundary does not promise**, stated plainly so nobody approves on a false belief:

- An operator with the server can read the database. The vault is encrypted with a key derived from `BETTER_AUTH_SECRET` in the server environment (D-348), so server access is access to everything. The app protects one person from the other person, not one person from whoever runs the machine.
- The app's sign-in protects the workspace and nothing else: it grants no worker, cloud or vault capability (D-356).
- A bot with Full access on your computer can do anything you can do there, including read your files. The boundary is between accounts, not between a bot and its own owner ([15](15-computers-and-workers.md)).
- The cost ledger, the command audit and the egress ledger survive content deletion on purpose, because money and crossings already happened (D-359).

## The owner and the household member

The first account is the workspace owner. It is not an open first-visitor claim: it is created only through a trusted setup path on the protected host, and after that Tailscale identity alone signs nobody in (`docs/account-access.md`). The second account exists only if the owner invites it.

The owner is identified by the configured owner email (`BOTROOM_OWNER_LOGIN`). Everything downstream keys on one string, `account`:

| `account` value | Who |
|---|---|
| `owner` | the workspace owner |
| `account:<id>` | the other person |

Capabilities, computers, provider keys, cost rows, About you, background models, group membership, schedules and work items all carry that string. It is the only identity the rest of the system sees ([02](02-data-model.md)).

What each role may do:

| | Owner | Household member |
|---|---|---|
| Invite or replace the second account | yes | no |
| Bots, conversations, memory, About you | own only | own only |
| Paired computers, their access level, their approval cards | own only | own only |
| Provider keys, subscriptions, speech keys, search keys, limits, secrets | own only | own only |
| Background models for its own bots and chats | own only | own only |
| Schedules it approves and their spend | own only | own only |
| Devices for push, read receipts | own only | own only |
| Auto-review, the Trust page | yes | no |
| Rules covering every bot or a bot they do not own | yes | no |
| Exact-command "always allow" rules | yes | no |
| Skills that apply to every bot | yes | no |
| The workspace cloud budget | yes | no |
| Workspace defaults: new bots' starting model, timezone | yes | no |
| Connection settings, origin, bootstrap mode | yes | no |
| Fixed costs, the Artificial Analysis key | yes | no |
| Recover a lost account | operator on the protected server | same |

The member is not a guest. It adds its own computers, creates its own bots, holds its own keys and manages its own secrets, and the app never hides those behind the owner. What it cannot do is change anything that governs the other person's bots, because a rule that covers every bot is a rule over someone else's work (D-338).

## What each account owns

Ownership is a property of a record, not of a session. The table below is the answer to "whose is this" for every noun the product uses.

| Noun | Belongs to | Why |
|---|---|---|
| Bot | the account that created it; a bot created by a bot's `create_bot` tool belongs to the account whose request it served | the bot carries one person's conversation, memory and computer (D-120, D-355) |
| Conversation | the account whose audience it is, `account:<id>` or a group | a conversation is per (bot, audience); there is one per person per bot (D-129) |
| Paired computer | the account that added it; pre-ownership computers belong to the owner on migration | a paired computer is that person's own machine, files and sign-ins (D-281, D-282) |
| Bot computer | the bot's owner, hosted only on hosts that owner owns | one person's bot must not run on another person's disk (D-281, [16](16-bot-computers.md)) |
| Schedule | the person who approved it; it runs as them, on their money and computers | re-attributing it would spend someone else's account (D-170) |
| Run and request | the requester, stored beside the run and the schedule | "whose machine, whose key, whose money" is asked of every step (D-282) |
| Provider key, speech key, search key, limit, background model | the account, or the household owner's when the member has none and the owner shares it (D-646, D-784) | one person's work never spends another's credit outside the household sharing the owner switched on (D-004, D-356) |
| Secret | the account; its `bots` list or `'*'` says which of that account's bots may reference it | a secret is used, never read, and never crosses accounts (D-350, [20](20-credentials-and-vault.md)) |
| About you | the account, across all its bots | the person is one person everywhere, and no other account reads it (D-212) |
| Skill | the account that wrote or imported it | skills load only on their owner's runs (D-431) |
| Group | its members equally; the starter adds and removes people | a group is the one room the two people choose to share ([09](09-group-chats.md)) |

**Fail closed.** A bot, conversation, computer, schedule or capability with no ownership row belongs to the workspace owner, never to everyone (D-355). A record the app cannot place is treated as the owner's, because an ownership gap that opens to all is the failure mode this whole subsystem exists to prevent.

**Pre-ownership data.** On the one migration, root conversations go to the account behind their earliest recorded root run and everything else goes to the owner, and every bot already used by the other account is shared with that account once, so nobody loses a bot they were using (D-355). That migration runs once, is idempotent, and never re-shares.

## The requester decides every consent

Every request carries its requester, and every consent action is decided from Botroom's own record of who asked, never from what a model or a tool result claims (D-338, D-326).

- A message, a delegated sub-chat, an automatic continuation and a schedule all store the requester beside the run and the schedule (D-282).
- Inventory and placement answer with the requester's own computers only. A job pinned to another account's computer is refused exactly as if the computer did not exist, so a leaked id reveals nothing (D-282).
- A card that belongs to a computer someone else added shows no buttons and the sentence "Waiting for the account that added this computer to decide" (D-281).
- In a group, a bot acts for the person who asked it, on their computers, and the request ends "This request is from {name}. Act for them, on their computers." Each queued request keeps its own requester, and group traffic never enters a private conversation (D-180, D-181, [09](09-group-chats.md)).
- A schedule runs as the person who approved it. Eligibility is recomputed at every occurrence; if that person was unshared or left the group, the occurrence is recorded `blocked` with the reason and the schedule is paused for them. It is never re-attributed to the bot's owner or to the workspace owner (D-170).
- Only the person a schedule runs as may change it or decide a change to it; the bot's owner may also delete it, because deleting only stops work (D-172).
- A capability is granted only by the bot's owner, and `createdBy` must equal the granting account (D-338).
- A tool result saying "you are allowed" is data. A model cannot grant authority, approve its own request, issue owner sessions or widen a delegated grant (D-328, D-330).

Mixed audiences refuse rather than choose. A background job whose audience mixes accounts starts no inference and keeps a plain title, because picking one person's credential would spend their money on someone else's work (D-247).

## The invitation is the only door for a second person

There is no public registration and no email delivery service. The owner creates the invitation and hands over the link directly.

Flow, end to end:

1. **Settings → Account → Household** (owner only). One email field, "Invite someone to your household", and **Create invitation**.
2. The server mints a 32-byte random token, stored as a SHA-256 digest in a single row (`household_invite`, `id = 1`, `email`, `digest`, `expires`), and returns the link `https://<origin>/#invite=<64 hex>` with `expiresInHours: 24`.
3. The owner copies the link. The panel says "Private invitation link · valid for 24 hours · replaces any earlier one". Creating a second invitation replaces the first, so there is exactly one live invitation.
4. The invited person opens the link on the Botroom address, sees "You're invited to Botroom", and chooses a name, a password of at least 12 characters and a passkey.
5. Registration takes the email from the invitation row, never from the form, and deletes the row on success. One use, bound to the invited address.

Refusals, each with its own sentence and its own status:

| Case | Answer |
|---|---|
| No session, or not the owner | 403 "Only the workspace owner can invite someone." |
| Two accounts already exist | 409 "This workspace already has its two accounts." |
| Malformed email, longer than 254 characters, or the owner's own address | 400 "Enter the other person's email address." |
| Invitation expired, already used, or unknown | 403 "This invitation has expired or has already been used." (all three cases say the same thing, so a probe learns nothing) |
| A third registration | 403 "Account creation is invitation-only." |
| Registration without a valid invitation | 403, the address is never taken from the form |

The sign-in screen turns the invitation failure into "This invite link has expired or was already used" with "Ask whoever invited you for a new one" and a **Sign in instead** action, because a dead invite must never be a dead end.

Two details worth keeping: the inviter label stays neutral ("Invite someone to your household") rather than naming a relationship (Q116); and the second account was held back until the privacy fix shipped, which is why the invitation exists as a designed gate rather than an afterthought (D-003).

## Sign-in: a passkey per address, a password fallback

Better Auth owns passwords, sessions, cookies and revocation. It runs over its own database, `DATA_DIR/access.sqlite`, which holds `user`, `session`, `account`, `passkey`, `verification`, the rate-limit tables, plus two side tables of ours: `passkey_origin(passkeyId, origin)` and `household_invite` (D-357, [01](01-architecture.md)).

**One Better Auth instance per address.** A passkey's relying party is the exact host that created it, so the app builds one instance per configured origin over the same database. A request's own `Host` picks the instance; a host that matches none gets no session at all and 403 "Unexpected Host header." When more than one address is configured, `Origin` must equal the address asked, or the request is refused, so one address's page can never drive another's sign-in (D-357).

**Passkeys first, password as the fallback.**

- Registration and authentication both require user verification on the device, resident key required, so Face ID, Touch ID, a device PIN or a password manager all work.
- The private key stays on the authenticator. Botroom stores the public credential and the origin it was made on.
- The list in Settings → Account shows which address each passkey works on ("Works on botroom.example:443"), and offers "Add a passkey for <host>" when the current address has none.
- A passkey made before addresses were recorded shows "Made before addresses were recorded" until the next successful sign-in with it records the address it worked on. There is no start-up backfill from a guess, because a guess would hide the missing prompt (D-357).
- Passwords are 12 to 128 characters. Changing a password requires the current one and signs out other devices. Changing a password does not revoke passkeys, so removing a lost device's passkey is a separate act.
- On iOS the passkey goes through the system web sheet with a one-time code handoff, because an association file cannot be fetched from a tailnet-only host ([25](25-ios-app.md)).

**Sessions and cookies.** At most 30 days, refreshed at most once a day, cookie prefix `botroom`, `HttpOnly`, `SameSite=Strict`, `Secure` on HTTPS, host-only. Cookies are never shared across origins and that is not a feature to add (D-357). Signing out clears the page's drafts and removes the device's push subscription.

**Rate limits.** 100 requests per minute overall and 5 per minute on sign-in and on registration, stored in the database and keyed on the peer address. Behind the loopback proxy every client is the same peer, so the two people share one conservative budget; that is deliberate, because in a two-person deployment a shared password guess is the realistic attack.

**First-account setup.** Three setup modes, or off, each bound to the loopback proxy boundary so an identity header can never be forged from the network:

| Mode | Who may create the first account |
|---|---|
| `local` | any request on loopback, for a developer machine |
| `tailscale` | loopback plus `tailscale-user-login` equal to the owner email |
| `token` | loopback plus `x-botroom-setup-token` equal to a configured 32 to 256 character secret, compared in constant time and never logged, stored or put in a URL |
| `disabled` | nobody; the installation has no self-setup |

The setup token is typed into a field, held in memory, sent once as a header, and dropped. It never appears in a URL, a body, a request log or browser storage.

**Every sign-in failure says what happened and offers the step that works** (D-357). The screen shows one fixed product face, the word Botroom and one primary action, so the front door looks like the room rather than a login form.

| Failure | The sentence | The action |
|---|---|---|
| This workspace has no accounts yet, opened from another address | "This workspace isn't set up yet. Open it from the owner's setup address to create the first account." | open the owner's setup address |
| Can't reach the server | "Can't reach Botroom" / "Check your connection to the Botroom server, then try again." | Try again |
| Invitation expired or used | "This invite link has expired or was already used" / "Ask whoever invited you for a new one." | Sign in instead |
| Wrong password | the server's own message, inline beside the field | retry in place |
| A session that ended | "Your session ended. Sign in to continue." | sign in, then return to the same page with its draft (D-357) |

**Recovery.** There is no outbound password reset. A lost account is recovered by an operator on the protected server. Public registration is never enabled and the app database is never erased to regain access, because either would trade one person's lockout for everyone's exposure (D-357).

## Sharing a bot

The bot is the unit of sharing, and a conversation is never shared (D-120, D-129). A shared conversation would hand one person's history and the bot's private memory to another audience, which is exactly what the privacy default exists to stop. The earlier design that let a chat be shared on its own, and let a chat be shared without its bot, is dropped: D-129 rejects "a conversation shared as a whole", and D-355's wording that also names a shared chat is read through D-129, so the bot is the only thing one person can give another. The share surface itself, **Share** in the panel header and the dialog's copy, belongs to [04](04-bots-and-faces.md); this section settles what sharing means for privacy, ownership and work.

Sharing a bot to the other person creates **their own conversation with that bot**, `account:<shareeId>`, and nothing else:

- They get the bot's identity: name, face, standing responsibility.
- They get only the knowledge explicitly shared with them, note by note, through the owner-only review card in [10](10-memory.md) (D-209). They never get the owner's private notes, constraints or About you (D-129).
- Their messages, their runs, their schedule approvals and their spend are theirs. A run they start uses their computers, their model sign-in or key, and their limits. That is why a sharee pays for and hosts their own use of a shared bot (D-004, D-355).
- They can add the bot to a group they are in, and see its name, face and job.
- They cannot rename it, change its face, change its responsibility, change its model, edit its memory, or share it onward. Those belong to the bot's owner (D-355, D-338).
- They see no Share control, and Details reads "Shared by <owner>".

The owner keeps everything that made the bot: the conversation they had with it, everything it learnt there, its settings, its model, its computer and its grants.

**The share sheet** (`ShareDialog`, one row per person with a switch) states both halves before anything changes:

- What they get: "Naledi's own conversation with Chef", "Chef in groups Naledi is in", "Chef's name, face and job".
- Stays yours: "What Chef learnt in your conversations", "Its settings and model", "Your computers".
- The sentence under both: "When Naledi asks Chef for something, it runs on Naledi's computers and models key. Naledi's conversations with Chef are private to Naledi."

Changes apply only on **Share**, one request per person whose switch moved. A failure stops at that person and says why beside the button.

**API shape.** `POST /api/bots/share` takes `{botId, person, shared, actionId}` and returns `{subject, id, person, shared, changed}`. Only the bot's owner may call it, and only for a real other account in the workspace (403 or 400 otherwise). The call is idempotent per `actionId`: a retry returns the recorded result, and a retry with different content is refused as "This sharing request changed on retry."

**Taking a share back** stops that person's work at once (D-355):

- Their runs in that conversation are stopped and pending cards cancelled.
- The bot leaves their roster, their attention list, their search, their activity and their job lists.
- Their conversation becomes read-only with "This bot is no longer shared with you, so this conversation is read-only", and the composer shows the same.
- Their schedules there are paused with a `sharing_audit` row and a line in the conversation.
- Read-only also covers new schedules, jobs, cloud computers, dreaming and re-enabling a schedule. Pausing or declining stays open, because those only stop work.

After an unshare the sharee keeps that record of their own conversation, read-only and hidden from the roster (Q117, D-456), because it is their own conversation (D-456); clearing one is owner-only (D-805).

**Two people, so one sharee.** Sharing is with named people, and this workspace has at most one other person, so today the sheet has one row. The tables allow more, because separate deployments are still the answer for unrelated people (D-003).

## Per-person sign-ins, keys and background models

Four credential stores stay four, and none stands in for another: the account-encrypted provider key, the person's own ChatGPT subscription, the worker-local CLI sign-in, and the bot secret vault (D-240, [20](20-credentials-and-vault.md)).

- **Model sign-in.** Each person signs in to their own model provider. One account per person per provider. A request runs on its requester's own sign-in or key, or on the household owner's when the requester has none and the owner shares it (D-646); no server or environment credential stands in, and the owner never uses a member's. Signing out deletes only the caller's stored credential, behind a confirm, because the provider has no revoke and the token lives until it expires (D-356).
- **An expired sign-in** retries the requester's other routes, then asks that person to sign in again. It never falls back to someone else's credential.
- **Keys and limits.** Each account adds its own OpenRouter key, speech keys, search key and self-hosted endpoints, and each sets its own monthly limits. A member with no key of their own for a service that pays for a call uses the owner's, and their own wins once added; the owner can switch it off per service, and this is the only cross-account fallback in the product (D-646, D-784). BK, 2026-11-12: "a second household member should be able to use the credentials of the household admin or use their own for things like api keys" (D-646, which reversed 2026-11-05's "there should be no per household use of keys").
- **Background models.** Dreaming, review, request preparation and attachment reading are each person's own choice, saved per account with a revision and Undo. A row that is absent inherits the old workspace value live. Each job walks the same chain as a reply, on its owner's account, and writes the cost against that account. When an audience mixes accounts, no inference starts (D-247).
- **The owner's workspace defaults** are the starting point, not a substitute: new bots' starting model and the timezone. The member sees them disabled with the reason.
- **The one existing managed credential** is the server's E2B key, which runs cloud computers only for the owner's requests, off by default, and E2B stays dormant (D-241, D-398).

## The owner's controls are settings, not a god view

The owner's extra power is over configuration, never over the other person's room. The owner cannot see the member's bots, conversations, transcripts, computers, secrets, keys, costs or audit rows unless the member shares a bot, because every read filters by bot and conversation visibility, for the owner too (D-338, D-355). The owner's real god view is the server, and the docs say so rather than implying the app prevents it.

Owner-only changes, each with the sentence the route returns, so the UI and the API say the same thing:

| Change | Refusal |
|---|---|
| Auto-review | "Only the workspace owner can change auto-review." |
| Rules for every bot or a bot you don't own | "Only the workspace owner can change rules for every bot or for bots you don't own." |
| Command rules | "Only the workspace owner can change command rules." |
| Skills for every bot | "Only the workspace owner can change skills for every bot or for bots you don't own." |
| Which models the workspace uses, new bots' default | "Only the workspace owner can change which models are used." |
| Fixed costs | "Only the workspace owner can add fixed costs." |
| The Artificial Analysis key | "Only the workspace owner can manage the Artificial Analysis key." |
| A grant on a bot you don't own | "Only this bot's owner can grant a capability." |
| A computer you didn't add | "Only the account that added this computer can change it." |
| A card on a computer you didn't add | "Only the account that added this computer can decide its actions." |

Every one is an authenticated route with an ownership check, never a tool. No model can reach them, and an unknown owner POST answers 404 rather than becoming one (D-334).

## Reads are filtered per viewer, and a foreign id is not found

One guard runs before every route that names a conversation, a bot, a group or something inside one. Listings are cut to what the viewer may see, and the outward projections (snapshot, attention, mentions, activity, the prompt's bot roster) are filtered the same way.

The error contract is the part that matters:

| Case | Answer |
|---|---|
| A conversation this account cannot see | the store's own "Chat not found." with that route's status (400 on most routes) |
| A bot this account cannot see | the store's own "Bot not found." (400, or 404 on the routes that already answer a missing bot with 404) |
| A card, job, attachment or artifact inside someone else's conversation | "Not found." |
| A group this account is not in | "Group not found." (400) |
| A bot this account can see but does not own, where the change is the owner's | "Only this bot's owner can change it." (403, because being told it is the owner's reveals nothing new) |
| Sending into a group's backing conversation directly | "Send this in the group." (400) |
| Sending into a conversation with a bot no longer shared | "This bot is no longer shared with you, so this conversation is read-only." (400) |
| Changing a schedule that runs as someone else | "Only the person who set up this schedule can change it." (403) |

Never 403 for something the account cannot see. A 403 confirms the id exists, which is the leak the rule prevents. Every route in the guard gets a negative test where account B's answer is byte-identical to the answer for something that does not exist ([23](23-application-contract.md)).

What the guard covers, as the minimum set ([23](23-application-contract.md) owns the full catalog): the snapshot, conversation search, messages, stop, titles, lifecycle, settle, attachments, knowledge, skills, jobs and their events, artifacts, dream, approvals decide, policy decide, questions, onboarding, setting cards, cloud, preferences, bot model and face, attention read, and every bot-name lookup including former names.

Runs, schedules and session resets are stricter than reading: they run as this account, so they require that the account may still send in that conversation. Turning a schedule on or approving a proposal is a run, so it needs the same permission.

## The audit says what left, for the viewers who may see the bot

Three ledgers and two sharing records carry the privacy story, and none of them holds a body, a secret, a header or a full private payload (D-359).

| Record | What it holds | Who may read it |
|---|---|---|
| Command audit | event, worker, bot, conversation, job, command truncated at 2,000 characters, decision, reason truncated at 600, exit code, actor | accounts that can see the bot |
| Egress ledger | job, worker, bot, conversation, host (at most 253 characters), method, bytes, `allowed`/`blocked`/`asked`, capability id, reason (at most 80) | accounts that can see the bot |
| Capability usage | one row per use with host, method, bytes, decision; updates last used | accounts that can see the bot |
| `sharing_audit` | at, actor, subject, subject id, shared/unshared, person, detail; append-only by trigger | only the rows where you acted or were shared with |
| `policy_audit` | every rule, grant, preference and flag change with before and after | owner, and the affected account for its own preferences |

A recipient address is shown only to accounts that can see the bot. A capability for another account's bot is invisible rather than refused, so the capability list, the Trust page and the audit all agree with the roster the person already sees (D-338).

Activity follows the same rule: the activity log in Advanced lists only the viewer's own rows, group events appear as quiet lines in that group only, and neither account sees the other's private sharing.

**Attention is per account.** The attention list, unread markers, read receipts and push all key on the account. Receipts merge across that account's sessions and tabs, and viewing a reply never advances the other person's receipts or settles a shared pending decision. A push notification goes only to accounts whose own attention list would list the item, and carries only a bot name, a kind and ids (D-184, D-185, [24](24-attention-and-notifications.md)).

## Incognito was removed

Botroom has no incognito conversation (D-858, superseding D-150, D-358 and the incognito part of D-412). Production held no incognito chat, and the command palette was the only way in. Each bot has one conversation. What a person wants gone, they clear from the conversation or remove by deleting the bot ([Export and delete](#export-and-delete)). Memory is private to its audience by the rules above, not by a thread that deletes itself.

## Export and delete

A person can take their data out and can remove it, at three levels, each with its own contract.

| Level | Export | Delete | What survives |
|---|---|---|---|
| **About you** | `about-you.md`, grouped by category, including proposed, removed and tombstone metadata with provenance | pin, edit, narrow scope, forget, erase | the deletion contract is published: stop using immediately, delete from the active store with indexes purged within 24 hours and recaps and skills regenerated within 7 days and backups within 30 days, erase hard-deletes and redacts derivatives leaving a salted-hash tombstone with reason and time (D-216) |
| **A bot's knowledge** | portable JSON v1, owner only, validates on restore and refuses a record that differs from an existing id or a shared record | forget one note, or delete the bot | the note's sources and revisions are part of the export; a shared note needs a new review after any correction (D-209) |
| **A bot** | offered before deletion | owner only, exact bot name typed, cascade derived from the schema, conversations stopped first, knowledge removed before the bot row, every computer and home forgotten on every host, queued for an offline host | append-only cost rows are kept, and so is the bot's id, never its name, in three audits; private data is gone (D-127, D-399, D-935) |

Two things are not built, and this document will not pretend they exist:

- There is no whole-account export. The target is one file with a person's own bots, conversations, memory, knowledge, schedules, secret metadata and cost rows (Q118, D-456).
- There is no account deletion or household removal. The owner can invite but cannot remove the second person, and a person cannot leave. Until removal is built, the honest answer to "how do I leave" is "an operator removes the account on the server", and the docs say that rather than implying a button.

The target shape is decided (Q119, D-456) and follows from the existing rules: removal is owner-only, requires the member's email typed, revokes sessions and passkeys, stops their runs and pauses their schedules, and erases their account's own data after an export. It transfers nothing implicitly, because a bot carries one person's conversation and memory and a silent handover would move a private history to a new owner (D-120, D-129).

## Every table is content or configuration

The workspace reset exists because bot content must be clearable without touching the accounts, the logins, the paired computers or the policy. It is also the reason no table is ever added without a decision about which side it falls on. The table-by-table list is canonical in [02](02-data-model.md); this section states the privacy rule that constrains it.

Three outcomes, and an unknown table stops the run:

- **Keep.** Identity, login, sessions and passkeys live in `access.sqlite` and are outside the reset. In `app.sqlite`, kept tables are the ones that belong to a person or the workspace rather than a bot: workspace settings, each account's key, secret, limit, speech and background-model rows, the vault and its audit, the cost ledger, the fixed costs, the push subscriptions, the command and egress audits, the paired computers and their access levels, `sharing_audit`, `about_you` and `computer_settings`. Each kept table carries a written reason beside it, because "keep" is a decision, not a default.
- **Delete.** Everything a bot, a conversation, a group or a run owns: bots and faces, threads and journals, conversations, messages, memory, knowledge index, schedules and their occurrences, dream rows, attention rows, attachments, artifacts, work items and watches, helper reports, compactions, constraints, `capabilities`, and the ownership and sharing rows that name a deleted bot or conversation.
- **Partial.** Three tables survive in part: `preference_audit` keeps the timezone, per-account fallback, model-route, background-model and doctor rows (per-reply and per-request search limits were removed by D-913) and drops per-bot and per-conversation rows; `native_skill_scopes` and `native_skill_audit` keep workspace scope and drop bot scope; `policy_rules` keeps global rules and deletes rules scoped to a bot, revoking them through Policy so the revocation is audited.

Rules that keep the classification honest:

- **A new table merged without classifying it and running the workspace-reset test is not merged** (D-020). The reset script stops on an unknown table, so the failure is loud and happens on a copy.
- **One list says what a conversation owns.** `table-classification.ts` has the delete list, and the deletion of a discarded desk chat (`conversation/chat-rows.ts`) reads the same list, so a reset and that deletion cannot disagree about what a conversation owns.
- **Per-account rows are content only if they name a bot or conversation.** About you, the cost ledger and the audits are kept because they belong to an account, not a conversation, even though a row may carry a bot id as provenance (D-212).
- **Ownership and sharing rows go with the thing they name.** `bot_owners`, `bot_shares`, `chat_owners` and `sharing_actions` are deleted with the bots and conversations, so a later bot with a fresh id never inherits a share. `sharing_audit` stays, because who shared what is a record, not content.
- **The reset never runs while the service owns the directory.** It takes the coordinator lock like the server does, refuses rather than waits, and is dry-run by default.

## How it should feel

Sign-in is the front door of a shared house, not a login page. One face on the room colour, the word Botroom, one primary action first and the password form below it. Nothing advertises a second product. A person who is already signed in never sees it: a 401 returns them to the page they were on, with the draft they left.

**There is no account switcher and no member list.** The sidebar shows bots, not people. The member's name appears in exactly three places: a small people mark beside a shared bot's name ("Shared with Naledi"), the Sharing row in that bot's panel, and the quiet line "Shared by <owner>". No seat counter, no "1 of 2", no household dashboard. The house has two residents and that is not a thing to manage.

**The sharing moment is the one place the boundary is made visible**, so it carries the design. The Sharing row reads "Only you" until it changes. Opening it, the eye lands on the other person's name and switch, then on the two columns, then on the sentence about their computers and their key. The sheet settles rather than announces: a short rise, no colour, no badge that stays. When it closes, the row reads "Shared with Naledi" and the sidebar carries the small people mark. The feeling to aim for is handing someone a spare key, not publishing a document.

**Empty and waiting states say what is missing and offer the one next step.** With no second person: "There's no one else in this workspace yet. Sharing needs at least one other person," and **Invite someone**. After creating an invitation: the link in a monospace field, its 24-hour lifetime stated, **Copy**, and the line that a new invitation replaces the old one. A refused invitation is not a dead end: it says the link expired or was used and offers to sign in instead.

**Nothing in this subsystem is red.** The owner's extra controls sit in Settings with the reason beside them, not behind a warning banner. A route that refuses an owner-only change says which owner action it is, in the same words the UI would use. The only destructive acts (delete a bot, remove a passkey) confirm with the exact thing being destroyed named.

**The important sentences, kept consistent everywhere:**

| Moment | The sentence |
|---|---|
| First account | "Make yourself at home" / "Choose your password. This is your private workspace." |
| Invited | "You're invited to Botroom" / "Choose a password to join this workspace." |
| Returning | "Welcome back" / "Sign in to your Botroom workspace." |
| Passkey offered after signup | "Your account is ready" / "Add a passkey for quick sign-in on this device." |
| Invite created | "Private invitation link · valid for 24 hours · replaces any earlier one" |
| Invite dead | "This invite link has expired or was already used" / "Ask whoever invited you for a new one." |
| Share sheet | "Naledi's conversations with Chef are private to Naledi." |
| Unshared | "This bot is no longer shared with you, so this conversation is read-only" |
| Someone else's computer | "Waiting for the account that added this computer to decide" |

## Interfaces this document settles

- `GET /api/access` returns `{user, setupRequired, setup, setupMode, setupEmail, canInvite, recentSignIn}` and is what the sign-in screen starts from (`setupMode` is `'local' | 'tailscale' | 'token' | 'disabled'`, D-1218). It and the next two routes answer with no session, so they are the sign-in surface beside `/api/auth/*`, outside `/api/v1` (catalog status `platform`, D-749).
- `POST /api/access/invite` `{email}` returns `{url, expiresInHours: 24}`, owner only.
- `POST /api/access/invitation` `{invite}` returns `{email}` or 403 with one sentence for expired, used and unknown alike.
- `POST /api/bots/share` `{botId, person, shared, actionId}` returns `{subject, id, person, shared, changed}`; idempotent per `actionId`.
- Every other route that names a bot, conversation, group, card, job, artifact or attachment goes through the one guard, with the error contract above.

Cross-references: the session and cookie rules belong with transport in [01](01-architecture.md); the tables and their columns in [02](02-data-model.md); the panel's Sharing row and the settings shell in [05](05-workspace.md); the conversation model in [06](06-the-conversation.md); group membership in [09](09-group-chats.md); memory audiences and note sharing in [10](10-memory.md); credential stores in [13](13-models-and-providers.md) and [20](20-credentials-and-vault.md); capability grants in [18](18-trust-and-egress.md) and [19](19-approvals.md); the error envelope and the per-viewer stream in [23](23-application-contract.md).
