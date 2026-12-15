# Appearance follows a saved device choice

Open Settings, then Appearance, then Color scheme. Choose Follow system, Light or Dark.
The choice belongs to this device and survives relaunch and account changes. It does not change the web account's settings.
Follow system is the default. Reduce Motion keeps its separate setting.

The main window, Mac Settings window and Mac menu panel read the same preference.
The Mac Settings window applies it even when signed out.
On iPhone, the window sets its native interface style. Its sheets inherit that style.

## The open Settings sheet must reset with the window

With the system in Light, choose Dark, then Follow system without closing Settings.
The open sheet must become light. Change the system to Dark, and the sheet must follow it.
Choose Light, reopen a conversation, then relaunch. Light must remain selected.

The first implementation left the open sheet dark after Follow system.
Debugger inspection found a light window and an explicit dark override on SwiftUI's sheet controller.
Removing only the sheet's preference did not correct that behavior.
The iPhone now sets the containing window's native style and uses `unspecified` for Follow system.
It changes only that view's window and resolves the latest preference after the SwiftUI update.

The installed simulator passes the open-sheet reset and system-change checks.
The package checks pass 143 Mac and 147 iOS tests. Both app builds pass.
The detached package test has no app window scene, so it does not establish this presentation behavior.
The [portable record](../../evidence/verification/native-appearance-20261114/verification.json) retains sources, screenshots, debugger state and proof limits.

Build `202611142155` is available to Household on both TestFlight platforms.
The [delivery record](../delivery/native-appearance-20261114.md) retains signing and Apple readback.

## Installed Mac and physical iPhone checks remain open

The Mac Settings and menu-panel journeys still need a working UI driver or Computer Use.
Physical iPhone and this slice's TestFlight acceptance remain open.
This control does not complete N2. Nerd view, Mac conversation text size and other conversation gaps remain.
