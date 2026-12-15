# 04: Bots and faces

A bot has a name, a face, a standing responsibility, a memory and a continuous conversation. The same face identifies the bot in the sidebar, in chat and on Home. The web room adds a body and lighting without changing the saved face.

The rest of the bot is specified elsewhere: its conversation in [06](06-the-conversation.md), its autonomy and work in [07](07-work-and-autonomy.md), its memory in [10](10-memory.md), its skills in [12](12-skills-and-procedures.md), its computers in [15](15-computers-and-workers.md) and [16](16-bot-computers.md), its grants in [19](19-approvals.md), and who may see it in [21](21-accounts-and-privacy.md).

## A bot is one colleague, and the roster is the front door

A bot is the unit of relationship, not a task, a project or a chat (D-120). Six things hang off it, and each one has an owner document:

| Part | What it is | Specified in |
|---|---|---|
| Name and face | how a person tells it apart in a dense roster | this document |
| Responsibility | the one per-bot block in its prompt | this document, [06](06-the-conversation.md) |
| Conversation | one continuous timeline per audience | [06](06-the-conversation.md) |
| Memory | knowledge, constraints, journal, skills | [10](10-memory.md), [12](12-skills-and-procedures.md) |
| Work | work items, schedules, watches, wakes | [07](07-work-and-autonomy.md) |
| Computers and grants | where it acts, and what it may reach | [15](15-computers-and-workers.md), [19](19-approvals.md) |

A bot is private to the account that created it until that account shares it (D-120, D-355). Sharing is a decision a person makes, never a default, because the conversation, the memory and the computer all hang off the bot: one workspace-wide roster would hand a second account someone else's colleague, history and keys.

Rejected: one bot per task or per project. That grows the roster instead of the relationship, and the relationship is what the product is for.

The workspace holds at most 32 bots. The roster is read at a glance, and a directory of hundreds is a different product. The cap is a product limit, not a database one (D-409).

## The bot record

```
bots(id PK, name COLLATE NOCASE UNIQUE, instructions, provider, model, created)
bot_owners(botId PK, account, created)        -- who may change, share and delete it
bot_shares(botId, account, by, created)       -- who may use it (D-355)
bot_faces(botId PK, face, updated)            -- the chosen face, or no row for the seed (D-123)
bot_aliases(name, botId, since)               -- former names that still reach the bot (D-126)
```

`instructions` is the bot's **responsibility**: the single per-bot prompt block. `provider` and `model` are its default model, not a per-turn override (D-151).

### Name rules

- 1 to 80 characters after trimming. It is a label in a 52 px row and a word in other bots' prompts, so it has to fit both.
- No control characters, no line or paragraph separators. A name sits on one line in prompts, headers and the roster.
- Unique, case-insensitively. Compared in JavaScript as well as SQLite, because SQLite's `NOCASE` folds ASCII only: otherwise "Émile" and "émile" would both exist.
- Free text: spaces, punctuation and mixed case are all allowed. Other bots, schedules and history quote the name, which is why a rename keeps an alias rather than rewriting text (D-126).
- A new name may not be another bot's current name or another bot's **former** name. The second case answers: `"ButlerBot" is a former name of Butler, so messages to it still reach Butler. Release it from Butler's Details first.`

### Why the face is not a column on `bots`

The face lives in `bot_faces`, a side table added when a positional column insert on `bots` broke a rollback (D-123). It may now be folded into `bots` (D-504, D-784); the side table is kept until a release does that, and a reset deletes the bot's face row with the bot.

`faces.ts` holds the enums, the FNV-1a seed and the strict validator, and the web client mirrors them in `web/src/faces/face-spec.ts`.

## Every prompt starts with the same contract, then the bot's own block

Every bot's prompt opens with the same blocks, then the bot's own block, in this order (D-121, D-138; [06](06-the-conversation.md) numbers them as blocks 1 to 5 of the leading message):

- `botroom` (06's blocks 1 to 3): the shared contract, identical for every bot. Identity and stable rules, the tool names and schemas, then the app guide and model line. One text is what makes a correction true for every colleague; a different contract per bot lets behaviour drift.
- `autonomy` (block 4): the persistent-colleague contract, also identical (D-161).
- `responsibility` (block 5): `You are <name>.` followed by `bots.instructions`. This is the only per-bot block.

The rest of the assembly (About you, constraints, open work, retrieved knowledge, summaries, the request) is [06](06-the-conversation.md)'s. The point here is that a bot's identity is one paragraph plus a name, and nothing else in the prompt is per bot.

### Bots pursue the requested outcome within existing authority

The shared prompt tells each bot to inspect its available tools and pursue viable authorized routes before reporting a blocker (D-916, D-917). A missing dedicated tool does not make a task impossible. Bots can combine tools, use their own computers, or prepare the exact request for missing access.

Tool results and loaded skills must support this behavior. A failed search points to saved evidence, primary pages, or the bot's browser. These alternatives keep the same spending and data limits. Reading a skill file does not execute it. A task that needs its script uses the ordinary isolated job path after inspection.

A pending question or credential request blocks only the work that needs its answer. Independent authorized work continues. Unfinished work uses the appropriate continue, wait, ask, or blocked outcome. Successful completion still needs evidence.

### Editing the responsibility

A person edits it in the panel's **Instructions** sheet. The sheet says: *What {bot} does and how. It reads this before every task.* The save captures the revision the sheet opened with, so a newer edit is never overwritten, and the toast offers Undo.

A bot edits it through `set_responsibility`, which requires a revision. Four rules make that safe:

- **Audited and reversible.** Every write is a `responsibility:<botId>` preference audit row with a before value. Undo is the ordinary preference undo.
- **Permission-neutral.** A responsibility edit can never widen tools, grants, schedules or spend. A sentence that would grant authority is a grant request for [19](19-approvals.md), not a prompt edit. A capability written into the text is still only a sentence.
- **Revision-checked.** A save against a stale revision refuses and offers *Keep newer brief and combine*, so an older save cannot erase a newer brief. The conflict is shown with both texts.
- **Bounded.** The block is capped at 3,200 characters on every write path, including creation, because it is one member of a fixed prompt budget ([06](06-the-conversation.md), [10](10-memory.md)). Over the cap the save refuses and says where the rest belongs: *Keep the job brief under 3,200 characters. Put procedures in a skill so they can be loaded when they matter.* Truncating a brief silently would change the bot's job without telling anyone.

A bot can also propose a new responsibility for another bot the same person owns. That always waits for the person on a review card, which names the other bot and shows its instructions now and after. The same applies when one bot tells another to change itself, and when a bot changes itself in a run that the person did not start (D-1236).

When policy asks, a change that a bot makes to itself during a conversation becomes a review card too: `needs_owner_approval`, nothing changed, and independent authorised work continues.

A responsibility change can also arrive as a proposal from dreaming (D-227), which files it as a `profile` proposal. Proposals expire in 14 days and never shape work before acceptance (D-217).

## The portrait identifies the bot across views

The neutral Graphite chrome gives the coloured faces prominence in the roster (D-1189). A person scanning the list needs to recognise the bot and read its expression at a glance.

So the face has to look alive rather than like a toy. BK's verdict on the first attempt: "your bot faces lack dimensionality and polish … some je ne sais quoi that's missing", and "the shape itself turns … the outline shows that it's a cube" (D-122).

What that rules out, and why:

- **A toy.** Anything that reads as a mascot or a plush fails the room: it would be the loudest thing in a quiet space.
- **A letter avatar.** Faces are the identity. A first letter on a tone class is what the old app did.
- **A texture, props or a mouth on the portrait.** The eyes carry the expression (D-124). Books and cups belong to the room scene.
- **xAI's eyes and OpenMausBot's mascot body.** The engine's eye data traces to an unlicensed gist, and its `cursor` body is a SupaMaus trademark. We kept the runtime and replaced both (D-122).

The portrait has a flat fill and two dark eyes in three-quarter view. The room adds light and shade to the same base colour.

## A face is a small JSON record with a seed behind it

```ts
type FaceSpec = {
  v: 1,
  body: 'blob'|'pebble'|'squircle'|'capsule'|'drop'|'shield'|'hexagon'|'diamond'|'star'|'cloud'|'heart'|'clover', // 12
  color: 'ivory'|'graphite'|'red'|'tangerine'|'amber'|'green'|'teal'|'sky'|'indigo'|'violet'|'magenta',              // 11 names
  eyes: 'pill'|'round'|'slit',   // 3 styles
  eyeScale: number               // 0.8 to 1.25, default 1
}
```

- **Validated on both sides.** The client uses zod and fills `eyeScale` with 1; the server validator in `faces.ts` is strict: unknown fields, a `__proto__` key, a bad enum or an out-of-range scale all throw. `Eye size must be between 0.8 and 1.25.`
- **Colour is a name, not a hex.** The palette is tuned per theme; a stored hex would freeze one theme's value.
- **The seed is FNV-1a of the bot id**, 32-bit, so a bot is distinct before anyone edits anything and existing bots get stable faces with no migration. `body = h % 12`, `color = (h >>> 8) % 11`, `eyes = 'pill'`, `eyeScale = 1`.
- **Neighbours never share a colour.** The roster view seeds the whole list in order and nudges a colour one step when it repeats the previous bot's, because two adjacent swatches of the same hue read as one bot in a column of 32 px faces.
- **No row means "follow the seed".** The record is nullable: choosing the seeded face again saves `null`, so the bot keeps following its hash rather than freezing a copy.
- **The snapshot always carries the resolved face.** `bots[].face` is the stored face or the seed, plus `bots[].faceCustom: boolean`. A row written by a newer release, or corrupted, resolves to the seed rather than failing the snapshot.

Palette, dark values, every one at least 3:1 against `--background` so the silhouette holds:

| ivory `#F4F4F2` | graphite `#7A7A80` | red `#E14E5E` | tangerine `#DD7230` | amber `#E39B36` | green `#38A969` |
|---|---|---|---|---|---|
| teal `#5DB8A3` | sky `#5B7FF0` | indigo `#716EE4` | violet `#A161E1` | magenta `#D9549A` | |

Light theme deepens tangerine, amber, teal and green (`#D06A2A`, `#B97212`, `#3E8F7B`, `#2F9158`) to keep 3:1 on warm paper. Ivory stays light and gets a 1 px inner edge, `rgba(30,22,14,0.16)`. Eyes are `#1A1510` in both themes. Colour never changes with state: a red bot that is sad is still red, and a bot's colour is its identity, not its mood.

### Endpoints

| Call | Body | Answer |
|---|---|---|
| `POST /api/bots` | `{name, instructions?, provider?, model?, face?}` | `201` with the bot and its resolved face |
| `POST /api/bots/face` | `{botId, face \| null, expectedRevision?, actionId?}` | `{ok, face, faceCustom, auditId, revision}` |
| `POST /api/bots/rename` | `{botId, name, expectedRevision?, actionId?}` | `{ok, changed, auditId, revision, bot, formerName, mentions[]}` |
| `POST /api/bots/aliases/release` | `{botId, name, expectedRevision?, actionId?}` | `{ok, auditId, revision, bot}` |
| `GET /api/bots/mentions` | `?bot=&name=` | `{mentions[]}` of `{kind, id, botId, label, editable, reason?, before, after, count, lines[]}` |
| `POST /api/bots/mentions/apply` | `{botId, formerName, items: [{kind, id, before}]}` | `{ok, applied[], mentions[]}` |
| `POST /api/v1/preferences/change` | `{botId, chatId?, setting: 'responsibility', value, expectedRevision?}` | `{setting, before, after, auditId, revision}` |
| `POST /api/bots/delete` | `{botId, confirmName}` | `{ok, botId, name, chats, removed, skipped}` |
| `POST /api/bots/share` | `{botId, person, shared, actionId?}` | `{changed, shared, …}` |

`/api/bots/face` writes `face:<botId>` to the preference audit, so Undo works exactly like a model change. A repeated identical write writes no audit row, so a retry cannot bury the Undo target. Name, face and model are owner-only: a shared bot's user sees them and cannot change them.

### The editor

One `FaceEditor` serves both the New bot dialog and the panel. A second editor would drift, and the face a person previewed must be the face they get.

- A 96 px live preview that cycles idle → thinking → happy every 2 s while editing, so the person sees the face's range rather than a still.
- Body: a 6×2 grid of 40 px cells, each holding a 32 px face in the bot's chosen colour, so the selection ring has room.
- Colour: 11 swatches; the selected one gets a 2 px `--foreground` ring with an offset.
- Eyes: 3 options, each drawn as a mini face, not a label.
- Shuffle picks a different body and colour and a random eye style. Reset returns to the seeded face and disables when already there.
- The panel opens the editor in a popover under the header face, which **is** the preview: the 96 px face above it changes as you choose, so there is no second thing to look at. Save on **Done**, with a toast and Undo.
- The New bot dialog keeps the face behind **Change face** by default, because a name is the first decision and the face is the second.

Every control is a real radio group: arrow keys move, `aria-checked` is set, and each option has a name ("Pill eyes", "Tangerine").

## The engine is OpenMausBot's runtime with our own eyes and bodies

We compared eleven engines on licence, React fit, shapes, states, motion, cost at 20 faces, maintenance and IP risk, and rendered them side by side. Only one had a runtime worth keeping (D-122; Q37 in [32](32-open-questions.md) decides the adapted runtime is enough distance, and reopens the engine choice only on a legal concern). We took `milind-soni/OpenMausBot` `CursorAvatar` at `597e70d` (Apache-2.0) and replaced its artwork.

| Vendored file | From | Change |
|---|---|---|
| `engine/BotFaceEngine.tsx` | `CursorAvatar.tsx` (1,324 lines) | renamed; `picture` mode, mouth and product names removed; eyes addressed by name and style |
| `engine/eyes.ts` | `cursor-face-data.ts` | **replaced**: Botroom's parametric eyes; keeps `FACE_BOX`, `GAZE`, `GAZE_TRAVEL` |
| `engine/motion.ts` | `mascot-motion.ts` | kept; per-state strengths tuned; one-off motions added |
| `engine/clock.ts` | `mascot-clock.ts` | kept: one shared clock, visibility and off-screen handling |
| `engine/bodies.ts` | `shared/mascot-bodies.ts` | `cursor` dropped, 3 bodies added, generated by `web/scripts/faces/generate-bodies/` |
| `engine/sphere.ts`, `engine/effects.ts` | new | the turning sphere and the glyph and trail effects |

Every file starts with `// Adapted from milind-soni/OpenMausBot <path> @ 597e70d7930db632747acfb4ea047ca520bd958c (Apache-2.0)`, and `web/NOTICE` credits OpenMausBot and states the eye data and `cursor` body were not taken. A unit test asserts that no shipped ring equals a gist ring within tolerance: attribution alone does not undo a derivative.

### Eyes

Each expression is a pair of 48-point closed rings in the engine's `FACE_BOX`, generated by one function from a few parameters, so the engine's spring morph works unchanged:

```ts
EyeParams = { w, h, r, tilt, arc, dx, dy, lid, lidTilt, taper, weight }
```

- **Three styles.** Pill is 15% of the head wide and 33% tall (2.2× as tall as wide). Round is 18% wide with `h = 1.2w`. Slit is 20% wide with `h = 0.5w`.
- **Sixteen expressions:** `rest`, `glance`, `blink`, `up`, `down`, `focus`, `bored`, `plead`, `happy`, `sad`, `sleepy`, `closed`, `asleep`, `wide`, `wink`, `squint`. Each has a recipe, a gaze target and one job; `up` is quizzical, `down` reads a line, `focus` is determined, `plead` is the largest and roundest of any state.
- **Two hard limits.** A drawn eye is never wider than 80% of the eye spacing, so two eyes never merge. No mouth, ever.
- **The eyes carry the acting**, which is why they are big: BK asked for eyes "like Spider-Man … his eyes are all the acting".

### Bodies

Twelve bodies: `blob` (default), `pebble`, `squircle`, `capsule`, `drop`, `shield`, `hexagon`, `diamond`, `star`, `cloud`, `heart`, `clover`. Nine come from the engine's catalogue; three are generated with its body pipeline, driven by a build script rather than hand-edited.

- Portraits use three identical colour stops. On web Home, [FaceSurface](../../web/src/faces/engine/FaceSurface.tsx) adds gradients for depth, side light and reflected light. The saved palette entry stays the same.
- Each outline is extruded to 28% of its width with rounded edges, then silhouetted at yaw keyframes of −10°, 5°, 20°, 35° and 50° and interpolated. That is what makes the outline read as a solid turning.
- Every keyframe of every body must have a minimum radius of curvature of at least 12% of the body's width, convex or concave. The generator fails otherwise. BK: "no sharp corners … a sharp edge … creates a tension in my body". Even `star`, `diamond` and `hexagon` are rounded.

### The room extends the portrait into one outline

[The bot ID](../../web/src/world/resident-build.ts) determines height, width and animation timing. Two bots with the same portrait can have different builds. [The room outline](../../web/src/faces/engine/resident-shape.ts) keeps the upper contour and reshapes the lower half of each turn. It compensates for the portrait tilt so the body stays over the feet. Sitting changes the height. Sleeping restores the compact portrait.

Compare [the portraits and their room versions](../../evidence/design-gate/home-studio/continuous/lineup.png). The last two pink bots share a portrait and stand at the same depth. The [portrait test](../../web/test/world/portrait.test.tsx) checks the upper contour, eye geometry and base colour at equal gaze for all twelve shapes. The lineup lets a reviewer judge recognition.

### Three-quarter view

Eyes are wrapped on a virtual sphere behind the body, rotated, then projected with mild perspective (camera at 3.5 radii). The far eye narrows and both slant with the curvature, so the face reads as a volume rather than a sticker.

- Rest pose: yaw 22°, pitch 10°, roll −8° on the sphere, plus a −14° head tilt on the whole body. This is why the eyes sit up and to one side.
- Gaze is yaw and pitch clamped to −10° to 42° and −4° to 24°. The clamp is the range the bodies are checked for: nothing may clip an eye into an edge.
- At 32 px the face is a silhouette plus two eyes. That is the constraint every choice here is judged against: expression must be readable with no label (S8: do the eyes read as cute at 20, 32 and 96 px, and does `working` read as a cross).

## A face animates only while the bot has something live to show

The roster animates a dozen faces at once, so motion is spent, not free. Three rules keep it honest.

**Cost.** One shared clock drives every face on the page. Faces at or below 64 px run at 20 fps, larger faces at up to 60, and between those tiers the cadence is earned by motion: a still face is scheduled far out, a moving one is scheduled for its next visible movement. Faces that are off-screen or in a hidden tab stop entirely. Measured: 20 faces at 36 px in a production build cost 4.6% of the main thread in dark and 4.5% in light, against a 10% budget (S7 result, 2026-11-05).

**Freshness.** A state is a claim about right now, and every claim has a deadline behind it:

- `thinking`, `writing` and `working` need a running run row, and a run expires at its 10-minute deadline. On restart the coordinator marks a run `interrupted` unless its chat was active, so a face cannot keep claiming work that died with the process.
- `waiting` needs a job in `waiting_worker`, `waiting_resource` or `waiting_dependency`, not a guess.
- `dreaming` needs a dream job `running` or `recovery_waiting`, and a dream has a 45 s deadline.

**Connection.** While the event stream is down, every face freezes in its last pose, and the slim bar says *Reconnecting…* with a retry countdown. Connection loss is not a bot state: a bot is never "offline" because the network is. Freezing is the honest choice, because stale motion would lie.

Reduced motion keeps each state's eye shapes and drops body motion, idle sway and effects. It is a system preference plus a manual switch.

## Engine states map to twelve activity states

The vocabulary lives in `web/src/faces/activity.ts` and the pose of each state in `web/src/faces/activity-pose.ts`; every surface imports them, so a bot cannot be "waiting" in the sidebar and "working" in the header.

| State | Engine state + expression | Body motion | Status sentence | Derived from |
|---|---|---|---|---|
| `idle` | `idle` + `rest` | slow breathing, auto-blink, glances | last message preview | nothing else applies |
| `thinking` | `thinking` + `up` | slow ±4° sway | `"Thinking…"` alternating with a scrubbed reasoning heading, active checklist step, post-tool bridge, or slow-pause one-liner | run active, no text yet, no tool |
| `writing` | `writing` + `down` | small bob | "Writing a reply…" | the live generation has text |
| `working` | `working` + `focus` | bob in bursts | allowlisted tool label or parallel count, e.g. `"Reading docs.stripe.com"` or `"Reading 3 webpages"` | a tool in progress, or a running job |
| `waiting` | `loading` + `bored` | still, slow trails | "Waiting for a computer", "…for a free computer", "…for an earlier task", "Waiting to continue with your answer" | a job in a waiting state, or an answered question not yet delivered |
| `needs-you` | `listening` + `plead`, lean-in | one wiggle on arrival only | "Needs your approval", "Needs your answer", "Needs a setting from you", "Needs you to confirm a schedule" and the other words of [24](24-attention-and-notifications.md), with "· {n} waiting" when more than one | a pending approval, policy card, question, setting card or schedule proposal |
| `done` | `happy` + `happy` | one hop with squash | "Done" | client-side: a busy state falls to idle and the run ended `completed` |
| `failed` | `sad` + `sad` | droop, slower breathing | "Couldn't finish · {reason}" | the newest run failed, was interrupted or hit its deadline, nothing is running, and this account has not seen it |
| `blocked` | `bored`, held + `squint` | still, no loop | "Blocked · {what stops it}", e.g. "no eligible computer", "access was revoked", "budget reached" | nothing is running, nothing waits on the person, and the last attempt could not start |
| `helping` | `working` + `focus` | the working bob | "Helping · reading and researching" | a helper run is in flight for this bot's conversation |
| `dreaming` | `sleeping` + `asleep` | 5 s breathing | "Dreaming", "Dreaming · reading {n} conversations" | a dream job is `running` or `recovery_waiting` |
| `offline` | `powering-down` + `closed` | none | "Offline · model unavailable" | the bot's model is unavailable (a subscription disconnected) |

Priority, highest first: `needs-you` > `failed` > `blocked` > `working` > `helping` > `writing` > `thinking` > `waiting` > `dreaming` > `offline` > `idle`. `done` is never derived and never ranked: it is a 1.8 s overlay on the transition into idle, and an `idle` that arrives during it waits for it to finish.

Why the ordering and the rejects:

- **A helper never shows as the bot working.** A helper is a read-only task context, not the colleague; `helping` says so and the label says what kind of reading it is. Showing `working` would claim the bot is acting when it cannot act at all.
- **`blocked` is not `failed` and not `needs-you`.** Nothing ended and no card waits: the bot is stopped by something outside the decision it could bring a person. It ranks above `working` because a blocked bot must not look busy.
- **Needs-you is quiet.** One lean-in, big pleading eyes, one wiggle on arrival and a count. No flashing glyph, no looping "!", no mouth. A room where a bot flashes is a room you leave.
- **A failure is not alarm.** The face droops, it is never recoloured, and the reason is plain words from a typed failure reason (D-392): "OpenAI credits ran out", not a stack trace.
- **A failure clears when it is seen.** Opening the failed conversation, retrying, or a later successful run clears the droop, and only failures this account has not seen count. A shared bot must not carry one person's failure into another's face.
- **One bot, one state.** Six surfaces show the same bot at once, so a stored status column is not allowed: it goes stale after a crash. The state is derived, never written, and `blocked` and `helping` are derived like the rest (D-408).

## One derivation rules every surface

`botActivity(botId, world)` is one pure function in `server/bots/activity.ts`. It reads runs, tools in progress, live generation, jobs, pending cards, answered questions, dreams, run outcomes, the model's availability and whether this account has seen a failure. It never reads a writable status field. It returns:

```ts
activity: {
  state, chatId: string | null, label: string, since: string | null, needsYou: number,
  with?: string   // the teammate's bot id while message_bot runs, absent otherwise
}
```

- `label` is built per account from allowlisted tool targets, parallel tool counts, scrubbed provider reasoning headings, active `in_progress` checklist steps, bounded slow-pause utility-model narration, or fixed phase text in single-owner private chats, and from generic tool names and fixed phase text only in group and multi-account chats. It never carries raw transcript, card text, raw arguments, or raw chain-of-thought, because it travels per bot over the event stream (D-055, D-1212). Every dynamic label fails closed on secret or credential patterns and vault redaction.
- `since` keeps the moment the state was first seen for states with no natural start, so repeated derivations stay equal and publish nothing.
- The server is pushed per bot as `bot.activity`, and it also rides in `bots[].activity` in every snapshot, so a reconnecting client is correct without a special case.

Two refinements the builder must keep:

- **The open conversation wins a tie.** The server ranks a bot's conversations without knowing which one is on screen. When the server's pick is `thinking`, `writing` or `working` from another conversation and the open one is also busy, the open one's phase shows. Needs-you and failed still win, because those are about the person, not the view.
- **`done` is a client transition.** The activity event can arrive before the snapshot that says how the run ended, so the client waits up to 5 s for `lastRunStatus === 'completed'` before playing the hop.

### Where a bot appears, and at what size

| Surface | Size | Behaviour |
|---|---|---|
| Transcript, beside bot messages and cards | 20 px | paused, except the newest message's face, which mirrors live state |
| Status line | 40 px (D-1021) | performs while the bot works, and is still while it waits (below, D-751) |
| Header pill | 28 px | live |
| Sidebar row | 32 px | live; gaze drifts toward the conversation when the row is selected |
| Bot panel header | 52 px (D-1213) | live, with an edit pencil badge for the owner |
| Face editor preview, New bot preview | 96 px | live; cycles idle → thinking → happy while editing |
| Empty state, first run | 160 px | live, greeting `wink` and tilt on mount |
| Web room at `/` | 34 to 84 px base size | [Projection](../../web/src/world/scenes/room-layout.ts) scales the base from 0.55 to 1.0 with depth. The outline can extend above the base. |

[Home](05-workspace.md#the-room-at-home) uses the same activity as the roster. Idle pastimes change the pose without changing availability. The [nap test](../../web/test/world/residents.test.tsx) checks that the bot still opens the same chat.

At most about 30 faces animate at once, which is why the frame policy and the off-screen pause exist.

### The status line's face performs while the bot works

The default view shows no row for a step (D-673), so for minutes the status line is the only sign that anything is happening. Its face is therefore larger than the faces in the transcript, and it does not hold still (D-751). BK: "the idea is to have something to signal to the user in a good way that something is happening."

- **One face performs.** It is the face on the status line of the open conversation. Every other face keeps the pose table above. A roster of twelve performing faces is a busy room; one performer where the person is looking is a signal. In a group, each working bot's line performs with its own seed, so two faces never move together.
- **It performs only while work happens.** The states are `thinking`, `writing`, `working` and `helping`. In `waiting`, `needs-you`, `blocked` and `failed` the face keeps its still pose. Motion means that the bot is doing something now, so a face that moves while it waits would lie.
- **A performance is a row of beats.** Each beat is a move and then a hold. The face is never still for longer than 1.2 s.

| Beat | What moves | Move | Hold |
|---|---|---|---|
| Look | The gaze goes to a new point inside the gaze range | 180 ms | 0.5 to 1.2 s |
| Tilt | The body rolls to between 6° and 12°, left or right | 180 ms | 0.5 to 1.2 s |
| Lean | The body shrinks to 0.85 and rolls 20°, with the gaze toward the words | 180 ms | 0.8 to 1.2 s |
| Rock | Three rolls of 10°, left then right | 380 ms each | none |
| Eyes | The expression changes to another that the state allows | the engine's spring | 0.5 to 1.2 s |
| Turn | The head turns once on its sphere, 360° of yaw. The expression changes at the half turn, when the eyes are out of sight | 700 ms | none |

- **The turn is the spin.** It is the engine's own `spin`, which no surface used before. It plays once on arrival after a hold of 300 ms, once each time the words change, and otherwise once in every 6 to 9 s. Two turns are never closer than 3 s, so words that change quickly do not make a blur.
- **The state stays readable.** A performance starts on the state's own expression from the table above and shows it for at least half of the time. The other expressions are `glance`, `rest` and `squint` for `thinking`; `down`, `glance` and `wide` for `working` and `helping`; and `focus` for `writing`.
- **The order is seeded.** The beats come from a sequence seeded by the run's id. Two runs differ, a re-render does not start the sequence again, and a test replays one seed.
- **Arrival and leaving.** The face fades in and grows from 0.7 to 1 in 160 ms. When the reply arrives the line fades out in 120 ms. The `done` hop stays on the newest message's face.
- **Frames.** This face runs at up to 60 fps while a beat moves and at 20 fps during a hold, as a blink and a one-off motion already do. The page stays inside the 10% budget (spike S102).
- **It stops honestly.** While the stream is down the face freezes in its last pose. In a hidden tab it stops. Under reduced motion there is no body motion and no turn, and the eye shape changes only with the state.

The words beside the face, the band of light on them and the height of the line are [05](05-workspace.md#the-status-line)'s.

What was not taken from Grok Bot: its turn goes through three dots. Botroom's turn has no dots, because they are Grok Bot's artwork (D-081), and typing dots say "typing" while the bot may be reading. The measurements are in [the research note](../research/grokbot-working-face.md).

### What presence means on the three markers

- **The face** answers "who is this and how are they". It is the only one of the three that carries mood.
- **The needs-you badge** counts what waits on the person: approvals, questions, setting cards and schedule confirmations. It is never a count of unread replies, and it never counts work.
- **The unread dot** answers "something arrived here while you were elsewhere". A working bot has neither.

The sidebar row itself, its order and its collapse into a face rail are [05](05-workspace.md)'s and D-090's; what 04 fixes is that the row's three markers are those three and nothing else, and that they come from the one derivation.

A failure adds one thing: the sidebar preview line turns `--destructive` and names the reason. It clears when the person opens the failed conversation, retries, or a later run succeeds.

### Accessibility

A face is `role="img"` with `aria-label="{bot name}, {status sentence}"`. State changes are announced once, for the selected bot, through the status line's polite live region, never per face: twelve live regions announcing twelve faces is unusable. Colour never carries meaning alone; state is in the eyes, the words and the badge, and every face has a text label somewhere it appears.

## Creating a bot is one step, and the face you saw is the face you get

A name and a face are enough to start. Everything else can be learned in conversation, so there is no wizard before the first message (D-125).

### The first bot

When an account has no bots, has a usable model connected, and has not seeded a starter bot yet (`starterBotSeeded` is false in `GET /api/v1/workspace`), Botroom creates `PA` automatically from the curated `pa` template (`templateId: 'pa'`, `firstRun: true`, `greet: true`), marks `starter_bot_seeded` for that account, and opens its conversation (D-1216).

- `PA` opens with a live greeting filtered by the account's connected integrations, offering concrete next steps, one-tap quick replies (`web/src/chat/GreetingQuickReplies.tsx`), and benefit-first connection prompts phrased as `If you connect <tool>, I can <benefit> by <how>.`
- Deleting `PA` stays deleted because `starter_bot_seeded` remains recorded for that account.
- If the roster is empty after `PA` was deleted, or before a model is connected, the empty state (`web/src/app/FirstRun.tsx`, `apple/Packages/BotroomKit/Sources/BotroomFeatures/HomeView.swift`) offers the curated 12-bot library alongside direct name creation and points at Settings → Models when no model is ready.

### The New bot dialog, after the first

The pencil in the sidebar, ⌘K, or ⌘N opens one creation dialog (`web/src/app/NewBotDialog.tsx`, `apple/Packages/BotroomKit/Sources/BotroomFeatures/NewBot/NewBotView.swift`) with two complementary paths (D-1216):

- **Curated Bot Library:** 12 ready-made specialists (`pa`, `butler`, `finance`, `accountant`, `parenting`, `health`, `career`, `dev`, `business`, `work-pa`, `researcher`, `writer` in `contracts/display/bot-library.ts` and `BotLibrary.swift`) grouped by category (`Everyday`, `Home`, `Money`, `Work`, `Wellbeing`), each with a seeded face, comprehensive brief, default focus options, and recommended connections.
- **Name-first inference and live suggestion:** Typing any name reseeds the preview face live and runs deterministic matching (`contracts/display/bot-inference.ts`, `contracts/display/bot-domains.ts`) across the 12 templates, 13 everyday domains, and partial keywords. For novel specialist names not covered locally, the client calls `POST /api/v1/bots/suggest` (`server/bots/bot-suggest.ts`), which refines the role, focus options, brief, and recommended connections via a utility model within a 4-second timeout and falls back silently on vague names or errors.
- Choosing a template or suggestion whose name already exists opens that bot instead of failing. **Change face** edits the face in place, and focus pills plus the optional description let the person adjust or ignore the inferred brief before clicking Create.

### What the server does

One transaction creates the bot row so a half-created bot cannot exist, followed by optional greeting setup:

1. Validate the model for the creating account (a subscription model, a model from the account's own custom provider, or an OpenRouter model it knows).
2. Validate the name against current names and aliases.
3. Resolve instructions: when interactive creation flags (`templateId`, `focusOptions`, `greet`, or `firstRun`) are present, synthesize the brief from the chosen template or inferred role, selected focus options, and any custom instructions; otherwise keep the caller's instructions or default fallback text so programmatic callers and deterministic replay cassettes keep identical system prompts (D-1216).
4. Insert the bot with its default model and, if a face was sent, the face row.
5. Insert the `bot_owners` row for the creating account, record `starter_bot_seeded` when `firstRun` is true, and insert the onboarding row with a tentative role.
6. Log `Created {name}` against the bot.
7. When `greet` is true, ensure the owner's desk exists and trigger a live opening greeting (`server/bots/bot-greeting.ts`) filtered to unconnected integrations. If the owner sends a message while a `bot-greeting-*` run is still active, `server/conversation/turn/admission-submit.ts` aborts the toolless greeting run first so the person's message always runs with full tools.

**The face sent with the request is stored.** The preview the person adjusted is the face they get; letting the server reseed from the new bot's id would silently replace it.

### Failure, in plain words

| Situation | What the person sees |
|---|---|
| Name exists and is visible to them | `A bot named "Butler" already exists. Open it from your bot list or choose another name.` |
| Name exists but belongs to another account's private bot | `That name is taken in this workspace. Choose another name.` Another person's private bot is never named. |
| Name is another bot's former name | the release-first sentence above |
| Empty or over 80 characters | inline under the field, and Create stays disabled |
| 32 bots already | `This workspace is full at 32 bots. Delete one to make room.` |
| No usable model | the model line under the form, plus a link to Settings → Models; Create is disabled |
| Request fails | inline under the form with the reason, and the typed name and description are kept |

## Onboarding is optional, asks one thing at a time, and grants nothing

A new bot does not know its job yet, and a three-question setup in its own conversation is the cheapest way to find out. It is optional, it is skippable at every step, and none of it is authority (D-125).

- **At most three questions:** what its main job is, what a useful result looks like, any preferences or boundaries. Each has up to three suggested answers and free text. The job question is named for the bot: *What should Job Finder focus on first?*
- **A description skips questions it already answered.** Any description skips the job question, and one containing "summary", "notes", "report", "draft", "checklist", "bullet" or "output" also skips the output question.
- **A name alone gets a tentative role**, offered as a sentence, not a claim: *My tentative role is helping with “Job Finder”; you can define a different job. This setup changes no access or permissions.*
- **Every action bumps a revision** (answer, back, skip, pause, resume, edit, save), and a refresh restores the saved answers and the current step. A stale revision refuses with *Setup revision changed. Refresh before editing; your draft is retained.*
- **The review is the brief.** The last step asks *Save this job brief?* and shows the assembled text verbatim. The buttons are *Start without saving*, *Back*, and *Save & start* (or *Keep newer brief and combine* when the responsibility moved under it).
- **Saving writes the responsibility** through the audited preference path with the revision the setup started from. A newer brief refuses, keeps the answers, and shows both texts.
- **One ask at a time.** If any other card already waits on this person, the setup says *Setup continues after this* and returns when the queue clears (D-189).
- **The card lives at the tail of the conversation**, and only while the person has not written in it. After their first message it becomes one compact row: *Finish setting up {bot}*, Resume, and a skip X.
- **Existing bots never acquire a questionnaire.** A retroactive setup would be busywork about a bot that already works.

Copy that matters: the eyebrow reads `Set up {bot} · Review`, the question card says `Optional. You can just chat instead.`, and the compact row says `Finish setting up {bot}`. Nothing here is a modal, a blocking step or a gate.

### Default skills

A new bot inherits the workspace's skill defaults rather than being configured (D-231, D-232). Seven skills ship with the product and are on by default: `write-clearly`, `evidence-research`, `capture-knowledge`, `useful-docs`, `diagnose-verify`, `bounded-consolidation` and `job-search` (D-478). They are immutable, hash-checked, attributed, and inherited state is shown as `inherited` with a per-bot override. `bounded-consolidation` only reaches dream when the identical policy allows it, and is optional.

Nothing personal is copied into a bundled skill, and a skill never adds authority. A new user skill is on for every bot until the owner narrows it, which is the opposite default from bundled ones and must be said in the skill UI.

### Responsibility proposals, not silent learning

Three things can change a bot's responsibility after creation, and all three are visible:

- The person edits Instructions in the panel.
- A bot calls `set_responsibility`, audited with Undo. It applies at once only in the bot's direct reply to the person's own message, when policy does not ask. Every other change, and every change to another bot, shows a review card (D-1236).
- Dreaming proposes a `profile` change, which appears as a line in the conversation with the evidence and expires in 14 days (D-217, D-227).

There is no fourth path. A bot cannot quietly rewrite what it is for.

## Editing a bot leaves a record you can undo

Every part of a bot that a person can change has one record, one revision and a visible way back. That is what makes it safe to change things in a hurry: nothing here is destructive except Delete.

| What | Where | Record | Who |
|---|---|---|---|
| Name | inline in the panel header | preference audit `name:<botId>` | owner |
| Face | popover under the panel's face | preference audit `face:<botId>` | owner |
| Default model | Details, Model row | preference audit `model:<botId>` | owner |
| Responsibility | Details, Instructions sheet | preference audit `responsibility:<botId>` | owner |
| Schedules | Work, Schedules sheet (web) | the schedule row, with its own audit | the person the schedule runs as |
| Dream settings | Details, Dreaming | the per-bot dream settings | owner |
| Skills, permissions, secrets | Details rows opening sheets, or Settings | the skill's versions, the rule's record, the vault entry | owner |

Four rules hold across all of them:

- **The revision you opened is the revision you save.** A save against a stale revision refuses rather than overwriting, and the refusal keeps what was typed.
- **A revertible change shows a toast with Undo for 6 s.** Undo uses the returned audit id against the revision it produced, so a second change in between disables Undo instead of reverting the wrong thing.
- **A change made by the bot shows inside the conversation**, between its call and its result, because the Undo belongs where the change was made. A change made from the panel shows in no conversation, and its toast carries the Undo (D-137).
- **A no-op writes nothing visible.** A record whose before and after are equal stays out of the conversation and remains in the audit.

A running turn keeps the model it started with. Changing the default model applies to the next admitted turn, never between tool rounds or across a retry (D-151), because swapping the model mid-turn changes the reasoning the request was built for.

## Renaming keeps the old name as a door that still opens

Bots talk about each other. Schedules quote names, and one bot's instructions name another. So a rename cannot rewrite history and cannot break those references either (D-126). BK: "i want to be able to change a bot's name, careful with this, the other bots need to know if a bot has changed names. I'm guessing this app has some kind of bot registry"

- **The owner renames inline** in the panel header: click the name, type, Enter saves, Escape cancels. A refused name stays open with the reason under it. The save is audited as `name:<botId>` with Undo.
- **The old name becomes a former name.** `bot_aliases` holds it, `store.bot()` still resolves it, a message addressed to it still arrives, and every prompt's roster reads `Butler (formerly ButlerBot)`. A bot asked for by an old name gets a note: *Note: ButlerBot is now called Butler. Use the new name from now on.*
- **Knowledge notes and transcripts are never edited.** They are history; the alias covers them.
- **The places that do change are offered, not rewritten.** After a rename the panel shows one quiet line: *2 places still say ButlerBot* with **Update mentions…**. Opening it lists each bot's instructions and each schedule prompt with before and after lines and a switch per item. Applying is all-or-nothing per item: if a mention changed after it was shown, the batch is refused and the list is refreshed. A pending card is never edited under the person, because it is what they are deciding on.
- **Release old name** sits on each former name in Details, and lets another bot take it. It is audited like a rename, so Undo brings the alias back.
- **⌘K finds a bot by a former name** and shows *Formerly ButlerBot* under the result.
- **Case-only changes** keep no alias, and repeating the current name writes no audit row, so a retried request cannot bury the Undo target.

A new bot may not take another bot's former name until that bot releases it, because messages to that name would otherwise land in two places.

## Clearing a conversation keeps the bot; deleting the bot forgets its computers

One continuous conversation per bot means no chat list and no second conversation rating a "start fresh" control (D-127, D-130). A person who wants a clean slate clears the conversation: the menu offers "Clear conversation", owner only, with an export first, and it deletes the transcript and its journal while keeping the bot, its memory, knowledge, schedules and computer (D-805). Nothing is archived or listed afterwards, so no second conversation exists.

Deletion is owner-only, irreversible, and asks for the exact name:

```
╭─ Delete “Butler”? ────────────────────────────────╮
│ This removes the bot, its conversations,          │
│ schedules and saved work. It cannot be undone.    │
│ Type the bot’s name to confirm.                   │
│ [ Butler                                        ] │
│                        [ Cancel ] [ Delete bot ]  │
╰───────────────────────────────────────────────────╯
```

- **Owner only.** A shared bot's user sees the row and cannot delete. The server checks ownership before anything else: `403 Only this bot’s owner can delete it.`
- **Exact name.** The button stays disabled until the typed name matches, and the server checks it again: `400 Type the bot’s exact name to delete it.` The client check exists to make the consequence legible, not to be the guard.
- **Export offered first.** The dialog offers a copy of the conversation before deleting, because the timeline is the relationship's only record. This is the one place the product asks before it destroys (D-127, Q36: the export is always offered first, and it is not required).
- **Conversations stop first.** Every run and job for the bot is stopped before a row is removed, so a dying worker cannot write into a half-deleted bot.
- **The cascade is derived from the schema.** Every table with a `botId` column loses that bot's rows; every table with a `chatId` column loses that bot's conversations' rows; then the chats, then the bot row, in one transaction. A hand-written list is a list that drifts: a new table would leak.
- **Rows that name the bot another way go in the same transaction** (D-935, D-936): rows keyed by its runs, jobs, cases, cards and schedules, the history of its per-bot settings, its skill scopes, the lines in the activity log that quote its name, its place in bot lists on secrets, computers and skills, and its group membership. Rules about the bot or aimed at it are revoked through Policy first, so the revocation is audited. The spend ledger and three audits keep the id and never the name.
- **Knowledge notes are removed before the bot row**, because notes are files keyed by bot.
- **Append-only cost rows are kept.** Money was spent, and the ledger that records it is not the deleted bot's to take.
- **Every computer and home is forgotten on every host** (D-399). Deletion calls `cloud.forgetBot(botId)`, which pauses the bot's computers, removes its records and checkpoints, queues a home volume removal per host, names the containers on each host, and drains the queue. A host that is offline keeps its removal queued until it reconnects, and its containers are never adopted as orphans in the meantime. A provider with no hosts or volumes keeps paused, marked records so its sandboxes are never adopted either.
- **The person lands on the roster**, not on an error, and the deleted bot is gone from the sidebar and the tab title immediately.

Rejected: deleting one conversation to start fresh (that is a second empty conversation for the same bot and audience, which is a chat list under another name); a soft hide that keeps the memory (the person asked for it gone); and leaving the bot's containers and home volumes on the host, which is the leak this section exists to close.

Failure behaviour: not found answers `404`; not owner `403`; name mismatch `400` with the typed name kept in the field; a failure mid-cascade rolls back, so a bot is either whole or gone. A forgotten computer whose removal fails stays queued and is retried on the next reconcile; the bot's deletion does not fail because a host is asleep.

## Sharing is a decision, and the bot stays private until it is made

A bot is private to the account that made it (D-355). With two accounts at most in a workspace, sharing is between two people who trust each other, and hiding one another's colleagues is what makes it safe to share a machine (D-354).

- **Only the owner shares**, from **Share** in the panel header. The dialog names what the other person gets and what stays yours, in that order, because that is the order a person worries in:

  ```
  Gets      Naledi’s own conversation with ButlerBot
            ButlerBot in groups Naledi is in
            ButlerBot’s name, face and job
  Keeps     What ButlerBot learnt in your conversations
            Its settings and model
            Your computers
  ```

  Then one line: *When Naledi asks ButlerBot for something, it runs on Naledi’s computers and Naledi’s model key. Naledi’s conversations with ButlerBot are private to Naledi.*
- **A sharee gets their own conversation**, `account:<shareeId>`, with the bot's identity, its responsibility and explicitly shared knowledge only. Owner-private notes, constraints and About you never cross (D-129, D-209).
- **A sharee cannot change the bot**: not its name, face, responsibility or default model, and not its schedules. They see it and they use it.
- **Taking it back stops their work at once.** Removing a person revokes the share and stops their running requests for that bot, because a revoked person's turn must not keep using a computer.
- **The roster shows it quietly.** A small users icon beside the name with the accessible label *Shared with Naledi* or *Shared by Alex*; Details carries the same sentence as a row.
- **No blanket share.** There is no "everyone in the workspace" option, no link, and no public bot. A bot or conversation with no ownership row resolves to the workspace owner alone, which is the fail-closed default.

Group membership is a different sharing path and belongs to [09](09-group-chats.md); the account rules are [21](21-accounts-and-privacy.md).

## The Details tab is where you check on a colleague

The panel, its six tabs and the row anatomy are [05](05-workspace.md)'s: Details, Memory, Work, Library, Computer and Trust (D-395, D-1211, D-1213). Details holds only what varies per bot: the 3-column live overview strip (`Work`, `Memory`, `Computer`), the unified Role card (`Instructions` with optional `Compass` setup strip), Configuration (former names, `Default model`, `Voice`, `Skills`), and a quiet footer row (`Activity & logs` link to `/logs?bot=<id>` and `Delete this bot`). Sharing sits in the panel header beside Close; workspace-wide settings live in Settings, and history feeds live in `/logs` (D-1211).

Details answers "who is this, what is it for, and what is it doing right now". Everything that belongs to another noun lives one tab or one link away, so this tab stays a zero-scroll dossier instead of an eight-section workstation.

```
[ ◖◗ ]  ButlerBot  ✎                 [Share] [✕]
        ● Submitting now…

Details  Memory  Work  Library  Computer  Trust
────────────────────────────────────────────────
  Work        Memory       Computer
  Clear       4 notes      Idle
────────────────────────────────────────────────
  Instructions
  Handles the household's council tax…     Edit

  Default model      GPT-5.5 · ChatGPT
  Voice              Default voice
  Skills             6 of 7 enabled

  Activity & logs                Delete this bot
```

**What the eye lands on first** is the 52 px face beside the name and status dot; it is the only colour in the header. Under the single-row tabs, the 3-column overview strip gives live status across Work, Memory and Computer, followed by Role and Configuration rows. The tab is a compact dossier you scan in one view, not a long page you scroll.

**The rows that do something** open in a sheet over the panel and save on Done with a toast and Undo, never inline in the row: Instructions, Model, Voice and Skills. The two exceptions save where they are, because they are one field: the name (inline in the header) and the face (in the popover anchored to the face).

**Micro-interactions that matter:**

- Clicking the 52 px face opens the popover editor with a 96 px preview that cycles idle → thinking → happy every 2 s.
- A saved face or name keeps its new value until the next snapshot carries it, so the header never flips back to the old one for a poll.
- Clicking any cell in the overview strip jumps straight to that tab (`Work`, `Memory` or `Computer`).
- Delete sits in the quiet footer at the bottom beside `Activity & logs`, behind a dialog with the exact name required and an outlined destructive button.

**Deliberately absent:** a Trust score (D-089), schedules and event triggers (`Work` owns them), dreaming (`Memory` owns per-bot runs and `Settings → General` owns the nightly schedule), raw audit logs and history feeds (`Activity & logs` at `/logs` and `Settings → Safety` hold them), token counts, policy revision numbers, host paths, and anything about a computer's plumbing.

**For a shared bot**, the owner-only rows disappear rather than disabling: Instructions and the face are read-only, and Delete is not rendered. A disabled control that can never be enabled is worse than no control. The word *Shared with {name}* or *Shared by {name}* sits beside the name in the header, with a small users icon where there is room.

## Numbers and failure behaviour

| Thing | Value | Why |
|---|---|---|
| Bots per workspace | 32 | the roster is read at a glance |
| Name | 1 to 80 characters, one line, case-insensitively unique | a label in a 52 px row and a word in prompts |
| Instructions (responsibility) | 1 to 3,200 characters, enforced at save | it is one prompt block inside a fixed budget; procedures belong in a skill |
| Former names | unbounded, newest first, each 80 characters | history is never rewritten |
| Bodies / colours / eye styles | 12 / 11 / 3 | enough to tell 32 colleagues apart without portraits |
| `eyeScale` | 0.8 to 1.25, default 1 | bigger breaks the eye-spacing limit, smaller loses the acting |
| Face preview | 96 px, 2 s cycle through idle, thinking, done | shows the range, not a still |
| `done` overlay | 1.8 s | one beat of satisfaction, then back to work |
| Greeting | 1.1 s wink and tilt, mount only | a hello, never replayed on a re-render |
| Blink | 200 to 250 ms, every 2.5 to 6 s | research rule: alive, not twitchy |
| Gaze | 250 to 350 ms move, then a 1 to 3 s hold | a look, then a rest |
| Breathing while dormant or dreaming | 4 to 6 s | sleeping reads as calm |
| Frame policy | 20 fps at or below 64 px, up to 60 above, cadence earned by motion | 20 faces must stay under 10% main thread |
| Status line face | 40 px (D-1021); a beat moves in 180 ms and holds 0.5 to 1.2 s; a turn takes 700 ms, at most one in 3 s | the one sign of work in the default view (D-751) |
| Live faces at once | about 30 | the frame policy is sized for a full roster |
| Run deadline behind `thinking`/`writing`/`working` | 10 minutes | a face may not claim work that died |
| Dream deadline behind `dreaming` | 45 s | same rule |
| Rename audit key | `name:<botId>` | Undo is the ordinary preference undo |
| Face audit key | `face:<botId>` | same |
| Onboarding questions | at most 3, each answer 1 to 1,000 characters | it is a conversation, not a form |
| Bundled skills for a new bot | 7, inherited (D-478) | the product's own defaults, never copied personal ones |
| Proposal expiry | 14 days | a proposal that never expires is a backlog |

Failure behaviour in one place:

- **A name clash** never creates a partial bot: the create is one transaction.
- **A stale revision** on any bot edit refuses and keeps what the person typed, with *Keep newer brief and combine* where two texts must be reconciled.
- **A bad stored face** resolves to the seed rather than failing the snapshot.
- **A dead stream** freezes faces and says *Reconnecting…*; it never invents a bot state.
- **A failed deletion** rolls back whole, and a host that is asleep queues its home removal instead of failing the delete.
- **A missing ownership row** resolves to the workspace owner alone (D-355).

## The product questions are decided, and three face checks are open

Every product question about bots and faces is decided (D-480).

- `blocked` is a face state, and its pose, a held `bored` with a squint, is provisional (Q134, D-408).
- 32 bots is a product limit, not an MVP limit (Q135, D-409).
- The export before delete is offered first, and only the owner deletes (Q36, D-127).
- Portrait faces, generated or uploaded, are deferred, not rejected (Q38, D-123).
- The adapted runtime with Botroom's own eyes and bodies is enough distance from xAI (Q37, D-122).
- Still open at 32 px: whether `working` reads as a cross, whether `writing` and `failed` are too close, and the `drop` body's nub at some yaws (S8).
- Still open (S102 measured 28 px; the shipped face is 40 px): whether a turn, a lean and an eye change read on the status line for all twelve bodies, and what the performing face costs (S102).

## Give a new bot a job

Create a bot with just a name, then use its optional guided setup to save an editable responsibility.

1. Choose **New bot**, enter **Researcher**, and create it. Its first direct conversation shows a tentative research role, not assumed access.
2. Choose a suggested job or write your own answer. **Continue** persists that step. Enter adds a line; the button saves.
3. Refresh midway: saved answers and the current step return in the same card. Use **Back** to revise an earlier answer, **Skip question** for optional detail, or **Skip setup** to chat immediately.
4. Review the **Save this job brief?** card. Choose **Save & start** to save through the existing audited responsibility path. Saving setup does not start an external task or mark one completed; send your actual task in the composer.
5. The saved responsibility applies to the bot's one conversation from then on, with no new questionnaire.

For description-backed creation, use the existing optional instructions field. The description remains the baseline responsibility. Setup skips the job question, and skips output when the description includes a recognized output term such as notes, report, summary, draft or checklist. Other preferences remain optional. Advanced instructions are not replaced by a guessed summary.

### Keep newer edits

If a human or bot changed the responsibility after setup began, Save refuses to overwrite it, even when the newer edit saved the same value. Review the displayed newer text and choose **Keep newer brief and combine**, then review the combined proposal and Save. Your answers remain available when a save is rejected. Responsibility Deny rules still block saving.

Use **Undo** on the preference change to restore an earlier responsibility. Undo is also a newer edit: setup must reconcile before writing again. Answers never create a worker grant, account, credential, schedule, sharing rule or spending authority.

### Answer a missing detail during work

When a bot uses `ask_user`, answer the **Needs your answer** card in that conversation. Suggestions and custom text are equivalent. Multi-step cards support Back before the final answer. The final answer triggers automatic continuation of the original task; you do not repeat the request. Independent authorized work can proceed while the card waits.

**Cancel question** or **Stop** prevents that continuation. The original deadline still applies: an expired or invalidated card retains its saved answers but cannot restart work. Send a legitimate fresh task if you want to begin again. This is distinct from optional bot setup, which stays resumable outside a run deadline.

Existing bots are not forced through setup. A colleague created for delegated work can do its authorized task immediately. No setup answer grants access.

See [interaction contracts and limits](../http-api.md#onboarding-and-ask_user-routes) and [preference/permission safety](../safety.md).
