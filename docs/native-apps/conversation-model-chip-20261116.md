# Show a conversation’s model only when it differs

The completion check covers iPhone and Mac. Open a conversation with a model override.
Read its model chip, open and dismiss the explanation, then type and switch bots.
The draft must survive. A default conversation must show no chip. No model or message mutation can occur.

Native blueprint 05 requires the read-only chip. The existing workspace response already contains the override and model names.
The native state response omits them at `079081f5`. This slice uses the session-only workspace read and adds no server field.
The same response can supply the existing starters, so one conversation read serves both views.
Account, selected-chat and invalidation guards must reject late results.

The chip sits at the leading edge inside the approved composer. It leaves the text field its full width.
The quiet capsule uses the model’s name and an information symbol. It offers an explanation, with no picker.
Tapping it says “This conversation uses {model}. Change it in the web app.”
The control keeps a 44 pt target. The full name remains accessible when its visible label truncates.

Codex accepts the [bounded prototype](../../evidence/design-gate/native-model-chip-20261116/prototype.json) on BK’s behalf under D-NAT-074.
It preserves D-NAT-140. This is comp approval before production code, not installed or accessibility acceptance.
Mac light/dark composition and iPhone standard/AX3 explanation checks pass.
The corrected popover carries the preview’s text size and remains readable above the keyboard.
Outside-tap dismissal preserves the typed words. The default prototype has no chip.

Production source `d6b7dc89` passes both app builds and both package suites.
The iPhone app passes explanation, typing, separate drafts and default/no-chip checks in both themes.
A long AX3 explanation scrolls to its final instruction above the keyboard.
The [verification receipt](../../evidence/design-gate/native-model-chip-20261116/verification.json) keeps exact counts, source hashes and captures.

The Mac input gate executes and passes after the Return and selection corrections at `de254b81`.
Its fixture audit records no attempted sends. Source `482f20d3` waits for the exact complete draft after synthesized typing.
The original apparent Mac pass attempted sends and remains failed acceptance evidence.
Combined source `89c86c39` passes both app builds and both package suites.
The combined Mac input journey also passes, with 32 GETs and zero POSTs.
Native publication and installed acceptance remain open.
Unresolved questions: none for the product. The full native blueprint remains incomplete.
