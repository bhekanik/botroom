# Botroom native apps: technical blueprint

> Native Swift/SwiftUI apps for iPhone and Mac that keep Botroom's colleagues within reach: the roster and each bot's one conversation, the attention list answered from the lock screen, a face in the Mac menu bar and a quick panel one keystroke away. They are built on the same `/api/v1` contract as the web app, and grown rung by rung through TestFlight.

The apps were planned in one session on 2026-11-13, before any Swift existed. Botroom itself is a deployed web app with a [main blueprint](../../blueprint/README.md). This blueprint is a feature-scale extension of it: the main blueprint stays the authority for the product, the server and the contract, and this one owns the native clients. A coding agent that never saw the session will build from it, so it carries everything: what we're building, how, what we rejected, and why.

The main log records this blueprint as D-718. It replaces D-107 (Expo), the "no native desktop app" non-goal, D-464's room-in-the-first-build, and [25](../../blueprint/25-ios-app.md)'s i1–i5 ladder. Doc 25's server-side rules still hold: the push payload, the device and Live Activity operations, the connection profile, and "what the app never does". This blueprint cites them.

## Chapters by domain

| # | Document | What it covers |
|---|---|---|
| 00 | [Overview](00-overview.md) | What the apps are, the daily loop, principles, scope, non-goals |
| 01 | [Architecture](01-architecture.md) | The `apple/` layout, `BotroomKit` modules, stores, the event stream, the contract pipeline |
| 02 | [Data model](02-data-model.md) | What the apps keep on the device, and the server tables they add |
| 03 | [Design concept](03-design-concept.md) | "The room, within reach": the map, journeys, key moments, visual language, screens, design gate |
| 04 | [Sign-in and reach](04-sign-in-and-reach.md) | Connection profiles, password and passkey sign-in, Tailscale, connection states |
| 05 | [The conversation](05-the-conversation.md) | The roster, the transcript, sending, the live reply, the composer |
| 06 | [Faces and the room](06-faces-and-the-room.md) | The Swift port of the face engine and the room, parity fixtures, the renderer |
| 07 | [What waits and notifications](07-needs-you-and-notifications.md) | Decision cards, APNs, lock-screen answers, badges, Mac notifications, and when a bot rings instead of pushing |
| 08 | [The Mac app](08-the-mac-app.md) | The window, menus and keys, the menu bar face, the quick panel |
| 09 | [The iPhone app](09-the-iphone-app.md) | Home, navigation and sheets, haptics, Share with bot suggestions, calls through CallKit, Live Activities, Siri |
| 10 | [Voice](10-voice.md) | Dictation, read-aloud and voice mode on the server pipeline, and voice mode inside a call |
| 11 | [Server changes](11-server-changes.md) | What the coordinator and the contract add for the apps, by rung, calls and the minimum build included |
| 12 | [Testing and release](12-testing-and-release.md) | Test layers, fixtures, the TestFlight release, what "done" means |
| 13 | [Reuse map](13-reuse-map.md) | What to port from the web, and the companion app's calling code to read, with line counts and SHAs |
| 14 | [Roadmap](14-roadmap.md) | Phase 0, the foundation turn F1, and the rungs N1 to N13 with N12b and N12c for calls |
| 15 | [Decision log](15-decision-log.md) | Every decision, D-NAT-001 to D-NAT-219 (058 and 059 unused; 111 is the app icon's, on its branch), with the options rejected |
| 16 | [Open questions](16-open-questions.md) | Spikes S500–S524 (`S516` and `S517` unused), the results of S515 and S518, and questions Q539–Q545 |

Research behind these decisions:

- [../../research/native-apple-clients-2026.md](../../research/native-apple-clients-2026.md): how leading AI apps and open-source clients build native iOS and Mac apps in 2026, with sources.
- [../../research/grokbot-native-study.md](../../research/grokbot-native-study.md): Grok Bot on the iPhone and the Mac, and what the apps take and leave.
- [../../research/grokbot-vs-botroom-same-task.md](../../research/grokbot-vs-botroom-same-task.md): the same task in Grok Bot and Botroom.
- [../../research/grokbot-release-history.md](../../research/grokbot-release-history.md): Grok Bot's three months of releases, the faults that came back, and the lessons D-NAT-078 and D-NAT-080 to D-NAT-090 take from them.
- [../../research/calls-and-direct-share.md](../../research/calls-and-direct-share.md): how the companion app rings an iPhone, how a bot can call BK, and how the share sheet suggests a bot (D-NAT-091 to D-NAT-108).

## Summary

- **Platforms:** iOS 26 and macOS 26 or later. No iPad layout yet (D-NAT-002, D-NAT-009).
- **When:** after main rung 2d is live, on `/api/v1` and `/api/auth/*` only (D-NAT-004). The foundation turn F1 comes before N1: it installs the app, signs in, proves the release chain and carries the minimum-build gate (D-NAT-072, D-NAT-078, [14](14-roadmap.md)).
- **Sign-in:** a session in the Keychain from email and password, and a passkey through the system web sheet in N9. Every auth POST sends `Origin`, as S518 showed the live server requires (D-NAT-076). Not personal tokens (D-NAT-011). Reach is through the Tailscale app (D-NAT-025).
- **Faces:** ported from the TypeScript engine with parity fixtures, drawn with `Canvas` on one clock (D-NAT-012). The room comes at N11 (D-NAT-013).
- **Look:** Botroom's matte palette and Geist inside the system's glass chrome. The only custom glass is the iPhone's floating header and composer (D-NAT-014, D-NAT-015).
- **Native reach:** APNs from the coordinator (D-NAT-021); Run once and Don't run from the lock screen and Mac notifications (D-NAT-022); the menu bar face, the ⌃⌥Space quick panel and bot windows on the Mac (D-NAT-023); Share with bots as share-sheet suggestions, and the Dynamic Island, on the iPhone (D-NAT-024, D-NAT-104). From N12b a bot can ring the iPhone through CallKit, only when the person chose it, and connect voice immediately on answer or after unlock when App Lock is on (D-NAT-091 to D-NAT-103).
- **Learned from Grok Bot's releases:** a bot never goes quiet, the attention list clears on expiry, slow states wait 2 s, the reading position survives switches, keys act only on the top layer, Stop ends handed-off work, and an active Mac takes the notification (D-NAT-080 to D-NAT-089).
- **Dropped:** Expo and the shared TypeScript core (D-107), a widget (Q124), threads, an embedded tailnet node, Developer ID for now, direct realtime voice providers (D-NAT-034), and LiveKit and phone-line calls (D-NAT-091). Reactions shipped later under D-NAT-138 and D-NAT-143; workspace and per-bot quiet hours shipped later under D-NAT-217 (amending D-NAT-102).

## Decisions and acceptance

Record the reason and prior decision when a native decision changes. If it changes the product, server or contract, update the main decision log too. [Native decisions](15-decision-log.md). [Main decisions](../../blueprint/31-decision-log.md).

Run the rung's spikes and design review. Verify its demo on TestFlight on BK's iPhone and Mac. [Spikes](16-open-questions.md). [Design review](03-design-concept.md). [TestFlight acceptance](12-testing-and-release.md).
