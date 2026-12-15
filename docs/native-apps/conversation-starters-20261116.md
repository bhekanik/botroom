# Empty conversations offer three draft starters

Native blueprint 05 requires the web's responsibility, open-work and fallback choices.
The source audit pins main `5dd85c8745bf4029482a6fa900df7e4dd2251dba`.
At that source, the three empty-conversation paths show only a face and heading.

The completion check is the same on iPhone and Mac.
Open an existing empty conversation and see exactly three choices.
Choose one, type more words, switch bots and return.
The draft must contain the full prompt and added words. No message or desk mutation can occur.

The choices follow `web/src/chat/starters.ts`: responsibility first, then active work by priority, then the three generic fallbacks.
Labels stop at 44 characters. The full draft stays intact.
The existing session-only workspace read supplies instructions and selected work with `transcript=none`.
Browsing a bot without a desk does not create one or borrow work from another conversation.
An unavailable read keeps the three generic choices. A late response cannot outlive its account or replace another conversation's choices.

The design follows D-NAT-140 and the delegated N2 comp rule in D-NAT-074.
Three quiet, rounded controls sit under the face and heading.
Each control has at least a 44 pt target and wraps at larger text sizes.
The invitation scrolls when the keyboard or large text reduces its space.
Selection focuses the composer with its cursor at the end. It never presses Send.
The renderer and accepted transcript placement remain unchanged.

Implementation and synthetic native runtime checks pass. PR659 merged. Build `202611160524` is available in Household TestFlight on both platforms.
Installed acceptance remains open.
See the [delivery record](../delivery/native-conversation-starters-20261116.md) for exact sources and proof limits.
The full native blueprint remains incomplete.
