# 08: The Mac app

> Main D-774 supersedes earlier roster-order and per-row marker rules in this document.
> Personal pins lead, then newest committed messages. Reading never changes rank.
> Use the same server facts and Pin to top/Unpin actions on iPhone and Mac.
> Use one leading status dot: blue reply, amber input, violet approval, red failure.
> Keep the actual preview when nothing waits. A waiting row says what it needs (D-1113, D-NAT-179). No per-row number pill.
> Preserve reading position, drafts and focus.
> [Shared roster specification](../../blueprint/05-workspace.md#personal-pins-lead-and-new-messages-rise).


The Mac app is a native Mac app, not a web page in a window. It uses the system's sidebar, toolbar, menus, Settings window, notifications and keyboard, and draws Botroom only inside them: the palette, Geist and the faces ([03](03-design-concept.md) principle 3, D-NAT-014). Grok Bot's Mac app is the reference for structure and feel (D-NAT-003): three calm columns where the bots carry all the colour, a shortcut for everything, details beside the conversation. Grok Bot is Electron with custom everything (ledger G1); Botroom takes its structure and leaves its chrome.

The Mac adds what the iPhone cannot: the room at the edge of the screen. A face in the menu bar, a quick panel one keystroke away, and a bot in its own window (D-NAT-023). The Mac app is a client only. It never runs a computer, never acts as a worker and never holds Botroom Helper's privacy grants (D-NAT-031, D-041).

## The main window is three columns

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ ● ● ●                  (◕◕ ButlerBot)                                     ⌕    ▤    │ system toolbar
├──────────────┬────────────────────────────────────────────────────┬──────────────────┤
│ ＋           │                Yesterday 6:41 PM                   │       ◕◕         │
│ ──────────── │ ╭──────────────────────────────╮                   │     ButlerBot    │
│              │ │ I've put the six stays side  │                   │  Working · 2m    │
│ ◕◕ ButlerBot │ │ by side in "SA trip"…        │                   │ Details Work     │
│    Working 2m│ ╰──────────────────────────────╯                   │ Library Computer │
│ ◕◕ PA      ● │                       ╭───────────────────────╮    │ ──────────────── │
│    Three rol…│                       │ book it for the 25th   │    │ Instructions     │
│ ◕◕ Job Finder│                       ╰───────────────────────╯    │ Handles the hou… │
│    Sent the …│ ◕◕ thinking                                        │ Model            │
│ ◕◕ DevBot    │                                                    │ GPT-5.5          │
│              │                                                    │ Notifications  ● │
│ ──────────── │ ╭────────────────────────────────────────────────╮ │                  │
│ (BK) Alex │ │ (+)  Message ButlerBot                  [mic]  │ │                  │
└──────────────┴─╰────────────────────────────────────────────────╯─┴──────────────────┘
   272 pt sidebar          conversation, text column ≤ 720 pt              340 pt panel
```

It is one `NavigationSplitView`. In the main window, the right panel lives in `NavigationSplitView`'s top-level `.inspector(isPresented:)` (`min: 300, ideal: 340, max: 420`, D-NAT-203) so AppKit centres the conversation header pill over the chat column alone, open or closed. Standalone pop-out bot windows keep a 340 pt plain column beside the conversation (D-NAT-171). The default window is 1280 × 820 pt and the minimum is 900 × 600 pt, and 1,120 pt wide while the panel is open (D-NAT-214). The window remembers its frame, the sidebar mode and whether the panel is open, per Mac, because these are preferences of a device, not of an account ([05 workspace](../../blueprint/05-workspace.md)).

**What the eye lands on first** is the newest thing in the conversation column, then the selected bot's face in the sidebar, then a card if one waits. The sidebar's faces are the only colour in the chrome. The toolbar is the system's glass and carries three things: the face pill in the centre, Search and the panel toggle on the right. Nothing else sits in it, because every extra toolbar button competes with the face pill (G4: Grok Bot's toolbar is the face pill and one Share pill).

### The sidebar is the roster, at 272 pt

The sidebar is the system's sidebar column with Botroom's rows, ideal width 272 pt, resizable from 232 to 360 pt as on the web. It lists, top to bottom:

- **The New bot button** (`plus`, ⌘N) in the sidebar's toolbar area at the top right, as Grok Bot places it.
- **No row above the bots.** There is no "Since you were away" row (D-NAT-186). What waits is on the rows, in words (D-NAT-179, [07](07-needs-you-and-notifications.md)). The list's `⋯` menu has **Mark all as read**.
- Personal pins use paired portraits where they fit and larger rows elsewhere ([D-NAT-218](15-decision-log.md#d-nat-218-personal-pins-use-the-same-large-faces-on-iphone-and-mac-bk-2026-12-13)). The list follows the live order in D-774 and D-1140.
- Recent rows have a 32 pt face, a name and a preview. The selected row uses the system selection and keeps the face visible. The preview shows what waits, then any activity, then the latest message. The dot sits before the face. A failure names its reason in `destructive` text.
- **A bot row's context menu** (right-click) holds **Mute notifications** or **Unmute notifications** from N5, and Open in New Window from N7. Muting is optimistic (D-NAT-029) and changes what buzzes, not what the attention list shows ([07](07-needs-you-and-notifications.md)). From N8 the same choice is also the Notifications switch on the panel's Details tab.
- **The account row**, pinned at the bottom: a monogram, the name, and the gear that opens Settings (⌘,). It mirrors the web and the iPhone (D-464).

Selecting a row turns its face's gaze toward the conversation, as on the web ([04](../../blueprint/04-bots-and-faces.md)). That is the selection's micro-interaction: a look, not a highlight.

Groups are rows in the same list from N2, and each opens its group conversation ([05](05-the-conversation.md#a-row-is-a-face-a-name-and-one-line)).

### The compact sidebar is a rail of faces (⌘B)

```
┌────┬──────────────────────────────
│ ＋ │
│ !2 │   conversation
│ ── │
│◕◕  │
│◕◕● │
│◕◕  │
│◕◕  │
│ ── │
│(BK)│
└────┘
 64 pt
```

⌘B toggles the sidebar between the full roster and a 64 pt rail: 40 pt rows with 28 pt faces, the badges on the face's lower right, the attention count as a small primary number, and the account monogram at the bottom ([03](03-design-concept.md) density). Faces keep animating in the rail. The sidebar never hides completely, because the roster is the front door ([03](03-design-concept.md) "Always present"). So the app removes the system's sidebar toggle (`.toolbar(removing: .sidebarToggle)`) and does not install `SidebarCommands`, whose ⌃⌘S would hide the column. Whether `NavigationSplitView` holds a 64 pt column without collapsing it on a drag is S521 (N1). If it cannot, the window uses an `NSSplitViewController` with a fixed minimum behind the same SwiftUI views.

Hovering a face in the rail shows the name in a tooltip after 500 ms. A rail row is still one Tab stop in the list, and VoiceOver reads the full row text.

### The conversation column is primary

The transcript, the cards and the composer are [05](05-the-conversation.md)'s. On the Mac:

- Message text centres in a column of at most 720 pt, so lines stay readable in a wide window. The composer is at most 760 pt wide.
- The column never narrows below 480 pt. While the panel is open the window cannot narrow below 1,120 pt, so the sidebar, the column and the panel always fit (D-NAT-214).
- The face pill in the toolbar is a 28 pt live face and the bot's name. Clicking it opens the panel on Details, as clicking the name does in Grok Bot.

### The panel is an inspector column of 340 pt (D-NAT-065, D-NAT-171, D-NAT-203)

The panel opens beside the conversation and never over it ([03](03-design-concept.md) map). In the main window (`HomeView`), `NavigationSplitView` hosts it through a top-level `.inspector(isPresented:)` with `.inspectorColumnWidth(min: 300, ideal: 340, max: 420)` (D-NAT-203, amending D-NAT-171). Hosting `.inspector` directly on `NavigationSplitView` avoids the AppKit `SplitViewChildController` constraint crash caused by attaching `.inspector` inside a `detail:` child view, and lets AppKit insert an inspector tracking separator so the toolbar's `.principal` pill stays centred over the chat column alone. Standalone pop-out bot windows have no `NavigationSplitView` and keep the 340 pt plain column. ⇧⌘I toggles the panel; Esc closes it when it has focus. Grok Bot's pane takes about 39% of the window and crowds the conversation (ledger G4); 340 pt keeps the conversation primary.

The panel has six tabs: Details, Memory, Work, Library, Computer and Trust (`ProfileTab` in `ProfileTabs.swift`; legacy `requests` parses to `work`; D-1211, D-1213, D-NAT-164, D-NAT-170, D-NAT-172, D-NAT-173). Instructions, sharing, the default model, voice, skills, Clear conversation and Delete are native.

Header: a compact horizontal row with the 52 pt live face (with an edit pencil badge for the owner), the flush-left name and status dot beside it, and Share on the right. Under it, the six tabs sit in one horizontal `ProfileTabRow` (stacking vertically at accessibility text sizes), the active one a neutral capsule pill: **Details, Memory, Work, Library, Computer, Trust**. The bot's colour stays on the face, so the panel stays quiet.

Both web and native share the same six tabs ([05 workspace](../../blueprint/05-workspace.md), D-395, D-1211, D-1213). Details holds a 3-column live overview strip (`Work`, `Memory`, `Computer`), the bot's identity and configuration (Instructions, setup resume row when needed, Model, Voice, Skills), Notifications, an **Activity & logs** sheet (deliveries, past requests, calls and meetings), and Clear conversation / Delete. Waiting requests, schedules and event triggers live in **Work**; dreaming lives in **Memory**; permissions live in **Trust**; workspace-wide settings live in Settings.

| Tab | Contents on the Mac | Actions | Rung |
|---|---|---|---|
| Details | 3-column overview strip (`Work`, `Memory`, `Computer`), Instructions, optional setup row, Model, Voice, Skills, Notifications switch, **Daily plan & wakes** (bots you own: `Daily plan` vs `Event-only` state, daily plan time, next and last plan, Pause, **Plan now**, Undo, `Standing focus`, `Upcoming wakes`, `Active watches`, extra quiet windows; D-NAT-217, D-NAT-219), **Activity & logs** sheet (with a **Daily plans** list), Clear conversation and Delete | Rename inline in the header (Return saves, Esc cancels), Edit face (52 pt face opens the 96 pt preview popover), tap any overview cell to jump tabs, toggle Notifications, open **Activity & logs** | N8, D-1211, D-1213 |
| Work | Waiting items for this bot, open work (title, status, next action, what it waits on, when it wakes), watches, schedules and event triggers (webhooks and Composio app triggers) | Open a waiting card, pause/resume/edit schedules and watches, manage event triggers | D-NAT-173, D-NAT-204, D-1211 |
| Memory | Search, what the bot reads now and why, its notes with where each came from, and Dreaming | New note, Edit, Share review, Supersede, Forget, Export notes, Rebuild index, Restore…, Dream now | D-NAT-170, D-1211 |
| Library | Pages, then what the bot made or was given, grouped Today, This week, Earlier | Open (Quick Look, or the sealed view), Download, Open in chat, Remove from Library, and a page's link, who can open it, Keep and Delete | D-NAT-170 |
| Computer | Live cloud desktop first, jobs, the computer's state in the web's words, recent actions | Run on a computer, Start a clean session, Start a computer, Take over, click, Type, Keys, Shell, Hand back, Release & pause, clear files and sign-ins, Open the live screen | D-NAT-173, D-NAT-188, D-1213 |
| Trust | What this chat read, what the bot can do with its evidence, what it can reach, its last crossings, and this bot's Permissions sheet | Revoke, edit bot rules, Manage in Settings → Safety | D-NAT-172, D-1211 |

The Computer tab never wakes or connects a computer by being opened. It shows what the server already has. The Library and file tiles read from Botroom's server, never from the computer, so they open while the computer sleeps. No window waits behind a computer that is starting (D-NAT-089). Grok Bot reached this rule after three months of fixes. Grok Bot woke a computer when its status card was opened (ledger G4), and an unrequested wake is an action the person did not take. The live screen opens only when the person presses **Open the live screen**, in a sheet with a sealed web view whose socket the app holds (D-NAT-188).

The panel slides in 12 pt and fades in 180 ms, and the tab content cross-fades ([03 main](../../blueprint/03-design-concept.md) motion). Under Reduce Motion it appears at once.

### The toolbar

| Position | Item | Symbol | Shortcut |
|---|---|---|---|
| Centre | Face pill: the open bot's 28 pt face and name | none | Click opens the panel on Details |
| Right | Search | `magnifyingglass` | ⌘K |
| Right | Panel | `sidebar.right` | ⇧⌘I |
| Sidebar | New group | `person.2.badge.plus` | none |

In a group, the pill is the group's name and the panel is the group panel, at the same size and with the same shortcut (D-NAT-165). New group is a sheet.

The toolbar has no Share button (Botroom has nothing to share from a conversation), no model picker (D-661), and only one Search button (`SearchToolbarButton`, ⌘K). iPhone's `conversation.find` toolbar button stays `#if os(iOS)` so macOS never duplicates the magnifying glass; ⌘F and message context menus open Find in `{bot}` (D-NAT-203). It is the system's toolbar with its glass, untouched (D-NAT-014).

## A bot can live in its own window (N7)

File → Open in New Window (⌥⌘O), or the context menu on a sidebar row, opens that bot's conversation in a window of its own: `WindowGroup(for: BotID.self)` (D-NAT-023). It has the face pill, the transcript, the composer and the panel toggle, and no sidebar. Opening a bot that already has a window brings that window forward instead of opening a second one, so one bot never has two composers on one Mac. The window remembers its frame per bot. It shares the draft with the main window's composer for that bot, because drafts are per bot, account and origin (D-NAT-030).

A typical use: PA in a narrow window on the second display, the main window on the first.

**How it should feel.** A bot window is that colleague's desk, moved to where the person wants it. The eye lands on the face pill, then on the newest message; with no sidebar, nothing competes with them. The toolbar and the window frame are the system's and recede. The key micro-interaction is ⌥⌘O on a bot that already has a window: the existing window comes forward with the system's own motion, so the person learns that each bot lives in one place.

## Settings is its own window (⌘,)

D-NAT-145 expands everyday configuration beyond the historical panes below.
Models, voice, notifications and general preferences need native controls, with the existing account rules.
The [everyday Settings brief](../everyday-settings-20261116.md) defines the first Voice slice and its open acceptance.
Models holds provider keys and sign-ins and the models the pickers show. Tools holds Voice, Web search, Home Assistant, Job search and the tools on computers (D-NAT-174). Tools also holds App connections and Skills. Computers and Doctor are rows of Settings. Services & technology, Connection and, with Nerd view on, Advanced are there too (D-NAT-178).
The system owns form controls and navigation. Opening and closing Settings preserves the conversation draft and quote.

> Current code: The Mac window has five tabs when signed in. General contains the account and About sections. Appearance holds color scheme, accent, conversation text size, haptics, Reduce Motion and the shared Nerd view setting. Notifications, Models and Safety each have a tab. General leaves out the controls those four tabs already provide. The standalone Settings form, including on iPhone, keeps its links and appearance controls.

```
┌──────────────────────────────────────────────────────────┐
│  Account   Notifications   Appearance   Shortcuts   About │  system toolbar tabs
├──────────────────────────────────────────────────────────┤
│  (BK)  Alex Morgan                                    │
│        alex@…                                          │
│  Botroom   https://botroom.example.ts.net                 │
│                                                            │
│  This Mac            Signed in since 13 Nov 2026          │
│                                       [ Sign out ]        │
│ ──────────────────────────────────────────────────────── │
│  Models, computers, permissions, secrets and the rest     │
│  live in the web app.             [ Manage in the web app ]│
└──────────────────────────────────────────────────────────┘
```

It is the system's `Settings` scene with a toolbar of panes, about 560 pt wide, in system form style (SF, grouped rows). Botroom's palette appears only in faces and the Graphite tint ([03](03-design-concept.md) "system UI stays SF").

| Pane | Contents | Rung |
|---|---|---|
| Account | The account card, the Botroom origin it is connected to, Sign out, and "Manage in the web app", which opens the origin in the default browser (D-098) | N1 |
| Notifications | Whether notifications are allowed (with a button that opens System Settings when they are not), the bots whose notifications are muted with an Unmute each, and "Send a test notification" (payload kind `test`, B3) | N5 |
| Quiet hours | The workspace quiet windows with Remove, the Sleep, Family and Sabbath presets and a custom daily or weekly window; a row says when the hours follow UTC | D-NAT-217 |
| Appearance | Follow system, Light, Dark (Q25); Nerd view, the account's own setting shared with the web (D-673); Reduce motion, on top of the system setting ([04](../../blueprint/04-bots-and-faces.md)) | N2 |
| Shortcuts | The quick panel's global shortcut, recordable (default ⌃⌥Space); Open at login; the full shortcut list, read-only, the same list as the shortcut sheet | N7 |
| About | Version and build, "What's new in this build" (the build's release notes, D-NAT-090), Acknowledgements (OpenMausBot's NOTICE, Textual, KeyboardShortcuts and the other licences), and the privacy line "Botroom keeps your conversations on your own server." | N1 |

Open at login lives in Shortcuts because that pane is about how Botroom is reached. It uses `SMAppService.mainApp`, is off by default and is offered once, in the menu bar panel's first-open line in N7, because the menu bar face only helps if it is there after a restart (D-NAT-023).

**How it should feel.** Settings is a Mac preferences window, not a Botroom screen. The eye lands on the selected pane's first group. SF, the grouped form and the toolbar tabs are the system's, so the window recedes into the Mac; Botroom shows only in the Graphite tint and in the faces of the muted bots list. The key micro-interaction is the pane switch: the window resizes to the pane with the system's animation, and every pane ends with one plain line that says what lives on the web.

## The menu bar names every action, with Botroom's words

The menu bar is the Mac's catalogue of what an app can do. Every action Botroom has on the Mac appears in a menu, and every shortcut in the shortcut sheet is a menu item's key ([05 workspace](../../blueprint/05-workspace.md): "Nothing that a person cannot invoke from a menu is bound to a key alone"). One Swift catalogue, `ShortcutCatalog` in `BotroomFeatures`, describes each action once; the menus, the shortcut sheet, tooltips and the Shortcuts pane all read it, as the web's `SHORTCUTS` catalogue does (`web/src/shortcuts/catalog.ts:22-46`). A test fails on two actions with one key.

We mapped Grok Bot's shortcut sheet (ledger G3) to Botroom's words and kept the web's keys where they make sense on a Mac (D-NAT-066). Standard items that the system provides (Hide, Quit, Undo, Cut, Copy, Paste, Minimize, Zoom, Enter Full Screen) keep their system keys and are not repeated in the table unless the menu order needs them.

| Menu | Item | Shortcut | Rung | Note |
|---|---|---|---|---|
| **Botroom** | About Botroom | | N1 | |
| | Settings… | ⌘, | N1 | |
| | Services ▸ | | N7 | system submenu; "Send to a Bot" opens the quick panel |
| | Hide Botroom, Hide Others, Show All | ⌘H, ⌥⌘H | N1 | system |
| | Quit Botroom | ⌘Q | N1 | |
| **File** | New Bot… | ⌘N | N8 | Grok Bot and web |
| | Message a Bot… | ⌃⌥Space | N7 | the quick panel; the key is global and recordable |
| | Open in New Window | ⌥⌘O | N7 | Grok Bot's Pop Out Chat |
| | Attach Files… | ⇧⌘A | N6 | the composer's + |
| | Close Window | ⌘W | N1 | |
| **Edit** | Undo, Redo, Cut, Copy, Paste, Paste and Match Style, Delete, Select All | system | N1 | |
| | Find in {bot}… | ⌘F | N7 | opens Search filtered to the open bot |
| | Search Botroom… | ⌘K (also ⇧⌘F) | N7 | Grok Bot and web |
| | Emoji & Symbols, Start Dictation… | system | N1 | the system's own dictation into any field |
| **View** | Compact Sidebar | ⌘B | N1 | Grok Bot |
| | Show Panel | ⇧⌘I | N8 | Grok Bot's Details |
| | Details, Memory, Work, Library, Computer, Trust | ⌥⌘1 to ⌥⌘6 | N8, D-1211 | opens the panel on that tab |
| | Nerd View | | N2 | a check mark; the account's setting (D-673) |
| | Bigger Text, Smaller Text | ⌘+, ⌘− | N2 | the conversation's text only |
| | Enter Full Screen | system | N1 | |
| **Conversation** | Write a Message | ⌘I | N2 | web and Grok Bot |
| | Stop {bot} | ⌘. | N2 | the Mac's own stop key |
| | Dictate | ⌘D (hold to talk, tap for hands-free) | N6 | Grok Bot; Botroom's dictation ([10](10-voice.md)) |
| | Voice Mode | ⇧⌘D | N12 | |
| | Read Aloud Latest Reply | ⇧⌘R | N12 | |
| | Jump to Newest Message | ⌘↓ | N2 | |
| **Message** | Copy, Listen, Reply, React ▸, Regenerate, How was this done?, Save as memory, Save to Library, Copy link to message, Regenerate with another model… | | D-NAT-162 | acts on the latest reply |
| | Edit and resend | | D-NAT-162 | acts on the person's latest message |
| **Go** | Back, Forward | ⌘[, ⌘] | N2 | Grok Bot |
| | Needs You | ⇧⌘N | N4 | |
| | Bot List | ⇧⌘L | N1 | web |
| | Previous Bot, Next Bot | ⌥↑, ⌥↓ | N1 | Grok Bot; the web's fast layer |
| | Bot 1 to Bot 9 | ⌘1 to ⌘9 | N1 | Grok Bot and web |
| | Switch Bots | ⌃Tab, ⌃⇧Tab | N7 | most recently used order, as Grok Bot |
| **Window** | Minimize, Zoom, Bring All to Front | system | N1 | |
| | Botroom | ⌘0 | N1 | the main window |
| | Room | ⌥⌘0 | N11 | [06](06-faces-and-the-room.md), D-NAT-064 |
| | {open bot windows} | | N7 | system list |
| **Help** | Keyboard Shortcuts | ⌘/ | N7 | |
| | Open Botroom on the Web | | N1 | opens the origin in the default browser |

Keys inside a surface are in the shortcut sheet, not in menus, as on the web: Return sends, ⇧Return adds a line, ⌘Return saves a question's answer, 1 2 3 press a focused card's buttons with the main one first, ↑ ↓ Home End move in lists, Esc closes the topmost layer.

**A key acts only on the layer it was pressed in (D-NAT-087).** Esc closes the topmost sheet, palette, popover or menu, and nothing under it. ⌘Return in a sheet or a card's text field acts on that layer and never sends the composer behind it. Return while an input method has marked text sends nothing. A send from the composer never answers an open card. Grok Bot shipped each of these faults, the last two in 1.0.1; each is an answer given without intent.

### Where the Mac keys differ from the web, and why (D-NAT-066)

- **The panel is ⇧⌘I, not the web's ⌘.** On the Mac, ⌘. is the system's stop and cancel key (it stops a page load in Safari and dismisses a dialog). So ⌘. stops the bot's run, which is the same meaning, and the panel takes Grok Bot's ⇧⌘I.
- **The compact sidebar is ⌘B, not the web's ⌘\\**. It is Grok Bot's key, and the composer is plain text with no Format menu, so ⌘B and ⌘I never mean bold or italic in Botroom.
- **Find is ⌘F, and it searches the server.** A local find covers only the loaded pages of one long conversation. Search covers all of it and jumps to the message (D-NAT-035).
- **Window → Botroom is ⌘0**, as Mail's main window is, so text size has no Actual Size key.

### What we dropped from Grok Bot's sheet, and why

| Grok Bot | Why Botroom has no equivalent |
|---|---|
| Skills ⇧⌘W, Connect apps ⇧⌘M | Skills and connectors are web Settings (D-098) |
| Add selection to chat ⌘L | Botroom has no feature that quotes a selection into the composer; copy and paste does it |
| Reload, View Unread | A native client has nothing to reload; unread is a dot on the row |
| Zoom content ⌘0 | ⌘0 is the main window; text size is ⌘+ and ⌘− |
| Reactions, Reply, threads | One conversation, no reactions (D-131, G5) |

## Search is a palette over the main window (N7)

⌘K opens Search as a palette over the main window (D-NAT-035). The field is at the top, focused. Bots and groups come first, then the results in the server's order, then the web's actions in the web's order, with every Settings section (D-NAT-191). `@` and a bot's name asks it, and a former name finds a bot (D-NAT-175). The filters are the web's: bot, kind, date, person and artifact. **Group by** offers best match, bot, kind and date (D-NAT-163). ⌘F opens it filtered to the open bot. ↑ and ↓ move, Return opens, Esc closes. A message result opens the conversation at that message, which pulses once in the bot's colour at 12% for 600 ms.

The Mac keeps the Settings actions in the order specified by D-NAT-191. Search selects General for account details, passkeys and time zone. When a search names an appearance or notification setting, the existing General action names and selects Appearance or Notifications if available. This overrides the last tab for that search. Opening Settings with ⌘, keeps the usual tab selection.

**How it should feel.** Search is a question asked of the room. The eye lands on the field, then on the first result's face; each result is a face, a name and one line, so the person finds a colleague before a string. The conversation behind stays visible and recedes. The key micro-interaction is Return: the palette closes and the conversation scrolls to the message, and the 600 ms pulse shows where it landed.

## The shortcut sheet (⌘/)

```
┌─ Keyboard shortcuts ──────────────────────────────────────────── ✕ ┐
│ Essentials                          Conversation                    │
│ Search Botroom            ⌘ K       Write a message          ⌘ I    │
│ New bot                   ⌘ N       Send                       ⏎    │
│ Message a bot (anywhere) ⌃ ⌥ Space  New line                 ⇧ ⏎    │
│ Settings                  ⌘ ,       Stop the bot             ⌘ .    │
│ Keyboard shortcuts        ⌘ /       Dictate, hold to talk    ⌘ D    │
│                                                                     │
│ Bots                                Panel                           │
│ Bot 1 to 9            ⌘ 1 – 9       Show panel              ⇧ ⌘ I   │
│ Previous / next bot     ⌥ ↑ / ⌥ ↓   Details … Computer   ⌥ ⌘ 1 – 4  │
│ Back / forward        ⌘ [ / ⌘ ]     Compact sidebar          ⌘ B    │
└─────────────────────────────────────────────────────────────────────┘
```

A sheet over the main window, two columns, keys drawn as quiet keycaps in Geist Mono, a hairline between rows, and one Close. It is generated from `ShortcutCatalog`, so a key that does not work cannot appear. It is the readable sheet that makes Grok Bot's keyboard learnable (ledger G4).

## The menu bar face is Botroom at the edge of the screen (N7)

The app installs a `MenuBarExtra` with the `.window` style (D-NAT-023). Its label is one face, the 18 pt template still from [06](06-faces-and-the-room.md) (D-NAT-067), plus the attention count in SF tabular digits when the count is above zero. It is monochrome, as the system's template rule asks, so the pose carries the meaning: a pleading lean-in when someone needs the person, focused eyes when a bot is working, resting eyes otherwise. Which bot it shows is [03](03-design-concept.md)'s rule: the row that most needs the person, else the bot working longest, else the first bot at rest. The rows' order decides: an approval, then a question, then a failure, each with the most waiting first. A group's row shows one of its bots. The face's name says the place and what waits, as the row does: "Botroom, PA needs you, 3 waiting", "Botroom, Budget couldn’t finish, 1 waiting" or "Botroom, Weekend needs you, 1 waiting". A failure alone never says "needs you" (D-NAT-179).

```
                      ◕◕ 2
          ┌──────────────────────────────┐
          │ Working                      │
          │ ◕◕ Job Finder   Applying… 4m │
          │ ──────────────────────────── │
          │ Message a bot…       ⌃⌥Space │
          │ Open Botroom              ⌘0 │
          └──────────────────────────────┘
               300 pt wide, 32 pt faces
```

Contents, in this order:

1. **The connection line**, only when not live: the shared words ([04](04-sign-in-and-reach.md)), such as "Can't reach Botroom. Check that Tailscale is on."
2. **Working.** One row per bot with a run going, longest-running first: face, name, the activity label, elapsed time in tabular digits. Clicking opens that bot. At most five rows. With no bot working, one muted line: "No bot is working." What waits is the number beside the face; the panel has no list of it (D-NAT-179).
3. **Message a bot…** opens the quick panel.
4. **Open Botroom** brings the main window forward.

The panel has no settings, no search and no Quit; those are the app's menus. Its hierarchy is [03](03-design-concept.md)'s: working first, everything else one click away. Closing the main window keeps the app and the menu bar face running (`applicationShouldTerminateAfterLastWindowClosed` returns false), so the face stays at the edge of the screen. The app keeps its Dock icon; it is an app, not a menu bar utility.

**The key moment:** a decision arrives while BK is in another app. The menu bar face steps through its turn toward him over 300 ms, takes the pleading pose and holds; the count appears beside it. One notification arrives ([07](07-needs-you-and-notifications.md)). Nothing else on the Mac moves or makes a sound.

## The quick panel is one keystroke away (N7)

```
        ┌─────────────────────────────────────────────────────┐
        │ ◕◕ ButlerBot ▾ │ Ask ButlerBot…                   ⏎ │   44 pt high, 640 pt wide
        └─────────────────────────────────────────────────────┘

        ┌─────────────────────────────────────────────────────┐
        │ ◕◕ ButlerBot ▾ │ compare the six stays in my tabs   │   grows to five lines
        │                │ and pick one                     ⏎ │
        └─────────────────────────────────────────────────────┘

        ┌─────────────────────────────────────────────────────┐
        │ ◕◕ ButlerBot ▾ │ compare the six stays …         (◌)│   Send busy, waiting
        └─────────────────────────────────────────────────────┘   for the server

        ┌─────────────────────────────────────────────────────┐
        │ ◕◕ ButlerBot ▾ │ compare the six stays …          ⏎ │
        │ You're offline. Botroom reconnects when you're back.│   inline reason, one line
        └─────────────────────────────────────────────────────┘
```

The quick panel is the hand-off journey on the Mac: give a bot a task in ten seconds without leaving the app you are in ([03](03-design-concept.md) journey 2, D-NAT-023).

**How it is built.** An `NSPanel` subclass with `.nonactivatingPanel`, `.fullSizeContentView` and no title bar, hosting SwiftUI. It floats (`level = .floating`), joins every Space and full-screen app (`.canJoinAllSpaces`, `.fullScreenAuxiliary`), and can become key without activating the app, so the app you were in stays frontmost and gets focus back when the panel closes. The surface is the system's glass with a 14 pt radius, as Spotlight's is, because the panel floats over other apps (D-NAT-014). Under Reduce Transparency it is `card` with a 1 pt `border` hairline. The global shortcut uses KeyboardShortcuts 3.1.0 (MIT, sandbox-safe), default ⌃⌥Space and recordable in Settings → Shortcuts. ⌥Space is not the default because a sandboxed app cannot register an Option-only hotkey since macOS 15 (R11). S509 (N7) proves the panel takes keyboard focus without activating the app, and the hotkey registers, on macOS 26 and 27 under the sandbox.

**Where it opens.** On the screen that holds the pointer (`NSEvent.mouseLocation`), centred horizontally, its top at 25% of that screen's visible height, every time. A person with two displays gets it where they are looking. It opens in under 100 ms with the field focused ([03](03-design-concept.md) key moment): scale 0.98 → 1 and fade over 140 ms.

**Which bot.** The bot last sent to from the quick panel, else the bot selected in the main window. Its live 28 pt face sits at the left. ⌘1 to ⌘9 pick a bot by roster position; clicking the chip or ↓ on an empty field opens a picker of faces and names, filtered as you type. The placeholder is "Ask {bot}…".

**Sending.** Return sends; ⇧Return adds a line. The send is the same send as the main composer: an operation id persisted before the POST, the server's receipt as confirmation, never a second POST on an unknown outcome (D-NAT-029). The panel waits for the server's receipt with Send in its busy state, and closes only when the receipt arrives (D-NAT-068). Then it shrinks over 160 ms toward the menu bar face, which takes the bot's thinking pose. A refusal keeps the panel open with the server's reason on one line under the field and the text intact. An unknown outcome keeps it open with "Checking whether your last message went through…" (the web's words) while the app reads the operation. Offline, Send is disabled and the line says "You're offline. Botroom reconnects when you're back." (D-NAT-030). Signed out, the line says "You were signed out. Sign in to continue." with **Open Botroom**.

**Closing without sending.** Esc, clicking outside, or the hotkey again closes it. The text stays as that bot's draft, the same draft the main window and the bot's own window show (drafts are per bot, account and origin). Reopening shows it again with the caret at the end.

**Attachments.** Dropping a file on the panel attaches it, within the composer's limits (PNG, JPEG, UTF-8 text; 4 MiB, 256 KiB, four files; D-149). The attached file shows as a small tile under the field. This lands with N6's attachments; until then a drop is refused with the reason.

## Services and the share extension put content in a composer, never send (N6, N7)

Both are "Send to a bot", and neither sends. The person sends (D-NAT-023).

- **Services.** Botroom provides one service, "Send to a Bot", for selected text and files in any app. It opens the quick panel with the text in the field (or the files as tiles) and the last bot selected, so the person can change the bot and add words before Return. It lands in N7, because it opens the quick panel.
- **The share extension** (`BotroomShare`, shared with the iPhone target, N6): the share sheet shows a compact list of bots with 28 pt faces, the first five in roster order (BK's order, D-090) and a search field. The list comes from `faces/<partition>/index.json` in the app group (D-NAT-067). Choosing a bot stages the content in `<app group>/share-inbox/<partition>/<id>/` and opens `botroom://b/<botId>?compose=<id>`, which brings the main window forward on that bot with the content in the composer and the caret after it (D-NAT-107). If the open fails, the sheet says "Added to {bot}'s message. Open Botroom to send it." The extension makes no network call and uploads nothing. S508 proves the shared Keychain and S524 the open (N6).
- **No share suggestions on the Mac.** Apple documents share-sheet suggestions for iOS, iPadOS, visionOS and watchOS, not native macOS, so the Mac app donates nothing and its sheet always shows the bot list (D-NAT-108). Services is the Mac's quick path.

## Drag and drop has four targets (N6)

| Drop on | What happens |
|---|---|
| The conversation column or the composer | The files attach to the open bot's composer; dropped text inserts at the caret |
| A bot row in the sidebar (full or rail) | The row highlights with its bot colour at 12%; on drop the app selects that bot and attaches the files to its composer |
| The quick panel | As above, to the panel's bot |
| The Dock icon | The main window comes forward and the files attach to the open bot's composer |

Accepted: PNG, JPEG and UTF-8 text files, and plain text and URLs as text. Anything else is refused at the drop with the reason under the composer ("Botroom can take PNG and JPEG images and text files."), never silently dropped. Nothing is sent by a drop.

## Notifications on the Mac follow the iPhone's rules

The Mac registers its own device row and receives the same pushes: what waits, escalations and a finished result while away, never a failure (B3, D-462, D-693). Approval notifications carry **Run once**, **Don't run** and **Open**, answered with the same fingerprint and revision as the web card (D-NAT-022). The Mac shows no banner for the bot whose conversation is in the key window. The full rules, payload and categories are [07](07-needs-you-and-notifications.md). The Dock badge is the attention count.

While BK is at the Mac (a Botroom window key, or the screen unlocked with input in the last 2 minutes), the Mac takes the notification and the iPhone stays quiet (D-NAT-084). The stream carries `presence=nearby` in that state and `presence=background` once the Mac locks, sleeps or sits idle ([07](07-needs-you-and-notifications.md#the-mac-tells-the-person-the-same-way-plus-the-menu-bar)). The Mac never rings: native macOS has no CallKit provider or VoIP push, so a bot's call (N12b) reaches the Mac as its ordinary notification (D-NAT-099).

## The app is sandboxed with the fewest entitlements

The App Store and Household TestFlight builds both run in the sandbox (D-NAT-220). The server’s web app offers the optional [CLI](../../cli.md) separately (D-1228). Each entitlement exists for one named feature.

| Entitlement | Why | Rung |
|---|---|---|
| `com.apple.security.app-sandbox` | Required for TestFlight on the Mac | N1 |
| `com.apple.security.network.client` | The `/api/v1` calls and the event stream. For a server on the local network, the app explains why it needs access. | N1 |
| `com.apple.security.application-groups` (`group.xyz.planetaryescape.Botroom`) | The face stills, the bot index and the share hand-off (D-NAT-077, D-NAT-067) | N5 |
| `com.apple.developer.aps-environment`, `com.apple.developer.usernotifications.time-sensitive`, `com.apple.developer.usernotifications.communication` | Push (APNs), time-sensitive asks and the bot's face as sender (D-NAT-043, D-NAT-036) | N5 |
| `com.apple.security.files.user-selected.read-write` | Attach Files… through the open panel, and Save… for a Library file (D-NAT-073) | N6 |
| `com.apple.security.device.audio-input` | Dictation, voice notes, calls and meeting summaries. The microphone prompt explains that your server receives the audio. | N6 |

No camera (D-NAT-073), no incoming network, no Apple Events, no accessibility, no screen recording, no Full Disk Access. Those belong to Botroom Helper on worker Macs, never to the client (D-NAT-031). Grok Bot's app declares Apple Events and camera (ledger G1); a client that never runs a computer needs neither.

## What it should feel like

A Mac app that a design team shipped: the system's own window, toolbar, sidebar and menus, quiet and exact, with a column of faces that are the only living, coloured things in it. Opening it shows the cached roster with faces already blinking. A keystroke from anywhere gives a bot a task and gets out of the way. The menu bar face is the room seen out of the corner of the eye. Nothing bounces, nothing badges except the count, and nothing in the chrome is a web control.

## Where each part lands

| Rung | What the Mac app gains |
|---|---|
| N1 | Main window with the sidebar (full and rail, S521), roster with still faces, attention count (read-only), account row, connection line, Settings → Account and About, the standard menus and Go keys |
| N2 | The conversation column, composer, Stop (⌘.), Nerd View, text size, Appearance |
| N3 | Live faces everywhere |
| N4 | Cards in the conversation column |

> Current code (`feat/native-answer-cards-in-app`): the card sits in the conversation's `LazyVStack` with its buttons right-aligned and the primary last. The keys 1, 2 and 3 on a card are not built. See [07](07-needs-you-and-notifications.md).
| N5 | Notifications with actions, the Dock badge, Settings → Notifications, Mute notifications in a bot row's context menu, `presence=nearby` so the Mac takes the notification while BK is at it (D-NAT-084) |
| N6 | Attachments, drag and drop, the share extension, dictation (⌘D) |
| N7 | Menu bar face and panel, quick panel and global shortcut (S509), Services, bot windows, the full keyboard map and shortcut sheet, ⌘K and ⌘F, Settings → Shortcuts, Open at login |
| N8 | The panel (Details, Work, Library, Computer) with the Notifications switch, New bot, rename, face editor, the read-only computer window |
| N9 | Passkey sign-in through the system web sheet |
| N10 | Live Activities in the menu bar once macOS 27.3 ships ([14](14-roadmap.md) N10) |
| N11 | Window → Room |
| N12 | Voice mode and read-aloud |
| N12b, N12c | Nothing new: a bot's call reaches the Mac as its ordinary notification (D-NAT-099) |
| N13 | App Intents, Shortcuts, Spotlight and Handoff ([09](09-the-iphone-app.md)) |
