# 06: Faces and the room

The faces are the hero of both apps ([03](03-design-concept.md), principle 1). They are not redrawn for Apple platforms. The web engine is ported to Swift, line by line where it is maths and data, and rewritten only where it draws (D-NAT-012). A bot must have the same face, the same pose and the same colour on the iPhone, the Mac and the web at the same moment, because the person learns the face once. This document says what is ported, how parity is proved, how faces are drawn and scheduled on device, where faces appear and at what size, and how the room arrives later in N11 (D-NAT-013).

Source baseline: the existing TypeScript face engine files match `origin/main` at `bf0aa74bfe3c40528596fdf8b3c51cf68e889b20`. This branch adds the DOM-free performance driver and its native trace exporter.

## The face is ported, never re-imagined

The web face is OpenMausBot's runtime with Botroom's own eyes and bodies ([04](../../blueprint/04-bots-and-faces.md), D-122). Its maths has no DOM in it, so it ports to Swift as plain code. Only the React renderer and the browser clock are web-specific. We considered three other routes and rejected them (D-NAT-012): Lottie or Rive files (a second engine that drifts from the first), pre-rendered images for the live app (dead faces), and generated avatars in Grok Bot's style (Q38 keeps portrait faces deferred).

```
web/src/faces (TypeScript)                       apple/Packages/BotroomKit (Swift)
──────────────────────────                       ─────────────────────────────────
face-spec.ts  ── port as logic ────────────────▶ BotroomFaces/FaceSpec.swift
eyes.ts, sphere.ts, body-path.ts ── logic ─────▶ BotroomFaces/Eyes, Sphere, BodyPath
generate-bodies/ ──▶ bodies.ts                    (generator stays TypeScript)
                  └─ npm run faces:export ─────▶ BotroomFaces/Resources/bodies.json
motion.ts, activity*.ts ── logic and data ─────▶ BotroomFaces/Motion, Activity
BotFaceEngine.tsx ── split (D-NAT-062) ─┬──────▶ BotroomFaces/FaceFrame.swift  (logic)
                                        └──────▶ BotroomFaces/BotFaceCanvas    (rewrite)
clock.ts ── rewrite for the display link ──────▶ BotroomFaces/FaceClock.swift
npm run faces:fixtures ── JSON ────────────────▶ Tests/BotroomFacesTests/Fixtures/
```

### File by file

"Port as data" means the values move to Swift unchanged. "Port as logic" means the function moves with the same arithmetic, in the same order, so the parity fixtures pass. "Rewrite" means the job is redone for native drawing and checked by fixtures and screenshots, not line for line.

| TypeScript file | Lines | Swift home (`BotroomFaces`) | How | Notes |
|---|---|---|---|---|
| `face-spec.ts` | 75 | `FaceSpec`, `BodyID`, `ColorID`, `EyeStyle`, `FaceSeed` | logic + data | FNV-1a must hash UTF-16 code units, as `charCodeAt` does (`face-spec.ts:44-51`), so Swift iterates `utf16`, never `unicodeScalars`. Palettes and `IVORY_EDGE` are data (`:16-26`). Neighbour nudge `seededFaces` (`:65-75`) |
| `activity.ts` | 23 | `ActivityState`, `ActivityPriority` | data | Ten states in code (`:4`). Swift adds `helping` and `blocked` only when the TypeScript vocabulary has them, through the fixtures. An unknown state from the server decodes to `.idle` with the server's label, so a newer server never breaks the roster (B2) |
| `activity-pose.ts` | 27 | `ActivityPose` | data | State → engine state + expression (`:10-21`), `DONE_MS` 1800, `GREET_MS` 1100 |
| `engine/eyes.ts` | 259 | `Eyes` | logic | `FACE_BOX` 228.541 (`:12`), 48-point rings (`:24`), three styles, sixteen expressions, `GAZE` |
| `engine/sphere.ts` | 78 | `Sphere` | logic | Rest pose yaw 22°, pitch 10°, roll −8° (`:19`); gaze range yaw −10…42°, pitch −4…24° (`:26`); camera at 3.5 radii (`:12`) |
| `engine/body-path.ts` | 45 | `BodyPath` | logic | `ringAtYaw` (`:8`) and the quadratic B-spline `ringPath` (`:26`), emitted as `Path` cubics, never as an SVG string |
| `engine/bodies.ts` | 199 | `Resources/bodies.json` | data, generated | Twelve bodies, yaw keyframes −10, 5, 20, 35, 50 (`:11`), 120 points per ring (`:14`). Exported, never hand-copied |
| `engine/motion.ts` | 307 | `Motion`, `Cadence` | logic + data | Only the `MOTION` rows of engine states Botroom uses (D-NAT-063). Frame tiers 20/30/60 fps and `SMALL_FACE_PX` 64 (`:11-13`), `frameFloorMs` (`:216`), `nextFaceFrame` (`:220`), one-offs wiggle 720, hop 560, greet 1100 ms (`:261`). `bodyTransform` returns an affine transform, not an SVG string |
| `engine/effects.ts` | 192 | none | not ported | No Botroom pose reaches an engine state with an effect (D-NAT-063) |
| `engine/clock.ts` | 191 | `FaceClock` | rewrite | Same scheduling rule (due times, a timer when the next frame is far away), driven by one display link instead of `requestAnimationFrame` and `IntersectionObserver` (`:150-163`) |
| `engine/BotFaceEngine.tsx` | 716 | `FaceFrame` (logic), `BotFaceCanvas` (drawing) | split, then port + rewrite | Pose pools (`:61`), blink cadence, spring (damping 0.62, `:153`; stiffness 9, `:262`), head tilt −14° (`:260`), glint from 28 pt (`:158`). The frame logic is extracted in TypeScript first (D-NAT-062) |
| `BotFace.tsx` | 105 | `BotFace` (SwiftUI view) | rewrite | Maps activity to pose; `done` overlay (`:63-81`); wiggle on needs-you and hop on done, on transitions only (`:84-93`); greeting on mount |
| `engine/generate-bodies/**` | 985 in 8 files | none | stays TypeScript | It writes `bodies.ts` and enforces the curvature and eye-clearance gates. The JSON export runs after it |
| `engine/LICENSE-OpenMausBot` | 202 | `Resources/NOTICE-OpenMausBot` | copy | Shown in About → Acknowledgements with the `web/NOTICE` text, because Apache-2.0 requires it (D-NAT-012) |
| `use-document-theme.ts`, `document-class.ts` | 36 | none | replaced | SwiftUI's `colorScheme` and the app's Appearance setting |

Every ported Swift file starts with `// Ported from botroom web/src/faces/<path> @ <sha>`, and every file that came from OpenMausBot keeps its upstream line as well. A `BotroomFaces` test fails when a ported file names a SHA older than the one the fixtures were generated from, so a stale port cannot pass silently.

### The frame logic is split out of the React component first (D-NAT-062)

`BotFaceEngine.tsx` holds the spring, the blink, the pose pool scheduling and the orientation inside a React effect, and it calls `Math.random` directly (`:162`, `:173-174`, `:412`). That code cannot produce fixtures, because a fixture needs a pure function with a fixed random source.

So before the port, in N1, the web gets one refactor: `web/src/faces/engine/face-frame.ts`, a DOM-free module with the frame state, `step(frame, now)`, `blinkScale`, `orientationOf` and the pose scheduler, taking `rand: () => number` and `now` as arguments. The web component calls it with `Math.random` and `performance.now()`, so its behaviour does not change. The fixture script calls it with `mulberry32(fnv1a(botId))`, the generator the room already uses (`web/src/world/world-state.ts:193`). Swift's `FaceFrame` is a port of that module. The web test suite must stay green across the refactor, and the S7 frame-cost measurement is repeated on the web.

Options rejected: fixtures of only the pure functions, without whole frames (the spring and the pose scheduler are where a port drifts); porting the React component as it is (no fixtures for its random choices).

### Only what Botroom uses is ported (D-NAT-063)

The engine knows 39 engine states (`BotFaceEngine.tsx:38-43`), and `EFFECTS` draws confetti, trails and glyphs for twelve of them (`effects.ts:34-52`). Botroom's poses use ten engine states (`idle`, `thinking`, `writing`, `working`, `loading`, `listening`, `happy`, `sad`, `powering-down`, `sleeping`), plus `bored` for `blocked` in [04](../../blueprint/04-bots-and-faces.md). None of them has an effect. So Swift ports the `MOTION`, `POOLS`, `POSE_HOLD`, `BLINK` and `BLINK_LENGTH` rows of the engine states in `ActivityPose` and nothing else, and `effects.ts` is not ported at all. Dead code in a second language is maintenance with no user. If the web later maps a state to an engine state with an effect, that state arrives on native with its fixture rows, through the stale-port test above.

## Parity is proved by exported data and fixtures

Two npm scripts at the repository root produce the Swift package's inputs. Both run the TypeScript modules under `jiti` from `web/`, as the body generator does (`generate-bodies/main.ts:3-5`). Neither exists yet; both land in N1.

### `npm run faces:export`

It writes `apple/Packages/BotroomKit/Sources/BotroomFaces/Resources/bodies.json` from `BODY_SHAPES` (body id, name, axis, anchor, head bounds, the five 120-point rings, `BODY_YAWS`, and `BODY_RING_POINTS`) and `apple/Packages/BotroomKit/Sources/BotroomFaces/Resources/palette.json` (each of the 11 face swatches plus its dark and light bubble fill, ink, and optional border hex from `web/src/lib/contrast.ts`, eye colour, ivory edge, and `LIGHT_COLORS`; D-NAT-205). Numbers keep the two decimals `bodies.ts` already has. A test in the Node suite regenerates the JSON in memory and fails when the checked-in file differs, the same rule as the contract snapshot (D-NAT-005). The Swift package loads both files once at first use and keeps them in memory, about 100 KB.

### `npm run faces:fixtures`

It writes these files to `apple/Packages/BotroomKit/Tests/BotroomFacesTests/Fixtures/`. They are test inputs only and never ship in the app.

| File | Contents | Tolerance |
|---|---|---|
| `seed.json` | 64 bot ids (32 UUIDs from `mulberry32(1)`, plus `""`, `"a"`, `"your first bot"`, `"Émile"`, an emoji id and 27 more fixed strings) with their 32-bit hash and seeded face; one ordered list of 12 ids with the result of `seededFaces`, so the neighbour nudge is pinned | exact |
| `palette.json` | each of the 11 colours with its dark and light face hex, dark and light bubble fill, ink, and optional border hex, the eye colour, the ivory edge and `LIGHT_COLORS` | exact |
| `eyes.json` | the `EyeParams` and 48-point ring of every style × expression × side (3 × 16 × 2) | 1e-6 face units |
| `projection.json` | `projectRing` output for every style × expression at five orientations (rest, and the four corners of the gaze range) and four scales (`sx, sy` of 1/1, 0.8/0.8, 1.25/1.25, 1/0.1 for a blink), with `z` | 1e-6 face units |
| `silhouettes.json` | `ringAtYaw` for every body at yaws −10, −2.5, 5, 13.25, 22, 35, 42 and 50, and the cubic control points `ringPath` makes from each ring | 1e-6 face units |
| `motion.json` | `bodyTransform` as a 2D affine matrix for each Botroom engine state at 0 to 6,000 ms in 250 ms steps, at strengths 1 and 0.5; `oneOffTransform` for wiggle, hop and greet every 40 ms; `frameFloorMs` and `nextFaceFrame` for sizes 20, 28, 32, 44, 64 and 96 | 1e-6 |
| `frames.json` | 54 whole-face traces from `face-frame.ts`, 12 ticks each at fixed times from mount: every body at `idle` with pill eyes; `blob` at every activity state with each eye style and `eyeScale` 0.8, 1 and 1.25; and six transitions (idle → thinking at 500 ms, thinking → done → idle, idle → needs-you, needs-you → working, working → failed, dreaming → idle). Each tick records both projected eye rings, the silhouette ring, the body matrix, the blink scale and the glint amount | 0.5 pt at the 96 pt size |

The traces get a looser tolerance than the tables because they integrate a spring over time. The 0.5 pt limit is measured after scaling face units to points at the largest live size, 96 pt, where one face unit is 96 / 258.541 pt (the engine's view box is `FACE_BOX + 30`, `motion.ts` `VIEW_SPAN`). So the limit is 1.35 face units. In practice both languages use IEEE doubles and the same operation order, so the traces should agree to about 1e-9; the slack only absorbs `sin` and `cos` differences in the last bits. A failing trace means the port is wrong, never that the tolerance is too tight (the generator's rule: "Fix the geometry, never the checks", `generate-bodies/main.ts:15`).

The fixture size stays under 2 MB, so the Swift test target can keep it in the repo. When the TypeScript engine changes, the same PR regenerates the fixtures and updates the Swift port, because both live in one repository (D-NAT-008).

S502 (N1) is the first run of this suite: it proves the maths ports within tolerance before any face is drawn on a device.

## The renderer is one Canvas per face, on one shared clock

### Drawing

`BotFaceCanvas` is a SwiftUI `Canvas` inside a `TimelineView` (D-NAT-012). Each frame it asks `FaceFrame` for the current geometry and draws, in this order:

1. The body silhouette: the ring at the current yaw, filled flat with the bot's colour for the current appearance. No gradient, no shadow on the face itself ([04](../../blueprint/04-bots-and-faces.md)). Light-theme ivory gets the 1 pt `IVORY_EDGE` stroke.
2. The body transform from `Motion` (breathing, sway, bob, the one-off hop or wiggle), applied with `context.concatenate`.
3. The two eyes, projected through the sphere, filled `#1A1510`. An eye whose projected centre has `z ≤ 2` is not drawn, as on the web.
4. The glint on pleading eyes, only at 28 pt and above (`BotFaceEngine.tsx:158`).

The silhouette path must be built by the ported `ringPath` (quadratic B-spline through midpoints). A different smoothing, such as Catmull-Rom or `addCurve` through the points, would change the curvature that the generator checked, and could put a corner back. The eyes are 48-point polygons, as on the web; at 96 pt each segment is about a point long and reads as a curve.

The kept alternative is one `CAShapeLayer` per body and per eye, with the paths set from the same `FaceFrame` (D-NAT-012). S504 (N3) decides between them on two measures: main-thread time with about 30 live faces, and energy impact over 60 seconds on the Home screen. The `BotFace` view's interface is the same for both, so the choice is local to `BotroomFaces`.

### Timing

One `FaceClock` per process is the only source of time and cadence for faces (B9). It is the port of `clock.ts`: each face registers a ticket, each draw returns the time of its next needed frame, and the clock wakes only for the earliest due face. On iOS the clock runs on a `CADisplayLink`; on macOS on the view's `displayLink(target:selector:)` (macOS 14 and later). Each face's `TimelineView` uses a custom `TimelineSchedule` whose entries come from its ticket, so SwiftUI redraws a face only when the clock says it moves. A still face costs nothing between blinks.

> Current code (D-NAT-118): there is no display-link clock. `FaceClock` supplies the shared time base. `FaceSchedule` predicts future entries on an engine copy. Only rendering advances the displayed frame. Low Power Mode and thermal notifications set the cadence floor. Stream liveness pauses faces immediately, while the connection caption keeps its two-second grace. Scene inactivity also pauses them. Settings → Appearance adds app-owned Reduce Motion. The app and system settings combine with OR. Activity events patch the visible state immediately and queue a coalesced metadata read.

Frame tiers are the web's, in points, not pixels. A face at or below 64 pt runs at 20 fps at most; a larger face may earn 30 or 60 fps by how fast it moves (`frameIntervalFor`, `motion.ts:183`). Points, because a 44 pt face on a 3× display is still a small face to the eye.

### Device conditions (D-NAT-061)

The web has two conditions, visible and hidden. Devices have more, and the faces must not be why a phone is warm in a pocket.

| Condition | What faces do | Why |
|---|---|---|
| ProMotion (120 Hz) | Capped at 60 fps: `preferredFrameRateRange(minimum: 20, maximum: 60, preferred: 60)` on the display link | 04's tiers top out at 60. 120 doubles the cost and adds nothing a person sees at face sizes |
| Off screen | The ticket is paused: on `onDisappear`, when the row scrolls out, when the window is occluded (`NSWindow.occlusionState`), when the scene is not `.active` | 04: "Faces that are off-screen or in a hidden tab stop entirely" |
| Low Power Mode on | Every face uses the 20 fps tier; blinks and glances stay; the room rests every bot at its zone | The person asked the phone to save energy. Blinks keep the faces alive at almost no cost |
| Thermal state `.serious` | As Low Power Mode | Same reason, set by the device |
| Thermal state `.critical` | Every face holds its pose as if paused, with the pose for its state still correct | At critical, any work is too much. The pose still carries the state, so nothing is lost |
| Reduce Motion (system, or the app's own switch in Appearance) | Each state keeps its eye shapes. Body motion, sway, the one-offs and the greeting stop. Blinks stop (`BotFaceEngine.tsx:369`, `:425`) | D-087 and [04](../../blueprint/04-bots-and-faces.md). The app keeps a manual switch because 04 asks for one |
| Event stream not live | Every face freezes in its last pose (`paused`) | Stale motion would lie ([04](../../blueprint/04-bots-and-faces.md), D-NAT-030) |

The clock reads `ProcessInfo.isLowPowerModeEnabled` and `ProcessInfo.thermalState` and listens for their change notifications, so a face changes tier within one frame of the change. Options rejected: ignoring Low Power Mode (the faces would be the first thing a person turns off), and stopping all motion in Low Power Mode (a frozen roster reads as broken or offline).

## Faces appear at five sizes (D-NAT-060)

| Size | Where | Live? | Rung |
|---|---|---|---|
| 20 pt | Under a bot's messages and cards in the transcript | Paused | N2 |
| 28 pt | The status line's face under the newest message while the bot works, which performs (D-NAT-112); the conversation header's face pill (both apps); the Mac compact sidebar rail; the quick panel's bot chip; the share extension's bot list | Live | N2; live in N3 |
| 32 pt | Mac sidebar rows; attention rows on both; the menu bar panel's rows | Live | N1 still; live in N3 |
| 44 pt | iPhone Home roster rows; iPhone Search results for a bot | Live | N1 still; live in N3 |
| 96 pt | The Welcome screen ([04](04-sign-in-and-reach.md)); the bot profile and the Mac panel header; the New bot sheet and face editor preview; empty states | Live, except the Welcome face, a still until N3 | F1 (Welcome), N4 (empty list), N8 |

The 44 pt size is new. Main [04](../../blueprint/04-bots-and-faces.md) lists 20, 28, 32, 96 and 160 px plus the room's 34 to 84 px, and its rule is the frame tier, not a closed list: the room already uses sizes between the table's rows. So 44 pt needs no change to 04, only this record. It sits in the 20 fps tier. We chose 44 because the iPhone row is 64 pt tall and a face is the row's touch target's visual anchor (44 × 44 pt minimum), and Grok Bot's iPhone home uses a face of about that size (ledger G2). Rejected: 40 pt from the old doc 25 mockup (smaller than the touch target it anchors), and 32 pt from the web row (too small at arm's length). The native apps do not use 160 pt: the empty roster is one sentence and one button ([03](03-design-concept.md) key moments), and the first bot is made in the New bot sheet with its 96 pt preview.

Two places show a face that is not live, and they are not sizes of the live face: the 18 pt menu bar image and the notification and Live Activity poses (see the last section).


## The status line's performance

The status line's face is the only face that performs (D-NAT-112, main D-751). The port takes [04](../../blueprint/04-bots-and-faces.md#the-status-lines-face-performs-while-the-bot-works)'s beat table as it stands:

- Look, tilt, lean, rock, an eye change and the turn.
- Seeded by the run's id, so a re-render does not restart the sequence and a test replays one seed.
- The turn is the engine's `spin`, 360° of yaw in 700 ms, with the expression changing at the half turn.

The face runs at up to 60 fps while a beat moves and at 20 fps during a hold, on the shared clock. Parity fixtures cover the beat sequence for a fixed seed and the `spin` geometry at fixed times. Grok Bot 1.0.1's working face was measured at 57 fps on the Mac ([the research note](../../research/grokbot-working-face.md)). Botroom's turn has no dots (D-081).

> Current code (D-NAT-114): `web/src/faces/engine/performance.ts` defines the beat sequence. `BotroomFaces/Performance.swift` ports it. The status line seeds its 28 pt performance from the chat's real `lastRunId`, with chat id and activity time as the fallback when run metadata is absent. The live web status line does not use the performance module. Fixtures prove agreement between these two implementations, not live-web performance parity.

## Activity becomes a pose, and done is an overlay

The server derives one activity per bot (`bot.activity`, D-124), and the app never derives its own. `ActivityPose` maps each state to an engine state and an expression exactly as `activity-pose.ts:10-21` does: idle → rest, thinking → up, writing → down, working → focus, waiting → `loading` + bored, needs-you → `listening` + plead, done → happy, failed → sad, offline → `powering-down` + closed, dreaming → `sleeping` + asleep. `helping` and `blocked` take 04's poses when the TypeScript vocabulary adds them.

`RoomStore` shares the client-derived done overlay across native surfaces. The v1 state response retains each visible chat's `busy`, `lastRunStatus`, `lastRunId` and `runStarted`. An activity event alone cannot confirm completion. Reconnect snapshots establish a new arrival baseline.

The rules that make a state change read as a change, not a flicker:

- **Done is client-side.** A busy state that falls to idle with the run ended `completed` shows `done` for 1.8 s, then idle. An `idle` that arrives during it waits; any other state cuts it short (`BotFace.tsx:63-81`). The app waits up to 5 s for the snapshot to say the run completed before it plays the hop, because the activity event can arrive first ([04](../../blueprint/04-bots-and-faces.md)).
- **One-offs play on transitions only.** One wiggle on arriving at needs-you, one hop on arriving at done, never on mount, a re-render or a reconnect (`BotFace.tsx:84-93`). A reconnect re-reads every bot and must not replay arrivals ([05 workspace](../../blueprint/05-workspace.md)).
- **The open conversation wins a busy tie.** The server's pick decides, except that a busy phase of the open conversation wins over a busy phase of another; needs-you and failed always win ([04](../../blueprint/04-bots-and-faces.md)).
- **The change is a face-engine transition.** The expression morphs on the spring (slightly under-damped, so it lands with a small overshoot) and the eyes squash for 260 ms. It is never a SwiftUI view animation or a cross-fade between two images, because a cross-fade shows two faces at once.

How a state change reads, on the iPhone roster: the working bot's eyes narrow into focus and its body starts bursts of bob; its row's line changes to the tool label in place; nothing else on the screen moves. On a decision arriving, the face leans in, its eyes grow round and pleading with a glint, it wiggles once, and the attention count springs up. That is the whole announcement ([03](03-design-concept.md) key moments).

## The face keeps BK's rules

These are BK's taste rules from [04](../../blueprint/04-bots-and-faces.md), and the port must not weaken any of them:

- **Three-quarter view, always.** The rest pose is turned 22°, tipped 10° and rolled −8° on the sphere, with a −14° head tilt on the body. No surface shows a face straight-on as a flat sticker, including the menu bar and the Live Activity stills, which are rendered from the same engine.
- **No sharp corners, ever.** Every body keyframe has a minimum radius of curvature of 12% of its width, enforced by the generator. The renderer must draw the exported rings with the ported `ringPath` and must never scale a body non-uniformly beyond the engine's own squash. BK: "no sharp corners … a sharp edge … creates a tension in my body".
- **Big eyes carry all the acting.** No mouth, no props, no texture. Pill eyes are 15% of the head wide and 33% tall. BK asked for eyes "like Spider-Man … his eyes are all the acting".
- **Colour is identity, not mood.** A failed red bot is still red.

### Accessibility

A face is an image with the label `"{bot name}, {status sentence}"` (`.accessibilityLabel`, trait `.image`), the same words as the row's status line. State changes are announced once, for the open bot only, with `AccessibilityNotification.Announcement`, never per face. A roster of announcing faces is unusable ([04](../../blueprint/04-bots-and-faces.md)). In a row, the face is combined into the row's element so VoiceOver reads the row once.

## Faces outside the live app are stills from the same engine (D-NAT-067)

Four surfaces cannot run the engine: the menu bar, the Notification Service Extension, the Live Activity and the share sheet's suggestion row. Each shows a still pose that the app renders from `BotFaceCanvas` with `ImageRenderer`, never a hand-drawn asset, so the still is the same face as the live one.

| Surface | What is rendered | When | Rung |
|---|---|---|---|
| Mac menu bar face | One 18 × 18 pt template image (at 1× and 2×) of the chosen bot in its current pose: the silhouette as the opaque shape and the eyes cut out as transparent holes, so the system can tint it for the menu bar | On a change of the chosen bot or its state | N7 |
| Notification face (D-NAT-036) | The bot's rest pose at 64 pt and 3×, in colour, for light and dark, written to the app group as `faces/<partition>/<sha256(botId)>-rest-<light\|dark>.png`, so no raw id is in a path | When a snapshot carries a face whose spec hash differs from the cached one | N5 |
| Live Activity and Dynamic Island | One still per activity state at 24 pt (compact, minimal) and 44 pt (expanded, lock screen), in colour, light and dark, in the same folder as `<sha256(botId)>-<pose>-<light\|dark>.png` | Same as above, before the app registers a Live Activity | N10 |
| Share-sheet suggestion and the donated `INPerson` (D-NAT-104) | The bot's rest pose at 120 pt and 3× (360 px, Apple's minimum), in colour, as `<sha256(botId)>-share-<light\|dark>.png` | With the notification face | N6 |

Rendering in the app, per bot, replaces doc 25's bundle of tinted template poses (B4). A bundle cannot carry each bot's eye style and `eyeScale`, so a bundled pose would be a different face. Per bot it is one still for every state the server derives (ten today; twelve in main [04](../../blueprint/04-bots-and-faces.md)) × 2 sizes × 2 themes, about 2 to 4 KB each, so at most about 5 MB for 32 bots. The folder is per origin and account (B2), and sign-out deletes it with the rest of the cache.

The same folder holds `faces/<partition>/index.json`: each bot's name, `sha256(botId)`, roster order and colour, for the share extension's bot list ([02](02-data-model.md#the-app-renders-face-stills-for-the-extensions)). No extension imports `BotroomFaces`; the extensions only read these files.

The menu bar face does not animate: it is shared space on the screen, and a moving item there is noise. It renders a new still when the state changes. One exception carries [03](03-design-concept.md)'s key moment: when the chosen bot turns to needs-you, the image steps through six stills over 300 ms as the face turns toward the person, then holds. Under Reduce Motion it changes in one step. Which bot it shows is [03](03-design-concept.md)'s rule: the bot that most needs the person (most items waiting, then the oldest), else the one working longest, else the first bot in roster order at rest. The rest of the menu bar extra is [08](08-the-mac-app.md)'s.

Options rejected: a bundle of tinted template poses (doc 25; loses eye style and size), rendering in the extension at notification time (the extension's memory limit and time budget are tight, and a face spec fetch would need the network), and an animated menu bar item.

## The room arrives in N11, ported the same way (D-NAT-013)

The room is the web's seeded simulation: bots walk to pastimes, sit at desks while working, wait on the sofa, sleep in the basket while dreaming, and turn to the person when they need them ([05 workspace](../../blueprint/05-workspace.md), D-088). It is a status board, not decoration. Under Expo it would have come free from shared TypeScript; in Swift it is a port with its own parity risk, so it waits until the roster, the conversation and the faces are proved (Q543 lets BK pull it earlier).

### What ports, and how

| TypeScript (`web/src/world`) | Lines | Swift home (`BotroomRoom`) | How |
|---|---|---|---|
| `sim.ts` | 454 | `RoomSim` (`createWorld`, `syncBots`, `step`, `nextWake`) | logic |
| `world-state.ts` | 297 | `RoomState`, constants, `mulberry32` | logic + data |
| `steering.ts` | 364 | `Steering` (grid paths, yielding, right of way) | logic |
| `pastime.ts` | 138 | `Pastime` | logic + data |
| `behaviour.ts` | 55 | `RoomBehaviour` (state → zone, bubble, sits, slumps) | data |
| `pose.ts` | 119 | `RoomPose` | logic |
| `lights.ts` | 58 | `RoomLights` | logic |
| `daylight.ts` | 128 | `Daylight` (`skyAt` from instant and zone) | logic; `Intl` becomes `TimeZone` and `Calendar` |
| `home-bots.ts` | 26 | `RoomRoster` (`visibleBots`, `PHONE_WORLD_MAX` 10) | logic |
| `bubble-layout.ts` | 118 | `BubbleLayout` | logic |
| `scene.ts` | 36 | `RoomScene` types; `isCompact` (height under 420) | data |
| `scenes/room.tsx` `layout()` and `rooms.tsx` `ROOM_LOOKS`, `roomForDay` | about 120 of 601 | `RoomLayout`, the four room looks | logic + data |
| `World.tsx`, `Home.tsx`, `Bubble.tsx`, `use-daylight.ts`, `scenes/*` drawing (`RoomStage.tsx`, `RoomFurniture.tsx`, `room-assets.ts`), `world.css`, `lounge.css` | web renderer (aligned WebP architectural room plates and prop cutouts, D-1210) | `RoomView` (SwiftUI `Canvas`) | rewrite |

The simulation is already pure: every random choice comes from a per-bot seeded generator and every time from the `now` the caller passes (`sim.ts:1-3`). That makes it portable and testable the same way as the faces.

`npm run room:fixtures` (N11) writes `Tests/BotroomRoomTests/Fixtures/`:

- `layouts.json`: `layout()` for scene sizes 402 × 350 (an iPhone width), 402 × 300 (compact), 960 × 600 and 1440 × 900, for each of the four looks.
- `sky.json`: `skyAt` for 12 zones (both hemispheres, a zone with no summer time, `Africa/Johannesburg`, `Europe/London`) at hourly instants across four days spread through the year, plus `roomForDay`.
- `steps.json`: 300 single steps from three seeded worlds of ten bots with state changes at fixed times, each as (world before, `now`) → world after. Comparing single steps, not one long run, stops a tiny difference from compounding into a different walk.
- `bubbles.json` and `visible.json`: `layoutBubbles` and `visibleBots` cases, including a crowded phone world where bubbles shrink to dots.

Tolerance: positions within 1e-6 in the simulation's normalised units, every discrete choice (pastime, route, seat) exact. The drawing is checked by the design gate's screenshots, not by fixtures. S512 runs this suite and measures cost.

> Current code (D-NAT-183): `npm run room:fixtures` (`web/scripts/world/native/`) writes the files above plus `behaviour.json` and `order.json`. `steps.json` holds three seeded worlds of ten bots (phone 402 × 350, desktop 960 × 600 then 1440 × 900, compact 402 × 300 then 402 × 350). Each has its `createWorld` result, ten blocks of ten single steps with the world before and after each step, the poses 9 ms later and `nextWake`, and a long run of four minutes whose bot positions in points are sampled every two seconds. The fixture records each body's random generator as its `mulberry32` state. Swift replays the long run from `createWorld` with the same step times and compares positions in points (S512). `sky.json` covers six days, not four, to include the European summer-time change. `web/test/world/room-fixtures.test.ts` fails when a fixture is stale. The Swift port adds `JS.hypot`, `JS.round` and `JS.localeCompare`, so the arithmetic and sort order match V8's. `RoomView` draws the set as one `Canvas` per depth, with the bots' live `BotFace`s between them. `BotFace` takes the room's gaze. The room draws steam, bubbles, moving leaves and the TV’s picture and glow. It stops these animations when the room is still (D-NAT-194). Continue in the Mac Room window opens the last bot visited on that account and address.

### Where the room shows

**On the iPhone** it is behind the **Room** button in Home's top bar (BK, D-NAT-183, [09](09-the-iphone-app.md)). The bot list keeps the whole screen. The button opens the room full screen, with a close button and the summary line above the room; closing it returns to the list. The scene is as wide as the screen and no taller than it is wide, because the web's layout is made for wide scenes: at 402 × 760 pt it left half the screen as bare wall. The room runs only while it is open. It shows at most ten bots, the waiting and the busy first, with "+N more in the list" (`home-bots.ts:8`). Tapping a bot closes the room and opens its conversation; tapping a bot that needs you, or its bubble, opens the card, the same target as its row (`Home.tsx`). Faces in the room are 34 to 84 pt by depth, the web's range. A band above the list, 40% of the screen as the web's `40dvh` (D-088, D-112), was built first and removed: it took 40% of the screen from the list.

**On the Mac** it is its own window, Window → Room (⌥⌘0), never the sidebar's header (D-NAT-064). The window opens at 960 × 600 pt, resizes down to 640 × 400 pt, keeps its frame, and shows every bot. We chose a window for four reasons:

1. The sidebar is the roster and is always present at 272 pt. A room above it would push the roster down on every screen, and at 272 pt wide the room is narrower than an iPhone screen.
2. On the Mac the conversation column is primary ([03](03-design-concept.md) hierarchy). A room animating beside the conversation all day would pull the eye from it.
3. The concept puts the Mac room "at the edge of the screen" ([03](03-design-concept.md)). A window can sit on a second display or in a corner as an ambient status board, which is what the room is.
4. A closed window costs nothing. A sidebar header would animate ten faces whenever the main window is open.

Rejected: the sidebar header (the reasons above); the conversation column when no bot is selected, as at the web's `/` (the main window almost always has a bot selected, so the room would be hard to find).

### What it should feel like

The room is the frame and the bots are the life. The eye lands on the one bot that differs: the one turned toward the person with a speech bubble, or the one at a desk. Furniture, the window's sky by the workspace's clock and the lamps recede; they never report activity ([03 main](../../blueprint/03-design-concept.md)). A bot that starts working gets up, pauses before setting off, walks with eased hops and sits at a desk with a laptop. A bot that needs the person stops where it is, turns to face out and hops for 4 s, then settles into a quieter bob (`behaviour.ts:49`). Under Reduce Motion, Low Power Mode, a serious thermal state or a stream that is not live, every bot rests at its zone and nothing walks.

### Cost budget

| Measure | Budget | Where measured |
|---|---|---|
| Faces and room together on the open iPhone room (ten room bots) | at most 10% of the main thread, the same budget S7 set for the web | the oldest iPhone in the household that runs iOS 26, Instruments Time Profiler over 60 s |
| Energy | Xcode's energy gauge "Low" on average over 60 s on Home | same device |
| Mac Room window with 32 bots | at most 10% of the main thread | the household's oldest Apple-silicon Mac |
| Room hidden (iPhone room closed, Room window closed or occluded, app inactive) | zero frames | the clock's pending count is 0, asserted in a test |

The room shares the face clock's time base, as on the web (`World.tsx`: "one requestAnimationFrame loop for faces and world"). A live room asks for a frame at up to 60 fps while a bot moves, every 33 ms while a bot waits on the person, and else at its next wake (`RoomModel.nextDue`). It has no 20 fps tier: Low Power Mode and a serious thermal state rest the room. If the budget fails on the oldest iPhone, a new decision chooses what to cut. S512 records the numbers.

## Where each part lands

| Rung | What this document adds |
|---|---|
| F1 | The Welcome screen's product face at 96 pt @3x, light and dark, and the app icon's face layer, rendered from the real engine as PNGs by new entries in `web/scripts/generate-pwa-icons.mjs`, which already renders the PWA icons that way (Playwright, reduced motion for the still pose). The live engine replaces the Welcome still in N3 |
| N1 | `face-frame.ts` split (D-NAT-062); `faces:export`, `faces:fixtures`; `BotroomFaces` maths, seed and data; `BotFaceCanvas` drawing still faces at 32 and 44 pt in the rest pose; S502 |
| N2 | 20 and 28 pt faces in the transcript and header, still |
| N3 | `FaceClock`, motion, blinks, gaze, poses per state, the done overlay, one-offs, device conditions (D-NAT-061), Reduce Motion; S504 |
| N5 | Notification rest-pose stills in the app group (D-NAT-036, D-NAT-067) |
| N7 | The menu bar template face |
| N8 | 96 pt faces in the profile and the face editor's live preview |
| N10 | Live Activity pose stills; S511 |
| N11 | `BotroomRoom`, `room:fixtures`, the iPhone room behind its button and the Mac Room window; S512 |
| N12 | The listening and speaking poses of voice mode ([10](10-voice.md), D-NAT-069) |
