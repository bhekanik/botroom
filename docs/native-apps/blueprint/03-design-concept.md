# 03: Design concept

> Main D-774 supersedes earlier roster-order and per-row marker rules in this document.
> Personal pins lead, then newest committed messages. Reading never changes rank.
> Use the same server facts and Pin to top/Unpin actions on iPhone and Mac.
> Use one leading status dot: blue reply, amber input, violet approval, red failure.
> Keep the actual preview when nothing waits. A waiting row says what it needs (D-1113, D-NAT-179). No per-row number pill.
> Preserve reading position, drafts and focus.
> [Shared roster specification](../../blueprint/05-workspace.md#personal-pins-lead-and-new-messages-rise).


D-NAT-140 updates the central composition after BK approved the 16 November native prototype.
Bot replies now use an open reading area. Outgoing messages are neutral on both platforms.
iPhone Account moves to the leading header control. The system still owns navigation and sheets.
The earlier wireframes below retain their historical layout. The [implementation brief](../conversation-design-20261116.md) and accepted captures govern this amendment.
Under D-NAT-141, native faces have no surrounding attention ring. Their expression, status sentence and the words on the row carry that state.

The native apps carry the concept of the main blueprint's [03](../../blueprint/03-design-concept.md), "a quiet room with living colleagues, and a threshold at its edge", into Apple's materials. This document says what the apps are to the person, how the whole fits together across iPhone, Mac and the web, and how each important moment should feel. Behaviour lives in the domain documents; this is how it should be experienced. BK did not name a native concept. The one below is the blueprint's, decided on his behalf when he answered "decide" (D-NAT-074).

## What this is to the person

The web app is the room you visit at the desk. The apps are for the rest of the day. BK reaches for them in three moments:

- **A glance.** Who is working, who is waiting on me, is anything wrong. On the lock screen, in the menu bar, on the first frame of the app.
- **A hand-off.** Ten seconds to give a bot a task and walk away, from the phone in a queue or from the Mac without leaving the app he is in. BK's own account of the moment he wants: "i asked grokbot and just went away and it notified me that it's done" (D-693).
- **An answer.** A bot is waiting on him. He answers from wherever he is, behind Face ID, without opening the conversation if he doesn't need to.

He cares about the faces. They are the identity of the product and the thing he reacts to physically: organic, big-eyed, no sharp corner anywhere in a silhouette, turned three-quarters with depth ([04](../../blueprint/04-bots-and-faces.md)). He also cares that it looks like a design team shipped it. A weekend-project look fails, however correct the behaviour (the keyloom lesson in the blueprint skill, and BK's rejection of the 2026-11-04 web redesign).

The reference is Grok Bot, on the iPhone and the Mac. BK said "they shoudl feel similar". He means the two apps should feel like Grok Bot and like each other (D-NAT-003).

## The concept

**The room, within reach.** It is the same quiet room of colleagues, and the person no longer has to go to it. On the iPhone the room is in the pocket: the first frame is a column of faces, each turned toward its work. On the Mac it sits at the edge of the screen: a face in the menu bar and a panel one keystroke away. The threshold, where a bot waits on a person, follows the person to the lock screen and the menu bar. It is the only thing allowed to interrupt. The material is the platform's own. The system's glass frames the window, bars and sheets the way it frames every app on the device. The room inside is matte and warm, in Botroom's palette, and the faces are the only colourful, moving things. The light is calm: no badges that shout, no spinners, no red dots on faces, one haptic when something truly needs you.

This fits Botroom rather than any chat app because Botroom's object is a set of persistent colleagues who work while you are away. A chat app is a place you go to type. Botroom's apps are a way to stay near people who are working for you.

## How the whole fits together

### The mental model

The person thinks in the same nouns on every surface. They are the main blueprint's nouns ([03](../../blueprint/03-design-concept.md#the-mental-model)), and the apps use no others:

- **Bots.** Colleagues with a face, a name and a job.
- **A bot's conversation.** One continuous conversation per bot (D-128, D-372). There is no chat list, no "New chat" and no thread.
- **Groups.** Rows in the same roster, with overlapped faces, and a group conversation that reads and sends like a bot's. Making and changing a group follows D-NAT-165.
- **What waits.** The threshold: every place a bot waits on this person, on the row it belongs to.
- **Library.** What a bot made or was given.
- **Computer.** Where a bot works. The apps show it and never run it (D-041).
- **Settings.** Everyday preferences have native controls (D-NAT-145). Infrastructure setup keeps its existing web destination (D-098).

The banned words of the main blueprint stay banned: chat, new chat, session, thread, token, subagent, compaction and the rest (D-372, D-130). One String Catalog enforces them (D-NAT-028).

### The map

```
iPhone                                          Mac
──────                                          ───
Home (the roster)                               Main window
 ├─ group row ────▶ Group (pushed)               ┌─ sidebar ─┬── conversation ──┬─ panel ─┐
 ├─ bot row ──────▶ Conversation (pushed)        │ Bots      │ header face pill │ Details │
 │                   └─ face pill ▶ Bot (sheet)  │ bots      │ transcript       │ Work    │
 ├─ group row ────▶ Group conversation (pushed)  │ groups    │ composer         │ Library │
 ├─ ⌕ ────────────▶ Search (sheet)               │ account   │                  │ Computer│
 ├─ + ────────────▶ New bot (sheet)              └───────────┴──────────────────┴─────────┘
 └─ account row ──▶ Settings (full sheet)        Settings window (⌘,)
                                                 Menu bar face ▶ menu bar panel
Outside the app                                  Quick panel (⌃⌥Space)
 lock-screen notification ▶ Run once / Don't run Bot in its own window (⌥⌘O)
 Live Activity, Dynamic Island (N10)             Notifications ▶ Run once / Don't run
 Share sheet ▶ "Send to a bot" ▶ composer        Services / Share ▶ "Send to a bot"
```

- **Always present.** On the iPhone, Home is the root and the back chevron always returns to it in one or two steps. On the Mac, the sidebar is always there. It collapses to faces only with ⌘B and never hides completely. The menu bar face is present whenever the app is running.
- **What opens on top.** On the iPhone, sheets open for anything temporary: Search, a bot's profile, Settings, a file. A conversation is pushed, because it is a place, not a task. On the Mac, the panel opens beside the conversation and never over it. Settings is its own window.
- **How you get back.** One back gesture goes one level, always (D-112). On the Mac, ⌘[ goes back, Esc closes the panel or the quick panel, and every sheet has one Close button and one dismissal gesture that do the same thing.

### The journeys, end to end

1. **Glance.** BK lifts the phone and sees a notification titled "ButlerBot" whose body is the question itself: "Book the 09:10 train to Leeds? (Yes / No)". It shows the face, the name and the message (D-1221). He opens the app. The first frame is the cached roster, and ButlerBot's face is in its needs-you pose. Within one event round-trip the roster is live. On the Mac the same moment is the menu bar face turning toward him. *Carries over:* the count. The lock-screen badge, the rows, the menu bar count and the web's title show one number.
2. **Hand off a task and walk away.** On the Mac, ⌃⌥Space opens the quick panel on the current screen, on the bot he last sent to from the panel, else the bot selected in the main window. He types "compare the six stays in my tabs and pick one" and presses Return. When the server's receipt arrives, the panel shrinks into the menu bar face, which takes the bot's thinking pose (D-NAT-068). Later one push shows the start of the reply (D-1221). He reads it on the phone in the queue. *Carries over:* the conversation (it is the same one on every device), never the draft (drafts are per device, D-NAT-030). *Must not break:* the send is confirmed by the server's receipt. If the outcome is unknown, the app reads the operation and never posts twice (D-NAT-029).
3. **Answer a bot.** A push for one waiting approval arrives with **Run once**, **Don't run** and **Open** (D-NAT-054). He chooses Run once and Face ID passes. The app answers with the same fingerprint and revision as the web card. On success nothing more happens. On failure a local notification says "Couldn't answer. Open ButlerBot." and the card waits in the app (D-NAT-022). *Carries over:* the card's identity. The web card settles in the same instant because it reads the same revision.
4. **Show a bot something.** From Photos or Safari, Share → Botroom → choose a bot, or tap the bot's face in the share sheet's suggestion row on the iPhone (D-NAT-104). The app opens on that bot's conversation with the photo in the composer and the cursor after it. Nothing is sent until he presses Send (D-NAT-023, D-NAT-024). *Must not break:* if the app cannot be opened, the sheet says "Added to {bot}'s message. Open Botroom to send it.", and the item is in the composer at the next launch (D-NAT-107).
5. **Move between devices.** He starts on the Mac and picks up the phone. The phone opens on the bot he last had open on the Mac, with the newest message at the bottom (Handoff, N13). Until then, the bot is one tap from Home in the same state.

### Shared patterns

Every feature reuses these. None invents its own.

| Pattern | The one way |
|---|---|
| A bot | `BotFace` at one of the five sizes (20, 28, 32, 44, 96 pt), with the name beside or below. The same bot always has the same face, pose and colour on every surface |
| A decision | `DecisionCard` for every card kind the apps answer, and a hand-off to the web for the rest (D-NAT-019, D-NAT-057). The primary action is on top, full width on the iPhone. It waits for the server and never settles optimistically |
| Writing to a bot | `Composer`: + on the left, the field, then dictation and Send (D-NAT-168). Send becomes Stop while the bot works (D-NAT-003) |
| Dismissing | On the iPhone, a swipe down or the Close button. On the Mac, Esc or Close. Both always do the same thing |
| "This changed" | One wash of the bot's colour at 12% for 600 ms (D-087) |
| Errors | Inline, under the thing that failed, with the reason and one action. The connection line under the header is the only global error. No alerts for network failures |
| Optimistic change | The web's rule (D-NAT-029). Sends, answers, grants and credentials wait for the server |
| Loading | The face's waiting or thinking pose and a caption. No spinner anywhere (D-087) |

### Across surfaces

The iPhone app, the Mac app and the web are one product:

- **Same words.** The String Catalog mirrors the web's sentences: activity labels, connection states, card buttons and empty states (D-NAT-028).
- **Same face at the same moment.** The same face spec, the same derived activity from the server (D-124), and port parity proved by fixtures (D-NAT-012).
- **Same counts.** The badge, the rows, the menu bar count and the web all read the server's attention count (D-184).
- **Same state.** A card answered on one device settles on the others within one event round-trip.

### The system's own state

The person always knows four things without asking:

| What | Where |
|---|---|
| Whether the app is connected | The connection line under the header, shown only when not Live, in the web's words: "Reconnecting…", "You're offline. Botroom reconnects when you're back.", "Can't reach Botroom. Check that Tailscale is on." When signed out, the sign-in screen says "You were signed out. Sign in to continue." ([04](04-sign-in-and-reach.md), D-NAT-051). "Reconnecting…" waits 2 s, so a brief drop shows nothing; the facts show at once (D-NAT-085) |
| Who is working | Each face's pose and its one-line status |
| What is waiting on them | The attention count |
| Whether a message went | The message's own state: "Sending…" after 2 s without a receipt (D-NAT-085), sent (no mark at all), or "Checking whether your last message went through…" ([05](05-the-conversation.md)) |

## Principles

1. **The faces are the hero; everything else is a caption.** On every screen the eye lands on a face first, then the name, then one line. If a control competes with a face for attention, the control is wrong.
2. **Only the threshold interrupts.** A push, a badge or a haptic happens only for what waits and a finished task while away (D-462, D-693). Nothing else may buzz, badge or bounce.
3. **The platform frames; Botroom fills.** Use the system's bars, sheets, menus, glass and gestures as they are. Draw Botroom only inside them: the palette, Geist, the faces (D-NAT-014). Fighting the system's chrome reads as a web page in a costume.
4. **One hand on the iPhone, one keystroke on the Mac.** Everything that decides is in the bottom third of the phone. Everything on the Mac has a key (D-NAT-023).
5. **The server is the truth; the app is fast about it.** Show the cached frame at once, then make it live. Never pretend a send or an answer succeeded (D-NAT-029).
6. **Calm by default, detail on demand.** The default conversation hides tools, steps, cost and model (D-673). Nerd view is a setting, not a mode switch on the screen.
7. **The same thing looks the same everywhere.** A new surface reuses a shared pattern from the table above, or it does not ship.

## Key moments

| Moment | What it should feel like | The interaction that makes it land |
|---|---|---|
| First open after sign-in | The room was already alive | The cached roster draws on the first frame. From N3, faces blink within 1 s and turn toward their work; before N3 they hold their rest pose. No onboarding carousel, and no permission prompt until N5's priming row |
| Sending | The colleague heard me | The message rises 8 pt in 160 ms. One light impact on the iPhone. The bot's face, in the header and under the last message, turns to its thinking pose within 300 ms |
| The reply arriving | It's talking to me | Text grows in place in its bubble as each refresh lands. No typing dots once there is text. The bubble's height animates, so the transcript never jumps |
| A decision arriving | Something is waiting on me, quietly | The bot's row says what it needs. Its face takes its needs-you pose and the menu bar face turns. One haptic, never a repeating buzz (D-124) |
| Approving | The gate was real and the server agreed | The button shows its busy state. The haptic tick and the 240 ms settle come only after the server answers (D-342). The card leaves the outcome line of [19](../../blueprint/19-approvals.md) (D-674) |
| Done while away | It finished; I can look when I want | One push with the bot's name and the start of the reply (D-693, D-1221). In the app, one happy beat on the face for 1.8 s and the row's line becomes the start of the reply |
| The quick panel (Mac) | Botroom is right here | It opens in under 100 ms on the screen with the pointer, the field focused and the last bot's face at the left. Return sends. When the server's receipt arrives, the panel shrinks 160 ms toward the menu bar face, which takes its thinking pose. A refusal keeps it open with the reason (D-NAT-068) |
| Waiting | Nobody is stuck | The face is in its waiting pose and the line says what it waits for. No spinner (D-087) |
| Offline or unreachable | Nothing is lost and nothing is pretended | A slim line under the header with the shared words. Faces freeze in their last pose. The draft stays, and Send is disabled with the reason (D-NAT-030) |
| Empty roster | I can start | One sentence and one button: "A bot is a colleague with a job." / **New bot**, from N8. Before N8 the web line: "A bot is a colleague with a job. Make one in Botroom on the web." |
| Signed out | Calm, not alarming | The sign-in screen opens with one line, "You were signed out. Sign in to continue." The cached roster is gone, because a sign-out from the web must cut off a lost phone. Drafts are kept for the same account (D-NAT-051) |

## Visual language

The tokens are the main blueprint's ([03 Visual language](../../blueprint/03-design-concept.md#visual-language)), delivered as native assets. Only what changes on Apple platforms is written here.

**Colour.** One Asset Catalog colour set per main-blueprint token (`background`, `card`, `accent`, `border`, `input`, `foreground`, `muted`, `primary`, `info`, `destructive`), each with light and dark values copied from D-1189. Bot colours and tuned bubble tokens (`bubbleDark`, `bubbleLight`, foreground ink, and light-mode `ivory`/`amber` borders) come from `BotroomFaces` `palette.json` (`npm run faces:export`, D-086, D-NAT-205). Eyes are `#1A1510`. The palette is Graphite (D-1189, D-NAT-187): no hue in the chrome, and `primary` (#161616 light, #BDBDBD dark) is the only accent besides indigo `info` for links. The app's `tint` is `primary`. The room's materials match the web's Graphite room. Until 2026-12-03 the palette was D-084's warm neutrals with brass; that is history (D-NAT-187). Dark is the default look and follows the system, with Settings → Appearance offering Follow system, Light and Dark (Q25) plus Accent (`Bot color` default or `Neutral`, D-NAT-205).

**Materials and depth.**

| Surface | Material |
|---|---|
| Window background, transcript, roster, panel | `background`, matte |
| Bubbles, cards, file tiles | `card`, matte, radius 18 for bubbles and 14 for cards |
| Navigation bars, toolbars, sheets, menus, popovers, alerts | The system's Liquid Glass, untouched (D-NAT-014) |
| iPhone floating header controls (back, face pill, computer) and the composer bar | Custom glass (`glassEffect`), the only custom glass in the app |
| Under Reduce Transparency | Every glass surface falls back to `card` with a 1 pt `border` hairline |

Dark mode has no shadows (D-084). Light mode has one soft shadow on floating glass controls only.

**Type** (D-NAT-015). Geist and Geist Mono are bundled and registered at launch. Sizes scale with Dynamic Type through `relativeTo`. System UI stays SF: menus, alerts, share sheets, form-style Settings rows and the Mac menu bar.

| Token | iPhone (pt) | Mac (pt) | Relative to | Use |
|---|---|---|---|---|
| caption | 13/18, 450 | 12/16, 450 | `.caption` | Times, status lines, date separators |
| meta | 15/20, 450 | 13/18, 450 | `.subheadline` | Row previews, card secondary |
| body | 17/24, 400 | 15/22, 400 | `.body` | Messages, card questions |
| name | 17/22, 550 | 14/20, 550 | `.headline` | Bot names in rows |
| title | 20/28, 600 | 17/24, 600 | `.title3` | Header name, sheet titles |
| display | 28/34, 600 | 24/32, 600 | `.title` | Empty states, bot profile name |

Numerals in times, counts and the elapsed timer are tabular (`monospacedDigit`). Code is Geist Mono at body size minus 2.

**Iconography.** SF Symbols, regular weight, at the text size they sit beside. Lucide is a web choice. On Apple platforms SF Symbols are the system's language and scale with Dynamic Type. Faces are never icons, and no emoji is ever used as an icon. In the wireframes, `[mic]` stands for the SF Symbol `mic`.

**Density.** iPhone rows are 64 pt high with a 44 pt face. Mac sidebar rows are 52 pt with a 32 pt face, and 40 pt with a 28 pt face in compact mode. Touch targets are at least 44×44 pt on the iPhone.

## Motion

Start a reply, type a draft and cancel the reply. The quote closes into the composer while the draft stays visible. Use the [web motion rules](../../blueprint/03-design-concept.md#motion) for the same action on each platform. Keep system navigation and sheet gestures (D-NAT-231).

| What | Duration | Note |
|---|---|---|
| Push and pop of a conversation | System | The system's navigation transition. Never replaced |
| Sheet present and dismiss | System | The system's sheet. Detents are fixed per sheet ([09](09-the-iphone-app.md)) |
| Voice, Send and Stop | 160 ms | Swap controls in a single 44 pt slot |
| Reply and attachments | 160 ms | Expand above the field and close back into it |
| Listen, dictation and voice mode | 160 ms | Open above the field and close towards it. Keep Pause still while the timeline loads or the speed changes. At large text sizes, give the controls a second row so the whole speed stays legible. |
| iPhone transcript | 160 ms | Move new rows into place once while following the end of a live chat |
| Search on Mac | 160 ms | Open from the toolbar. Escape restores the previous focus. |
| Save confirmation on iPhone and Mac | 160 ms | Show the result just above the field. Keep the message actions still as the confirmation appears and clears. |
| Watch recording | 220 ms | Expand from Talk, Note or the waiting item. Discard returns to that control. |
| Watch playback | 180 ms | Replace Play with Stop in the same spot. Reserve room for the status above the conversation so the reply and Talk stay still. |
| Watch reply | 180 ms | Reveal the top of the reply above the controls. With Reduce Motion, brighten the text in place over 80 ms. |
| Composer growing with text | 120 ms | Height only, up to 6 lines, then the field scrolls |
| Header face turning to thinking on send | 300 ms | A face-engine transition, not a view animation ([06](06-faces-and-the-room.md)) |
| Quick message on Mac | 140 ms in, 160 ms out | Fade and scale from the top. Return towards the menu bar after a receipt or on Escape. A failed send keeps the draft. |
| Glass controls morphing (iPhone) | System | `glassEffectID` morphs between the face pill and the header's expanded state |

In **Settings → Appearance**, turn off **Haptics** to silence feedback. The iPhone passes this setting and the app's **Reduce Motion** setting to its paired Watch. iPhone uses Core Haptics with a UIKit fallback. Mac requests trackpad feedback where available. Watch uses system feedback.

| Action | When to give feedback |
|---|---|
| Send | Once when the composer accepts a new send. A refusal gets an error cue. |
| Allow or decline | Wait for the local decision to settle on the server. Give one confirmation or stop cue. |
| Copy | Confirm a successful copy on the message or the card’s Copy button. Copying again restarts the 1.5 second timer. |
| React | Give feedback for the choice. Restore the saved reaction on refusal. |
| Dictate | A detent marks the start of recording. A soft tap marks the end. |
| Group recipients | Give a selection tick when a recipient changes. |
| Bot activity | Give a cue for a new decision or completion in the active conversation. A new decision takes priority. Loading and reconnecting stay silent. |
| Record on Watch | Signal the start and end of a recording. If it fails, the error takes priority. |

On Mac, move the pointer over a menu bar row, press it and drag away. The hover highlight and press should both clear without opening the row. The button keeps its hit area throughout.

On Watch, open a chat with twelve messages and scroll back. When a new reply arrives, the message you were reading should stay in place. **Jump to latest** should take you to the reply even if another message still says **Queued on Watch**.

The [haptic patterns](../../../apple/Packages/BotroomKit/Sources/BotroomDesign/Haptics.swift) define the iPhone pulse times and strengths. A single cue can contain several pulses. Test the switch on hardware by copying from the message menu with Haptics on, then off.

**Reduced motion.** Turn on **Reduce Motion** and repeat the reply check. The controls change in place. The quote, search panel and recording controls use an 80 ms fade. Faces keep their expressions without moving. The haptics switch works independently.

## Hierarchy and restraint

| Screen | Primary | Secondary | Hidden until asked |
|---|---|---|---|
| iPhone Home | Faces and names | One status or last-message line, time, the waiting words | New bot and New group at bottom left, Search at bottom right (D-NAT-216), Settings in the header’s Account control |
| Conversation | The last few messages and the bot's face | Date separators, file tiles, cards | Tools, steps, cost and model (Nerd view); message actions (long-press: Copy, How was this done?, Listen; D-NAT-056) |
| Mac main window | The conversation column | The sidebar faces | The panel (⇧⌘I), the compact sidebar, the shortcut sheet |
| Menu bar panel | Working bots | The count | Everything else ("Open Botroom") |

Deliberately left off, with the reason:

- **Threads and Mark as unread.** A thread would be a second conversation. D-759 and D-NAT-138 bring quoted replies and reactions into the existing conversation.
- **A pinned main bot.** Q23: no bot is above the others.
- **Model picker in the composer.** The model chip shows only when it was changed (D-661). Model choice is native here (D-NAT-145, which replaced D-098's "the web owns settings"), in Settings and in the list the chip opens (D-NAT-159).
- **Connect apps, Vault, Permissions, computers.** These are web Settings (D-098). Usage and About you are native (D-NAT-167). The apps link there with "Manage in the web app".
- **Onboarding carousel, templates, paywall.** New bot is one step (D-125). There is nothing to sell.
- **A Home Screen widget.** Q124: the Live Activity is the only widget.

## Taste references

BK reaffirmed this gate for every feature on 15 November 2026 (D-NAT-137).
Choose a reference for the feature's actual task before implementation, then compare the running interaction before release.
Grok Bot remains the primary reference. ChatGPT's iPhone app and Apple's Messages also guide composition, navigation and message interactions.
OpenAI dots and Meta Muse provide additional character and activity references when their relevant screens are available.
References guide the experience. Botroom's faces, palette, approved conversation direction and product boundaries remain the constraints.

The [ChatGPT iOS Mobbin collection](https://mobbin.com/apps/chat-gpt-ios-a96b7f4c-6bfa-4c9d-a6b7-562160feb391/7db88e58-d2ff-45e2-979c-e530e65c3015/screens)
and [message-writing flow](https://mobbin.com/flows/8fb44197-0185-4f58-8f73-9ac86fc3d378) identify the inspected revision.
Screenshots establish appearance. Use a running flow to assess timing, gestures and continuity.

| Reference | What makes it good | Take | Leave |
|---|---|---|---|
| **Grok Bot, iPhone** (Mobbin study 2026-11-04, 117 screens; ledger G2) | The home is just faces and last words: a messaging app whose contacts happen to be colleagues. Floating round controls leave the content full-bleed. The header face pill makes the bot a person, not a page title. The question card's lettered options read like a friend asking | The list → pushed conversation map, floating circular controls, the face pill, bubbles, the + outside the field, file tiles, lettered options, inline "Messaged ⟨face⟩ Chief of Staff" rows | Initials top-left (Settings moves to the bottom row, D-464), reactions and threads, the carousel onboarding, generated avatars (Q38) |
| **Grok Bot, Mac** (1.0.1, studied 2026-11-13; 0.78.4, 2026-11-04; ledger G3) | Three calm columns; the bots carry all the colour; a shortcut for everything with a readable sheet; the details pane puts Activity and Library beside the conversation | Three columns, compact sidebar on ⌘B, the shortcut map, Activity/Library beside the conversation, plain-word computer state | Electron's custom everything (Botroom uses the system's sidebar, toolbar, menus and Settings window), a panel at 39% of the width (Botroom's is 340 pt), opening a status card that wakes a computer |
| **Apple's Messages on iOS 26** | The glass composer floats over the conversation; the system does the hard parts (keyboard, scroll, selection) | Floating glass composer, keyboard-anchored scroll, native text selection | Tapbacks, effects |
| **Gemini for Mac** (native Swift, 2026-04) | A mini window on a global key; the Mac app is native, fast and small | The quick panel idea | Option+Space as the default key, which a sandboxed app cannot register since macOS 15 (D-NAT-023) |
| **Botroom web** (live) | One conversation per bot; the default view hides machinery; the faces | Everything in the main blueprint's 03 | Its CSS: the apps use the platform's controls |

## Screens

### iPhone Home, dark

```
┌───────────────────────────────┐
│ 9:41                    ▮▮▮ ▰ │
│ Botroom                (⌕) (+)│  title left; two glass circles right
│                               │
│ ─────────────────────────────  │
│ ◕◕  ButlerBot      Working 2m │  44 pt face, name, live status (tabular)
│     checking the invoices     │  muted caption, one line
│ ◕◕  PA                  09:12 │
│     Three roles to review    ●│  unread dot, quiet
│ ◕◕  Job Finder      Yesterday │
│     Sent the CV to Ashby.     │
│ ◕◕  DevBot          Yesterday │
│     Ollama Cloud has hit its… │
│                               │
│ ─────────────────────────────  │
│ (BK) Alex Morgan        ⚙ │  account row at the bottom; Settings
└───────────────────────────────┘
```

The eye lands on the column of faces, then on the one that is working (its pose differs), then on the attention count. Everything that is not a face is a caption. ⌕ appears in N7 and + in N8, when their screens ship; before then the title stands alone. The roster is in the sidebar order BK set on the web (D-090). In N11 the room arrived behind a Room button in the top bar, full screen when open, so the roster keeps the screen (BK, D-NAT-183). It first took the top 40% above the roster (D-NAT-013); BK moved it after he saw the captures.

### iPhone conversation, dark

```
┌───────────────────────────────┐
│ (‹) (◕◕ ButlerBot)        (▭) │  floating glass: back, face pill, computer
│        Yesterday 6:41 PM      │  centred caption
│ ╭───────────────────────────╮ │
│ │ I've put the six stays    │ │  bot bubble, card colour, left
│ │ side by side in "SA trip".│ │
│ │ Country Lane Lodge comes  │ │
│ │ out as the best pick…     │ │
│ ╰───────────────────────────╯ │
│        ╭────────────────────╮ │
│        │ book it for the 25th│ │  bot-coloured person bubble, right (D-NAT-205)
│        ╰────────────────────╯ │
│  ◕◕  Thinking…                │  28 pt status-line face, performing (D-NAT-112)
│                               │
│ (+) ╭ Message ButlerBot [mic]╮│  glass composer; + outside the field
└───────────────────────────────┘
```

The transcript runs full-bleed under the floating header and composer, as in Grok Bot. The bot's face appears in two places only: the header pill, and a small face under the newest message while the bot works. On both iPhone and Mac, the person's bubble takes the bot's colour by default with AA-contrasting text, with a Settings → Appearance → Accent switch back to neutral `accent` (D-NAT-205, amending D-NAT-134 and D-NAT-140). Bot replies use an open reading area on both native platforms, matching the approved ChatGPT composition. The web also keeps bot replies open.

### iPhone decision card in the conversation

```
│ ╭───────────────────────────╮ │
│ │ ◕◕ ButlerBot wants to     │ │
│ │ send an email to Kurt     │ │  question in body type
│ │ ───────────────────────── │ │  2 pt primary threshold line on arrival
│ │ ┌───────────────────────┐ │ │
│ │ │       Run once        │ │ │  primary, full width, on top
│ │ └───────────────────────┘ │ │
│ │ ┌───────────────────────┐ │ │
│ │ │      Don't run        │ │ │
│ │ └───────────────────────┘ │ │
│ │ What it will send ›       │ │  disclosure, not a button row
│ ╰───────────────────────────╯ │
```

### Mac main window, dark, 1440×900

```
┌──────────────────────────────────────────────────────────────────────────────────────┐
│ ● ● ●               (◕◕ ButlerBot)                                       ⌕   ⇧⌘I ▤  │ system toolbar, glass
├──────────────┬────────────────────────────────────────────────────┬──────────────────┤
│              │                Yesterday 6:41 PM                   │      ◕◕          │
│              │ ╭──────────────────────────────╮                   │    ButlerBot     │
│ ◕◕ ButlerBot │ │ I've put the six stays side  │                   │ Details Work     │
│    Working 2m│ │ by side in "SA trip"…        │                   │ Library Computer │
│ ◕◕ PA      ● │ ╰──────────────────────────────╯                   │ ──────────────── │
│ ◕◕ Job Finder│                       ╭───────────────────────╮    │ Working since    │
│ ◕◕ DevBot    │                       │ book it for the 25th   │    │ 6:39 PM          │
│ ◕◕ InvestBot │                       ╰───────────────────────╯    │ Computer: Asleep │
│              │ ◕◕ thinking                                        │ [ View ]         │
│              │                                                    │                  │
│ (BK) Alex │ (+) Message ButlerBot                       [mic]  │                  │
└──────────────┴────────────────────────────────────────────────────┴──────────────────┘
   272 pt sidebar            conversation, max text column 720 pt          340 pt panel
```

The sidebar is the system's sidebar (`NavigationSplitView`) with Botroom's rows. The toolbar is the system's. The conversation column centres its text at 720 pt maximum width, so lines stay readable when the window is wide. The panel opens in the main window's top-level `.inspector` column at 340 pt ideal width so the conversation header pill stays centred over the chat column (D-NAT-203, amending D-NAT-171). Grok Bot's pane at about 39% of the width crowds the conversation (ledger G4).

### Mac menu bar panel

```
                      ◕◕ 2        ← menu bar face; count only when something waits
          ┌──────────────────────────────┐
          │ ◕◕ ButlerBot · 1 ask       › │  opens the card in the main window
          │ ◕◕ PA · 1 question         › │
          │ ──────────────────────────── │
          │ Working                      │
          │ ◕◕ Job Finder   applying… 4m │
          │ ──────────────────────────── │
          │ Message a bot…        ⌃⌥Space│
          │ Open Botroom              ⌘0 │
          └──────────────────────────────┘
```

The menu bar shows one face: the bot that most needs the person, else the one working longest, else the person's first bot at rest. It is monochrome in the menu bar, following the system's template-image rule. Its pose carries the meaning.

### Mac quick panel

```
        ┌─────────────────────────────────────────────────────┐
        │ ◕◕ ButlerBot ▾ │ Ask ButlerBot…                   ⏎ │
        └─────────────────────────────────────────────────────┘
```

It has one line and grows to five. ⌘1–9 or the ▾ picks another bot. Esc closes it and keeps the text as that bot's draft.

## The design gate

A rung with a user-facing change passes the main blueprint's gate ([03](../../blueprint/03-design-concept.md#the-design-gate), D-028) plus these native items (D-NAT-033):

1. **Comps before code.** Comps or a SwiftUI prototype exist for the rung's screens and key moments, on both platforms. They are approved before the build: by BK when the screen is new or central, otherwise on his behalf, recorded as delegated (decide-dont-ask). Workers are briefed with the comp and this document, not only the behaviour.
2. **Screenshots read against this document.** iPhone 6.3-inch (402×874 pt) and a Mac window at 1440×900, in light and dark. On the iPhone also at the AX3 Dynamic Type size. Also with Reduce Transparency on. Each is read for: what the eye lands on first, whether the faces are the hero, whether anything is busy or equal-weight, and whether system chrome is untouched.
3. **Key moments used, not inspected.** On a real iPhone and a real Mac: send, a reply arriving, a decision arriving, approving, offline. Haptics are felt, not assumed.
4. **Journeys walked across devices.** The same bot is open on the iPhone, the Mac and the web. One action on one device shows the same state on the other two within one event round-trip.
5. **Accessibility.** A face is an image with the label `"{bot name}, {status sentence}"`. Every control has a label. VoiceOver reaches every action. Contrast meets 4.5:1 for text and 3:1 for boundaries, including on glass.
6. **Next to the reference.** One screenshot of the rung's main screen beside Grok Bot's equivalent at the same size. The question is whether it feels as calm and as finished, not whether it looks the same.
7. **Every feature gets an interaction pass.** Check hierarchy, type, spacing, control states, keyboard behavior, transitions and scroll continuity for the feature's task. Include the empty, loading, error, light, dark and accessibility states the feature changes. Record the reference and the observed result. Functional tests alone do not pass this gate.
