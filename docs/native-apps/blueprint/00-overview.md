# 00: Overview

## What the native apps are

Botroom's native apps are two clients of the Botroom server, built from one Swift codebase (D-NAT-001, D-NAT-002):

- **Botroom for iPhone.** The roster of bots and each bot's one conversation, the attention list, and answers from the lock screen. A Live Activity follows a working bot. Share "Send to a bot" reaches the composer.
- **Botroom for Mac.** The same roster and conversation in a three-column window, a face in the menu bar, and a quick panel one keystroke away.

The server stays the system of record. The apps hold a cache of the last snapshot for the first frame, drafts, and the sign-in. Everything else is read through `/api/v1` ([23](../../blueprint/23-application-contract.md)). They are clients, never computers. Nothing runs on a phone or a Mac on a bot's behalf (D-041, D-NAT-031).

The web app stays. The apps reach full feature parity with it, infrastructure setup included (D-NAT-158).
Everyday model choices, voice, notifications and general preferences need native controls under D-NAT-145.
The web remains the reference for the settings' meaning and account rules.

## Who they are for

People run their own Botroom server or use a server they trust. The iPhone app, its Watch companion and the Mac app are free clients. Public releases keep the Household TestFlight group (D-NAT-220, amending D-NAT-026).

## The daily loop

1. A bot works while BK is elsewhere. The menu bar face or the Live Activity shows it, and nothing interrupts.
2. When a bot needs him, one push arrives with the bot's face, its name and the message itself (D-109, D-1221).
3. He answers from the notification with **Run once** or **Don't run** behind Face ID. Or he opens the card in the app (D-NAT-022).
4. When a task he gave finishes while he is away, one push shows the start of the reply (D-693, D-1221).
5. He reads it, replies, or hands off the next task: from the phone's composer, from the Mac's quick panel, or from Share.

## What it should feel like

Like keeping colleagues within reach. The faces are the only colourful, moving things. The system's own glass frames the window, and Botroom's quiet room fills it. Only a bot that needs him may interrupt, and then only once. BK's measure is Grok Bot: "my inspiration is grokbot … they shoudl feel similar" (D-NAT-003). The full concept is in [03](03-design-concept.md).

## Principles

1. **The server is the truth.** The apps read through the public contract, recover by reading an operation, and never invent a retry (D-NAT-004, D-NAT-029). A native client that knows something the web does not is a bug.
2. **Port, don't re-imagine.** The faces, the room and the voice state machine are ports with parity fixtures, so the same bot looks and behaves the same on every device (D-NAT-012).
3. **Native where it buys something.** The lock screen, the Dynamic Island, the menu bar, haptics, Share and a global key are why the apps exist (D-106). Everyday settings also stay native so configuration does not break the task (D-NAT-145).
4. **The platform frames, Botroom fills.** System navigation, sheets, menus and glass are used as they are (D-NAT-014). Botroom's palette, type and faces live inside them.
5. **Skateboard to rocket.** After one foundation turn, every rung ships to TestFlight and does something new from start to finish (D-NAT-027, D-NAT-072). BK: "at each stage it's a usable and functional app."
6. **Only the threshold interrupts.** Push, badge and haptic are for the attention list and for a finished task while away, never for anything else (D-462, D-693).
7. **Fail closed, visibly.** A card the app can't render links to the web. An answer that fails says so in a notification. An unknown event is ignored, never guessed at (D-NAT-019, D-NAT-022).

## Scope

Across the thirteen rungs, and the calls of N12b and N12c, the apps cover:

- **Bots.** The roster, faces, status, the bot profile, the face editor, New bot, rename, and a notification switch per bot ([05](05-the-conversation.md), [06](06-faces-and-the-room.md)).
- **A bot's conversation.** The transcript window, sending, the live reply, Stop, steering, Markdown, images, files, pages, search and dictation ([05](05-the-conversation.md)).
- **The attention list.** Every card kind, APNs push, lock-screen answers, the badge and the Live Activity ([07](07-needs-you-and-notifications.md)). From N12b, a bot can ring the iPhone when the person asked it to (D-NAT-091).
- **Mac surfaces.** The menu bar face, the quick panel, bot windows, the keyboard map and Services ([08](08-the-mac-app.md)).
- **iPhone surfaces.** Haptics, Share with bots as share-sheet suggestions, the Dynamic Island, calls, and later Siri and Shortcuts ([09](09-the-iphone-app.md)).
- **Release.** TestFlight builds with a minimum-build gate from F1, and fix builds inside a rung with notes that say what changed (D-NAT-078, D-NAT-090).
- **Voice.** Dictation, read-aloud and voice mode ([10](10-voice.md)).
- **The room.** At N11 ([06](06-faces-and-the-room.md)).
- **Platforms.** iOS 26 and macOS 26 or later (D-NAT-009).

## What exists and what the apps need from the server

The apps start after rung 2d, which puts every capability on `/api/v1` (D-NAT-004). A few things are the native rungs' own server work ([11](11-server-changes.md)).

| Need | On the server? | The apps' approach | Doc |
|---|---|---|---|
| State, transcript, send, recover, stop, events | Rung 2c/2d | Generated Swift client and `LiveConnection` | [01](01-architecture.md) |
| Bot activity on the event stream | Gap: v1 events drop `activity` today | Server ask for rung 2d; until then, read the bot on `bot.activity` | [11](11-server-changes.md) |
| Sign-in with password | Yes (`/api/auth/sign-in/email`) | Native form, session in the Keychain | [04](04-sign-in-and-reach.md) |
| Passkey sign-in on a phone | No (`/api/auth/app-exchange` unbuilt) | Native rung N9 adds it | [04](04-sign-in-and-reach.md), [11](11-server-changes.md) |
| APNs push and device registration | No (web push only) | Native rung N5 adds it | [07](07-needs-you-and-notifications.md), [11](11-server-changes.md) |
| Live Activity tokens and pushes | No | Native rung N10 adds them | [11](11-server-changes.md) |
| VoIP pushes and call records | No | Native rungs N12b and N12c add them | [11](11-server-changes.md) |
| Contract snapshot for Swift generation | No (OpenAPI served only to a signed-in caller) | `npm run contract:export` in N1 | [11](11-server-changes.md) |

## Non-goals

- **An iPad layout.** Deferred, not rejected (D-NAT-002).
- **Apple Watch and visionOS.** After the rocket.
- **A Home Screen widget.** The Live Activity is the only widget (Q124).
- **Running anything on the device for a bot** (D-041, D-NAT-031). The Mac app is not Botroom Helper.
- **Reactions, threads, replies to a message, Mark as unread.** One conversation per bot (D-131, D-NAT-003).
- **Offline sending.** Send waits for a connection (D-NAT-030).
- **Hosting servers for customers.** People supply the server address.
- **Quiet hours inside Botroom, for pushes or calls.** The system's Focus and Sleep decide (D-480, D-517, D-NAT-102).
- **A phone-line call or a voice agent of its own.** A bot's call is Botroom's voice mode inside CallKit (D-NAT-091).
- **Android.** No rung.

## Glossary

| Term | Meaning |
|---|---|
| F1, N1–N13 | The native foundation turn and rungs in [14](14-roadmap.md). Main rungs keep their numbers; main rung 19 is N1–N4 and 19b is N5 (D-NAT-027, D-NAT-072) |
| Connection profile | One Botroom address with its kind and the account signed in there (B5 in the ledger, [04](04-sign-in-and-reach.md)) |
| `LiveConnection` | The one event-stream actor per account (D-NAT-006) |
| Menu bar face | The single monochrome face in the Mac menu bar that shows who most needs the person ([08](08-the-mac-app.md)) |
| Quick panel | The floating Mac panel on ⌃⌥Space to message a bot without switching apps (D-NAT-023) |
| Parity fixtures | Numbers recorded from the TypeScript engine that the Swift port must reproduce (D-NAT-012) |
| BotroomKit | The local Swift package that holds everything that is not an app shell (D-NAT-008) |
