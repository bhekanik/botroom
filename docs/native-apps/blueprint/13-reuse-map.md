# 13: Reuse map

Policy: **"Do not rewrite what the web app already solved; port it."** The apps reuse the web's maths, state machines and words, not its code: TypeScript does not run in a Swift app. Each ported Swift file opens with `// Ported from botroom <path> @ <sha>` so a later diff shows what changed upstream. Where the TypeScript is the spec, parity fixtures prove the port (D-NAT-012).

Source commit, as reviewed on 2026-11-13:

- botroom: `bhekanik/botroom` @ `58213062` (origin/main moved to `3f4ff9cb` during the session; diff these paths before porting).
- the companion app: `companion-app` @ `d50aae65`, for the calling references below.

## In-repo TypeScript to port

| Native piece | Port from | Lines | Adapt |
|---|---|---|---|
| `BotroomFaces.FaceSpec`, seed | `web/src/faces/face-spec.ts` | 75 | As data and logic; FNV-1a must match bit for bit |
| `BotroomFaces.Activity`, priority | `web/src/faces/activity.ts` | 23 | As logic |
| `BotroomFaces.ActivityPose` | `web/src/faces/activity-pose.ts` | 27 | As logic |
| `BotroomFaces.Eyes` | `web/src/faces/engine/eyes.ts` | 259 | As logic; 48-point rings, `FACE_BOX` |
| `BotroomFaces.Sphere` | `web/src/faces/engine/sphere.ts` | 78 | As logic |
| `BotroomFaces.BodyPath` | `web/src/faces/engine/body-path.ts` | 45 | As logic |
| `BotroomFaces.Bodies` | `web/src/faces/engine/bodies.ts` (generated) | 199 | As data: exported to JSON by `npm run faces:export`, never re-typed |
| `BotroomFaces.Motion` | `web/src/faces/engine/motion.ts` | 307 | As logic; springs, tiers |
| none | `web/src/faces/engine/effects.ts` | 192 | Not ported (D-NAT-063) |
| `BotroomFaces.FaceFrame` | `web/src/faces/engine/face-frame.ts` (new: split from `BotFaceEngine.tsx` in N1, D-NAT-062) | new | As logic, with injected randomness and clock; whole-frame parity fixtures |
| `BotroomFaces.FaceClock` | `web/src/faces/engine/clock.ts` | 191 | Rewrite on the display link; keep its semantics |
| `BotFace` (view) | `web/src/faces/engine/BotFaceEngine.tsx` | 716 | Rewrite for `Canvas`; keep the draw order and the per-state rules |
| `BotroomRoom` (N11) | `web/src/world/sim.ts`, `world-state.ts`, `steering.ts`, `pastime.ts`, `behaviour.ts`, `pose.ts`, `daylight.ts`, `lights.ts`, `scene.ts`, `home-bots.ts`, `bubble-layout.ts` | 454, 297, 364, 138, 55, 119, 128, 58, 36, 26, 118 | As logic with seeded parity (S512); the scenes are redrawn natively |
| `BotroomCore.EventRouter` | `web/src/live/live-events.ts` | 137 | The mapping table, not the TanStack calls |
| `BotroomCore.LiveConnection` backoff and probe | `web/src/live/live.tsx` | 162 | The backoff steps and the 401-versus-unreachable probe |
| `BotroomCore.TranscriptWindow` | `web/src/transcript/transcript-window.ts` | 205 | Window maths and the 250 ms throttle |
| Connection words in `Localizable.xcstrings` | `web/src/live/live-status.ts` | 37 | The exact sentences |
| `BotroomCore.VoiceSession` (N12) | `web/src/voice/voice-session.ts`, `silence.ts` | 232, 47 | As logic; the thresholds of D-458 and D-459 |
| Send and recover flow | `scripts/examples/headless-chat.ts` (read at `9d27f333`; deleted in rung 2c) | 87 | The sequence of v1 calls, as the integration test's script |
| Push payload rules | `push.ts` | 212 | Server side: the APNs sender sits beside it and shares its gates ([11](11-server-changes.md)) |
| Contract types | `contracts/*.ts` (via OpenAPI) | 143 | Generated, never hand-ported (D-NAT-005) |

The OpenMausBot licence (`web/src/faces/engine/LICENSE-OpenMausBot`, Apache-2.0) and its NOTICE go into the app's Acknowledgements, because the Swift engine is a derivative of the same work (D-122).

## Reference evidence in the repo (read, don't copy)

- `evidence/ui-redesign-v2/grokbot-ios/SCREENS.md`: 117 Grok Bot iPhone screens from Mobbin, 2026-11-04.
- `evidence/ui-redesign-v2/grokbot-desktop/SCREENS.md`: 74 Grok Bot Mac captures and 12 animation frames, 2026-11-04.
- [docs/research/grokbot-native-study.md](../../research/grokbot-native-study.md): today's Mac study and what the apps take and leave.
- [docs/research/native-apple-clients-2026.md](../../research/native-apple-clients-2026.md): the state of the art, with sources.

## From the companion app (calls): read them, don't copy

BK's the companion app rings an iPhone with a VoIP push and CallKit, and its calling code is Swift 6 on iOS 26 ([calls-and-direct-share](../../research/calls-and-direct-share.md)). Botroom's contract, sign-in and voice pipeline differ, and memory `modernise-dont-port` says BK's other projects are references, not code to copy. So N12b writes its own code from these files, and treats their tests as the specification of the rules (D-NAT-091, D-NAT-097).

Source: `companion-app` @ `d50aae65` (origin/main, 2026-10-16), read with `git show`.

| Path | Lines | Use |
|---|---|---|
| `apps/ios/CompanionKit/Sources/CompanionKit/Calling/IncomingCallRules.swift` | 102 | The pure push decisions (ring, duplicate, expired, busy, already handled) and the ring duration. Write Botroom's version with the same cases |
| `apps/ios/CompanionKit/Tests/CompanionKitTests/IncomingCallTests.swift` | 317 | The cases those rules must pass. Re-derive them as Swift Testing cases in `BotroomCore` |
| `apps/ios/CompanionKit/Sources/CompanionKit/Calling/VoipCallPush.swift` | 64 | The v5 UUID from `callId`. Botroom's payload adds the bot's name (D-NAT-095) |
| `apps/ios/CompanionKit/Sources/CompanionCalling/IncomingCallPushHandler.swift` | 232 | The PushKit delegate and the report-first flow |
| `apps/ios/CompanionKit/Sources/CompanionCalling/CallKitActions.swift` | 89 | The `didActivate` and `didDeactivate` pattern. Botroom starts its own `AVAudioEngine`, not LiveKit's |
| `apps/ios/CompanionKit/Sources/CompanionCalling/CallAudioRouting.swift` | 62 | The AirPods fix (the companion app D-125) |
| `apps/ios/CompanionKit/Sources/CompanionCalling/CallController.swift` | 475 | `CXProviderConfiguration` and turning off automatic audio configuration |
| `convex/calls/ring.ts`, `convex/calls/ringPolicy.ts` | 152, 34 | The ring checks, first device wins, and the timing table, rewritten for the SQLite coordinator. Botroom drops the retries (D-NAT-094) |
| `apps/ios/project.yml` | — | The XcodeGen spec pattern and the `xyz.planetaryescape` ids (D-NAT-075, D-NAT-077) |

Not needed: the companion app's `convex/push/apns.ts` (Botroom sends through `@parse/node-apn`, D-NAT-021), and its LiveKit room and agent worker (D-NAT-034, D-NAT-091).

## Libraries the apps use

| Library | Licence | Used for | Decision |
|---|---|---|---|
| `apple/swift-openapi-generator`, `swift-openapi-runtime`, `swift-openapi-urlsession` | Apache-2.0 | Contract types and client; the runtime's SSE decoder | D-NAT-005, D-NAT-006 |
| `gonzalezreal/textual` | MIT | Default message renderer | D-NAT-017 |
| `Lakr233/MarkdownView` | MIT | Configurable alternative renderer | D-NAT-017 |
| `Lakr233/ListViewKit` | MIT | Candidate transcript list if S501 rules out SwiftUI | D-NAT-016 |
| `sindresorhus/KeyboardShortcuts` | MIT | The quick panel's global shortcut | D-NAT-023 |
| `orchetect/MenuBarExtraAccess` | MIT | Showing and hiding the menu bar panel | D-NAT-023 |
| `@parse/node-apn` (server) | MIT | APNs from the coordinator | D-NAT-021 |

## References outside BK's repos (read them, don't copy)

- **Ice Cubes** (`Dimillian/IceCubesApp`, AGPL-3.0): the reference SwiftUI architecture, with local packages, an `@Observable` router and MainActor by default. Read for structure only.
- **FlowDown** (`Lakr233/FlowDown`, AGPL-3.0): the best streaming chat UI code found. Read only.
- **Open Relay** (GPL): a SwiftUI client for a self-hosted server. Read only.
- **Enchanted** (`gluonfield/enchanted`): a native multiplatform target and an `NSPanel` quick panel. Read only.

## Not reused

- **The web's React components and CSS.** The apps use the platform's controls. Only the tokens carry over ([03](03-design-concept.md#visual-language)).
- **The planned `shared/` TypeScript core (D-107).** It is not needed for Swift. Rung 2d's generated TypeScript types serve the web, and the OpenAPI snapshot serves Swift.
- **Expo pins and spikes S54/S55** in [25](../../blueprint/25-ios-app.md). Replaced by D-NAT-001.
- **Grok Bot's code.** It is Electron and closed source. We take its structure and feel only (D-NAT-003).
