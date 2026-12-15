# The native visual finish follows the approved prototype

BK accepted this direction on 16 November 2026 with “Implement this direction.” D-NAT-140 records the amendment.
The reference is local prototype `b4f671f8` at `apple/DesignPrototypes/ConversationFinish`.
It uses the existing palette, fonts and faces. Its captures are synthetic, not installed acceptance.

## The conversation reads as one surface

Bot replies sit directly on the background. Person messages use neutral rounded bubbles on both platforms.
One compact action row separates reading from Copy, Listen, Reply, React and More.
A page or HTML output uses one filled destination tile. Its title wraps at large text sizes.
The composer is a pill. A quote sits inside it, and Cancel keeps the typed words.
Mac content starts at 16 pt. Per-window text zoom remains available.

The reference principle comes from the inspected ChatGPT/Mobbin conversation: open replies, separate compact actions and a floating composer.
Grok Bot supplies the face-led roster and calm column hierarchy. Native navigation, selection and keyboard behavior follow the platform.
The iPhone header contains Account and an inline Botroom title. Mac keeps its system sidebar and toolbar.

## Existing behavior remains the constraint

Keep the UIKit iPhone transcript, SwiftUI Mac transcript and pinned Textual first-measurement repair.
Do not change row identity, request ordering, anchor restoration, prepend deferral or receipt visibility rules for this design.
Keep saved drafts, quote metadata, send recovery, Stop and reactions on their existing paths.
The group composer shares the surface while retaining its To control and recipient rules.

## Installed acceptance finishes this change

Compare the real views with the accepted prototype on iPhone at 402×874 and Mac at 1440×900.
Inspect both themes, AX3, Reduce Transparency, empty, loading, offline and recovery states.
Exercise Reply/Cancel, Copy, reaction choices, keyboard growth, send and Stop through the existing authorized test paths.
Run the row-height, reading-position and reaction-placement regressions before native publication.
Publish both builds, then inspect the installed apps. Physical-device, VoiceOver, haptic and performance proof remain separate requirements.
