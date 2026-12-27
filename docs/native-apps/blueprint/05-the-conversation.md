# 05: The conversation

> Main D-774 supersedes earlier roster-order and per-row marker rules in this document.
> Personal pins lead, then newest committed messages. Reading never changes rank.
> Use the same server facts and Pin to top/Unpin actions on iPhone and Mac.
> Use one leading status dot: blue reply, amber input, violet approval, red failure.
> Keep the actual preview when nothing waits. A waiting row says what it needs (D-1113, D-NAT-179). No per-row number pill.
> Preserve reading position, drafts and focus.
> [Shared roster specification](../../blueprint/05-workspace.md#personal-pins-lead-and-new-messages-rise).


D-NAT-143 adds More emoji to the reaction shortcuts and context menu. It opens a separate system emoji input. iPhone messages also offer native swipe Reply. Buttons remain available on both platforms.

The conversation is the reason the apps exist. On the iPhone it is a pushed screen; on the Mac it is the middle column. Either way it must read like a chat with a friend who is good at the job (D-673): what each side said, what the bot made, and the one thing that needs the person. This document covers the roster that leads to it, the transcript, sending, the live reply, Stop, steering and the composer. Cards are [07](07-needs-you-and-notifications.md); faces are [06](06-faces-and-the-room.md); the Mac's columns and keys are [08](08-the-mac-app.md); the iPhone's navigation is [09](09-the-iphone-app.md).

Code facts are read at `origin/main` `3f4ff9cb` (2026-11-13). The web files cited are unchanged since the ledger's baseline `58213062`.

Rungs: the roster lands in N1; the conversation, transcript, sending, live reply, Stop, drafts, Markdown, images and file tiles in N2; the faces' motion in N3; cards in N4; attachments, dictation and HTML pages in N6; search landings in N7. D-NAT-138 brings manual Listen into shared message actions. Full voice mode stays in N12.

Grok Bot's release history shows where a chat app on these surfaces breaks after launch: a bot that goes quiet, a transcript that jumps, a send shown as stuck, and a Stop that leaves work running. The rules below that answer those faults cite D-NAT-080, D-NAT-085, D-NAT-086, D-NAT-087 and D-NAT-088.

## The roster is a column of faces in the order BK set

The roster is iPhone Home and the Mac sidebar. It answers three questions at a glance: who is busy, who needs me, and what came back (D-090). It lists bots and groups, never conversations (D-372).

### A row is a face, a name and one line

```
iPhone row, 64 pt                                   Mac sidebar row, 52 pt
┌──────────────────────────────────────────────┐   ┌────────────────────────────┐
│ ◕◕  ButlerBot                     Working 2m │   │ ◕◕ ButlerBot     Working 2m│
│     Reading the six listings…                │   │    Reading the six listi…  │
└──────────────────────────────────────────────┘   └────────────────────────────┘
│ ◕◕  PA                                 09:12 │   │ ◕◕ PA                09:12 │
│     Three roles to review.                 ● │   │    Three roles to rev…   ● │  unread dot
│ ◕◕  DevBot                         Yesterday │   │ ◕◕ DevBot          (1)     │  primary count pill
│     Needs your approval                  (1) │   │    Needs your approval     │
```

| Part | What it shows | Source |
|---|---|---|
| Face in Recent | 44 pt on the iPhone, 32 pt on the Mac (28 pt in the compact sidebar). The pose is the bot's derived activity state (D-124). Still, at rest pose for its state, in N1; alive from N3 ([06](06-faces-and-the-room.md)) | `bot.face`, `bot.activity.state` |
| Name in Recent | `name` type, one line, truncates | `bot.name` |
| Second line | While the bot is active: its activity label, in plain words, never a tool name ("Reading the six listings…"). Otherwise: the start of the bot's last message. With neither: "Nothing yet". A roster row answers "what did this bot last say" (D-661). A failed bot names its reason in `destructive` text | `bot.activity.label`; the desk's last message |
| Right, top | While active: the state word and elapsed time, tabular ("Working 2m"), with elapsed shown only after 10 s as on the status line. Otherwise: the time of the last message ("09:12", "Yesterday", a date), in the workspace timezone | `activity.since`; last message time; workspace `timezone` |
| Right, bottom | Two separate markers, never one (G4): a small neutral unread dot for an unread reply, and a primary count pill for asks waiting in this bot's conversation | attention `chats[].unread`, `chats[].pending` ([24](../../blueprint/24-attention-and-notifications.md#api)) |

The last-message excerpt must come with the roster read. `state.read`'s `DeskSummary` has `title`, `busy` and `canSend` and no last message ([23](../../blueprint/23-application-contract.md#the-v1-surface-exposes-desks-not-chats)), while the web reads a legacy `chat.preview` (`web/src/data/conversation-title.ts:23-26`). If the rung 2d bots slice does not carry an excerpt, [11](11-server-changes.md) adds one. The app never fetches each bot's transcript to build the roster, because 20 bots would mean 20 requests on every open.

**Groups** follow the bots as rows in the same list (D-180, [25](../../blueprint/25-ios-app.md#screens)): two overlapped faces at 60% of the row's face size, then `+n`, the group's name, its newest line and the same two markers. Opening one opens the group's conversation, with the same transcript and composer as a bot's, reading and sending through the group operations of rung 2d. **New group**, the group panel, retry in a group and **What this bot saw** follow D-NAT-165. A kept group carries a pin, and a tidied group says "Tidied".

**Personal pins** share one Pinned heading with an angled pin (D-NAT-218). A quiet divider separates them from Recent when both have entries. Without pins the list needs neither heading. Each portrait opens its own conversation and has its own menu and accessibility actions. Keep the attention dot on the edge of the face. The spoken label includes the time and status. Show the full request or failure.

On Mac, the sidebar starts at 280 pt. Two 106 pt columns with a 4 pt gap also fit a 248 pt sidebar with 16 pt margins. Centre each 60 pt face above its name. Leave space around the face and put the 22 pt menu opposite the dot. Keep ordinary conversation previews in the hover help and spoken label. Rows still show their previews.

On iPhone, use 68 pt faces in two 162 pt columns with a 6 pt gap. Allow two lines for an ordinary preview. On both platforms, increase the minimum column width with the text size. Use larger rows with 48 pt faces for a single pin, an odd last pin, a narrow list or accessibility text sizes.

**Order** follows D-774 and D-1140. Personal pins come first, then bots waiting for the person, then the other bots. Each unpinned group follows the newest committed message. Rows move live (at most 180 ms). Q24's "never re-sorts live" is replaced. A row that moves keeps one animation, and the reply dot marks a reply the person has not read (D-774, D-NAT-138).

**What it should feel like.** The column of faces is the only colour on the screen, so the room is read before it is operated. A working face turns toward its work and the row's line says what it is doing. A bot that needs the person leans in, and its pill counts up with one 200 ms spring. The rest of the list stays still. Live updates patch one row; nothing reflows above the row that changed.

**Tapping a row** pushes the conversation on the iPhone (the system push, never replaced) and selects it in the sidebar on the Mac. The selected Mac row takes the system's sidebar selection, never a highlight that covers the face.

## Opening a bot opens its one conversation

There is one conversation per bot and audience, it never ends, and nothing may look as if it started over (D-128, D-372). The apps have no "New chat", no list of conversations, no chat menu and no archive (D-131, D-132). The words "chat", "thread" and "session" never appear in their copy (D-130, D-NAT-028).

Opening a bot:

1. If the snapshot's `desks[]` holds a desk for this bot, its `chatId` is the conversation. Read its window ("The transcript window" below).
2. If not, the bot has never been opened by this account. Show the empty state and **do not create anything yet**. The desk is created on the first send or the first attachment, with `desk.open {botId, operationId}` (`POST /api/v1/desks`, 201 with `chatId`). It is idempotent per bot and audience, so a double tap and a retry leave one conversation ([06](../../blueprint/06-the-conversation.md#ensuredesk-is-the-only-way-a-conversation-comes-into-being)). The web does the same: it opens the desk only when it has something to send (`ensureScope`, `web/src/chat/Composer.tsx:131-140`). Browsing a bot must not create state.

### The empty conversation invites one first message

```
iPhone, dark: the empty conversation
┌───────────────────────────────┐
│ (‹) (◕◕ Job Finder)       (▭) │
│                               │
│                               │
│             ◕◕                │  96 pt face, awake, looking toward the person
│                               │
│   What should Job Finder do?  │  display type
│                               │
│ (Find roles in Berlin) (Check │  three starter chips, outlined
│  my applications) (Update CV) │
│                               │
│ (+) ╭ Message Job Finder [mic]╮│
└───────────────────────────────┘
```

The heading is the web's: "What should {bot} do?" (`web/src/chat/EmptyChat.tsx:23`). The three chips come from the bot's responsibility and open work, computed the way `web/src/chat/starters.ts` does (ported, not copied, [13](13-reuse-map.md)). A chip **fills the composer** and never sends, as on the web (`EmptyChat.tsx:14`). Grok Bot's "Create a routine" inserted a question as if the person had asked it, which the study marked as a pattern to avoid (G4). On the Mac the composer is focused when the conversation opens. On the iPhone it is not, because the keyboard would cover the face the person came to see.

## The transcript window holds one contiguous run of the conversation

A conversation can hold thousands of entries. The app holds one contiguous run of them, the window, and grows it in both directions. The rules are the web's (`web/src/transcript/transcript-window.ts`), ported to `ConversationStore` (D-NAT-007).

**The first frame.** The snapshot carries the selected desk's tail, at most 150 entries ([05](../../blueprint/05-workspace.md#the-conversation-surface)). The app also caches the last window of each bot's conversation (at most 24 conversations, at most 150 entries each), and keeps it current while the conversation is closed (D-1283), under the origin and account, so a conversation opened offline or before the stream is up draws at once (D-NAT-007). The cache is deleted with the sign-in ([04](04-sign-in-and-reach.md)).

**Older pages.** When the reader comes within one screen of the top, the app calls `transcript.read` with `before={first entry id}` and `limit=100`. A visible **Load earlier messages** row sits above the first loaded message for VoiceOver and the keyboard, and reads "Loading earlier messages…" while it works (`web/src/chat/conversation-view.tsx:140-156`). Pages go back to the first message of the conversation; nothing on screen says the conversation is long (D-670).

**Newer entries.** On `transcript.appended` or `transcript.live` for the open conversation, the app calls `transcript.read` with `after={last entry id}`. One fetch per conversation at a time; starts at least 250 ms apart; an event during a fetch marks one more pass (`syncTranscript`, `transcript-window.ts:157-205`). Workspace-wide events coalesce for 60 ms, as the web's mapping does (F11).

**Search and deep links (N7, N4).** A search result opens with `transcript.read` `journal={id}`, sent without a limit. That page replaces the window, then the forward sync fills to the tail. A card above the window loads earlier pages to the card's time (D-NAT-163).

**Merging is a union by position.** Entries are append-only, so a page is placed by its `window.start`. Three rules keep the window honest (`mergePage`, `transcript-window.ts:48-66`):

1. A page that overlaps the window and agrees about the entries at both ends of the overlap is unioned. It cannot duplicate an entry or leave a gap, whatever order the pages land in.
2. A page that does not touch the window, or disagrees about which entry sits at a position, replaces it. The transcript was rewritten under the cursor.
3. An `after` page that does not start right after the last held entry, or a `before` page that does not end right where the window starts, means positions shifted. The app drops the window and reads a fresh snapshot of that conversation (`needFullSnapshot`, `transcript-window.ts:111-115`, 185-189).

**The list itself** uses `UICollectionView` on the iPhone after the long-message scrolling failure (D-NAT-133, the fallback from D-NAT-016). UIKit places and measures rows. `UIHostingConfiguration` keeps the existing SwiftUI bubbles, Textual renderer, selection and message actions. The Mac keeps its SwiftUI `LazyVStack` with `scrollPosition`, whose prepend check passed S501 (D-NAT-117). Native text selection works inside a message.

### Where the reader lands, and how they get back to the newest

- **Landing.** At the latest message, also when there are unread replies (D-NAT-226). A pill at the top says how many unread replies are above the view. Choosing it goes to the "New messages" divider, loading up to it if it lies above the window, and marks the conversation read (D-NAT-229, [05](../../blueprint/05-workspace.md#the-conversation-surface)). The divider is one thin `info` rule with the label "New messages" (`web/src/chat/MessageRows.tsx:38-40`), drawn once per visit before the first unread reply, and it stays put while new replies arrive ([24](../../blueprint/24-attention-and-notifications.md#the-divider)).
- **Prepending keeps the reader still.** Loading older entries above never moves the message the reader is looking at. The visible top message keeps its on-screen position to the point.
- **The place survives the moves people make (D-NAT-086, D-NAT-202, D-NAT-226).** Each open conversation keeps its top visible message and offset in memory when the reader scrolls up manually or opens a search result or card. Opening a bot that has unread replies clears the saved place and starts at the latest message. Landings on an unread reply (`expect(.received(_))` from a notification and `revealUnread(_:)` from the pill) do not overwrite `readingAnchor` unless the reader reaches the newest end first, so exiting after clearing unread replies reopens at the latest messages instead of jumping back to an already-read message. Reopening at the newest end with a detached older window (`hasLater == true`) restores the cached tail if present and loads `.tail` directly instead of crawling forward. Switching to another bot and back restores a saved reading place with no jump and no empty flash, because the cached window draws before any read. Resizing the Mac window keeps the top visible message in place while rows re-measure. A reconnect or a `reset` keeps the older pages already loaded, unless rule 3 above drops the window.
- **Following the bottom.** When the reader is within 80 pt of the bottom, new rows and a growing reply keep the bottom in view. When the reader scrolls up, new replies leave the reading position in place. Sending a message returns to the end and follows new replies (D-NAT-192).
- **Jump to latest.** When the reader is more than one screen above the bottom, a 36 pt round button with a down chevron appears at the bottom right, 12 pt above the composer, as in Grok Bot (evidence `grokbot-ios/s-034.png`) and Messages. It is matte `card` with a `border` hairline, never glass, because only the composer bar and the header controls are custom glass ([03](03-design-concept.md#visual-language)). A small primary dot sits on it when a new reply arrived below. Tapping scrolls to the bottom in 240 ms (instantly under Reduce Motion). Its accessibility label is "Jump to latest". The web has no such control yet; a long conversation on a phone needs one, and the reference app has it.
- **Day separators.** A centred caption at each day change, and after a gap of more than an hour, in `muted`: "Today 18:41", "Yesterday 18:41", "12 Nov 18:41", in the workspace timezone, never the device's, so the Mac, the iPhone and the web agree ([05](../../blueprint/05-workspace.md#message-rendering)).
- **Receipts (D-NAT-201, D-NAT-202).** A reply counts as seen only while the app is active, no sheet covers the conversation, and at least 48 pt of the message (or all of a shorter one) is on screen. During user scrolling, `ConversationReceiptViewport` captures visible rows on drag start, samples every 50 ms into an accumulated set, flushes on a non-restarting 250 ms batch timer, and flushes at once when scrolling stops; programmatic jumps keep the 250 ms settle timer so skipped replies stay unread. `ConversationAttention` queues visible IDs while a receipt write is in flight or while a landed target waits for `/api/v1/attention`, then sends `attention.receipt` in batches of up to 100 IDs ([24](../../blueprint/24-attention-and-notifications.md#a-receipt-is-a-viewport-fact)). Confirmed IDs are stripped immediately from `AttentionSnapshot` and clear `.reply` on the roster row before the 60 ms `RoomStore` refresh completes. Opening the conversation alone never marks anything read.

## Messages render as a conversation with a friend

What the eye lands on first is the newest message and the bot's face in the header pill. Everything that is not a message is quieter than a message.

| Row | How it looks | Rung |
|---|---|---|
| The person's message | Right-aligned bubble, radius 22, at most 80% wide. Both iPhone and Mac take the bot's tuned bubble fill, ink (`>= 5.4:1` WCAG and `>= 75 Lc` APCA), and light-mode hairline edge (`>= 3:1` boundary on `ivory` and `amber`) from `BotroomFaces` `palette.json`, with quoted replies inside the bubble at 90% ink opacity (`>= 4.5:1`) and sending opacity at `0.86`. Settings → Appearance → Accent switches back to neutral `accent` (D-NAT-205, amending D-NAT-134 and D-NAT-140; [03](03-design-concept.md#iphone-conversation-dark)) | N2 |
| The bot's message | Left-aligned `card` bubble, radius 18, at most 85% wide. Markdown through `MessageText` (Textual by default, Apple's Markdown as the configured fallback; S503, D-NAT-116). Headings capped at the `title` size; code blocks on `background` in Geist Mono at body minus 2 with a Copy button; tables with hairlines | N2 |
| Pictures in a reply | Inline, at most 360 pt tall, radius 12 with a hairline. Signed remote images load with the cookie through `media_image.read`. Stored resources use `resource.read` (D-053, D-NAT-139). Reserve the frame before loading. A failure is a quiet dashed outline with the picture's name and **Open original**. Tapping opens Quick Look with Share from N6 | N2; Quick Look N6 |
| What the bot made: a file | A file tile: a document symbol, the name, the size, on `card`, radius 14. Tapping opens Quick Look (N6); before N6 it opens the file in the system's share sheet | N2 |
| What the bot made: a page | One quiet row: the title, "Page" and **Open**, which opens the page in a full sheet on its own host ([05](../../blueprint/05-workspace.md#message-rendering), D-582, D-NAT-170) | N2 |
| An HTML card | A link tile with **Open** before N6; from N6 a `WKWebView` card ("HTML cards" below) | N2; N6 |
| Talk between bots | One quiet line with the other bot's 20 pt face: "3 messages with PA". It opens in place to show those messages (D-686). This is Grok Bot's "Messaged ⟨face⟩ Chief of Staff" row (evidence `grokbot-ios/s-041.png`) in Botroom's words from [08](../../blueprint/08-helpers-and-delegation.md) | N2 |
| A lasting change | One short caption line with Undo: "You gave ButlerBot access to send to bills@westbridge.example for 30 days · Undo" ([19](../../blueprint/19-approvals.md#a-settled-card-has-three-outcomes), D-674). Undo waits for the server (D-NAT-029) | N2 |
| A denial or a block | One record line: "You denied: send to sam@example.com · 10:44", or "Blocked by your rule: send to this recipient" | N2 |
| The outside-content mark | "From the web", "From your mail", one small caption under the reply; tapping opens "How was this done?" (D-674) | N2 |
| A dream digest | An ordinary bot message ([11](../../blueprint/11-dream.md), D-230) | N2 |
| A failure | A bot-side row with the face in its sad pose, the cause in one plain sentence from the typed reason (D-392), and **Retry** only where a retry exists (D-136). Retry resubmits the person's own words through the rung 2d operation that replaces `messages.retry` and keeps its request id. While the bot works on, the row reads "Trying again…"; an older failure is one quiet line that opens the raw error. A reply that was cut off or ran out of time says so under the last message and offers **Retry**. If the bot had already started work, a line above **Retry** says so (D-1277) | N2 |
| The one pending card | `DecisionCard` at full column width ([07](07-needs-you-and-notifications.md)) | N4 |
| The status line | The bot's 28 pt face under the newest message, performing while it works, with the activity label and its band of light ("The status line" below, D-NAT-112) | N2; the performance in N3 |

The app reads `transcript.read` with `view=default`, so the server decides which rows the default view shows from the one table in [05](../../blueprint/05-workspace.md#the-default-view-a-conversation-with-a-friend) (D-686). The app keeps no copy of that table. A row kind the app does not know renders as nothing and is logged once, because an unknown row is the server being newer than the build, and showing raw data would break the default view's promise.

**Nerd view.** When the account's Nerd view switch is on (the web's Settings → General, shown in the apps under Settings → Appearance, [25](../../blueprint/25-ios-app.md#screens)), the app reads `view=all`. The work line is one muted caption row between the person's message and the reply ("Worked for 16 min · read 6 pages · made 1 sheet"), and tapping it opens the "How was this done?" sheet. The app draws no step rows of its own (D-659).

### Message actions share one order across clients

A compact row beneath the message offers Copy, Listen, Reply and React (D-NAT-138).
A long press on the iPhone opens the system context menu with a lifted preview of the message.
A right-click or a two-finger click on the Mac opens the same actions as a menu.
Keep request details in More. The existing web actions retain their own authority checks.

| Action | On | What it does | Rung |
|---|---|---|---|
| Copy | Any message | Copies the message's Markdown source as plain text. Its icon becomes a checkmark. Native announces "Message copied" and the web shows "Copied" | N2 |
| How was this done? | A bot's reply | Opens the request's sheet from `run.details` (rung 2c): the steps in order, the approvals, what was read, the cost and the model ([05](../../blueprint/05-workspace.md#the-default-view-a-conversation-with-a-friend), D-673). A detent sheet on the iPhone, a sheet on the Mac window | N2 |
| Listen | A bot's reply | Reads it aloud through the account's existing voice, provider and budget settings ([10](10-voice.md), D-NAT-138) | Shared message actions |
| Reply | A stored message | Adds a cancelable source preview inside the composer. The sent quote returns to the source message in this conversation | Shared message actions |
| React | Another speaker's stored message (a bot's reply in direct chats) | Adds, changes or removes this person's emoji reaction. Adding or changing a reaction in a direct chat delivers a hidden `source: 'reaction'` turn to the bot; removing a reaction starts no turn (D-1207, D-NAT-200) | Shared message actions |

The server binds replies and reactions to the stored entry and original message index before view filtering.
The message operation also binds its reply target. Recovery cannot change the target or send the message twice.
Quoted text is untrusted context and never grants permission. Adding a reaction does not change the reading position.
Background reaction reads retry transient failures after 1 s and 3 s. Persistent load errors stay inside the React popover or context menu rather than above the composer (D-NAT-212).

| Regenerate | The latest reply, when the turn completed and the person may write | Answers the same message again. The old reply stays, dimmed, with "Replaced by a newer reply" and **Show newer** | D-NAT-162 |
| Regenerate with another model… | The same reply, when another model can run | Opens the model list without the current model. The choice is for this reply only | D-NAT-162 |
| Edit and resend | The person's latest message, when the turn ended and the person may write | Opens the message in a sheet. The sent message shows "Edited". The old message and its reply stay, dimmed | D-NAT-162 |
| Save as memory | A reply of a bot the person owns | Opens a sheet with a title and the reply's words, then saves a private note | D-NAT-162 |
| Save to Library | A reply, when the person may write | Saves the reply as a Markdown file in the bot's Library | D-NAT-162 |
| Copy link to message | A reply | Copies the web address of the reply. Pressed inside the app, that address opens the message in the app (D-NAT-175) | D-NAT-162 |
| Find in {bot}… | On iPhone, the conversation toolbar search button (`conversation.find`, `#if os(iOS)`). On Mac, ⌘F, the window toolbar's Search button (⌘K), or a message's context menu | Opens Search filtered to this bot | D-NAT-175, D-NAT-200, D-NAT-203 |

The row, the context menu and the Mac's Message menu offer the same actions. A group's messages keep Copy, Reply and React, as on the web.

**Records (D-NAT-175).** Between the messages the transcript has the web's two lines, at their time: "Remembered about you: …" with **Undo**, then **Restore**, and a preference the bot changed ("Renamed Butler → Planner · 10:21 · by Planner at your request") with **Undo**.

## The live reply grows in place

There is no token stream. The live reply is a document the server keeps (`view.docs['pi.live']`), and `transcript.live` says it changed, at most once per conversation per 50 ms (F7). The app follows the web (D-NAT-018):

1. On `transcript.live` for the open conversation, run the forward sync above (`after` the last id, ≥ 250 ms apart, one in flight).
2. The response's live document replaces the live row's text. A response that **started** earlier than the last applied one is ignored, so a slow response cannot bring back a reply that has since finished (`takeDocs`, `transcript-window.ts:70-76`).
3. When the reply commits, the live row is replaced by the committed message with the same text, so nothing jumps.

How it should feel: the reply is talking. Its bubble's height animates as each refresh lands, so the transcript never jumps (120 ms, the composer's growth curve). There are no typing dots once there is text. Before the first words, the bot's 20 pt face under the newest message is in its thinking pose with "Thinking…", the web's first label (`web/src/live/bot-activity.ts:36`). A conversation the person is not looking at fetches nothing; its roster row's line changes with `bot.activity`.

## The status line is the face under the newest message

While the bot works, one line sits at the end of the transcript, under the newest message: the bot's 28 pt face, its activity label and the elapsed time after 10 s ("Filling the form · 1m 12s"). The line is 40 pt high and keeps that height when hidden, so the composer does not move. This is Grok Bot's small face under the last message (G2) carrying Botroom's status words ([05](../../blueprint/05-workspace.md#the-status-line)). It is hidden when the bot is idle, and it is the only place in the conversation that announces the bot's state to VoiceOver.

- The words are the server's activity label, in plain words, never a tool's name.
- While a card waits, it reads "Waiting for your decision" ([19](../../blueprint/19-approvals.md#copy)), and tapping it scrolls to the card.
- "Waiting for {computer}" and "{computer} is offline" are shown as they come; the app adds no words of its own.

**The line looks alive while the bot works (D-NAT-112, main D-751).** The default view shows no step, so this line is the whole sign of work. BK: "the idea is to have something to signal to the user in a good way that something is happening."

- **The face performs.** Only this face, and only in `thinking`, `writing`, `working` and `helping`. In every waiting state it keeps its still pose. A performance is a row of beats seeded by the run's id: look, tilt, lean, rock, an eye change and the turn. Each is a 180 ms move and a 0.5 to 1.2 s hold, and the face is never still for longer than 1.2 s. The turn is the engine's `spin` (700 ms): once on arrival after 300 ms, on each change of the words, and otherwise once in every 6 to 9 s, never two within 3 s. The beat table, the expressions each state allows and the arrival and leaving are [04](../../blueprint/04-bots-and-faces.md#the-status-lines-face-performs-while-the-bot-works)'s, ported as they stand ([06](06-faces-and-the-room.md#the-status-lines-performance)).
- **A band of light crosses the words.** One band, about a third of the label wide, moves left to right once every 1.2 s, lifting the letters from `muted` to `foreground`. It runs in the same four states only. A new label fades in over the old one in 160 ms.
- **It stops honestly.** Under Reduce Motion there is no body motion, no turn and no band, and the elapsed time shows from the first second. While the stream is down the face freezes and the band stops. In the background nothing runs.
- The face is in the bot's working pose, never a spinner (D-087).

## Sending is fast on screen and honest about the server

The message appears at once; the server's receipt confirms it; nothing is ever sent twice (D-NAT-029, D-050, D-136).

1. **Check.** The text has at least one non-space character and at most 32,000 characters ([23](../../blueprint/23-application-contract.md#limits-are-per-route-and-measured)). Over the limit, Send is disabled and a caption under the field says "Messages can be up to 32,000 characters. This one has {n}."
2. **Open the desk** if this is the first send to this bot (`desk.open`, above).
3. **Record before sending.** The app writes a command ledger entry (`PendingOperation`, [02](02-data-model.md#the-command-ledger-makes-every-send-recoverable)) holding the conversation, a new lowercase UUID as `operationId`, and the exact body. The entry is the only copy of the identity that matters, so it is written before the first byte goes out, and the draft is cleared only after it is written ([23](../../blueprint/23-application-contract.md#the-client-chooses-the-operation-id-before-it-sends)).
4. **Show it.** The composer empties and the person's bubble rises 8 pt in 160 ms with one light impact on the iPhone; the haptic ships in N2. The bubble is at 70% opacity. The caption "Sending…" appears under it only if the receipt has not arrived after 2 s, so a fast send never flickers words (D-NAT-085). The header face and the face under the newest message take their thinking pose: in N2 as a still that swaps in, from N3 as a turn within 300 ms ([03](03-design-concept.md#key-moments)). The words are in the ledger, not on screen only.
5. **Post** `chat.submit` (`POST /api/v1/chats/{chatId}/messages`, `{operationId, text, attachmentIds?}`, with the request rules of [04](04-sign-in-and-reach.md#requests-follow-one-set-of-rules)).
6. **Confirm.** A `202` receipt takes the bubble to full opacity and removes the caption. There is no tick and no "Delivered": a message that went is just a message. The ledger entry settles once the transcript holds the entry.

When it does not go, the words come back, and the app never invents a retry:

| What happened | What the person sees | What the app does |
|---|---|---|
| `400`, `413`, `422` | The server's sentence in `destructive` under the field | The bubble is removed; the text returns to the composer if it is empty |
| `429` | "Too many messages at once. Try again in {n}s." | As above; **Send again** is enabled after `Retry-After` |
| `409 idempotency_conflict` | Nothing at first | Reads `operation.read`; the receipt decides, as below |
| `5xx`, `outcome_unknown`, or the connection dropped mid-request | "Checking whether your last message went through…" (`Composer.tsx:275`) | Reads `GET /api/v1/operations/{operationId}` |
| …the receipt shows it landed | Nothing | The bubble confirms; the ledger entry settles |
| …no such operation | "Your last message didn't go through. It's still here to send." (`Composer.tsx:276`) | The text returns to the composer. **Send again** reuses the same `operationId`, so the server cannot admit it twice |
| …the read itself fails | "Your last message may have gone through." with **Check** (`Composer.tsx:277-278`) | The text returns to the composer, the ledger entry stays, and Check reads the operation again |
| A server fault the receipt says did not land | "Couldn't send. Your message is still here." with **Send again** (`web/src/data/recovery.ts:64`) | Same `operationId` |

A person can also decide not to send the message. The row of an unsent message has a cross, and on the iPhone and iPad a swipe to the left does the same (`UnsentMessageRow`, D-NAT-230). It closes the ledger entry, keeps the words that are in the composer, and does not come back after a restart. An unconfirmed message can be dismissed too; it may still have arrived.

On launch, any ledger entry left from a killed app is recovered the same way before its conversation offers the draft again (D-525, [02](02-data-model.md#recovery)). An entry older than 30 days is dropped, because receipts are kept at least that long ([23](../../blueprint/23-application-contract.md#the-client-chooses-the-operation-id-before-it-sends)).

## Sending while the bot works joins the turn

A message sent during an owner-started run steers it: it goes into the turn's inbox and the next step reads it (D-135, amended by D-1246). The person's own message can include attached photos or files.

- The bubble appears as any send does. Once the receipt says it steered, its caption reads "Sent · the bot will read this next" (`web/src/chat/QueuedSteeringMessage.tsx:6`) until the next step consumes it, then the caption goes.
- Attachments can be selected, uploaded, previewed, removed, and sent while the bot works through the **+** menu (Attach photo, Take photo, Choose file), Mac paste and drag-drop, and Files & retention, without stopping the active run ([06](../../blueprint/06-the-conversation.md#steering-the-second-thought-joins-the-turn), D-1246). A model change still waits until the next turn or Stop.
- A refusal comes back as the server's sentence, and the text returns to the composer. The app never starts a second turn on its own.
- **Both are answered (D-NAT-080).** Two sends a second apart each land once, and the bot answers both: the first as its turn, the second as the steer it reads next. Grok Bot lost the answer to one of two quick messages twice (0.59.0, 0.77.0).
- **A send never answers an open card (D-NAT-087).** A message typed while a question card is open is an ordinary message. The card stays open and unanswered until the person answers it on the card itself, because an answer the person did not aim at is worse than none.

## Stop ends the run and says so only when it is true

While the bot works, the composer's right-edge control is **Stop** (a square in a matte circle) when the field is empty. When the person types during a run, Send takes that place, and **Stop** moves to a quiet labelled capsule at the start of the status line, so a thumb aimed at Send can never end the run. The web makes the same move for the same reason (`Composer.tsx:326-343`).

Stop posts `run.stop` (`POST /api/v1/runs/{runId}/stop`, `{operationId}`) for the conversation's active root run, from the snapshot's desk or the latest submit receipt. The button holds its pressed state until the receipt:

| Receipt | What the person sees |
|---|---|
| `cancellation_requested` | The status line reads "Stopping…" until the bot's activity changes |
| `already_terminal` | Nothing; the run had already ended |
| `unknown` | "Could not tell whether it stopped." with **Check**, which repeats the original Stop |

Stop is idempotent, so a second press reuses the same `operationId` (D-136). The face never changes until the server's activity does.

If the latest run has a saved `stopRetry` offer, the requester sees **Try Stop again** (or **Try stopping {bot} again** in groups) in the conversation, group bar, or bot thread sheet. When that offer arrives without a local notice, such as from another device or after reopening, the same surface shows "Could not tell whether it stopped." beside the retry control (`ComposerStore.hasStopFeedback`). The offer can appear after the run ends or after the app reopens. It repeats the original operation ID and any expected revision. If the server refuses it because newer work started, the app refreshes the state. The person can dismiss the offer, and the same one does not come back (D-NAT-230).

**Stop ends the whole run, handed-off work included (D-NAT-088, main D-728).** After the receipt, no reply and no card from that run arrives later, and its waiting cards settle as stopped. Main rung 16 extends that to work the run handed to another bot or helper; the apps show what the server does and never hide a late card. A card that arrives after Stop would ask the person to approve work they cancelled. N2's Done-when checks it.

**A face never stays thinking after its run ends (D-NAT-080).** Apart from the 300 ms turn on send, the face's pose follows the server's activity, never a local timer. A run that ends with no new message returns the face to rest and shows its outcome; a failed run shows the failure row. A face stuck in thinking is how "the bot went quiet" looks on Botroom.

## The composer is one anchored bar

The layout is Grok Bot's (D-NAT-003, G2): a separate round **+** on the left, outside the field; a pill field; dictation inside the field's trailing edge, beside Send (D-NAT-168); Stop in Send's place while the bot works.

```
iPhone, dark: idle                      typing                              the bot is working
(+) ╭ Message ButlerBot   [mic]╮        (+) ╭ book it for the 25th   (↑)╮    (+) ╭ Message ButlerBot      (■)╮
                                                                  primary                              matte
```

- **Material.** On the iPhone the bar floats over the transcript in the one custom glass surface (`glassEffect`), with the transcript scrolling under it (D-NAT-014). Under Reduce Transparency it is `card` with a hairline. On the Mac it sits at the bottom of the conversation column, matte `card`, radius 20, inside the 720 pt text column.
- **The placeholder** is "Message {bot}" (`Composer.tsx:294`), with no ellipsis.
- **Growth.** One line, growing with the text to six lines in 120 ms height steps, then the field scrolls ([03](03-design-concept.md#motion)).
- **Keys.** On the Mac, Return sends and Shift-Return adds a line; a Return while the input method is composing (marked text) never sends. On the iPhone, Return adds a line and the Send button sends, as in Messages.
- **The model** shows only when this conversation's model was changed (D-661): a chip with the model's name in the composer. Tapping it opens **Model for this chat**. A conversation on the bot's default reaches the same list from **Model for this chat…** in + (D-NAT-159, D-NAT-161).
- **No text sits under the composer** (D-661). Send's accessibility hint on the Mac is "Return to send · Shift-Return for a new line".

### + holds attachments, from N6

From N6, + opens a small menu above it, as in Grok Bot (`grokbot-ios/s-042.png`): **Attach photo**, **Take photo**, **Choose file** and **Model for this chat…**. On the Mac + holds **Choose file** and **Model for this chat…**, and the composer takes paste and drag-drop. Limits are the server's ([06](../../blueprint/06-the-conversation.md#attachments-only-from-the-person-always-untrusted), D-149, F8): PNG or JPEG up to 4 MiB and 16 megapixels; UTF-8 text up to 256 KiB, of which the first 16,000 characters are sent; four files a message; one upload at a time; PDF, DOCX, spreadsheets and other files up to 25 MiB on the metadata-only path (D-726). A HEIC photo from the library is converted to JPEG on the device before upload, and a photo over 16 megapixels or 4 MiB is resized and recompressed on the device until it fits, and the composer says "Resized to fit" (D-806, which replaced D-NAT-106's refusal). ([25](../../blueprint/25-ios-app.md#the-composer-sends-what-it-can-prove))

- Tap a PDF name in the reply, Library or Files & retention to open Quick Look. The save action keeps the original. A deleted or expired attachment has no preview (D-1233).
- Upload is `attachment.upload` (rung 2c) to the desk, which is opened first if needed. A thumbnail or a file chip appears in the expanded composer with "Uploading…", then the name; a failure shows the reason and **Retry** (`Composer.tsx:386-397`). Remove deletes the upload.
- A photo taken in the moment is never sent by itself. Send is always the person's act.
- **Run on a computer…** and **Schedule a task…** are in the + menu, with the web's forms (D-NAT-173).

### Dictation writes into the draft, from N6

The mic inside the field records with the native recorder as `audio/mp4`, between 1,000 B and 8 MiB, at most 120 s, through the rung 2d voice operation ([10](10-voice.md), B6). On both apps a hold records until release (push-to-talk), and a tap records hands-free until a second tap; on the Mac ⌘D does the same: hold to talk, tap for hands-free ([10](10-voice.md), main [22](../../blueprint/22-voice.md)). The words land in the draft the recording began in, even if the person moved to another bot, after what is already there. Dictation never sends. A silent recording leaves the draft as it was and says "Didn't catch anything. Try again closer to the microphone.", the web's words (`web/src/voice/use-dictation.ts:63`).

### Drafts survive everything but sign-out

A draft is the person's own words, so it is kept exactly (D-NAT-030):

- Per bot, account and origin, in the account's partition ([02](02-data-model.md#a-draft-is-kept-per-bot-account-and-server)), written 300 ms after the last keystroke and at once on backgrounding. It survives a relaunch and an update.
- It is per device. The conversation is the same everywhere; the draft is not ([03](03-design-concept.md#the-journeys-end-to-end)).
- Attachments are kept with the draft as local copies, with the server's resource id once uploaded ([02](02-data-model.md#a-draft-is-kept-per-bot-account-and-server)). An unlinked upload expires on the server after 24 hours ([06](../../blueprint/06-the-conversation.md#attachments-only-from-the-person-always-untrusted)), so a draft older than that uploads its local copy again before it sends.
- Sign-out deletes drafts. A `401` keeps them for the same account only ([04](04-sign-in-and-reach.md), D-NAT-051).

### When the composer cannot send, it says why

| Situation | What replaces Send or the bar | Source |
|---|---|---|
| Reconnecting, Offline, Unreachable | Send is disabled; the field stays editable; the connection line is the reason, and Send's accessibility hint repeats it | D-NAT-030, [04](04-sign-in-and-reach.md) |
| Dictating | Send is disabled until the words land | `Composer.tsx:348` |
| A bot's conversation inside a group | The bar is replaced by "Replies to {bot} go through {group}." with **Back to {group}** | `Composer.tsx:223-225` |
| A bot no longer shared with this person | "{bot} is no longer shared with you, so this conversation is read-only." | The web's "You can still read this chat." (`Composer.tsx:235`) uses a banned word |
| A bot seen only through a group | "Only {owner} can start new conversations with {bot}." | [05](../../blueprint/05-workspace.md#the-composer) |

A disabled control with no reason is a defect ([19](../../blueprint/19-approvals.md#reconnecting)).

## HTML cards and pages open in a sealed web view, from N6

A `show_html` card renders in a `WKWebView` with a non-persistent `WKWebsiteDataStore`, no script message handlers and no native bridge, loading the same server URL the web's sandboxed iframe loads, with the cookie (D-NAT-020, D-096). It is fitted to 50% of the screen height on the iPhone and 60% of the window on the Mac, with a title bar holding **Open full screen**. Navigation inside the card is refused; a link opens in the browser. After the turn read outside content, the server blocks bot-authored scripts and the title bar says "Scripts off" while allowing only Botroom's fixed height-reporter script by CSP hash so the card sizes cleanly (saved copies block all scripts, D-919; `web/src/chat/cards/HtmlCard.tsx:108`). Before N6 the card is a link tile that opens it in the browser.

The row of a published page opens the page in a full sheet, in the same kind of web view, on the page's own host and with that host's own cookie (D-NAT-170). No byte a bot wrote loads from the app's origin with the session (D-582).

> Current code: a card opens in a full sheet from its row, and the row's menu has **View source**, **Copy HTML**, **Save to Library** and **Make a page** (D-NAT-175). It is not drawn inside the transcript yet. The app reads the card natively and gives the web view its bytes and its policy, with no cookie (D-NAT-170).

## Offline, the conversation stays readable and the draft stays safe

- The cached window draws; older pages that were never loaded show **Load earlier messages** disabled, with the connection line as the reason.
- Faces freeze in their last pose. Connection loss is not a bot state (D-124).
- The composer keeps the draft and stays editable; Send is disabled with the reason. Nothing is queued, because a send that cannot be acknowledged has an unknown outcome (D-050).
- A card's buttons hold with "Reconnecting… You can decide once Botroom is back." ([19](../../blueprint/19-approvals.md#reconnecting)).
- When the stream returns, the app refetches the open conversation's tail, and card buttons come back only after that snapshot lands (D-615).

## Screens

### iPhone: the bot is working

```
┌───────────────────────────────┐
│ (‹) (◕◕ ButlerBot)        (▭) │  floating glass controls; face pill in working pose
│         Today 18:39           │
│        ╭────────────────────╮ │
│        │ compare the six     │ │  the person's bubble
│        │ stays in my tabs    │ │
│        ╰────────────────────╯ │
│ ╭──────────────────────────╮  │
│ │ I'll read the six        │  │  bot bubble: the plan sentence
│ │ listings and put them    │  │
│ │ side by side in a sheet. │  │
│ ╰──────────────────────────╯  │
│ ◕◕ Reading the six listings…  │  status line: 28 pt face, performing; label with its band of light
│    · 1m 12s                   │  elapsed after 10 s, tabular
│                               │
│ (+) ╭ Message ButlerBot    (■)╮│  Stop in Send's place
└───────────────────────────────┘
```

The eye lands on the bot's last words, then on the moving face under them. Nothing spins. The only thing changing is the line's words and the face.

### iPhone: the reply arriving

```
┌───────────────────────────────┐
│ (‹) (◕◕ ButlerBot)        (▭) │
│ ╭──────────────────────────╮  │
│ │ Country Lane Lodge comes │  │  the bubble grows as each refresh lands
│ │ out as the best pick:    │  │
│ │ £112 a night, free       │  │
│ │ cancel▌                  │  │
│ ╰──────────────────────────╯  │
│ ┌──────────────────────────┐  │
│ │ ▤ Trip comparison  Sheet │  │  what it made: a file tile
│ └──────────────────────────┘  │
│ From the web                  │  outside-content mark, caption
│                          (⌄)• │  jump to latest, primary dot: new below
│ (+) ╭ Message ButlerBot [mic]╮│
└───────────────────────────────┘
```

### iPhone: offline

```
┌───────────────────────────────┐
│ (‹) (◕◕ ButlerBot)        (▭) │  face frozen in its last pose
│ ╭ You're offline. Botroom    ╮│  the connection line: matte pill
│ ╰ reconnects when you're back.╯│
│ ╭──────────────────────────╮  │
│ │ …the earlier messages,   │  │  cached window, readable
│ │ as they were             │  │
│ ╰──────────────────────────╯  │
│                               │
│ (+) ╭ also check breakf… (↑)╮ │  draft kept and editable; Send dimmed
└───────────────────────────────┘
```

### Mac: the conversation column while the bot works

```
┌──────────────┬────────────────────────────────────────────────────┬──────────────────┐
│              │                (◕◕ ButlerBot)            ⌕  ⇧⌘I    │ panel (⇧⌘I)      │
│              │                   Today 18:39                      │                  │
│ ◕◕ ButlerBot │                        ╭──────────────────────────╮│                  │
│  Reading the…│                        │ compare the six stays in ││                  │
│ ◕◕ PA      ● │                        │ my tabs                  ││                  │
│ ◕◕ DevBot (1)│                        ╰──────────────────────────╯│                  │
│              │ ╭──────────────────────────────────╮               │                  │
│              │ │ I'll read the six listings and   │               │                  │
│              │ │ put them side by side in a sheet.│               │                  │
│              │ ╰──────────────────────────────────╯               │                  │
│              │ ◕◕ Reading the six listings… · 1m 12s              │                  │
│              │                                                    │                  │
│ (BK) Alex │ (+) Message ButlerBot                     [mic] (■)│                  │
└──────────────┴────────────────────────────────────────────────────┴──────────────────┘
```

The sidebar row and the status line say the same words at the same moment, because both read the same activity label.

## Key moments in the conversation

| Moment | The interaction that makes it land |
|---|---|
| Sending | The bubble rises 8 pt in 160 ms; one light impact (iPhone); faces turn to thinking within 300 ms; "Sending…" shows only after 2 s without a receipt (D-NAT-085) |
| The reply arriving | Text grows in place; the bubble's height animates; no typing dots once there is text; the transcript never jumps |
| Done while looking | The face's happy beat for 1.8 s; `.success` haptic only if this bot's conversation is on screen ([03](03-design-concept.md#motion)) |
| Waiting | The status line in the waiting pose with what it waits for; no spinner |
| Offline | The slim line; faces frozen; the draft kept; Send disabled with the reason |
| Empty | One face, "What should {bot} do?", three chips that fill the draft |

## What this document adds to the decision log

- **D-NAT-056, amended by D-NAT-138:** Copy, Listen, Reply and React share the web's action order. More holds How was this done? The failure row keeps Retry; the web's other message actions stay on the web for now.
- Later the same day: **D-NAT-080** (a bot never goes quiet), **D-NAT-085** ("Sending…" after 2 s), **D-NAT-086** (the place survives switches, resizes and reconnects), **D-NAT-087** (a send never answers an open card) and **D-NAT-088** (Stop ends handed-off work), from Grok Bot's release history.
