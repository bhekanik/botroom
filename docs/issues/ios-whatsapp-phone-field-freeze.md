# iOS WhatsApp number fields freeze on the first character

Status: open, not reproduced.

## Report

On TestFlight 1.0.1 (202612212144), iPhone, iOS 26: in Settings > Tools > WhatsApp > Link WhatsApp, typing the first character ("+") in "Your WhatsApp number" hides the keyboard and the app freezes for 1–2 seconds. The same happens on the first character of "Bot WhatsApp number" (8-character code mode).

## What was tried

- iPhone 17 Pro simulator, iOS 26.5, Debug build, UI test fixture server with a disconnected `GET /api/v1/whatsapp`. Typing "+" with agent-device kept the keyboard up and the field focused, with and without the phone keypad.
- agent-device types through XCTest, not key taps, and the simulator may skip AutoFill and QuickType work that a real iPhone does.

## Next step

Record a Hangs trace in Instruments on a physical iOS 26 iPhone while typing the first character. `_logChanges()` probes for `WhatsAppSettingsView`, `SettingsView`, `ToolsSettingsView`, `ServiceActions` and `ServiceTextField` are ready in the Hume handover folder `botroom-freeze-repro`.
