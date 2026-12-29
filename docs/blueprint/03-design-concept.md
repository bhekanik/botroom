# 03: Design concept

> Routine dreaming stays silent (D-756). A decision uses an ordinary bot message or card, and a proposed rule stays inactive until the person accepts it in conversation.

## Every feature includes visual and interaction acceptance

BK reaffirmed this requirement on 2026-11-15 (D-758). Functional checks alone do not finish a feature.
Use Grok Bot, ChatGPT, and iPhone Messages as references for hierarchy, navigation, feedback, and interaction detail.
Consult OpenAI dots and Meta Muse for character and activity where relevant and accessible, including the available Mobbin studies.
Name the specific reference principle in the feature design, then inspect the implemented screens and key states.
Keep Botroom's own palette, typography, faces, and platform rules. Do not add decoration or animations merely to resemble a reference.
When reference access fails, record the gap and use verified existing studies without claiming a fresh inspection.

## What this is to the person

Botroom is where BK keeps a team of persistent bots that do real errands on real computers: council-tax forms, bills, research, code, reminders, a group thread with his wife about the weekend. He does not open it to operate a tool. He opens it to check in on colleagues: who is busy, who needs him, what came back overnight, and whether anything he allowed has gone out. Then he leaves.

So the objects that matter are few, and each is shaped like a person or a decision, not a record:

- **A bot** is a colleague with a face, a name, a job and a memory. The face is the thing he recognises before he reads anything, the way he recognises a colleague by silhouette across a room (D-122, D-123).
- **A conversation** is the one continuous relationship with that bot. Always there, never "new" (D-128, D-372).
- **A card** is the bot standing beside him with one question. It is the only interruption the product allows itself, and a bot asks only for what has a consequence (D-093, D-676).
- **A computer** is where the bot's hands are. It has a name of its own and can be watched (D-280, D-303).
- **The threshold** is the edge of the room: the place where what a bot read turns into something that would leave (D-089).

Computers, rules, subscriptions and logs are infrastructure. They are set up once and rarely visited, so they belong in Settings and recede there (D-083). Today's UI gave both equal weight, and BK's verdict was "you didn't think about user flow or how a user uses the app" (D-083). The design keeps that split.

Before this concept the chrome was built once and rejected outright: "I really don't like your design, looks like something designed by a new developer who just learnt html and css a year ago." (D-080). A UI that meets every behavioural requirement and looks like that is a failure of this document, so this document specifies feeling, not only behaviour.

## A person can leave the work with their PA

Judge the result by how much work comes back to the person. Give PA a task, a deadline and enough authority to finish it. Leave the app. When you return, check the result where you would use it. Count missing results, repeated questions and any work the person must redo, including troubleshooting that the evidence does not justify.

- Relief means PA takes the next authorised step and stops following up once the work is done.
- Familiarity means PA remembers the plan without asking for it again.
- Confidence comes from a result the person can check. Separate what the source confirms from what PA infers.
- Agency means the person can change course and knows what a decision will allow.
- Warmth comes through in timing. If a train moves, tell the traveller why it matters even if they need to do nothing. Skip the unchanged repeat.

Check [the PA's judgement](07-work-and-autonomy.md#the-pa-connects-discoveries-with-what-matters), [a day away](../../evals/pa-baselines/README.md) and [the delivered result](../../evals/pa-trust/README.md). Ask the person how the handoff felt. Message counts alone cannot tell you.

## The concept

**A quiet room with living colleagues, and a threshold at its edge.**

The app is a graphite frame around a quiet room. The chrome has no hue: near-white and near-black surfaces, with contrast and type doing the work. Everything the person operates is matte and quiet: no blur, no glass, no gradient on chrome. Indigo is the only colour the chrome is allowed, and only for links, the "New messages" rule and the selection. On the web, the Home room uses rendered architectural miniature plates (Lounge, Library, Kitchen, Studio) in day and night variants with warm wood, plaster, and linen materials plus depth-layered furniture cutouts, while the Apple SwiftUI room port keeps its own `Canvas` materials in `BotroomRoom` (D-1210). Light still follows the clock and shifts between daylight and warm lamps. The bots are the vivid colour: eleven swatches, moving, blinking, leaning in, going to sleep. The room is the frame and they are the life (D-080, D-1189, D-086, D-088, D-1210).

The conversation in that room is a chat with a friend. BK's words: "it's not built like a coding agent, it's built like a messaging app that you use to talk to your friends." He gives a bot a task and goes away. The bot says what it will do, does it, and comes back with the result. How it did the work is not on the screen: no tool calls, no step counts, no cost, no model name. It is one press away for the day he is curious, and it is on screen all the time only if he turns Nerd view on (D-673). Every screen and every moment below follows from this.

The room has a visible edge. When an action would cross it, a thin line lights along the floor: one card, in place, saying what is about to leave. It is not a modal and not an alarm. It is the door at the threshold (D-089).

Why this and not something else: a bot doing his council tax is a colleague running an errand, and a colleague running an errand is watched with a glance, not a dashboard. Grok Bot's shape, quiet charcoal chrome with the bots as the only colourful moving things, is the bar he named (D-081). Four alternatives were rejected. A dashboard of cards instead of a room (D-088). A security console or trust score instead of a threshold, which makes the room feel like a bank (D-089). A separate visual language for conversation or trust, which would make the app feel like two products (D-080, D-153). A conversation that shows its machinery, which is a tool for a developer who wants to see how each thing was done, and was the first build (D-673).

## How the whole fits together

### The mental model

The person thinks in these nouns, and every surface uses these words and no others.

| Noun | What it is | Where it lives |
|---|---|---|
| **Bots** | Colleagues: face, name, one job, one memory | The sidebar, the room at `/`, the panel |
| **Conversation** | The one continuous relationship with a bot, per person ([06](06-the-conversation.md)) | The middle column, `/b/{bot}` |
| **Group** | A room with people and one or more bots ([09](09-group-chats.md)) | `/g/{group}`, the Groups section |
| **What waits** | The few things only a person can decide | The bot's or the group's own row, the count in the title |
| **Library** | What a bot produced: files, screenshots, notes | A panel tab |
| **Computer** | Where a bot's hands are, and where it browses ([16](16-bot-computers.md)) | Panel Computer tab, Settings → Computers |
| **Sources, crossings, grants** | What a bot read, what wants to leave, what was allowed ([18](18-trust-and-egress.md)) | The outside-content mark, the card, the grant line, the panel's Trust tab, Settings → Safety |
| **Settings** | How the workspace and the account are set up | One modal |

On the web, the bot panel groups **work items** and **schedules** under Work. Memory and Details hold **memory**, **knowledge**, **constraints** and **skills**. Botroom calls the nightly tidy **dream**. Settings holds **secrets**.

Words that leave the interface, and where they go instead: "chat", "new chat", "session", "thread", "context window", "token", "subagent", "compaction", "workstation", "worker job", "policy revision", "fingerprint", "taint". They live in Technical details disclosures or in the docs. The capability stays; only the label goes. "Chat" survives only in this blueprint where a hidden thread is meant (D-372, D-130).

Rejected and never coming back: chat lists per bot, a New chat button, chapters, episodes, an archive of past conversations (D-372, D-130, D-132), a pinned main bot (D-081), letter avatars.

### The map

```
┌──────────────────────┬───────────────────────────────────────┬─────────────────────┐
│ SIDEBAR      272 px  │ MAIN                                  │ BOT PANEL    380 px │
│ always present       │ the room at /, else one conversation  │ toggled, ?panel=    │
│                      │                                       │                     │
│ ⌕ Search ⌘K      +   │         ╭──────────────────────╮      │     ◖◗ 96 px        │
│                      │         │ ◖◗ bot name    ⋯  ⓘ  │      │  ButlerBot  17/550  │
│                      │         ╰──────────────────────╯      │  one status line    │
│ bots (one row each)  │ transcript: messages, what the bot    │ Details Memory Work │
│ face name preview •  │ made, the one card at the tail        │ Library Computer    │
│  Working  3 open     │ status line: face + what it is doing  │ Trust               │
│  Settled  0          │ composer                              │                     │
│ ── Groups ──         │                                       │                     │
│ BK  Alex      ⚙   │                                       │                     │
└──────────────────────┴───────────────────────────────────────┴─────────────────────┘
  Opens over everything: ⌘K palette, Settings, a sheet, an AlertDialog, New bot.
  Opens beside: the bot panel, following the selection, its tab kept in ?panel=.
  Replaces main: a group, a computer's viewer, /doctor (owner only).
  Getting back: every place has a URL, so browser back and Escape always work.
```

Rules the map enforces:

- **Always present:** the sidebar and main. The sidebar collapses to a 64 px face rail with ⌘\ and never becomes a menu (D-090).
- **Opens beside:** the panel, at 380 px, resizable 320–480, both widths remembered per browser (D-091).
- **Opens over:** Settings at 880×640, addressed by `?settings=`, over an `inert` workspace; the palette; one modal at a time, because two stacked modals are a trap (D-098).
- **Replaces main:** a group, a computer's viewer. Choosing an item returns to the exact card, not a regenerated summary (D-097).
- **Nothing is a modal cul-de-sac.** Deep-linking a card, a setting and a panel tab all work (`?card=`, `?settings=`, `?panel=`) (D-082).
- **The conversation has one default and one switch.** The default view is the design. Nerd view, in Settings → General, adds the details of how work was done, and "How was this done?" in a reply's menu shows them for one request ([05](05-workspace.md), D-673).

### The journeys, end to end

**1. Give a bot a task and walk away.**
He picks ButlerBot in the sidebar and types: "Compare the six places I have open for the trip, side by side in a sheet." Enter. The bubble rises 8 px and his Send takes the bot's colour (D-086, D-087). The face turns `thinking` within a frame. ButlerBot answers with one sentence, which is its plan: "I'll read the six listings and put them side by side in a sheet." (D-660). Then the conversation is quiet. One status line says what is happening in plain words: "Reading the six listings · 1m 12s". No row appears for a page read, a tool call or a step, and nothing asks him, because reading what he pointed at and making a new private sheet have no consequence that needs him (D-676). The bot works in its own browser on its own computer (D-682). He closes the app. Because the work takes longer than two minutes, the bot sends a progress note that ends "I'll send it when it's ready." When the work is done his phone shows one notification with the bot's name and the start of the reply (D-693, D-1221). He opens it and lands on the result: the sheet as a link, the pick with its key numbers, then the reasons (D-662). Under the reply sits one small mark, "From the web". The sheet is in the Library without being asked for. If he wants to know how it was done, the reply's menu has "How was this done?". If he wants to watch, the Computer tab shows the bot's computer and the job. Carried across the hand-offs: the request's `requestId`, the bot's face and status words, and the link to what it made. The one thing that must not break: between his message and the result there is nothing but the bot's own messages, and a message that only reports a wait is never one of them. For this task that is three: the plan, a progress note and the result (D-785). A longer task may add a note when something material changes. A step that does need him is journey 5.

**2. Morning: what my bots did overnight.**
The room is the front door, so the first thing he sees is who is where: one bot asleep in the basket, PA already at a desk, BudgetBot standing where it stopped with a speech bubble ("Needs your approval"). BudgetBot's row says the same words, and the count is in the page title. Three rows wait, each with a live face, a title in his words and an age ("Approve: merge PR #212", "Question: which card is the Amex?", "Didn't finish: couldn't open Outlook") (D-097). Each opens its own card in its own conversation. Opening the bot he was talking to yesterday puts him back where he stopped. A night with nothing to say is silent: a bot that checked and found nothing new says nothing, and the room shows it resting (D-162, D-186). Where he does want the night's work, it is one quiet row in that bot's conversation ("Latest dream · Automatic"), collapsed, listing what was reviewed, notes written, conversations resolved, with no decision buttons: he acts in conversation, not in a report, and the row's one control is Undo this dream (D-230). What carries over between the room, the count and the row: the bot's face, the item's words and its anchor, so the row he tapped is the row that opens.

**3. Set up a new bot.**
The pencil in the sidebar opens New bot. He types a name and a face appears and blinks, seeded from the name; changing body, colour or eyes moves the face live, and Enter creates the bot in one step with the face he previewed (D-125). The face plays `spawning` and flies into its sidebar slot (FLIP, 320 ms). Its conversation opens with a face and one question, or an empty conversation with "What should Job Finder do?" and three starter chips. The guided setup is optional, grants nothing, and asks one thing at a time, so it can never become a form to fill in before talking (D-125).

**4. A group with two bots.**
He makes a group called Weekend at Mum's, adds Naledi, Chef and DevBot, and sends the first message, which creates the room. People talk freely; a bot answers only when addressed with @Chef or the To chip above the composer, which remembers the last bot he addressed per group. Chef asks about times, DevBot writes them to the calendar, and the room's status line speaks for the addressed bot ("Chef is waiting for Naledi"). The rules that keep it civil are counted outside the model: three bot rounds and ten bot messages per human message, bots never trigger bots, and human messages queue rather than interrupt (D-180, D-181). Private memory never loads here, and a note may be used only if everyone who can see this room can also see where the note came from (D-182). When it goes quiet, a slim line appears: "This group has been quiet. It will be tidied in 2 days. Keep it". Closing dreams each bot's own thread and archives the room; nothing is erased (D-183).

**5. A bot reaches the threshold and asks.**
A reply used his mail, so one small mark sits under it: "From your mail". Pressing it opens "How was this done?", where the counts and names are ("Read: Mail 5"). Then the bot wants to read a council site he never named, with a command on its computer that carries what it read in his mail. That reaches outside, so it asks (D-676). A card rises in place and a 2 px line lights along its top edge for 240 ms: "Reach westbridge.gov.uk · From your mail · Private". The raw command is one disclosure away. He presses Grant, and the sheet states the bound before he commits: "This bot · this site · 30 days". The card closes to one short line that stays in the conversation in both views: "You gave ButlerBot access to read westbridge.gov.uk for 30 days · Undo" (D-674). The next read of that site does not ask (D-089, D-481). Had he pressed Run once, the card would close and leave no line: a one-time allow is kept in the request's sheet and in the audit, not in the chat. A send never takes a grant: an email to the council asks every time, with Run once or Don't run, and its card offers no Grant (D-779, D-830). A crossing his own rules block reads "Blocked by your rule" with a link to Trust, and the bot gets on with independent work: certain, not punished. What carries over: the grant appears as a row in the panel's Trust tab in the same words, "Last used" starts counting, and Undo on the line revokes it at once. The one thing that must not break: the page never scrolls away from the card he is deciding.

**6. Take over a bot's browser for a login.**
A bank will not accept the bot's saved session, so the bot asks, and the card says what it needs. He opens the Computer tab and the viewer: the bot's own Chrome on its own desktop, one browser per bot, never shared between bots (D-380). It reads "ButlerBot has control · Take over". He takes over, the caption becomes "You have control · ButlerBot will wait", bot input pauses, and the state change is recorded (D-317, D-381). He signs in himself, hands back, and the bot continues with a session it can use but whose password never entered a model's context. What carries over: the job in the Computer tab, the same bot face in the caption, and the audit row that records who had control. Watching and taking over are different acts, and neither is an approval: approvals stay cards in the conversation, where they can be read, stored and reversed.

### Shared patterns

One per job. A new feature reuses them; it does not invent its own.

- **Pick a bot:** a sidebar row, ⌘K, or the face in the header pill. Always face and name, never a letter.
- **One card.** Every decision is the same component: surface `--card`, radius 14, padding 16, a header row with a 20 px face and "{bot} needs your approval" at 13/500, a title at 17/550, one or two lines of plain words, a closed exact-action disclosure, buttons right-aligned. Buttons run secondary → primary → destructive-outlined, and 1–3 answer them when the card has focus. Approvals, questions, policy, narrowing, credentials, guided setup, timezone, skill drafts, schedules, reminders and preference changes all use it (D-093, [19](19-approvals.md)). A dream digest is a row in the transcript, never a card (D-230).
- **One confirm.** Destructive actions use an AlertDialog that names what is lost ("Revoke this grant? The next send to this recipient will ask again."). Never `window.confirm` (D-093, D-098).
- **One undo.** Reversible changes show a toast with Undo for 6 s. On the web, press F6 to focus the newest toast action, including inside Settings. The timer pauses while the action has focus. The server keeps an "undo if still current" record where it can. A reversible change appears at once. If it fails, the previous value returns with the reason. Money, a send, a credential and a grant each wait for the server (D-525).
- **One "this changed" signal:** a 600 ms wash in the bot's colour at 12%. Nothing else flashes, and nothing flashes red unless the person denies or a worker is unreachable (D-087, D-089).
- **One error place.** Inline beside the control that failed, in plain words, with the action that works now. App-level trouble (stream down, signed out) goes in one slim bar under the header. A toast never carries an error that needs a decision (D-014).
- **One end for a card.** An answered card gives up its space in one layout update. Rows below ease into place over 240 ms (D-1181). A lasting grant, a denial and a block each leave one plain line in the conversation. A one-time allow leaves none. [19](19-approvals.md) states the three outcomes. Every decision is kept in the request's "How was this done?" sheet and in the Trust audit, and its anchor still opens it (D-093, D-674).
- **One sheet for how.** "How was this done?" in a reply's menu opens the steps, the approvals, what was read, the cost and the model for that request. Nothing else in the default view shows machinery (D-673).
- **One technical disclosure.** Raw arguments, ids, hosts, revisions, fingerprints and byte counts live behind a closed "Technical details". Never on the primary path.
- **One empty state:** a large face, one line of invitation, one action.

### Across surfaces

The same nouns, states and sentences everywhere, so moving between surfaces feels like one product (D-373).

- **Web** is canonical: three columns at 1440 px, one at 390, dark and light.
- **PWA** is the same app installed. It caches build files and an offline page, never an API response and never the app shell, because a cache could hand one person's data to the next (D-104). The offline page says the app is offline and offers Reload; it never names the network.
- **iPhone and Mac,** native Swift/SwiftUI apps built alongside the web ladder (D-718, [25](25-ios-app.md), [native apps](../native-apps/blueprint/README.md)). A native face renderer, a Live Activity with the working bot's face, Home Screen widgets, a share-sheet "Send to a bot", and Run once / Don't run from the lock screen behind Face ID. A notification shows the bot's name and the message itself, and the system's own preview setting decides what a locked screen shows (D-1221).
- **Push** carries `{v, kind, botName, tag, url}`, a fixed title built from the bot's name and the kind ("PA needs your approval"), and only a path inside the app (D-105, D-185). It is sent for a card that waits, and once when a task he walked away from ends; it never carries the reply's text (D-693, [24](24-attention-and-notifications.md)).
- **Voice** speaks the same sentences. Dictation lands in the draft it started in; read-aloud uses the browser voice by default; voice mode is a hands-free loop that ends a turn on silence, prosody and the words, and that listens for a barge-in while it speaks but never transcribes then (D-252, D-254, D-458, D-459). Design consequence: every status sentence must be speakable in under about three seconds, which caps it near eight words (D-407).
- **Headless** clients get the same envelopes and ids-only events from `/api/v1`, and the same vocabulary from one shared module rather than a second copy ([23](23-application-contract.md)). A surface that invents its own words for "Waiting for your decision" is a bug.

### The system's own state

What he always knows without asking, and where it lives:

| He knows | From | Never from |
|---|---|---|
| Who is busy, who needs him, who is asleep | The faces, everywhere they appear (D-124, D-088) | A status dashboard |
| How much waits on him | The words and numbers on the rows, and their sum in the document title ("(2) Botroom") and the app badge (D-109, D-1137) | An unread count that mixes results with decisions |
| Whether the app is live | One slim bar, only while the stream is down; faces hold still in their last pose (D-057, D-124) | Motion that keeps playing while stale |
| What the selected bot is doing | One status line under the transcript, in plain words, the only polite live region for bot state | Per-face announcements, a list of tool calls |
| That a reply used outside content | The outside-content mark under the reply, in plain words: "From the web", "From your mail". The counts and names are in the sheet and in Nerd view (D-674) | A badge on every reply |
| What has left, and what he allowed | The grant line in the conversation, the request's sheet, the panel's Trust tab, Settings → Safety → Audit | A score |
| What just changed | The 600 ms wash, the unread dot, the "New messages" divider (D-087) | A toast for every event |
| That a task he walked away from has ended | One push with the bot's name and the start of the reply, when he is not in that conversation (D-693, D-1221) | A push for each step |
| What is saved and what is still going | Optimistic updates with Undo; "Settling..." while it settles; "Couldn't send. Your message is still here." | Silent failure |
| What is costing money | Settings → Usage & limits; a spent limit in the attention list, once; one request's cost in its sheet and in Nerd view (D-673) | A cost line under every reply, a permanent meter |

## Principles

**It is a messaging app, not a coding agent.** This is the product principle, and the eight below are read under it. The conversation reads like a chat with a friend who says "I'll do it" and comes back with the result. A coding agent shows its work, because its user is a developer who checks each step. Botroom's person gave a task to a colleague and wants the outcome. So the default view holds what was said, what was made and the one thing that needs him. How it was done is kept, one press away in "How was this done?", and on screen only for a person who turned Nerd view on (D-673). When a design choice is in doubt, ask: would a friend's message show this?

1. **The bots carry the colour and the motion; the room carries the light.** Every chrome neutral has no hue, and indigo appears only on links, because the bots are already colourful and a colourful frame competes with them (D-080, D-1189, D-086).
2. **One primary thing per screen, always.** Busy comes from equal weight. The eye lands on the faces, then the conversation, then the one card; the rest waits (D-084, D-093).
3. **Trust appears when a crossing is near, and what he agreed to stays in plain sight.** No console, no score, no red banner for a normal crossing, because a permanent warning is noise. A lasting grant, a denial and a block each leave one plain line in the conversation, in both views. A one-time allow leaves none there. Hiding how work was done must not hide what he agreed to (D-089, D-674).
4. **Every wait is named, and the only thing that moves is the bot.** A spinner shows that time is passing; a sentence shows what is happening, and a person can decide whether to wait. The sentence is in plain words and never names a tool (D-087, D-673). While the bot works, its face on the status line performs and a band of light crosses the words, so the line looks alive with no spinner (D-751).
5. **Nothing flashes to mean "normal".** Colour and motion report state, never category; red means denied or unreachable (D-086, D-089).
6. **Every decision is kept, and its link still opens.** A decision outlives the moment it was made, so it can be found, read and reversed later. It is kept in the request's "How was this done?" sheet, the panel's Trust tab and the audit in Settings → Safety. It is a row in the conversation only when it changed what he gets or what the bot may do (D-093, D-674).
7. **The app never lies when it is broken.** Faces freeze, buttons hold with "Reconnecting…", a failed send keeps the draft, and an unknown outcome is `needs_review`, never a replay (D-014, D-190).
8. **No dead ends.** Every error, empty and blocked state says what happened, offers the action that works now, and shows the way back, and never offers a fix only the owner can apply (D-014).

## Key moments

| Moment | Should feel | Interaction that makes it land |
|---|---|---|
| First open, no bots | Invited, not instructed | A 160 px face blinks in the middle of the room: "Who's on your team?" with an inline name field. Typing reseeds the face; Enter creates the bot and opens its conversation |
| Creating a bot | Meeting someone | Every change to body, colour or eyes moves the preview; Create plays `spawning` and flies the face into its sidebar slot (FLIP, 320 ms) |
| Sending a message | Heard instantly | The bubble rises 8 px and fades in 160 ms; the face is `thinking` within a frame; the status line says "Thinking...", and its 40 px face arrives, holds for a moment and turns once (D-751) |
| Working | Left in good hands | The face on the status line looks about, leans in and turns once in a while, and a band of light crosses the words (D-751). The words change in place, elapsed time shows after 10 s, and there is no row for a step and no spinner anywhere |
| A card arrives | Gently summoned, then a door | The face leans in and wiggles once, the badge counts up with a 200 ms spring, the card rises in place and takes focus; if it is a crossing, a line in `--primary` lights 240 ms along its top edge |
| Deciding | A clear, bounded choice | The sheet states "This bot · this recipient · private data · 30 days" before the button; the button says Grant, not "Always allow" |
| A card settling | Answered, and out of the way | The card gives up its space at once. Rows below ease into place over 240 ms ([19](19-approvals.md), D-1181). Focus moves to the line the card leaves, or back to the message box. The line does not rise in again |
| Done | A friend came back with the answer | The result is a message: what the bot made as a link, then the answer. Happy closed-arc eyes, one hop with squash, once, then idle; if he is not in that conversation, an unread dot and one push with the bot's name and the start of the reply (D-662, D-693, D-1221) |
| Asking how it was done | Curiosity answered once, then gone | "How was this done?" in the reply's menu opens a sheet over the conversation: the steps, the approvals, what was read, the cost, the model. Closing it leaves the chat as it was |
| Failed | Informed, not alarmed | The face droops, never recolours; the failure row names the cause in plain words with Retry and Try another model |
| Overnight | Quiet night activity | Low closed eyes and a 5 s breathing cycle; "Dreaming · reading 4 conversations"; nothing in the morning: the night leaves no row (D-756) |
| Waiting on a computer | Patient | The slow `loading` orbit and "Waiting for the Studio Mac", with Cancel inline |
| A bot is blocked | Certain, not punished | "Blocked by your rule: send to this recipient" with a Trust link, while the bot's independent work carries on |
| Taking over | In control, briefly | "ButlerBot has control · Take over" becomes "You have control · ButlerBot will wait", and the change is recorded |
| Connection lost | Honest | "Reconnecting…" in one slim bar; faces freeze where they were; every card button holds with the same word |
| Empty conversation | Ready | A 160 px face, "What should {bot} do?", and three starter chips drawn from its job and open work |
| First launch of voice mode | Easy to stop | Listening is drawn as one ring on the composer; the words wait if the bot is busy ("Waiting for ButlerBot to finish, then sending: …") with Don't send (D-255) |

## Visual language

All values are real tokens from `web/src/index.css`, except `--destructive`, which is in `web/src/destructive.css`. Dark is the default and set before first paint; light is first-class, not a fallback.

**Type.** Geist Sans for interface and prose, Geist Mono for commands, hosts, ids and shell output, both self-hosted variables (`'Geist Variable'`, `'Geist Mono Variable'`). Seven steps on a 4 px grid, sentence case everywhere, tabular numerals for times, counts and elapsed.

| Token | Size / line | Weight | Use |
|---|---|---|---|
| `--text-xs` | 12 / 16 | 450 | timestamps, chips, captions, badges |
| `--text-sm` | 13 / 18 | 450 | previews, card help, settings help, audit |
| `--text-base` | 14 / 20 | 450 | controls, sidebar names (500) |
| `--text-body` | 15 / 24 | 400 | transcript prose |
| `--text-lg` | 17 / 24 | 550 | card titles, the panel's bot name |
| `--text-xl` | 20 / 28 | 600 | settings and dialog titles |
| `--text-2xl` | 24 / 32 | 600 | empty-state invitations |

**Colour.** The chrome is Graphite: no hue at all, like Linear or Vercel. Near-white and near-black surfaces carry the contrast, and type does the rest. Indigo is the only chrome colour, kept for links, the "New messages" rule and the selection (D-1189).

| Token | Light | Dark | Meaning |
|---|---|---|---|
| `--background` | #FAFAFA | #0A0A0A | the page |
| `--sidebar` | #F7F7F7 | #0A0A0A | the shelf |
| `--card` | #FFFFFF | #151515 | raised surface, cards |
| `--accent` | #F0F0F0 | #222222 | hover, active tab |
| `--sidebar-accent` | #EBEBEB | #222222 | selected row |
| `--border` | #E3E3E3 | #282828 | decorative hairline |
| `--input` | #868686 | #717171 | a control's boundary, 3:1 |
| `--foreground` | #0F0F0F | #F2F2F2 | text |
| `--muted-foreground` | #5D5D5D | #A1A1A1 | secondary text |
| `--primary` | #161616 | #BDBDBD | primary actions, the threshold line |
| `--primary-foreground` | #FAFAFA | #0F0F0F | label on primary |
| `--info` | #504FD5 | #939FF8 | links, the "New messages" rule |
| `--selection` | #CAD1FC | #3E438D | selected text |
| `--destructive` | `oklch(.530 .195 22.7)` #C32132 | `oklch(.705 .178 21.4)` #FB6A6D | Don't run, and real failure |
| `--ring` | `--foreground` | same | keyboard focus, drawn at 60–65% |

The primary is near-black in light. In dark it is #BDBDBD, not near-white: a near-white **Run once** was the loudest thing on screen, which D-084 rejected. At #BDBDBD it is 9.7:1 on the card, darker than the text, and still clearly the primary next to the outlined buttons (D-1189). Every text token clears 4.5:1 and `--input` clears 3:1 on every surface in both themes; `web/test/workspace/theme-contrast.test.ts` checks it. Focus is the system ring, never the bot's colour: at 1.08:1 on ivory a bot-coloured ring is invisible. The rule is `outline: 2px solid color-mix(in oklch, var(--foreground) 65%, transparent); outline-offset: 2px` (D-084, D-101).

The web message field shows focus through the composer's single border, using `--ring` at 60%. Its buttons keep their own focus indicators (D-922).

**Bot colours.** Eleven swatches, all clearing 3:1 against both backgrounds for the body silhouette: ivory #F4F4F2, graphite #7A7A80, red #E14E5E, tangerine #DD7230, amber #E39B36, green #38A969, teal #5DB8A3, sky #5B7FF0, indigo #716EE4, violet #A161E1, magenta #D9549A. Light deepens tangerine, amber, teal and green to #D06A2A, #B97212, #3E8F7B, #2F9158 to hold 3:1. Eyes are #1A1510 in both themes; an ivory body gets a 1 px inner shade `rgba(30,22,14,.16)` in light. Colour never changes with state: identity is its only job (D-086).

Your bubble and Send take the selected bot's colour, or `--card` and `--primary` under the Neutral accent setting (multi-bot groups keep bubbles neutral and use `--primary` for Send). Bubble fills tune in OKLCH (`web/src/lib/contrast.ts`, exported to Apple via `palette.json` under D-NAT-205) so primary text (`#FAFAFA` or `#0F0F0F`) reaches at least `5.4:1` WCAG and `75 Lc` APCA, 90%-opacity quoted replies stay above `4.5:1` (`>= 65 Lc`), every swatch holds a `3:1` UI boundary (with `--bubble-light-ring` borders on light `ivory` and `amber`), all 55 swatch pairs stay at least `0.05` OKLab apart, and no bubble sits within 20° of the destructive hue (D-086, D-NAT-205).

**Materials and depth in the chrome.** Matte and flat. Dark chrome has no shadows: depth comes from tone (#0A0A0A → #151515 → #222222), and a floating layer gets a 1 px inset ring instead. Light uses hairlines plus `--card-shadow: 0 1px 2px rgb(0 0 0 / .04), 0 0 0 1px rgb(0 0 0 / .02)` and `--float-shadow: 0 8px 24px -8px rgb(0 0 0 / .16)` for floating layers only. Scrims are black at low alpha (`rgb(0 0 0 / .32)`, heavy `.65`; in dark `.45` and `.72`). No blur, no glass, no gradient on chrome (D-085, D-1189).

**History: the warm chrome (D-084, replaced by D-1189 on 2026-12-03).** Until Graphite, the chrome was a warm neutral gallery around a walnut and moss room. Every neutral carried hue 70–80 at low chroma, with no pure black or white, and brass was the only accent. The values were: `--background` #F4F1EC / #0F0D0B, `--card` #FEFDFB / #24211E, `--accent` #EAE5DF / #34302B, `--border` #D8D3CD / #3C3732, `--input` #857F77 / #7F7971, `--foreground` #1E1A15 / #ECE7E1, `--muted-foreground` #605A53 / #AAA39B, `--primary` brass #684C31 / #C5AB8C, `--info` #0065B4 / #5AACED, `--sidebar` #F0ECE7 (light). Do not build from these.

**Shape and spacing.** 4 px grid. `--radius-control` 6, `--radius-row` 10, `--radius-card` 14, `--radius-bubble` 18, full for pills. Sidebar 272 px (232–360), panel 380 px (320–480), transcript column at most 720 px centred, composer at most 760 px. Density: comfortable in the transcript, compact in the sidebar, Settings and Trust.

**Iconography.** Lucide at 16 px (18 in the composer), stroke 1.75, `--muted-foreground` turning `--foreground` on hover. Icons never carry state; faces and words do. No emoji icons. Trust reads `book-open` source, `arrow-up-right` crossing, `shield-check` grant, `ban` blocked, `rotate-ccw` revoke (D-085, D-089).

## Motion

Open a conversation on a phone, type a draft, choose **Reply** and then **Cancel reply**. The quote expands above the text and closes back into the same edge. The field stays focused. Go back to the bot list. The same row returns to its place and takes focus (D-1289).

The default easing is `--ease-quiet: cubic-bezier(.2,.8,.2,1)`.

| What | Duration | Note |
|---|---|---|
| Button press and release | 70 ms down, 120 ms up | Change opacity without moving the hit area |
| Phone navigation | 220 ms in, 200 ms out | The new page comes from the right. Back uncovers the previous page. |
| Desktop navigation | 180 ms in, 150 ms out | The desk opens beside the sidebar. Home reveals the same room with the lights as you left them. |
| Changing rooms | 180 ms | Keep the current room visible until the next picture fades in. If another choice interrupts the fade, reverse it in 140 ms. |
| Notification | 160 ms in, 140 ms out | Enter from the top and leave through the same edge. Leave room to tap Try again. |
| Switch conversations on desktop | 64 ms out, 96 ms in | The conversation and its open Details panel move 6 px towards the sidebar. The new one comes from that same point. The selection mark moves between rows in 160 ms. |
| Sheets, including grants and “How was this done?” | 220 ms in, 180 ms out | Open from the bottom on phones or the side on desktop. Return through the same edge with the contents still visible. |
| Desktop panel | 180 ms in, 150 ms out | Slide in from the right. The conversation and its controls follow the panel edge. Escape reverses the slide. |
| Panel tabs | 160 ms | Show Close immediately. Bring the tabs in with the panel. When opening from the keyboard, focus the selected tab straight away. One highlight follows the selection. Each touch target is at least 44 × 44 px. |
| Compact sidebar | 180 ms to narrow, 150 ms to expand | The names fade as the sidebar narrows. Each visible face moves into its place in the icon column. |
| Composer action | 160 ms | Voice and Send share a position. Typing more text leaves Send still. |
| Quote, attachments, dictation and voice mode | 160 ms in, 140 ms out | Open above the draft and close towards it. Keep the field and the action row still. |
| Listen and spoken script | 160 ms in, 140 ms out | Listen opens above the field. The script opens from the player. Closing either one follows the same path back. Keep Pause still when changing speed. |
| Dialog | 200 ms in, 140 ms out | Scale from 98% to full size and fade in. On phones, Settings uses the bottom sheet transition. |
| Search | 200 ms in, 140 ms out | Expand from 94% at the Search button or from the top for a keyboard shortcut. Keep the results and keyboard position until the dialog closes. |
| Send | 160–280 ms | When space is free, the bubble travels up from the composer. In a full conversation it rises 8 px. The saved message keeps its position and finishes the same motion. |
| Refused send | 160 ms | Return the bubble towards the composer. Keep the draft and show the error there. |
| Message arrival | 160 ms | Rise 8 px and fade once. Skip history, reopened chats and delivery confirmations. |
| Teammate activity | 160 ms | Make room above a queued reply as the activity appears. Keep the reply in view. |
| Card arriving in an open conversation | 160 ms | The row takes its full space at once. The card is revealed and rows below move into place (D-1181) |
| Threshold line | 240 ms in, 160 ms out | One 2 px `--primary` line at the card's top edge, fading at the ends |
| Card settling | 240 ms | The row takes its final height at once. A shorter receipt fades in place while rows below move into place ([19](19-approvals.md), D-1181) |
| "This changed" wash | 600 ms | The bot's colour at 12%, once |
| Outside-content mark | 160 ms fade, 4 px rise | Once per reply, never on re-render |
| Revoke | 160 ms row fade | The audit row appears without motion |
| Sidebar bot expanding | 180 ms height | Instant with reduced motion |
| Badge counting up | 200 ms spring | A decision arriving |
| Created bot flying into place | FLIP 320 ms | Once, on Create |
| Faces breathing | 4–6 s while dormant, 5 s dreaming | Research rule |
| A bot strolling in the room | 40% slower than v1 | Pauses before setting off, eases in and out, never teleports |

Turn on **Reduce Motion** in Settings or the operating system. Controls change in place. Page changes skip the slide. When Details opens or closes, the panel fades in place. If the sidebar changes width, its toolbar also fades. The conversation changes width once. Short fades take 80 ms. A card takes its new height at once. Faces keep their expressions, but the bots stay still. The threshold line appears without drawing and the caret stops blinking (D-087).

On touchscreens where the browser offers vibration, turn on **Settings → General → Haptics** to try a short tap. The switch starts off and applies to this browser. Feel for one tap when the composer accepts a send, when you choose a reaction or when copying succeeds. Delivery, reconnecting and background updates stay quiet. **Reduce Motion** and **Haptics** work independently.

## Hierarchy and restraint

| Screen | Primary | Secondary | Hidden until asked |
|---|---|---|---|
| Room (`/`) | The bots and their states | Furniture, daylight, one bubble per bot that needs you | Anything that reports activity through decor |
| Sidebar | Faces and names | Preview line, unread dot, status dot | Working details, resolved and hidden threads |
| Conversation | The person's and the bot's messages, what the bot made, the one pending card | The status line, the outside-content mark, a grant line | How it was done: "How was this done?" for one request, Nerd view for all of them (the work line with steps, tool calls, cost and model). Raw payloads, ids and revisions sit one level deeper (D-673) |
| Card | The crossing and its destination | Data class, source, expiry | Exact command, byte count, capability ids |
| Bot panel | Face, name, the active tab's list | Edit actions | Technical details, audit history |
| Settings | Section title and its rows | One muted help line | Raw config, diagnostics, activity log |
| Trust | Bot, crossing, scope | Last used, expiry, Revoke | Audit detail, raw host list, policy revision |
| Group | People's messages, the addressed bot's reply | The To chip, member faces | Other members' private work, backing threads |
| Computer viewer | The desktop, who has control | Job, elapsed, Hand back | Exact input events, CDP log |

Deliberately left off, with reasons:

- A trust score, a red "untrusted" badge on every reply, a security dashboard on the home screen: they make a normal crossing feel like an incident (D-089).
- A permanent capability list in the sidebar, or infrastructure on the primary path: computers and rules are set up once (D-083).
- Machinery in the conversation: a row for a tool call or a step, an answered one-time approval, a count of sources, a model's name, a "condensed" divider. A friend's message shows none of these (D-673, D-670).
- A token meter, a context meter, a cost meter on the main path: the conversation shows a cost only in Nerd view (D-673); spend is in Settings → Usage & limits, and a spent limit is in the attention list.
- Chat lists, a New chat button, a per-bot conversation page as a browse surface: one conversation per bot (D-372).
- A second notification channel, a toast for a decision, a modal for a crossing: one channel, one card (D-093, D-105).
- Spinners, emoji icons, letter avatars, glass, gradients on chrome, bot-coloured focus rings (D-084, D-085, D-087).
- The classic UI anywhere, including behind a link: a fallback nobody declares becomes a second product (D-103).
- The words "taint", "lethal trifecta", "policy revision", "fingerprint", `tool:email`, `workspace:home`: plain words or Technical details (D-089, D-094).

## Taste references

| Product | What makes it good | Take | Leave |
|---|---|---|---|
| **Grok Bot** (BK's primary reference, studied hands-on) | Faces repeated at three scales (row, header, panel); quiet charcoal chrome; a bot-centred inbox where conversation, Library and Computer are views of one bot; Settings as grouped rows; an "Accent: Bot color" option | The conversation that reads as a chat with a friend, with no tool calls on screen (D-673); the information architecture, the face genre, the Settings structure, the Library tab, the accent option | Its voice, Connect Apps, Vault, Usage and Billing, the pinned "Main Bot", its character artwork (D-081) |
| **Meta Muse (Jolly)** | Activity as pose plus one short status right under the face | Face + name + one-line status at the top of a conversation | 3D plush rendering and props |
| **OpenAI dots** | Tiny close-set eyes with no mouth; silhouette as identity; "Alfred has control · Take over" during computer use | Eye proportions; the computer-control caption in the Computer tab | Fuzzy texture, launch accessories |
| **OpenMausBot** | Fluid spring motion on many faces at once; an avatar editor with shape, expression and colour grids | The motion runtime and the editor's layout (adapted, Apache-2.0) | Its mascot body and eye data |
| **Anthropic's containment writing** | Plain language about a hard boundary, boundary first | The tone of the threshold copy: what will leave, where, and for how long | Its console UI |
| **OWASP's least-privilege material** | Approval as one layer among several, with an adversarial test | Containment before approval as a design principle (D-007) | The checklist tone |
| **BK's own room and lounge** | An architectural miniature with a real day, and bots that live in it | Card anatomy, calm, daylight, pastimes (D-088) | Ambient decor that pretends to report bot activity |

## Screens

### Workspace: the room, desktop, dark

```
┌──────────────────────┬───────────────────────────────────────────────────────┐
│ ⌕ Search ⌘K      +   │ ╭───╮                                            ╭──╮ │
│                      │ │ ☼ │   the window, the sky by the clock        │  │  │
│                      │ ╰───╯                                            ╰──╯ │
│                      │                                                       │
│ ◖◗ BudgetBot       • │      ▭▭▭▭▭▭▭  sofa                 ╭──╮  door         │
│   Checking the post  │ ◖◗ waiting           ◖◗◖◗ two at the tea counter      │
│ ◖◗ DevBot          1 │ ▭▭▭▭   ▭▭▭▭   desks                                   │
│   Needs your approval│ ◖◗ needs you    ◖◗ working    ◖◗ idle in armchair     │
│ ▌◖◗ ButlerBot        │ ╭ Needs your approval ─╮   ┃ lamp                     │
│   Sending now…       │ ╰──────────────────────╯   ◖◗ dreaming in basket      │
│ ◖◗ PA                │                                                       │
│   Nothing new        │                                                       │
│ ── Groups ────────── │                                                       │
│ ◖◗◖◗ Weekend at Mum's│                                                       │
│ BK  Alex       ⚙  │                                                       │
└──────────────────────┴───────────────────────────────────────────────────────┘
```

On web Home, a bot’s expression and position help you read its activity. A bot that needs you turns towards you. A failed bot slumps. Working bots use laptops, waiting bots sit on the sofa, and dreaming bots sleep in the basket. An idle bot can nap on a cushion. Its status stays idle. Focus a bot to read its name and status, then press Enter to open its conversation.

### The Studio uses the desk and sofa in the background

The Studio’s day and night images include the desk, sofa and lamps. The first two work seats use that desk. The first lounge row uses the pictured sofa. Drawing the usual furniture over them would duplicate both. Extra desks still appear when more bots work. The Studio also hides the watercooler bubbles. Other rooms keep their separate furniture layers (D-1210).

When replacing either image, check both light settings at the same size. The first laptops sit near 37% of the room height and the sofa seats at 32.6%. The layout uses those positions to place bots on the furniture. See [room layout](../../web/src/world/scenes/room-layout.ts).

Light falls on the [bot’s surface](04-bots-and-faces.md#bodies) from the window or lamps. A turn mirrors the face and reverses the gradient so the lit side still faces the light. Contact shadows follow the supporting surface. Laptop and TV light adds a cool reflection. This is an approximation. Furniture does not block individual rays of light.

### A finished task in the default view, desktop

```
┌──────────────────────┬──────────────────────────────────────────────────────────────┐
│ ⌕ Search ⌘K      +   │                   ╭──────────────────────╮                   │
│                      │                   │ ◖◗ ButlerBot   ⋯  ⓘ  │                   │
│                      │                   ╰──────────────────────╯                   │
│ ▌◖◗ ButlerBot        │                                             Today · 19:40    │
│   Trip comparison…   │          ┌───────────────────────────────────────────────┐   │
│ ◖◗ DevBot          1 │          │ Compare the six places I have open for the    │   │
│   Needs your approval│          │ trip, side by side in a sheet                 │   │
│ ◖◗ BudgetBot         │          └───────────────────────────────────────────────┘   │
│   Checking the post  │ ◖◗ I'll read the six listings and put them side by side      │
│ ◖◗ PA                │    in a sheet.                                               │
│   Nothing new        │                                                              │
│                      │ ◖◗ Four of six read. Two prices differ from the tabs, so     │
│                      │    I'm noting both. I'll send it when it's ready.            │
│                      │                                                              │
│                      │ ◖◗ Trip comparison · Sheet                        Open ↗     │
│                      │    Hillside Lodge is the best pick: £112 a night, free       │
│                      │    cancellation, parking. Two more are close and two are     │
│                      │    worth skipping. One thing to ask before you book: is      │
│                      │    breakfast included?                                       │
│                      │    From the web                                              │
│                      │                                                              │
│                      │ ╭──────────────────────────────────────────────────────────╮ │
│                      │ │ Message ButlerBot…                                       │ │
│ BK  Alex       ⚙  │ │ +  mic  voice                                         ↑  │ │
│                      │ ╰──────────────────────────────────────────────────────────╯ │
└──────────────────────┴──────────────────────────────────────────────────────────────┘
```

Intent: this is the main design of the conversation, and every other conversation screen is measured against it. It should feel like a message thread with a friend who is good at the job: his own words, three short messages from the bot, and a link to the thing it made. Between his request and the result there is nothing else: no row for a page read, no approval record, no cost, no model name (D-673). The eye lands on the first line of the result, which is what the bot made (D-662), then on the pick. The one small mark, "From the web", tells him the answer came from outside and is the only trace of how the work was done. The sidebar row shows the start of the bot's last message, and the pill shows only who he is talking to (D-661). The composer shows no model, because he did not change it.

### The same conversation in Nerd view

```
┌──────────────────────┬──────────────────────────────────────────────────────────────┐
│ ⌕ Search ⌘K      +   │                   ╭──────────────────────╮                   │
│                      │                   │ ◖◗ ButlerBot   ⋯  ⓘ  │                   │
│                      │                   ╰──────────────────────╯                   │
│ ▌◖◗ ButlerBot        │                                             Today · 19:40    │
│   Trip comparison…   │          ┌───────────────────────────────────────────────┐   │
│ ◖◗ DevBot          1 │          │ Compare the six places I have open for the    │   │
│   Needs your approval│          │ trip, side by side in a sheet                 │   │
│ ◖◗ BudgetBot         │          └───────────────────────────────────────────────┘   │
│   Checking the post  │ ◖◗ I'll read the six listings and put them side by side      │
│ ◖◗ PA                │    in a sheet.                                               │
│   Nothing new        │                                                              │
│                      │ ◖◗ Four of six read. Two prices differ from the tabs, so     │
│                      │    I'm noting both. I'll send it when it's ready.            │
│                      │                                                              │
│                      │ ⌄ Worked for 16 min · read 6 pages · made 1 sheet            │
│                      │     Listed 6 tabs · read 4 pages                         ›   │
│                      │     Read 2 pages · made 1 sheet                          ›   │
│                      │     Read: Web 6                                          ›   │
│                      │     $1.84 · 40.8k tokens                                 ›   │
│                      │                                                              │
│                      │ ◖◗ Trip comparison · Sheet                        Open ↗     │
│                      │    Hillside Lodge is the best pick: £112 a night, free       │
│                      │    cancellation, parking. Two more are close and two are     │
│                      │    worth skipping. One thing to ask before you book: is      │
│                      │    breakfast included?                                       │
│                      │    Read: Web 6  ›                                            │
│                      │                                                              │
│                      │ ╭──────────────────────────────────────────────────────────╮ │
│                      │ │ Message ButlerBot…                                       │ │
│ BK  Alex       ⚙  │ │ +  mic  voice                                         ↑  │ │
│                      │ ╰──────────────────────────────────────────────────────────╯ │
└──────────────────────┴──────────────────────────────────────────────────────────────┘
```

Intent: the same chat with the back taken off, for a person who turned Nerd view on in Settings → General. It is a secondary surface: one line more for each request, not a second product. The work line sits above the result in muted text. Closed, it is the one summary line. Opened, it holds the steps, what the reply read with its counts, and the cost when money was spent; each line opens Technical details (D-659). The outside-content mark gains its counts and names. Nothing in Nerd view is louder than a message, and the messages do not move or change when the switch is turned. It should feel like looking over a colleague's shoulder: plain lines, no colour, no badges, no spinner.

### The "How was this done?" sheet

```
┌ How was this done? ─────────────────────────────────── ✕ ┐
│ ◖◗ ButlerBot · Today 19:40 · worked for 16 min           │
│ "Compare the six places I have open for the trip…"       │
│ ──────────────────────────────────────────────────────── │
│ Steps                                                    │
│   Listed 6 open tabs                                  ›  │
│   Read 4 pages                                        ›  │
│   Opened 2 pages in its own browser                   ›  │
│   Made 1 sheet: Trip comparison                       ›  │
│ Approvals                                                │
│   None                                                   │
│ Read                                                     │
│   Web 6                                                  │
│ Cost                                                     │
│   $1.84 · 40.8k tokens                                   │
│ Model                                                    │
│   GPT-6 Luna                                             │
│                                                          │
│ ▸ Technical details                                      │
└──────────────────────────────────────────────────────────┘
```

Intent: the answer to "how did you do that?", asked once. It opens from the reply's menu, over the conversation, with no setting to change (D-673). It reads from top to bottom in the order things happened: the steps, the approvals, what was read, the cost, the model. Technical details stay closed at the bottom. It should feel like a short, straight answer from a colleague, not a log viewer: plain sentences, the same words as the status line used, and nothing that needs a legend. Escape closes it, and the chat is as it was. In a group, a member sees only what that member could see in Nerd view (D-355).

### A conversation with a threshold card, desktop

```
┌──────────────────────┬────────────────────────────────────────────┬─────────────────────┐
│                      │     ╭───────────────────────────────╮      │      ◖◗             │
│                      │     │ ◖◗ ButlerBot            ⋯  ⓘ  │      │   ButlerBot         │
│ ◖◗ BudgetBot       • │     ╰───────────────────────────────╯      │ Details Memory Work │
│ ◖◗ DevBot          1 │                         Today · 10:41      │ Library Computer    │
│ ▌◖◗ ButlerBot        │                 ┌──────────────────────┐   │ Trust               │
│ ◖◗ PA                │                 │ Yes, submit it       │   │ ─────               │
│                      │                 └──────────────────────┘   │ What it can reach   │
│                      │ ◖◗ Submitted it. The confirmation is in    │ read private    yes │
│                      │   the Library.                             │ outside content yes │
│                      │    From the web · From your Drive          │ send out     2      │
│                      │                                                                  │
│                      │ ╭───────────────────────────────────────╮  │                     │
│                      │ │ ButlerBot wants to send               │  │                     │
│                      │ │ 1 email to bills@westbridge.example       │  │                     │
│                      │ │ From your mail · Private              │  │                     │
│                      │ │ ▸ Show what would leave               │  │                     │
│                      │ │    [ Don't run ] [Grant] [ Run once ] │  │                     │
│                      │ ╰───────────────────────────────────────╯  │                     │
│                      │ ◖◗ Waiting for your decision               │                     │
│                      │ ╭───────────────────────────────────────╮  │                     │
│                      │ │ Message ButlerBot…                 ↑  │  │                     │
│                      │ ╰───────────────────────────────────────╯  │                     │
└──────────────────────┴────────────────────────────────────────────┴─────────────────────┘
```

Intent: one thing to decide, in place, with the reply that caused it still visible above. This is the default view at the one moment it has an edge: the card is the only row that is not a message. The card is a door, not an alarm: the threshold line, the wording "wants to send", and the destination before the buttons. The title names the crossing, not the program. "Grant" is the wide action; "Run once" is the narrow one and the primary, on the right, so the default reach is the narrowest yes; "Don't run" is quiet (D-532). The status line carries the wait in words so nothing is silent while it waits (D-089, D-093).

### The panel's Trust tab

```
BOT PANEL · TRUST
┌──────────────────────────────────────────────────────────┐
│                       ◖◗                                 │ 96 px live face
│                    ButlerBot                             │ 17/550
│             Waiting for your decision                    │
│                                                          │
│ Details  Memory  Work  Library  Computer [Trust]         │
│ ───────────────────────────────────────────────          │
│ What this bot can reach                                  │
│   Reads private data                      yes            │
│   Reads outside content                   yes            │
│   Can send out                        2 grants           │
│                                                          │
│ Grants                                       3           │
│ ───────────────────────────────────────────────          │
│ Send · bills@westbridge.example                    ›         │
│ Private mail · until 9 Dec · last used 12m ago           │
│                                      [ Revoke ]          │
│ Send · webhook.home-alerts.example             ›         │
│ POST only · until 20 Dec · last used 2h ago              │
│                                      [ Revoke ]          │
│                                                          │
│ Sources it used recently                                 │
│ Read: Mail 5 · Drive 2 · Council portal 1                │
│                                                          │
│ The whole workspace's audit is in Settings → Safety.      │
└──────────────────────────────────────────────────────────┘
```

Intent: a calm ledger, not a control room. The eye lands on the bot's face and then the three sentences that answer "what can this colleague reach", computed from its tools, grants and computers rather than asserted (D-393). Grants are rows with a one-line scope; Revoke is quiet until hover or focus. No score, no badge, no chart (D-089).

### Settings → Safety

```
┌ Settings ──────────────────────────────────────────────────────────────────────────┐
│ General       │ Trust                                                              │
│ Account       │ ──────────────────────────────────────────────────────────         │
│ About you     │ Capabilities                                                       │
│ Models        │ ┌───────────────────────────────────────────────────────┐          │
│ Voice         │ │ ButlerBot  Send · bills@westbridge.example    30 days  ›  │          │
│ Web search    │ │            last used 12m ago               Revoke     │          │
│ Job search    │ │ DevBot     Send · webhook.alerts… · POST  30 days  ›  │          │
│ Computers     │ │            last used 2h ago                Revoke     │          │
│ Usage & limits │ └───────────────────────────────────────────────────────┘          │
│ Secrets       │ Audit                                ⌕ find a bot                  │
│ Permissions   │ 10:42  ButlerBot  Send · bills@…     Private  Allowed              │
│ Trust     ▸   │ 10:39  DevBot     Send · webhook…    Private  Allowed              │
│ Skills        │ 10:31  PA         Send · new recips  Private  Asked                │
│ Advanced      │                                                                    │
└───────────────┴────────────────────────────────────────────────────────────────────┘
```

Intent: where he goes when something is blocked or he wants to take something back, so it must read as a list he can act on, with the same words as the chat ("Send", "Read") and never the words of a policy engine. One muted help line per group, no paragraphs, no charts. Destructive rows and Revoke sit outlined, with an AlertDialog that says what happens next (D-089, D-098).

### A group

```
┌──────────────────────┬───────────────────────────────────────────────┐
│ ◖◗◖◗ Weekend at Mum's│ ╭ ◖◗◖◗ Weekend at Mum's · BK N ▾ ──────────╮  │
│   Naledi: Thursday?  │ ╰──────────────────────────────────────────╯  │
│ ── Groups ────────── │   Today                                       │
│ ◖◗◖◗ Weekend at Mum's│                    ┌────────────────────────┐ │
│ ◖◗ DevBot          1 │                    │ Thursday works         │ │
│ ◖◗ Chef              │                    └────────────────────────┘ │
│ ◖◗ PA                │ ◖◗ Chef    Will everyone eat at 2?            │
│                      │   Naledi   yes, works for me                  │
│                      │ ◖◗ DevBot  Added it to the calendar for 2pm   │
│                      │ ────────────────────────────────────────────  │
│                      │ Chef is waiting for Naledi                    │
│                      │ ╭──────────────────────────────────────────╮  │
│                      │ │ To: ◖◗ Chef ×                            │  │
│                      │ │ Message Weekend at Mum's…             ↑  │  │
│                      │ ╰──────────────────────────────────────────╯  │
└──────────────────────┴───────────────────────────────────────────────┘
```

Intent: a room with people in it. His messages take the bot's colour only when one bot is addressed and the group is effectively one-to-one; otherwise the accent bubble, so the room does not claim a favourite. Other people's messages are `--card` with initials and a name above the first of a run. The To chip is the addressing decision made visible, because a bot that answers unasked spends money and touches computers. The status line speaks for the addressed bot only, and "Chef is waiting for Naledi" tells him a decision is not his (D-180, D-181).

### A bot's computer: watching, then taking over

```
COMPUTER · ButlerBot's computer (from the panel's Computer tab)
┌────────────────────────────────────────────────────────────────────┐
│ ◖◗ ButlerBot's computer · Workbox     ● live · 14:32 min used       │
│ ┌────────────────────────────────────────────────────────────┐     │
│ │                                                            │     │
│ │   [ the bot's own Chrome, the bank's sign-in page ]        │     │
│ │                                                            │     │
│ │                                                            │     │
│ └────────────────────────────────────────────────────────────┘     │
│ ◖◗ ButlerBot has control                       [ Take over ]       │
│                                                                    │
│ after Take over                                                    │
│ ◖◗ You have control · ButlerBot will wait      [ Hand back ]       │
│    Bot input is paused. This is recorded.                          │
│                                                                    │
│ Approval is not here. It stays a card in the conversation.         │
└────────────────────────────────────────────────────────────────────┘
```

Intent: evidence he can watch and a place to put his own hands, and nothing else. The frame is the bot's desktop, one browser per bot, so what he sees is exactly what the bot sees (D-380, [17](17-browser-and-desktop-use.md)). The caption is the whole interaction: who has control, one button to change it, one sentence saying the bot is paused and the change is recorded (D-317, D-381). No approval button lives here, because a live view is a bad place to think.

### Phone, 390 px

```
┌────────────────────────┐   ┌────────────────────────┐
│                        │   │ ‹  ◖◗ ButlerBot  ⋯  ⓘ  │
│                        │   │                        │
│  the room, 40% of the  │   │                        │
│  screen: faces, one    │   │  ╭──────────────────╮  │
│  bubble, lamp light    │   │  │ ButlerBot wants  │  │
│                        │   │  │ to send 1 email  │  │
│ ─────────────────────  │   │  │ to bills@westbridge │  │
│                        │   │  │ ▸ Show what      │  │
│ ◖◗ BudgetBot         • │   │  │   would leave    │  │
│ ◖◗ DevBot           1  │   │  │     [ Run once ] │  │
│ ▌◖◗ ButlerBot          │   │  │     [ Grant ]    │  │
│ ◖◗ PA                  │   │  │  [ Don't run ]   │  │
│ +2 more below          │   │  ╰──────────────────╯  │
│                        │   │                        │
│                        │   │  ╭──────────────────╮  │
│ ─────────────────────  │   │  │ Message ButlerBot│  │
│ BK   +   ⋯   ⌕ Search  │   │  ╰──────────────────╯  │
└────────────────────────┘   └────────────────────────┘
```

Intent: the same product in one column, not a mobile mode. The room keeps the top 40% so the bots are still the first thing he sees, and it shows at most ten, needs-you and busy first. The panel becomes a bottom sheet at 90% height. Settings opens a full-screen sheet with the section list first. Cards stretch full width. Stack the buttons with the primary on top (D-112, D-532). On a short phone, put a simple pair side by side when both labels fit. Keep the empty message field next to its controls so the person can see the decision and reach both actions (D-1230). Back always goes one level and never strands him.

<a id="the-design-gate"></a>

## The design review

Every feature passes this review (D-758, D-811). The question is not "does it work and is it readable"; it is whether a design team would ship it.

1. **Comps approved before the build for a new concept or a central screen.** The screens and key moments exist as a clickable prototype on the real component library with fixture data, served by the Vite dev server and opened in Dia, and BK approves them. A change to an existing pattern does not need comps: it gets the screenshot review below after the build. Reason: a one-row change that waits on comps stops the ladder while BK is the only approver (D-811).
2. **Screenshots read against this document.** Every changed surface captured at 360, 768 and 1440 px wide (390×844 for a phone), light and dark (D-406), read against the concept, the type scale, the colour tokens and the hierarchy table. A new surface gets all six; a changed row or state gets the widths and themes it can appear at. Each is asked two questions: does this feel like the quiet room with living colleagues, with the threshold at its edge? And does the conversation read like a chat with a friend, with nothing in the default view that only a developer would want (D-673)?
3. **Key moments used, not inspected.** Each moment the rung touches is triggered for real and watched: send, work, a card arriving, grant, revoke, blocked, done, asking how it was done, failed, dream, take over, lose the connection. A conversation screen is captured in the default view first, then in Nerd view.
4. **Journeys walked end to end** across room, sidebar, conversation, panel, group and Trust, checking that the words, the card and the selected state carry over and that no hand-off loses the context.
5. **Design review.** `/design-review` runs against this document and its findings are resolved or logged with an owner.
6. **Accessibility.** A keyboard-only walk with visible focus at every step; faces labelled `role="img"` with "{bot name}, {status sentence}" and announced only through the selected bot's status line; text at 4.5:1 and boundaries at 3:1 in both themes, asserted by a contrast test that reads the real tokens and bans pure black or white; the reduced-motion version checked with motion removed and with the stream down.

## Lifecycle changes preserve calm and make recovery truthful

D-771 keeps the existing quiet room with living colleagues. Q142 records that the existing concept suffices.
The person still operates work, a draft, a recording control, and a pending decision.
Machine IDs, graph diagrams, model versions, and internal events stay in developer material.

| Moment | Intent | Design acceptance |
|---|---|---|
| A later result names closed work | Finished work stays settled. | The Work tab does not make a done or cancelled item active again. The bot receives a useful refusal reason. |
| Recording fails after permission | The person keeps the draft and regains control. | Actual microphone ownership agrees with the idle control. Keep focus and one inline recovery action. |
| Stop meets a delayed result | Stop remains meaningful. | No cancelled authority resumes. An uncertain remote effect keeps its existing honest recovery state. |
| A lost response or reconnect | The app is clear about what it knows. | Keep operation identity, draft, and reading position. Connection and snapshot freshness remain separate inputs to available actions. |

Use the current tokens, layout, native controls, and motion rules.
Do not add a new routine approval, machine dashboard, or progress feed to explain the implementation.
Apply the design review to these normal, waiting, failure, and recovery moments on the live release.
The [pilot ladder](30-roadmap.md#rung-2f-closed-work-stays-closed) names the observed journeys.
