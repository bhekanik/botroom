# 05: Workspace and shell

> Routine dreaming stays silent (D-756). A decision uses an ordinary bot message or card, and a proposed rule stays inactive until the person accepts it in conversation.

This document owns the room every surface sits in: the layout, the sidebar, the conversation surface, the composer, the bot panel, the Settings drawer, the command palette, URLs, the keyboard, phone behaviour, states and accessibility. It fixes the shapes and the feel, not the semantics underneath them.

- What a turn does, what steers it, how a title is named, how compaction works, what an attachment is: [06](06-the-conversation.md).
- Whose face a bot has and what each presence state looks like: [04](04-bots-and-faces.md).
- Group rooms and their members: [09](09-group-chats.md).
- What waits, and how it is counted: [24](24-attention-and-notifications.md).
- Approval, grant and credential cards' decisions: [19](19-approvals.md), [20](20-credentials-and-vault.md).
- What lives inside each Settings section: [13](13-models-and-providers.md), [15](15-computers-and-workers.md), [21](21-accounts-and-privacy.md), [26](26-cost-model.md).

The concept is [03](03-design-concept.md)'s quiet room with living colleagues (D-080). The shell is the room's architecture: the walls come first, the furniture is placed by scope, and the bots are the only thing in it that is lit.

## The shell is three walls, and two surfaces open over them

```
┌──────────────┬─────────────────────────────────────┬──────────────────┐
│ SIDEBAR      │ CONVERSATION                        │ BOT PANEL        │
│ 272, always  │ the hero                            │ 380, beside      │
│              │                                     │                  │
│ ⌕ Search  ＋ │         ╭ ◖◗ ButlerBot   ⋯  ⓘ ╮     │      ◖◗ 96px    │
│              │         ╰─────────────────────╯     │   ButlerBot      │
│ ⌂ Home       │              transcript             │ Details Memory   │
│ ♡ Doctor     │   messages · results · one card     │ Work Library     │
│ ─────────────│                                     │ Computer Trust   │
│ ◖◗ ButlerBot•│         status line                 │                  │
│ ◖◗ ButlerBot•│   ╭ composer ──────────────────╮    │   a shelf of     │
│ ◖◗ DevBot   1│   ╰────────────────────────────╯    │   plain lists    │
│ Groups       │                                     │                  │
│ Working · 2  │                                     │                  │
│ Alex   ⚙  │                                     │                  │
└──────────────┴─────────────────────────────────────┴──────────────────┘
     ⌘K and Settings open over everything.
```

| Part | Size / rule |
|---|---|
| Sidebar | 272 px, resizable 232–360, width kept per browser; collapses to a 64 px face rail |
| Conversation column | transcript at most 720 px, centred; composer at most 760 px |
| Bot panel | 380 px, resizable 320–480, width kept per browser; absent until opened |
| Phone breakpoint | one column under 640 px (`max-width: 639px`), where the 272 px sidebar would leave the conversation less than its readable minimum (D-1306) |
| Bot and group panel | a bottom sheet under 744 px, where the 64 px rail, a 360 px conversation and a 320 px panel no longer fit side by side (D-1306) |
| Settings | a full-screen page under 768 px, a two-column dialog from there up (D-1306) |
| Readable minimum | with a side panel open, the conversation keeps at least 360 px, the narrowest phone in the design review (D-406). The sidebar shows as the face rail while the full sidebar would leave less (under 1012 px with the 380 px panel); if the rail is not enough, the panel narrows towards 320 px for that window only and keeps its saved width. At 768 px: rail 64, panel 344, conversation 360 |
| Grid and radii | 4 px grid; 6 controls, 10 rows and inputs, 14 cards, 18 bubbles, full for pills (D-085) |

The map, in the terms of the room (D-082):

| Behaviour | What |
|---|---|
| Always present | the sidebar and the conversation; on a phone the sidebar becomes the page |
| Opens beside | the bot panel, following the selection, its tab in `?panel=` |
| Opens over | Settings, ⌘K, confirmations, New bot |
| Replaces the conversation | Search at `/search`, the Doctor at `/doctor`, a group room at `/g/$groupId` |
| Gets you back | browser Back and Escape, because every place has a URL |

Rules that keep it one room:

- **Nothing moves under the person's hands.** The composer keeps its screen position when a card arrives, a banner appears, the panel opens or the status line changes height; the transcript takes the change instead. A control that shifts mid-sentence is how a calm room becomes a busy one.
- **Nothing flashes except a change.** A background pulse is 600 ms in the bot's colour at 12% and nothing else animates with it (D-087).
- **One scroll region per column.** The transcript scrolls, the page does not; the panel's tab content and the Settings section body each scroll inside themselves.
- **No surface is a second product.** Every surface uses the nouns in [03](03-design-concept.md)'s mental model and no others, each placed by scope (D-083). The trust layer is the room's edge, not a console (D-089).
- **Layers are ordered and each is escapable.** Settings and the palette render in portals over a workspace that is `inert`; Escape closes the topmost layer only, so a sheet opened from the panel closes before the panel does (D-098, D-091).

What the eye lands on, in order: the selected bot's face in the sidebar, then the newest thing in the conversation, then the one card if there is one. The chrome recedes: no header bar, no tabs across the top, no footer buttons, no coloured icons. The one floating object on the main surface is the identity pill, and the chrome's only colour is indigo on links; a primary action stands out by contrast, not hue (D-1189).

## Every place has an address

TanStack Router, code-defined, one root route, one `Workspace` component whose view is chosen from the matched route id (D-082, D-898). The server's `SPA_ROUTES` list in `server/http/spa.ts` is checked against the router by `web/test/app/spa-routes.test.ts`.

| Route | View | Search params |
|---|---|---|
| `/` | the bots' room | `card?`, `panel?`, `settings?` |
| `/b/$botId` | that bot's conversation | same |
| `/b/$botId/c/$chatId` | a hidden or legacy thread, read-only if legacy | same |
| `/g/$groupId` | a group room; `/g/new` is the creation form | same, plus `panel=group` |
| `/needs-you` | Nothing: it goes to `/` (D-1137) | same |
| `/search` | search across the room | same, plus `q`, `kind`, `bot`, `person`, `artifact`, `when`, `by`; a conversation also takes `at` |
| `/doctor` | the Doctor, workspace owner only | same |
| `/sign-in` | sign in; invitations arrive as `/#invite=…` and keep the hash | — |

- **The conversation is the bot's page.** One conversation per bot and audience means the bot's address is the conversation's address (D-128, D-372). The per-bot conversations page is retired and redirects to `/b/$botId`; nothing links to it, and a legacy thread link still opens read-only with its banner (D-132). (Q136)
- **Bad parameters degrade, never crash.** `card` is capped at 200 characters; `panel` is one of the seven tabs or `group`; `settings` is one of the top-level sections, an inner page of one (`services`, `advanced`, `app-connections`, `voice`, `phone`, `web-search`, `home-assistant`, `apple-health`, `job-search`, `skills`, `secrets`), an old address (`permissions`, `trust`, which open Safety), or `menu`; every param is parsed `.catch(undefined)` (D-082).
- **One h1 and unique landmarks per route**, so a screen reader can name the place without the visual layout (D-112).
- **Restored state.** Returning to a conversation restores its scroll position and its draft; the sidebar's selected row and the panel's tab are in the URL; the panel width and the shelf open/closed flags are per browser, because they are preferences of a device, not of an account.
- **A route that cannot open keeps the room.** An unreachable bot or conversation moves the route to the bot (or to Home) and says why in a toast; an unknown address shows "There's nothing at this address" with Go to Botroom.

### Card anchors

A card keeps an anchor for its whole life: pending, settled, and linked from anywhere later.

| Anchor | Opens |
|---|---|
| `?card=<cardId>` | that card while it waits. After it settles: the line it left in the conversation, or, when it left none, the request's "How was this done?" sheet at that approval's line ([19](19-approvals.md), D-674) |
| `?card=cost-<runId>` | the request's "How was this done?" sheet at its cost line (D-673) |
| `?card=received-<id>` | a delivered result receipt |
| `?card=credential-<id>` | a credential request card |
| `?card=job-<id>` | a failed computer job's line in the status area |
| `?card=work-status` | the conversation's status line |

Opening one loads the transcript window around the anchor if it is above the loaded range, scrolls to it, pulses it once and moves focus to it. An anchor that opens the sheet scrolls to the reply of that request first. The anchor is the contract between a row, a notification, a receipt and the transcript, so a card keeps its id after it settles (D-093).

### What the shell reads, and what it never derives

The shell renders from the snapshot and the invalidation stream; it computes no state of its own that another surface also shows (D-055).

- `bot.activity` patches the face in place, so presence changes within a frame; the sidebar, header, room and panel all read the one derived presence (D-124).
- `attention.changed` moves the attention count, the row badges and the document title `(2) Botroom`.
- `settings.changed` refreshes names, the workspace audit and the appearance switches; `reset` refetches everything.
- A reconnect invalidates all queries and never replays an arrival animation; faces hold their last pose while the stream is down, because stale motion would lie (D-057).
- Heavy surfaces (the panel, the palette, groups, the Doctor, Settings) load on first use and stay mounted, so opening one is not a re-mount and the entry chunk stays inside its budget (D-066). A lazy surface shows a quiet placeholder of its own height, never a spinner (D-087).

## The sidebar is the roster

The front door answers three questions at once: who is busy, who needs the person, and what came back (D-090). It lists bots, never chats (D-372).

```
⌕ Search                          ＋
──────────────────────────────────
⌂ Home
♡ Doctor                        3
──────────────────────────────────
▌◖◗ ButlerBot          Submitting…
 ◖◗ DevBot  •          Needs your approval
 ◖◗ BudgetBot          Checking Gmail…
Groups
• ◖◗◖◗ The flat      Chef asks you
Working · 2
Alex                        ⚙
```

- **A recent bot row is 52 px**: a 32 px live face, the name at 14/500, one 13 px preview line, all three truncating. The preview is the activity label while the bot is active, otherwise the start of the bot's last message. A conversation has no title (D-1135), and a roster row answers "what did this bot last say", as a messaging app's list does (D-661). A failed bot names its reason in destructive text and the room's bubble says "Last run failed" (D-088).
- **Attention stays clear (D-774).** In a row, one small attention dot sits before the face. Dot color names the kind of attention, and the row's second line says what waits, in words (D-1113). The words may take two lines, so a narrow sidebar never cuts the number off (D-1137). The right side holds message time, with the row menu available on hover, focus or touch.
- **The selected row** takes `--accent` and a 2 px bar in the bot's colour. It does not expand. There is no "New chat", no conversation sub-list and no "All conversations" row, because there is nothing to list (D-090, D-372).
- **The desktop header** is one search row that opens ⌘K, a `＋` menu with New bot and New group, and the list's `⋯` menu with **Mark all as read** (D-1137). ⌘K has the same action.
- On the web, show conversations first. On desktop, put Connect apps, Doctor and Activity & logs as icon buttons in the fixed account row at the bottom, each with a tooltip; the rail stacks them above the account (D-1307). On phone web, keep them as rows after the bots and groups in the same scrolling area. Keep the account menu fixed at the bottom. On phone web, put the account initials, New, the list menu and Search in one fixed bottom row, in that order. Give Search the remaining width on the right. Centre its icon and label on a subtle fill (D-1232). Keep the controls clear of the home indicator and give each a target of at least 44 × 44 CSS pixels. On desktop, keep Search and the two menus at the top.
- **Nothing sits above the bots.** There is no "since you were away" card (D-1164). The sidebar's inline filter is gone: one workspace search box also runs commands (D-113). Settings has its own page filter (D-1234).
- **Home** is the room, lounge and all, and is a desktop row only, because on a phone the room is the top of the page (D-112); **Doctor** appears for the workspace owner alone with a small number while cases wait or a give-up is unseen.
- **Groups** follow the bots: overlapped 24 px faces (two, then `+n`), the name, the newest line, the same leading dot and waiting words as a bot row, a pin on a Kept group, and "Tidied groups (n)" at the foot when there are any (D-180). A tidied group that waits stays in the open list.
- **Working** is a shelf of its own with its own scroll, open by default: one row per bot with a run going (live face, name, elapsed, status line, and Stop on hover or focus on desktop, always on touch). A bot waiting on the person is not here, because it is not working. A group with a bot running is one row named for the group with its faces. A run that ends says "Finished" for 2 s.
- **Settled** is closed by default and holds hidden and legacy threads only, ten rows then "Show more". A desk is never resolved or hidden, so an empty shelf is not drawn (D-131).
- On desktop, pin the account row at the bottom: the avatar and name open the account menu, and the three places sit on its right. A name that does not fit is hidden, never cut off, so the row is icons only (D-1307).
- **Personal pins lead.** Bots that wait for the person follow (D-1140), then the others by their latest committed visible message, newest first (D-774). The account owns its pins. Reading never changes this order.
- **Collapsed**, the sidebar is a 64 px rail of faces with the badges on the face, and faces keep animating; ⌘\ or the button at the top toggles it. A face's tooltip names the bot and its badge. An open panel can hold the rail (the readable minimum in Layout); while it does, the rail offers no expand button and ⌘\ does nothing, and closing the panel gives the sidebar back. The selected bot, the panel tab, the draft and the reading position stay through the change.
- **A shared bot** carries a 12 px `Users` mark after its name, labelled "Shared with {name}" or "Shared by {name}" (D-355).

It is one Tab stop. Arrows and Home/End move inside it, crossing the section headings, and the stop is the open page's row, else the row last used, else the first (D-101).

> Opening a bot follows one rule from the sidebar, the rail, the room and ⌘K: the bot's oldest waiting card if one waits, else its one conversation at the latest message (D-1267). A card in another thread, such as a hand-off, opens that thread. A group opens at the question it asks you, else at its end. Opening the place that is already open does not move the person (D-1137). A waiting card lands with its buttons on screen and stays there while rows above it are measured; scrolled away from, the status line offers Show (D-1111). A failed reply shows in that conversation (`openBot` in `web/src/app/use-conversation-navigation.ts`, D-898).

What it should feel like: the column of faces is the only colour in the chrome, so the room is read before it is operated. A working face turns and the row's words say what it is doing; a bot that needs the person leans in and its badge counts up with one 200 ms spring; the rest of the list stays still. Selecting a row is a bar and a tone, not a highlight that covers the face.

### Personal pins lead and new messages rise

D-774 replaces the earlier fixed creation order. The list must answer "what came in most recently" without a search.
The reference principle is a messaging list: stable favorites, recent conversations, and a distinct mark for unread replies.
This keeps Botroom's quiet room, faces, preview line and existing attention markers.

The order is exact:

1. Pinned bots lead in ascending `pinOrder`. New pins append within that block. New messages never reshuffle its rows.
2. Unpinned bots whose signal is `approval` or `input` follow, then the other unpinned bots (D-1140). Each part is in descending `lastMessageAt`, from the normal visible direct conversation.
3. Bots without messages follow those with messages. Ties keep ascending creation time, then bot ID.

Both sent and received committed messages count. Streaming fragments count once when their message commits.
The source is the canonical journal entry's stored time and identity. A replay keeps that time and identity.
An attachment-only message counts. A failed local send does not. Imported history keeps its original recorded time.
Tool results, work status, typing, reactions, retries without a new message, receipts and settings never change rank.
No unread-first bucket overrides recency. Only a bot that waits for the person does, until it is answered (D-1140). The row's dot, words and number, and the count in the title, show older waiting decisions.
Groups stay in their existing section. Their hidden backing conversations never promote a direct bot row.

Only this account's normal direct conversation contributes. A private conversation visible only through owner inspection does not count.
Losing access removes a row immediately. Pin state and message times never leak through another account's snapshot or events.
The server returns the authoritative facts and sorted bot array to every client. Clients retain that order, including after reconnect.
A sparse transcript window, cached activity label or run-completion time is never a recency source.

The row keeps its current density. Add a muted message time beside the name and retain the preview below it.
Keep D-661's existing last-bot-reply preview. While active, the activity label still replaces that preview.
D-774 removes competing per-row number pills. A waiting row says what it needs in words (D-1113). The count is in the document title (D-1137).
One dot carries the current signal: blue for a new reply, amber for input, violet for approval, red for failure.
The preview keeps the bot's last words. Only work in progress, a waiting ask and a failure replace it: a waiting row says what it needs (D-1113), and a failed row names its reason (D-088, D-1112).
Hover and keyboard focus expose the dot's meaning. Screen readers receive the same label.
An ordinary read conversation has no dot. Reading clears a new-reply dot, while waiting and failure signals follow their existing lifecycle.
If several signals coexist, show approval before input, then failure, then a new reply. These priorities do not change message order, except that approval and input lead (D-1140).
In a row, reserve the right edge for the message time.
The row menu recedes until hover or keyboard focus on desktop, takes the time's place there, and stays reachable on touch.
Do not add a marker legend to the roster.
An accessible row name includes unread state, the waiting words once, pin state and message time without repeating every word twice.

### Personal pins share one heading (D-1242)

Use one angled pin beside Pinned. When both sections have bots, add a quiet divider and the Recent heading. With no pins, omit both headings. Each bot appears once.

On the web, show pins in pairs when two 162 px columns and a 6 px gap fit at the current text size. The list also needs 180 px of height, including 16 px of padding, to show the heading and the first pair. Each has a 68 px face, a centred name, up to two lines of preview and its own menu. Show the whole request when a bot needs the person. The attention dot sits at the edge of the face. Screen readers still get the time. Keep the space around the portraits clear. The [native conversation spec](../native-apps/blueprint/05-the-conversation.md) gives the sizes and preview rules for iPhone and Mac.

A single pin, an odd last pin and pins in a narrow or short list use full rows with 48 px faces. The collapsed rail keeps its 44 px targets and section break, with 38 px faces for pins.

Each row offers Pin to top or Unpin in its row menu. On small screens and touch devices, keep the menu button visible without hover. Give the button and Try again a touch target of at least 44 px. Make each menu item at least 48 px tall so a tap near Unpin stays clear of Clear conversation.
Web uses the existing menu pattern. iPhone and Mac use native menus and the same names.
Pinning never opens a conversation or sends a message. Unpinning returns the bot to its natural recency position.
On web, the row moves while the save is pending, subject to the row movement rules below (D-1178).
If the save fails, the web app restores the latest server order.
If the web app still shows a different pin state from the request, show the reason and offer Try again.
On iPhone and Mac, the row moves after the menu closes, the save succeeds and a fresh roster read supplies the order (D-NAT-147).
If the server response leaves the save uncertain, iPhone and Mac restore the previous pin state and read the roster again. Report success only if a fresh roster for the current account confirms the change. Otherwise offer Try again. Never repeat the write automatically.
Offline clients keep cached pins and explain that saving needs a connection.
Pin and Unpin need no confirmation dialog because they are reversible preferences.

A new message updates its unread marker and preview through the existing invalidation path, then moves the bot below pins.
Selection, a pending reply target, composer text and transcript reading position stay bound to the same bot ID.
Keep the focused row by ID. Do not recreate every row, reset list scroll, open the newest bot or mark anything read.
An open row menu, an active pointer gesture or a mouse that aims at the list (D-1116) defers row movement until it ends. The newest facts and markers still update.
Use at most the existing 180 ms quiet movement. Reduced motion applies the final order without travel.
Do not animate the whole roster on first load, cached hydration or reconnect.

> Shipped. `web/src/app/bot-pins.ts` orders the list and `server/bots/bot-roster.ts` stores each person's pins.

## The room at home

Open Home at `/`. Select a bot to open its conversation. On desktop, the header offers four rooms and a lamp switch. [Home](../../web/src/world/Home.tsx) stores the room in `sessionStorage` under `botroom.home.room`. The light override lasts only while Home stays mounted. The daily room and automatic lighting use the time zone of the device that shows them (D-1261).

On phone web, the room occupies `40dvh` above the list. If there are more than ten bots, [Home chooses ten](../../web/src/world/home-bots.ts) by priority. Requests for you come first, then failures, busy bots, waiting bots, completed work, dreaming, idle and offline bots. The selected bots keep their roster order. The count reads `+N more below`.

The furniture rule depends on the room’s height. Below 420 px, the room omits the espresso counter and armchair and keeps one TV pouf. See [Studio seating and lighting](03-design-concept.md#the-studio-uses-the-desk-and-sofa-in-the-background).

## The conversation surface

The conversation is the hero and the only surface with no substitute (D-095). It is a messaging app, not a coding agent's log: the bot says what it will do, does it, and comes back with the result (D-673, [03](03-design-concept.md)). So the conversation has two views. The default view is the design. Nerd view is a switch for a person who wants the details.

- **The identity pill floats** at the top centre. It holds the bot's face and name, one `⋯` control and the panel toggle, and nothing else (D-661). Clicking the face or the name toggles the panel at Details. `⋯` holds Share for a thread that can be shared and the other conversation actions. A conversation has no title (D-1135). A bot's own conversation is never shared whole ([06](06-the-conversation.md)). The pill answers "who am I talking to". On a phone a back arrow takes the left. The transcript fades under the pill from solid `--background` to the 64 px padding where the first message rests.
- **The header says nothing about length.** There is no strip, no count and no "condensed" label. Whether the model reads a summary of earlier messages is in the panel's Memory tab (D-670).
- **The transcript column** is at most 720 px and centred, with at most 150 entries in the snapshot. Older pages load as the person nears the top, back to the first message of the conversation, and the reader stays on the message they were reading. A real "Load earlier messages" button above the first loaded message is the keyboard and screen-reader way (D-095, D-670). A range that the model no longer reads looks the same as any other.
- **Landing**: always at the latest message; repeated for a moment while rows are measured, and stopped by the first wheel, touch, key or pointer press. A link to one card or one message lands on that instead (D-1267).
- **The earlier-unread pill** floats under the identity pill when unread replies are above the view: "12 earlier unread messages" with an up arrow. Choosing it goes to the "New messages" divider, loads up to it if it is above the window, and marks the whole conversation read (D-1286). A person who scrolls up instead reads the replies one by one, as they come into view. The pill goes once the person reaches the divider, and it stays away for the rest of that visit (D-1267).
- **Returning after time away**: there is no summary of time away. The rows say what waits (D-1164). What waits and how it is counted are [24](24-attention-and-notifications.md)'s.
- **Rows are virtualised** with measured heights and overscan 8. A row that mounts from a scroll does not replay its entrance, and the list carries no roles, so headings and landmarks are unchanged.

### Message rendering

| Element | Spec |
|---|---|
| The person's message | right-aligned bubble in the bot's colour, radius 18, at most 80% wide, 15/24; OKLCH-tuned fills pass `>= 5.4:1` WCAG and `>= 75 Lc` APCA (`>= 4.5:1` on 90%-opacity quoted replies, `0.85` opacity when superseded, `3:1` UI boundary with hairline borders on light `ivory` and `amber`, `>= 0.05` OKLab pair distance, and `>= 20°` from the destructive hue; D-086, D-NAT-205) |
| The bot's message | left-aligned, no bubble; a 20 px face at the top-left of a run; name and time on hover |
| Markdown | headings capped at 17 px, code blocks on `--card` in Geist Mono 13 with Copy and Save to Library, tables with hairlines, one sanitiser |
| Day separators | "Today", "Yesterday", a date; centred, 12 px muted, in the workspace timezone; every message carries `<time datetime>` |
| New messages | one thin `--info` rule with a label, once per visit, before the first unread reply, staying put while reading |
| Message actions | Copy, Listen, Reply and React lead a compact row of labelled buttons, with 44 px touch targets (D-759). Keep applicable web actions and More in the same lane. Older desktop rows appear on hover or focus. Phone rows stay available and retain their long-press menu. Time sits below the controls so reactions cannot crowd it off-screen. A reply's menu holds "How was this done?" (D-673) |
| Replaced turns | the earlier reply stays, dimmed and marked "Replaced by a newer reply" or "Replaced by your edit", with no actions; an edited message shows "Edited" (D-136) |
| Private files | The card shows the filename, size and who can see it. View PDF opens the document here. Download keeps the original. The Library opens a saved PDF by name. See D-1233. |
| HTML cards | A sandboxed opaque-origin document at a same-origin URL, with a title bar that offers Open full screen and a menu (up to 20,000 px tall; Markdown carries the main reply and recommendations, while `show_html` adds focused visuals, D-919). After a turn reads outside content, bot-authored scripts are blocked and the title bar says **Scripts off** while Botroom's fixed height-reporter script stays allowed by CSP hash so the card sizes cleanly (saved copies block all scripts, D-919). See [HTML cards](14-tools-and-connectors.md#html-cards-are-a-document-with-no-network) for sizing and controls (D-096). |
| Pages | one quiet row in the reply: the title, "Page" and Open. The page opens in a new tab on its own host, under a 36 px bar with the bot's face, the title, the version and a menu (D-582, [14](14-tools-and-connectors.md)) |
| Pictures | at most 360 px tall, radius 12 with a hairline, caption from the markdown title, loaded only through the signed server proxy; a failure is a quiet dashed line naming the picture and offering Open original |
| Video | a YouTube or Vimeo link alone on a line becomes a 16:9 card up to 480 px with a title, an optional signed poster and a link that opens the provider in a new tab (D-1183) |
| Failures | a bot-side row, face sad, the cause in plain words from the typed reason, the provider's error one disclosure deeper, Retry only where a retry exists (D-136, D-190) |

There are no branches (D-990).

Reply quotes one stored message inside the existing conversation. The composer shows a source preview and a separate Cancel reply button.
Sending keeps the quote separate from the person's new words. Selecting the sent quote returns to its source, including when an older page must load.
Reactions attach to that same message and sync without starting a bot turn. Recovery repeats the original choice, never a changed target or revision.
See [message actions](../message-interactions.md) and D-759.

### The default view: a conversation with a friend

The default view shows what a chat with a friend shows: what each side said, what the bot made, and the one thing that needs the person. How the work was done is not on screen (D-673). Reason: on 12 November 2026 one request showed twelve rows of machinery between the person's message and the reply, and the same request in Grok Bot showed none.

Every kind of row has one place (D-686). This table is the only list of them; other documents point here.

| Row | Default view | Nerd view | Rule |
|---|---|---|---|
| The person's messages | Shown | Shown | As in any messaging app |
| The bot's messages | Shown | Shown | At most three for one request: the plan, one progress note, the result. The plan sentence is the acknowledgement, so the two are one message. A question that needs the person does not count toward the three (D-660, [07](07-work-and-autonomy.md)) |
| What the bot made | Shown | Shown | A link in its message, or one quiet row for a page or a file |
| The one pending card | Shown | Shown | A question or an approval that needs the person, in the bot's own words ([19](19-approvals.md)) |
| The status line | Shown | Shown | "Reading the six listings…". Plain words, never a tool's name |
| A failure | Shown | Shown | One sentence, with the step that fixes it |
| A denial or a block | Shown | Shown | One line. A block is a step that the bot itself tried and the policy stopped. A host that a page loaded by itself is not a row here; it stays in Settings → Safety (D-651, D-674) |
| A lasting change the person made or agreed to | Shown | Shown | One short line with Undo: a grant, a saved memory, a changed setting. A grant names its scope as the grant sheet does: "You gave ButlerBot access to send to bills@westbridge.example for 30 days · Undo". A grant for one task ends "for this task". Undo revokes at once. A change made in Settings or in the panel needs no line (D-674) |
| The outside-content mark | Shown, in plain words with no counts: "From the web", "From your mail" | Shown, with counts and names: `Read: Calendar 3 · Mail 5` | One small mark on a reply that used outside content. Pressing it opens the sheet below (D-674) |
| Dreaming | Not shown | Not shown | Routine dreaming is silent; the panel's Dreaming row says it ran, and its undo is there ([11](11-dream.md), D-756) |
| Talk between bots | One quiet line, "3 messages with PA", which opens to show them | The same line, and the helper and teammate cards | [08](08-helpers-and-delegation.md) |
| A wake or schedule result | Shown | Shown | An ordinary bot message when it has something to say. A change to "waiting" posts nothing. A denial shows, and its steps are in the sheet |
| The work line, with steps and tool calls | Not shown | Shown | One for each request (D-659) |
| An answered one-time approval | Not shown | Inside the work line | "You allowed: …". The record is also in the sheet and in the Trust audit ([19](19-approvals.md)) |
| Cost and tokens | Not shown | Inside the work line | Cost only when money was spent (D-250) |
| The model route | Not shown | Inside the work line | Only when it moved ([13](13-models-and-providers.md)) |
| The plan and checklist | Not shown | Shown | "Plan ended · 13 of 20 done". The items are in the panel's Work tab in both views ([07](07-work-and-autonomy.md)) |
| Helper and teammate cards | Not shown | Shown | [08](08-helpers-and-delegation.md) |
| The memory-used chip | Not shown | Shown | "Used 2 notes" ([10](10-memory.md)) |
| Technical details | Not shown | One level under each line | Raw arguments, ids, hosts and byte counts |
| Compaction | Gone | Gone | The panel's Memory tab, under "What {bot} is reading now" (D-670) |
| Automatic permission results | Gone | Gone | The audit in Settings → Safety |
| Entry counts | Gone | Gone | Technical details in the panel |
| A paused guided setup | Gone | Gone | A row in the bot panel (D-1287) |
| Chapter titles | Gone | Gone | Gone |
| Text under the composer | Gone | Gone | A card says it at the moment it matters |

The mark stays for a reason that is about the person, not the bot. A reply is where outside words reach the person: a link from a mail, a price from a page. The person can act on them, and the mark is the one sign to treat them as coming from outside. A friend who tells you something they read online says so.

**One press shows how a reply was made, without the switch.** Every reply's menu has "How was this done?". It opens a sheet for that request: the steps in order, the approvals, what was read with counts and names, the cost and the model. A person who is curious once does not have to change a setting, and a person who is never curious never sees it. The sheet follows the audience rule of the work line: in a group, a member sees only what that member could see in Nerd view (D-355).

What the conversation should feel like: a chat with a friend who is good at the job. The person's own words are the colour, the bot's words are the paper, and the one card is the only thing with an edge. Sending feels heard, not submitted. While the bot works the screen is quiet except for the bot: one status line, with its face performing and its words changing in place, and no spinner anywhere (D-087, D-751). When the work is done, the result is a message, not a report.

### Nerd view: the details, for a person who asks

Nerd view is one switch in Settings → General, off by default for each account. It is also a command in ⌘K. It changes what the conversation shows and nothing else: not what a bot may do, not what is recorded, and not what the panel's Trust tab, the Trust ledger or Settings → Safety hold (D-673, D-674). It is one switch, not one for each kind of detail, because a page of switches is a settings page that nobody reads.

With Nerd view on, each request has at most **one work line** between the person's message and the bot's reply (D-659):

`Worked for 16 min · read 6 pages · made 1 sheet`

The budget is set for the whole request, not for each element, because twelve quiet rows are still twelve rows. Opened, the line holds how the work was done, in order, one line each:

- **The steps.** Consecutive tool calls between two bot messages are one group (D-094). Collapsed once finished, it counts what happened by kind in first-happened order ("Ran 2 commands · searched the web twice", "Used 1 tool · asked a teammate"), with steps still waiting or never run counted apart, and a state word first when the group did not finish normally ("Working", "Waiting on you", "Didn't finish"). Expanded, each step is one line with a state icon that opens Technical details; a `native_agent` step reads "Working in Codex on {computer}". The last row of the group whose step queued a job is that job's settled result, "Result came back", with the result in Technical details. While a group runs it stays open and its last line updates in place; there is no spinner anywhere (D-087).
- **The answered one-time approvals**, each as "You allowed: …" ([19](19-approvals.md)).
- **What the reply read**, with counts and names.
- **The cost**, when money was spent, and the tokens (D-250).
- **The model route**, when it moved ([13](13-models-and-providers.md)).

Technical details stay one level deeper.

While the bot works, the work line is the status line's twin: its words change in place and its count goes up. When the reply arrives it settles to the summary above. A request with no tool use has no work line at all.

Three rows keep a place of their own in Nerd view, outside the work line: the plan and checklist line, the helper and teammate cards, and the memory-used chip. Every row of the default view stays outside it too. A grant that outlives the request keeps its own line, and the work line counts it: "1 grant added", with a link to Settings → Safety.

A cost or a route change that the person must act on, such as a spent limit, goes to the attention list once, in both views. It is not repeated under every reply.

### The status line

On the web, a 12 px gap separates the status row from the composer. The gap stays when the row is hidden so the composer stays in place (D-922).

One line under the transcript and above the composer, in both views: a 40 px face, an activity label, and elapsed time only after 10 s. The line is 48 px high, and it keeps that height when it is hidden, so the composer does not move. Its words are "Thinking…", "Reading the six listings…", "Filling the form · 1m 12s", "Needs your approval", "Waiting for your decision", "Waiting for {computer}", "{computer} is offline" with an inline Cancel. While a card is waiting, the line says that the bot is waiting for the person and points to the card, wherever the card is in the conversation (D-673). A person's request shows no deadline message: when one slice ends the next one starts, and the line keeps saying what the bot is doing (D-681, D-689). It is a polite live region and the only place that announces a bot's state; it is hidden when the bot is idle, and it never uses a tool's name or a capability string where a person's words exist ("the email tool", not `tool:email`). A job no computer could run fails at once and reads "No computer can do this yet: it needs the email tool" with Set up a computer, for as long as it is the conversation's newest event and under ten minutes old.

**The line looks alive while the bot works (D-751).** The default view shows no step, so this line carries the whole sign of work. It shows it in two places:

- **The face performs.** It looks about, tilts, leans in, rocks and turns once in a while, and it is never still for longer than 1.2 s. It performs only while the bot is thinking, writing, working or helping. While the bot waits, the face is still. The beats, their times and the turn are in [04](04-bots-and-faces.md#the-status-lines-face-performs-while-the-bot-works).
- **A band of light crosses the words.** One band, about a third of the label wide, moves from left to right once every 1.2 s. The letters under it go from `--muted-foreground` to `--foreground`. The band runs in the same four states as the performance and in no other. A new label fades in over the old one in 160 ms.

Neither is a spinner. A spinner says that time is passing. This says who is working, and the words say on what.

Under reduced motion the face does not move and the band does not run. The elapsed time then shows from the first second, so the line still changes. While the stream is down the face freezes and the band stops, because stale motion would lie (D-057).

### Decision cards

One component serves every kind: approval, policy, narrowing, credential, intent question, guided setup, timezone, skill draft, schedule proposal and change, reminder, preference change (D-093). A dream digest is a transcript row and never a card ([11](11-dream.md), D-230).

- Anatomy: `--card`, radius 14, padding 16; a header row with a 20 px face, "{bot} needs your approval" at 13/500 and the time right; a title at 17/550; one or two lines of plain words; the exact action behind one closed disclosure; buttons right-aligned with the primary last.
- **One ask at a time.** A second card never lands on a live one; a guided setup or setup card waits behind any live approval, question, setting, credential, skill draft, schedule proposal or reminder (D-189).
- **Arrival** in the conversation the person is in: the row takes its full space at once. The card is revealed and rows below ease into place over 160 ms (D-1181). A pending card is a Tab stop and answers to 1–3 when focused. Arrival does not pull focus from someone typing (D-611).
- **Settling** gives the row its final height at once. A shorter receipt fades in place and rows below ease into their positions over 240 ms (D-1181). [19](19-approvals.md) states what each outcome leaves (D-674). The card keeps its anchor. Focus follows the line the card left, or returns to the message box if it left none (D-093).
- **While Botroom cannot be reached** every button is disabled, the title reads "Reconnecting…" and a visible line says the same; a stream that is down while the server still answers leaves them working.

## The composer

A pill-cornered card of at most 760 px that autosizes to 40% of the viewport. Enter sends, Shift+Enter adds a line, the IME guard holds (D-092).

```
  empty box:
╭──────────────────────────────────────────────────────────────╮
│ Message ButlerBot…                                           │
│ ＋   ■ Stop                                     mic  (voice)  │
╰──────────────────────────────────────────────────────────────╯

  after typing:
│ ＋   ■ Stop                                     mic   (↑)     │

  after the person changed this conversation's model:
│ ＋   {model} ▾   ■ Stop                         mic   (↑)     │
```

- **Two groups, one row** (D-924). The left group sets scope: ＋, a changed model, and a labeled Stop while work runs. The right group sends: the mic, then one round slot. The slot is voice mode while the box is empty and Send once there is text, so the thing you press to send is always in the same place. A send that is in flight keeps Send in the slot, so a second click cannot start voice mode.
- **The model shows only when it was changed** (D-661). While the conversation uses the bot's default model the composer shows no model, because the model is a fact about the bot and not about this message. The choice is in the ＋ menu and in the panel's Details. A changed model shows as a chip after ＋, because then it is a fact about this conversation, and on a short phone row the chip truncates first. A change applies to this conversation only, through `/api/preferences/change` with the revision it opened, and a running turn keeps the model it started with (D-151).
- **During a run.** Send stays visible in its usual position. It is disabled while the field is empty. The empty field says "Send another instruction while I work". Stop stays separately labeled at the end of the left cluster, away from Send. A send during a run is not refused and not queued: it steers the turn in order, says "Sent · the bot will read this next" until the next step consumes it, and shares the request's model and requester and the running slice's deadline and tool budget (D-135, D-689). Attachments and a model change are the two things that cannot steer, so the composer asks the person to wait or Stop first.
- **Attachments enter here and nowhere else.** ＋ offers "Attach files", "Files & retention…", "Run on a computer…", "Schedule a task…", the model for this conversation and its thinking level (D-1296). A sent message shows its photos above the words, and other files by name (D-1297). The file list shows "In this chat". Choose a PDF by name to read it here. "How files are kept" starts closed. PNG and JPEG up to 4 MiB, UTF-8 text up to 256 KiB, and PDF, DOCX, spreadsheets and other files up to 25 MiB on the metadata-only path of D-726; four files per message, one upload at a time ([06](06-the-conversation.md)).
- **A failed send keeps the draft.** A lost connection says so and waits for the bar; a server fault says "Couldn't send. Your message is still here." with Send again on the same `requestId`; a specific refusal is shown as the server worded it. Each of these notices can be dismissed, and the words stay in the box (D-1287).
- **A reload during a send asks before it offers the draft again.** The draft keeps the send's `operationId` and text. After a reload the composer reads that operation's receipt (D-050). If it landed, the draft clears and the transcript shows the message. If it was not found, the draft stays with "Your last message didn't go through. It's still here to send." If the read fails, the draft stays with "Your last message may have gone through." and Check. In each case a resend of the same text reuses the key, so the server can't admit it twice. The draft is never cleared before the server confirms (D-525).
- **A message shows as soon as it is sent** (D-1110). The bubble says "Sending…" and then "Sent" until the transcript holds the message. The box looks empty, and words typed now are a new message. The stored draft keeps the sent words until the server confirms, so a failure or a reload gives them back.
- **Where it cannot send**, it says why and offers the way out: a group's bot thread reads "Replies to {bot} go through {group}." with Back to {group}; a bot seen only through a group reads "Only {owner} can start new conversations with {bot}."; an unshared bot stays readable; a settling thread is read-only with "This thread is read-only until it's settled"; a legacy chat has no composer at all (D-132).
- **Dictation and voice mode** are the mic and the round slot in the right group; the draft is what dictation writes into and nothing is sent for the person (D-252, [22](22-voice.md)).
- **@ asks for a bot** (D-924). Typing `@` at the start of a word opens a list of the other bots above the box, with faces, filtered by the start of any word of the name. ↑ and ↓ move, Enter or Tab picks and writes `@Name `, Esc closes the list and leaves the text. The field stays a textbox and points at the list with `aria-activedescendant`. In a group the mention addresses the bot ([09](09-group-chats.md)). In a one-to-one conversation `@Name` is plain text in the message; the bot's prompt already lists the workspace's bots and offers `message_bot`, so it can ask that teammate.

- **↑ recalls what you sent** (D-924). In an empty box, ↑ fills it with your last message in this conversation, and each further ↑ goes one older. ↓ goes newer, and past the newest it returns the draft you had before. Typing ends the walk and keeps the recalled words as your draft. Inside a multi-line message the arrows move the caret until it reaches the first or last line.
- **Deep-link draft prefill.** Opening `/b/$botId?draft=...` prefills the bot's composer on desktop and mobile web and removes the `draft` query parameter once consumed (`web/src/routes/workspace-search.ts`, `web/src/app/use-deep-link-draft.ts`).
- **Needs you bar with 1-click Dismiss.** Pending ordinary conversation questions (`conversation_requests`) show a concise, question-first summary (`shortSummary` / `questionSummary` in `web/src/transcript/pending-feedback.ts`, up to 68 characters on word boundaries) beside **Review** and a 1-click **Dismiss** button (`web/src/chat/StatusLine.tsx`, `POST /api/v1/chats/:chatId/conversation-requests/:requestId/dismiss`).
- **No text sits under the composer** (D-661). "Enter to send" is the send button's tooltip. What a bot may do is said by a card at the moment it matters, not by a footnote, and what a model's provider receives is said in the model picker ([13](13-models-and-providers.md)).

## The bot panel

One bot's context in one place beside the conversation. 380 px by default, opened by the info button, ⌘. or the bot's name; its tab is `?panel=`; Esc closes it only when it is the topmost layer (D-091, D-1211).

Header: a compact horizontal hero (`PanelHeaderBar`) with a 52 px live face on the left (with an edit icon on the face itself for the bot's owner), the flush-left name and semantic status dot beside it, and icon quick actions (`Share`, `Close`) on the right. The six tabs sit on one horizontal row with zero overflow, live badges (`Work` waiting count pill, `Computer` live emerald dot), and a hairline divider beneath them. The active tab is a neutral pill on `--accent`; the bot's colour stays on the face, so the panel stays quiet (D-1213).

Rejected: the earlier seven-tab list that gave Requests its own tab and surfaced unintelligible `"Results you haven't seen"` delegated child-chat links with no way back, the 229 px centered-avatar header void, and stuffing schedules, event triggers, deliveries, dreaming, calls, meetings, computer status, and safety into Details (D-1211, D-1213).

| Tab | What it holds |
|---|---|
| Details | At-a-glance 3-column live overview strip (`Work`, `Memory`, `Computer`) with subtle active state tints, unified Role card (editable 3-line `Instructions` with optional `Compass` setup strip tucked underneath), Configuration (former names, aligned single-line `Default model` and `Voice` rows, and `Skills` count with enabled name chips), and a quiet footer row (`Activity & logs` link to `/logs?bot=<id>` and `Delete this bot`; plus `Clear conversation…` and per-bot mute toggle on Apple) |
| Memory | Search bar with direct 1-click `+ New` note button, compact un-compacted reading notice (expanding to full compaction summary when condensed, D-670, [10](10-memory.md)), Knowledge notes in a unified hairline group with count and inline category badges, removable facts, proposals, Export, Rebuild index, Restore, and Dreaming (`This conversation` exclusion, `Dream now`, and the last dream report with Undo; nightly schedule lives in Settings → General) |
| Work | Highlighted pending items waiting on you for this bot (never `"Results you haven't seen"`), compact open work, watches, Schedules (direct `+ Schedule a task…` without empty placeholder noise), and Event triggers (one `+ Add trigger…` menu without empty placeholder noise) |
| Library | What the bot produced, grouped Today / This week / Earlier on the unified group surface, with the bot's pages in their own group and a calm borderless empty state |
| Computer | Live 16:10 cloud desktop and Take over first (single-line status bar with live dot, icon-only full screen control, and folded help disclosure), unified computer state and `Computer details` group with Stop confirmation, active jobs with human-readable approval status (never raw policy UUIDs), Run on a computer, Start a clean session, and recent jobs (workspace cloud minutes and Private network CIDR ranges live in Settings → Computers) |
| Trust | 3-tile `What {bot} can do` posture summary with expandable chevron indicators and evidence drawer, `Can reach` grants (directional send/read icons, single-line metadata, `All bots` badge on read-only workspace grants, and `Revoke` on per-bot grants), Rules (this bot's Permissions sheet), compact `This chat read`, `Last crossings` with semantic Blocked/Allowed badges, and Manage in Settings → Safety |

- **Details rows are Settings rows**: label left, quiet control right, one muted help line only when the consequence is not obvious. Each row opens a sheet; a person's own bot renames inline, and a name still used elsewhere offers "Update mentions…" with a switch per place, never rewriting knowledge or history (D-126).
- **Live conversation actions stay in the conversation**: Call `{bot}` sits as a quiet phone button in the conversation header, and Capture meeting lives in the composer `+` menu alongside Run on a computer and Schedule a task. Non-desk chats without a live parent bot or group show a `Back to {bot}` link in the header so a person is never trapped in a child thread (D-1211).
- **Dedicated Activity & logs page (`/logs`)**: reachable from the left sidebar, the command palette, and each bot's Details tab (`/logs?bot=<id>`). Filterable by bot and category (`All`, `Deliveries`, `Requests`, `Calls`, `Meetings`, `Activity`), holding recent deliveries, past requests (with question feedback and pagination), outbound and voice calls (with live listen, takeover, whisper, hangup, and transcripts), captured meetings (with guarded delete confirmation), and workspace activity with a raw activity log disclosure (D-1211).
- **Work is the open-loop ledger, not a checklist beside it.** Each row in **Open work** (`web/src/panel/work/WorkTab.tsx`, `web/src/panel/work/WorkControls.tsx`) leads with the title, status badge (amber pill for `blocked`), a concise one-line status lead, and **Pause** beside its explicit helper text ("Stops automatic checks until you resume"). Internal ledger fields (`Done when`, `Next`, full `Waiting on`, `Watching`, `Evidence`, authority, and last-updated metadata) stay collapsed inside a native `<details><summary>Details</summary>` disclosure; a separate closed disclosure holds finished and cancelled items. Statuses are `open`, `waiting`, `blocked`, `done`, `cancelled`; done needs evidence, cancelled needs a reason, and an update that changes nothing does not bump the revision (D-164). The tab is the bot's ledger across its private conversations, so it does not depend on which conversation is open, and it says in one line that it is bookkeeping, not permission. The plan and checklist line that Nerd view shows in the conversation is a view of the same active items, so the two surfaces can never disagree (D-163, D-188).
- **Memory holds the record of a cut and Dreaming.** "What {bot} is reading now" says whether the model reads a summary of earlier messages, what each cut covered and kept, and its quality. It is here because the conversation never shows a cut (D-670, [06](06-the-conversation.md)). Dreaming sits below Knowledge because it reconciles the bot's notes.
- **Library never asks.** A file a tool returned in a turn, and anything kept with `save_to_library`, lands here; a removed link leaves a tombstone so the bot does not re-add it, because a Library that silently refills is a Library nobody trusts (D-486).
- **Computer is the only place a person sees a live desktop.** While a bot computer is under bot control the screenshot carries "{bot} has control · Take over"; Take over pauses the bot's input and gives the person control. The bot's lease and deadline survive, its job waits, and control returns when the person hands back or after 5 minutes of their inactivity (D-381, D-442, [17](17-browser-and-desktop-use.md)).
- **Trust is computed, not a badge.** "Can read private data / untrusted content / send out" is derived from the bot's tools, grants and computers, and the grant rows carry Last used and Revoke (D-089, D-393, D-435). The panel's Trust tab is the threshold seen from the room's side: it states what this colleague may reach, never a score.
- **Empty and error states are the shared pattern**: a large face, one line, one action. A failed load offers Try again; a refused pause says "Couldn't pause this schedule." with Try again and the server's plain reason.
- **On a phone** the panel is a bottom sheet at 90% height, with the six-tab row on one horizontal line at its top and the same content order. Legacy `?panel=requests` links redirect cleanly to `work`.

What it should feel like: a shelf pulled out of the wall, not a page. It slides 12 px and fades in 180 ms, the tab content cross-fades, and the compact horizontal hero at the top leaves room for the bot's dossier without scrolling. Everything under it stays quiet, because the panel is where a person checks and corrects, not where they work.

## Settings has nine sections in one drawer

Settings is a modal 880x640 centred over an `inert` workspace, addressed by `?settings=<section>` on whatever route the person was on, so closing returns exactly where they were with focus back on the control that opened it (D-098, D-099).

This is the canonical list. It is defined here once and code follows it (D-395).

| # | Section | Owns | Rule |
|---|---|---|---|
| 1 | Account | the account card and sign out, passkeys, password, household invite, a "Shared with your household" list (owner only) with one switch for each key the household can use, and the server origin and addresses the app answers on, read-only | every entry names the address it works on (D-111); a key is added on the page of what it unlocks, and the household switch is only in this list (D-897) |
| 2 | General | appearance (theme, accent, reduce motion), Nerd view (off by default, D-673), install on your phone, device notifications, iPhone calls for your account and urgent calls for each bot, workspace timezone, dreaming for the whole workspace, and a row to Services & technology; a row to Advanced shows only while Nerd view is on | the only place a workspace-wide setting lives, with its last change and Undo beside it |
| 3 | About you | the account-scoped profile every bot reads in a private conversation, its switch, entries by category, export, and a row to the bot panel's Memory tab, where each bot's own notes are | sensitive categories are labelled, and each entry has a Why button (who, where, when, the person's words) and an inline Forget that names what it removes (D-216, D-960 to D-964). Below 640 px a line shows Why and one More menu that holds Pin, Edit and Forget (D-980) |
| 4 | People | contacts, aliases and relationships | each person manages their own contacts at `?settings=people` |
| 5 | Models | the person's ChatGPT sign-in, OpenRouter key, custom providers (Ollama is a preset), the models in the pickers, default, fallback and background models in one block | one picker over every provider the account has, grouped by who pays (D-242); the OpenRouter limit lives in Usage & limits (D-895) |
| 6 | Tools | every tool a bot can use beyond conversation, each with its status and where it is set up: App connections, Web search, Voice, Phone, Home Assistant, Apple Health, Job search and Skills as inner pages, Pages, the status of tools on your computers (the server's own, and one row per computer with its tools and how many are on, D-564), and a link to Computers | a tool is a capability, not a product area: a tool with settings of its own gets an inner page with its own `?settings=` address, any other tool gets a row, and no tool gets a top-level section (D-559) |
| 7 | Computers | the account's own computers with status, access level and tools; Add a computer; cloud desktops; the coding agents on those computers and whether each is signed in; connector sign-in and access beside the computer that has its CLI (D-436) | only your own computers, and raising access always confirms first (D-283) |
| 8 | Safety | what may run without asking, in four lists: the auto-review switch and one Rules list (command rules and the rules a person writes, with search), one Allowed list of every grant with Revoke (destination grants with Last used, and file access), a row per computer showing its access level and linking to Computers, and one audit with kind, bot and date filters. Keys and passwords is its inner page | one section answers "what can my bots do without asking me", so the permission groups come first and the trust groups follow; every rule names its bot, action, decision and resource, and nothing is allowed by wildcard (D-411) |
| 9 | Usage & limits | a month view, spent and limits first, then day by day, the top bots, by job, the most expensive runs, the overall limit | never another account's spend, and never a per-person breakdown (D-250, D-251) |

In People, search filters the list without limiting who can receive a merge. The target keeps its name and existing relationship. A merge keeps the source name as an alias, combines distinct aliases and notes, and removes the source in one transaction. Renaming keeps the previous name as an alias. Adding a matching name or alias combines notes instead of replacing them. Editing an existing record can replace or clear its notes.

If those changes would drop text or aliases, Botroom leaves the records unchanged and explains what to shorten. The limits are 20 distinct aliases of up to 60 characters each and 2,000 characters of notes including the separating line break. A name may have 80 characters, so keep a longer name as the main name and add a shorter alias.

D-863 reduced the original twelve sections to eight. People is the ninth section. Permissions and Trust became Safety; Secrets became Keys and passwords, an inner page of Safety; Skills moved under Tools; the connection addresses moved from Advanced to Account; Advanced became an inner page of General; "Coding agents on your computers" moved from Models to Computers; Usage & limits was renamed. The old addresses `?settings=permissions` and `?settings=trust` still open Safety (`ALIASES` in `web/src/routes/sections.ts`).

Tools has eight inner pages (`web/src/routes/sections.ts`). Each keeps its own address and appears only inside Tools:

| Inner page | Address | Owns | Rule |
|---|---|---|---|
| App connections | `?settings=app-connections` | the person's Google and GitHub accounts their own bots read. the person chooses Google services here and approves access in Google (D-910) | one account's connections, never another person's |
| Web search | `?settings=web-search` | the person's search key, its price, this month's spend and monthly spend cap (per-reply and per-request count limits were removed by D-913) | one key per account, never the workspace's (D-259, D-913) |
| Voice | `?settings=voice` | the person's dictation and read-aloud providers, their keys, voice and speed, automatic reading, this month's speech spend | a provider without a data agreement stays owner-only (D-253) |
| Phone | `?settings=phone` | outbound phone calling provider configuration and calling rules | owner-scoped outbound calling guardrails |
| Home Assistant | `?settings=home-assistant` | the person's Home Assistant address and long-lived access token, with the link to their own token page and the steps to create one | one token per account, checked with Home Assistant before it is saved and never shown to a bot (D-566) |
| Apple Health | `?settings=apple-health` | sync status, push webhook URL (`brh_` token), per-metric source priority (Apple Watch vs Fitbit Air), fitness focus, and disconnect/delete controls ([connect Apple Health](../apple-health.md)) | private per account; never shared in group or shared chats |
| Job search | `?settings=job-search` | the person's Firecrawl key, saved to the vault as `firecrawl_api_key` for `api.firecrawl.dev`, which Keys and passwords does not list (D-897) | one key per account; a bot still asks for it in the chat when none is saved |
| Skills | `?settings=skills` | the account's own skills, their files, import | a skill is text, never authority (D-231) |

General has two inner pages. **Services & technology** (`?settings=services`) lists every outside service, what each receives, whether it is on for this account, its DPA and privacy links, and the technology Botroom is built on. A link appears only after someone opened it and it showed the named document. `outside-services-catalog.ts` owns the list. **Advanced** (`?settings=advanced`) holds the activity log, API tokens (each person's own, D-897), the approval numbers and diagnostics; host plumbing is demoted here on purpose (D-083), and a tool's status is in Tools, not here (D-559).

Safety has one inner page, **Keys and passwords** (`?settings=secrets`): the account's vault rows that a bot uses on websites, add, replace, edit scope. A tool's own key (OpenRouter, web search, voice, Home Assistant, Firecrawl, Artificial Analysis) lives on that tool's page and is not listed here. Its activity is in the Safety audit. It never shows a value and never another account's secret (D-348).

`menu` is the phone's section list, a state of the same modal, never a ninth section.

Rejected: the earlier seven-section list (General, Account, Models, Computers, Permissions, Skills, Advanced), which buried Voice, Web search, Usage, Secrets, Trust and About you inside other sections; and separate Notifications, automatic-title and subscription dialogs, because a person looking for a setting should not have to guess which window it lives in (D-098).

Rules for every section:

- **Rows grouped in cards**, label left, quiet control right, one muted help line only where the consequence is not obvious; faces appear only in a row about a bot; destructive rows are outlined destructive buttons behind an AlertDialog that names what is lost (D-098).
- **No dead ends** (D-099): a field that needs something elsewhere carries a link and short steps; a failed load keeps Try again; a refused value stays in the field with the reason; a stale revision says "This changed somewhere else" with Reload and overwrites nothing; a disabled control says why, including when only the owner can act.
- **Long lists are inner lists** with their own search (rules, audit, passkeys, secrets), so the section does not become a page.
- **New rule, Inspect guidance and Add a computer are inner pages**, not stacked sheets, because a second modal behind a modal is how a person loses the way back.
- **Picking a section moves focus to its heading**, so only the selected item looks selected; opening at a section lands on that heading.
- **An inner page of a section has its own address but no row in the section list** (D-559). The list marks its section as current. A quiet link to its section, with a left chevron, sits above its heading, and on a phone the header's back button goes to the section, not to the menu. Going back lands on the section's heading. Switching pages replaces the history entry, so browser back still closes Settings.

On a phone Settings opens as a full-screen sheet with the section list first. The three groups are Personal, App and bots, and Access and spending (D-1234). Each phone row gives short examples. Search settings stays at the bottom of the list, above the safe area and the keyboard. Opening Settings leaves the keyboard closed. On desktop Search settings sits above the same groups in the sidebar, with icons and names only. The sidebar scrolls independently of the current page.

Search settings filters the registered pages by name, parent, examples and keywords. It uses the palette’s matching rules. Exact names come first, then title matches. A matching inner page shows its parent. Enter opens the first match. Returning to the list restores the filter and the selected row. Escape clears a visible filter first. Closing Settings ends the visit and clears the filter.

## The command palette

One workspace search box that also runs commands, and the only place a shortcut is shown beside its action (D-113).

| Group | Contents |
|---|---|
| Bots and groups | a bot's face and name, with what it is doing now; Enter opens the conversation. A group by its name; Enter opens the room (D-412) |
| Search | results from the lexical search over messages, decisions, work, artifacts, knowledge and constraints, grouped by kind and date, opening at the entry's anchor (D-147) |
| Actions | New bot, Mark all as read, Open Settings → {section}, Toggle bot panel, Toggle theme, Toggle Nerd view (D-673), Dream now ({bot}), Dream all bots (which becomes "Stop dreaming all bots" while running), Keyboard shortcuts, Open the Doctor (owner only) |
| Ask {bot} directly | "@{name} …" plus Enter sends the typed message to that bot's conversation, creating it if needed, and reuses the `requestId` on retry |

- **Filtering is ours**: every typed word must appear in the bot's or the group's name, in any order.
- **Per-bot actions** are for the open bot while nothing is typed and for every matching bot once a word is typed.
- **"@Name message"** matches the longest bot name followed by a space, so "@Job Finder …" is not a bot called "Job".
- **What is not here**: a Chats group listing several threads per bot, "New chat with {bot}", and the sidebar's inline filter. The first two are the chat list returning through the palette (D-372, D-412); the filter was the same search in a second place (D-113).

It is one lamp turned on: 200 ms in, 140 ms out, scale .98 to 1 with a fade, the results list stable under the caret, and the room dimmed but not gone.

## Keyboard

Everything can be done without a mouse, quickly, with focus always visible (D-100, D-101). One registry owns the window listener, one catalogue describes every shortcut once, and the help sheet, the tooltips and `aria-keyshortcuts` all read that catalogue.

### Global chords

| Keys | Action | Note |
|---|---|---|
| ⌘K | search and commands | works over a layer and from the message box |
| ⌘/ or `?` | the shortcut sheet | `?` only outside a text field with nothing open |
| ⌘, | Settings | |
| ⌘. | bot panel | focus goes to the selected tab and returns on close |
| ⌘\\ | collapse the sidebar to the face rail | |
| ⌘N | New bot | best effort: some browsers keep it for a new window, so ⌘K and the ＋ menu always work |
| ⌘I | write a message | the composer takes focus |
| ⇧⌘L | go to the bot list | lands on the open conversation's bot row, else the row last used |
| ⌘1–9 | select a bot by its position in the list | |
| Esc | close the topmost layer | |

`$mod` is ⌘ on Apple platforms and Ctrl elsewhere, resolved once and displayed in the order ctrl-opt-shift-cmd. A catalogue test refuses the chords the browser or the OS owns (⌘T/W/N/L/R/Q/P/F/D/S/H/M), because a shortcut that never fires is a lie in the help sheet.

### Keys inside a surface

| Where | Keys |
|---|---|
| sidebar, a panel list | ↑ ↓ Home End, with the list as one Tab stop |
| the message box | Enter sends, Shift+Enter adds a line; `@` opens the bot list; ↑ in an empty box recalls your earlier messages and ↓ walks back to the draft |
| a question's answer box | ⌘Enter saves |
| a focused card | 1 2 3 press the button that shows that number |
| the transcript | ↑ ↓ Home End between messages; C copies, R regenerates the latest reply, E edits the person's latest message; Esc returns to the message box |
| any layer | Esc closes the topmost, then the one under it |

A character key never fires in a text field, in an IME composition or on auto-repeat; a chord still does (D-102). A shortcut that cannot run does nothing at all: pressing R on an old reply presses that reply's own disabled action rather than starting something new.

### The fast layer

Planned after the everyday map is complete (D-100): go-to sequences (`g h` home, `g s` Settings), bot switching by ⌥↑/⌥↓ outside text fields, jump to the newest message, Stop a run, and a hint overlay that shows the keys of the surface in front. Character-key sequences ship only with a per-browser "Only use shortcuts with ⌘/Ctrl" switch, because WCAG 2.2 requires an off switch, a remap, or activity only on focus (D-102). (Q31)

Nothing that a person cannot invoke from a menu is bound to a key alone, and no key is documented unless it works: the sheet is generated from the catalogue, not written by hand.

**Retired with the chat list**: ⇧⌘O new chat with this bot (D-372, D-132), the ← → pair between a conversation row and its Close/Reopen action, `g c` for the conversations page, and `E` to settle a row in the bot list, because the bot list has no conversation rows and a desk is never settled (D-131).

## The phone

The same app in one column, one level per screen, with the same words and the same cards (D-112).

- **Home** is the room at 40% of the height above the bot list; the list is the page's `<main>` with an sr-only h1 "Bots", and the dream-all line sits above it.
- **Opening a bot pushes its conversation.** Back goes one level, and no screen strands a person: every phone screen has a back arrow in its pill or header, and browser Back does the same.
- **The panel** is a bottom sheet at 90% height with the tab row at its top; **Settings** is a full-screen sheet with the section list first.
- **Cards** stretch full width and stack buttons with the primary on top. On short phones, put the secondary action on the left and the primary on the right when both fit. Keep the stack for longer labels, extra actions or destructive choices (D-1230).
- **The composer** stays above the safe-area inset. Voice mode sits above the controls. On short phones, the empty direct message field shares a row with Add, Dictate and Voice. Give the field its own row when someone types or needs extra controls (D-1230).
- **There is no hover**, so message actions are on long-press: an older message shows only the more button, and a long press opens a bottom sheet unless the press started on a link, a code block or selected text, or the finger moved.
- **Targets are at least 44 px**, including a how-to link in a card.

## States: empty, loading, waiting, failed, disconnected

One pattern per situation, so a new surface reuses instead of inventing one of its own.

| Situation | What the person sees | Rule |
|---|---|---|
| First open, no bots | a 160 px face seeded from "your first bot" blinking in the centre, "Who's on your team?", an inline name field; typing reseeds the face; Enter creates the bot and opens its conversation in one step | "Add what it's for" is the only extra step, and it is optional (D-125) |
| No model to start on | the form says which model a new bot will use; with none, the owner is sent to sign in to ChatGPT and anyone else is told to ask the owner or add an OpenRouter key or another provider | never a silent failure on the first message |
| Empty conversation | a 160 px face, "What should {bot} do?", three starter chips from its responsibility and open work | the composer is already focused |
| Empty list or tab | a large face, one line of invitation, one action | Library: "Files {bot} finds or makes appear here."; Computer: "{bot} isn't using a computer" with a link to Settings → Computers |
| Loading a lazy surface | a quiet placeholder of the surface's height | nothing in Botroom spins (D-087) |
| First load failed | "Try again" and "Copy error details" | the person stays inside the app (D-103) |
| A render fails | a crash page with Reload and Copy error details | there is no classic fallback to fall into (D-103) |
| A route cannot open | the route moves to the bot or Home, and a toast says why | the workspace is never lost to a bad link |
| An address does not exist | "There's nothing at this address" with Go to Botroom | a real 404, not a blank page (D-065) |
| Stream dropped | one slim bar under the header, "Reconnecting…" with a countdown and Retry now | faces freeze in their last pose so stale motion never lies; buttons that write wait for the bar (D-057) |
| Signed out | the sign-in page, with the address remembered | a 401 is the only thing that navigates away |
| A query 404s or a stream is missing | the surface shows as unavailable with Try again | no polling fallback |

The waiting states are part of the same language: "Thinking…" within a frame of the send, "Working" with one line changing in place, "Waiting for the {computer}" with the face showing its orbit, "Dreaming · reading 4 conversations", "Patient" while a schedule is due later. Waiting is never narrated as progress and never shown as completion (D-160).

## Accessibility

Accessibility is a gate, not a checklist at the end: the rung's journeys are walked by keyboard and read against WCAG 2.2 AA before it ships (D-101).

- **Focus is the system ring**, `--ring` at 60% of the foreground, 2 px, at least 3:1 on every surface, and it is never the bot's colour (D-084). Focus is always drawn, including on a card that has just settled and on the row a page opened at.
- **The skip link** is first in the page, visible on focus, and moves focus to `main`.
- **Lists are one Tab stop** with arrows inside; the transcript is a focusable region named "Messages"; a pending card is a Tab stop with its 1–3 hints while focused.
- **A layer moves focus in and gives it back** to the control that opened it; the workspace behind is `inert`, not merely hidden, so nothing behind Settings or the palette can be reached.
- **A face is an image with a name**: `role="img"` with `aria-label="{bot name}, {status sentence}"`, and state changes are announced only for the selected bot through the status line's polite live region, never per face (D-124).
- **Colour never carries meaning alone**: a count is also a number in an aria-label, unread is also a word in the row's accessible text, and a row's words say what its dot means.
- **Text meets 4.5:1 and non-text 3:1** in both themes; every bubble chooses ink or paper and shifts its tone when it must (D-086).
- **Reduced motion** removes every translation, scale and rotation, changes heights at once, shortens fades to 80 ms, keeps each face's eye shape and drops body motion, and rests every bot in the room; it is a Settings switch as well as the system setting (D-087).
- **One h1 and unique landmarks per route**, and the document title carries the attention count as `(2) Botroom`.

Open questions the gate leaves us with: composer autofocus on a first desktop visit puts the skip link behind the first Tab, a few light-theme contrast misses are still open in the current build, and no screen-reader pass has been run. An agent runs a VoiceOver pass before the keyboard rung closes; NVDA is not run (Q33).

## What has no place in the workspace

Left out on purpose, with the reason, so it does not come back by habit:

- **A chat list, a New chat control, a per-bot conversations page, a chapter header, an archive**: one continuous conversation per bot is the product, and every list of threads is the old model wearing a new name (D-128, D-130, D-132, D-372).
- **A conversation menu that lists conversations**; the pill's `⋯` opens title and history and the conversation's own actions, not a switcher (D-146, D-661).
- **A row of machinery in the default view**: a tool call, a step count, an answered one-time approval, a cost, a model's name, a "condensed" divider. Each has one place in the table of rows, and none is in a chat with a friend (D-673, D-686).
- **A Send that is refused during a run**; the second thought steers the turn instead (D-135).
- **A second card on top of a live one** (D-189).
- **A workspace activity log, the local-tools list, the vault's "not enabled" section, footer button rows and letter avatars** on the everyday path; the first two are in Settings, the rest are gone (D-083).
- **A security console, a trust score, a vault door**; the trust layer is a threshold on the room's edge (D-089).
- **Spinners, emoji icons, `window.confirm` and `prompt()`, and a bot-coloured focus ring** (D-084, D-085, D-093).
- **A second workspace search box, or a search that only matches titles** (D-113, D-147). The Settings filter searches only the pages in that drawer (D-1234).
