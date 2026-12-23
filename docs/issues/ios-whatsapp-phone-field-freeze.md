# iOS WhatsApp number fields freeze on the first character

Status: mitigated in code, pending physical iOS 26 verification.

## Report

On TestFlight 1.0.1 (202612212144), iPhone, iOS 26: in Settings > Tools > WhatsApp > Link WhatsApp, typing the first character ("+") in "Your WhatsApp number" hides the keyboard and the app freezes for 1–2 seconds. The same happens on the first character of "Bot WhatsApp number" (8-character code mode).

## Root causes addressed

1. Removed `.textContentType(.telephoneNumber)` from WhatsApp phone fields in `ServiceTextField` (`autofillPhone: false`) so iOS 26 does not trigger a synchronous Contacts/QuickType AutoFill lookup on the empty-to-non-empty transition (which also suggested the user's personal number inside the dedicated bot number field).
2. Isolated `WhatsAppSetupFormSection` into a dedicated child view owning its own `@State` drafts (`ownerPhone`, `botPhone`, `pairingMode`) so typing does not re-evaluate the parent `WhatsAppSettingsView` `Form`.
3. Removed `ViewThatFits` (`ServiceActions`) around the setup submit button and gated text-field `.disabled` strictly on active pairing submission or missing storage instead of background `page.canChange` SSE refreshes.
4. Added `.scrollDismissesKeyboard(.interactively)` and a Done keyboard toolbar button on iOS for clean phone-pad dismissal.

## Next step

Verify typing `+` in both fields on a physical iOS 26 iPhone on the next TestFlight build. If any stall remains, capture an Instruments Hangs trace using the `_logChanges()` probes in `botroom-freeze-repro`.
