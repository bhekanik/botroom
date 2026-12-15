# Answering a card in the iPhone and Mac apps: comps for your approval

Rung N4. Nothing here ships. The comps are real SwiftUI views fed fixture data, built and captured on MacBook (Xcode 27.2, iPhone 17 Pro simulator, macOS 26). Approve them, change them or reject them before the build starts (D-811, D-1010).

Source: `apple/DesignPrototypes/NeedsYouCards`, removed with D-1137 and D-NAT-179; git history keeps it. It was a separate project that links only `BotroomDesign` and `BotroomFaces`, as the conversation prototype does. The release app does not contain it. Palette, Geist type and faces are the app's own.

## What changes in the app

Today a Needs-you row opens the web. In N4 a row opens the conversation at its card, and the card is answered there. The words and the three outcomes are the web's: **Run once** and **Don't run** on a command, **Send**, **Edit** and **Don't send** on a message to a person (D-450, D-780, D-674).

## 1. The Needs-you list

Each row shows the bot, the need, the conversation and the age. The chevron now means "opens here", not "opens the web". The footer line "Open an item to continue in Botroom on the web." goes. A conversation with several asks is one row ("1 more after this").

| iPhone, light | iPhone, dark |
|---|---|
| ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-needs-list-light.png) | ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-needs-list-dark.png) |

Mac: the list fills the conversation column when the Needs-you row is selected.

![](../../evidence/design-gate/native-needs-you-comps-20261125/mac-needs-list-light.png)
![](../../evidence/design-gate/native-needs-you-comps-20261125/mac-needs-list-dark.png)

Empty: the sleeping face and the two lines from the web.

| iPhone, dark | Mac, light |
|---|---|
| ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-needs-empty-dark.png) | ![](../../evidence/design-gate/native-needs-you-comps-20261125/mac-needs-empty-light.png) |

## 2. A send card shows the message (D-724, D-732)

The card is for an email sent through a connected account. To, From, Subject and the text sit on the card body. A connected-app send has no attachments (D-779). The buttons are **Don't send**, **Edit** and **Send** (D-780). Send is the primary. Don't send keeps the destructive outline (D-780). No grant, rule or "always" covers a send (D-779, D-830), so the card has no Grant line. On the iPhone, Send is full width on top, with Edit and Don't send side by side under it (48 pt). On the Mac the three sit right-aligned, Send last.

| iPhone, light | iPhone, dark |
|---|---|
| ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-send-pending-light.png) | ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-send-pending-dark.png) |

![](../../evidence/design-gate/native-needs-you-comps-20261125/mac-send-pending-dark.png)
![](../../evidence/design-gate/native-needs-you-comps-20261125/mac-send-pending-light.png)

## 3. A shell command card that can be granted

The command is `curl -q` GET to one exact host, one of the two closed grammars that can earn a grant (19, D-332). It is always visible in mono, with its folder. "1 more after this" is the one quiet line for the asks behind it (D-189). Because this crossing is grantable, the card carries "Grant for longer on the web", which opens the web's grant sheet for this card (D-NAT-083). The apps never build a grant (D-NAT-057).

| iPhone, dark | Mac, dark |
|---|---|
| ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-shell-pending-dark.png) | ![](../../evidence/design-gate/native-needs-you-comps-20261125/mac-shell-pending-dark.png) |

## 4. The key moments

**Arriving.** The 2 pt brass line lights the top edge for 240 ms while the card rises 4 pt. A still image can show only the line. ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-send-arriving-light.png)

**Deciding.** The pressed button (Send) keeps its label at 60% and the other buttons are dimmed and disabled. No spinner. Nothing settles until the server answers. ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-send-busy-dark.png)

**Can't decide (offline).** A slim "Reconnecting…" line sits under the header and the card says why the buttons are off. Both hold at 40% until the reconnect snapshot lands (D-615). ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-send-held-dark.png)

**Settled.** A one-time allow (Send, or Run once on a command) leaves nothing: the bot carries on (D-674). A denial and an expiry leave one plain line. A grant leaves its line only on a grantable crossing, here the `curl` read after the person granted `api.example.com` for 30 days on the web. A send never leaves a grant line.

| Send (nothing left) | Read granted for 30 days (DevBot) | Don't send | Expired |
|---|---|---|---|
| ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-allowed-once-dark.png) | ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-grant-settled-light.png) | ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-denied-dark.png) | ![](../../evidence/design-gate/native-needs-you-comps-20261125/iphone-expired-light.png) |

Mac settled and held:

![](../../evidence/design-gate/native-needs-you-comps-20261125/mac-grant-settled-dark.png)
![](../../evidence/design-gate/native-needs-you-comps-20261125/mac-send-held-light.png)

Every state is captured on both platforms in both themes. The folder `../../evidence/design-gate/native-needs-you-comps-20261125` holds all 44 PNGs, named `<platform>-<state>-<theme>.png`.

## Wiring for the build (not in the comps)

- **Decision path.** In-app answers reuse `ApprovalAnswerer.answer` (`apple/Packages/BotroomKit/Sources/BotroomCore/Notifications/ApprovalAnswerer.swift`), which N5's lock-screen action already calls: it reads `approval.read`, stores the `operationId` in the answer ledger, posts `approval.decide` with the card's fingerprint and `updated` as `expectedRevision`, then re-reads once if the receipt is not the settled status (D-NAT-150).
- **A gap.** Its outcome is only `settled`, `signedOut` or `failed`. The card needs more: "This approval changed since you opened it" (409), "Couldn't tell whether your answer went through" and the expired state. The build extends the outcome and keeps one decision path.
- **Face ID.** The lock-screen actions carry `authenticationRequired` (07). The comps show no Face ID because the phone is already unlocked inside the app. Question 3 asks whether that stays.
- **A conflict in the native blueprint.** `docs/native-apps/blueprint/07-needs-you-and-notifications.md` names **Run once** and **Don't run** for every policy card and draws a send card with them. D-780 gives a send card **Send**, **Edit** and **Don't send**. The comps follow D-780. The N4 build updates 07 and the lock-screen notification category, which today offers Run once and Don't run for one waiting approval (D-NAT-054).
- **Not in the comps.** The system lock-screen notification (the system draws it), motion and haptics, Reduce Motion, AX3 text, the failed-safety-check card, the question card, setting and schedule cards, hand-off cards, and the Mac 1, 2, 3 keys.

## Decisions I need from you

1. **Edit on a send card.** D-780 gives the web card an Edit button that turns the message into an editable draft, and a ⋯ menu with "Ask {bot} to change it…". The comps draw the Edit button. Build editing natively in N4, or make Edit and the menu open the card on the web until a later rung?
2. **Undo on the grant line.** The line "You gave DevBot access to read api.example.com for 30 days · Undo" follows 19. The apps never build a grant (D-NAT-057) and no native revoke call exists yet. Show Undo and build the revoke call in N4, or show the line without Undo until a later rung?
3. **Face ID in the app.** Should Send on a send card ask for Face ID inside the app, or only on the lock screen as N5 does?
4. **Tall messages on the iPhone.** The shown message plus three buttons just fits a short email. A long email pushes the buttons off screen. D-732 says a long message scrolls in the card's own area and is never cut. Proposal: the body scrolls inside the card above a fixed 220 pt. Approve, or keep the card growing with the page?
5. **Row words.** The row reads "need · conversation" ("Needs your approval · Invoice fix"), as the web does. A send row names its crossing ("Send to sam@example.com"). Is that the row you want?

## What I did not check

The comps run on simulators only. I did not check them on your iPhone or with Dynamic Type above the default. The brass line and the 160 ms rise are not visible in the stills.
