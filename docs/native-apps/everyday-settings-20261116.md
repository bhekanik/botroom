# Everyday settings stay in the native app

BK reported that the native apps offer almost no configuration. D-NAT-145 expands their everyday settings scope.
The prior blueprint sent models and most workspace configuration to the web. That restriction does not meet the current requirement.

## Voice is the first usable slice

Open Settings from Home on iPhone or with Command-comma on Mac. Voice opens within that navigation.
Choose a read-aloud provider already set up for this account. Read its price or local-processing explanation beside the choice.
Change reading speed. If you select Deepgram, choose one of its listed voices.
Choose an Apple voice from the searchable list of voices installed on this device. That choice also applies to device fallback playback.
Return to the conversation with the draft and quote intact.

The system owns forms, pickers, search, navigation and selection marks. Botroom adds no custom input outlines.
The reference principle is familiar, quiet configuration that returns to the task, as in the named ChatGPT and iPhone Messages references.
This slice uses the existing reference studies.

Provider and speed changes use the existing account voice settings. The Apple voice stays on this device, as the browser voice does on the web.
The provider identifier `browser` uses Apple speech in the native app and appears as “This device”.
The server's `voices` list belongs to Deepgram. Do not show it as a voice catalog for other providers.

## Recovery keeps the saved state explicit

Read the generated Voice response before enabling server settings. Save only the field that the person changes.
Disable further changes while a request runs. A failed or malformed save response triggers a read of the current settings.
If that read fails, keep the prior values visible and disable writes until Check again succeeds.
Do not resend an uncertain change. Late replies from an ended sign-in cannot update state or sign out another account.
Existing account settings events invalidate the view. A read follows any event that arrives during a save.

No provider test, microphone use or model request runs when this screen opens or a setting changes.
Provider setup, keys, prices, caps, sharing and policy remain unchanged. The first slice does not add automatic read-aloud.

## Acceptance uses both real app entry points

The completion check is a saved setting that survives leaving and reopening Settings, with the conversation draft and sign-in intact.

- Exercise iPhone Home → Settings → Voice and the Mac Settings scene.
- Change speed in a disposable fixture and reopen the screen. Check the value through the existing service.
- Choose an Apple voice, return and reopen. Restore the prior device preference after the check.
- Check light and dark themes, accessibility text size, keyboard navigation and the return path.
- Exercise an uncertain accepted save, failed readback, a concurrent settings event and a late signed-out reply.
- Publish the merged source through TestFlight. Check the installed Mac journey and keep physical iPhone acceptance explicit.

Source checks and captures do not establish installed acceptance. Publication remains open.

## Everyday configuration still needs further slices

| Settings | Target | Current slice |
|---|---|---|
| Appearance, Reduce Motion, Nerd view | Native controls | Existing controls retained |
| Read-aloud preferences | Native controls with existing account settings | Implementation under verification |
| Model choices | Native selection using existing availability, revisions and account rules | On TestFlight in build `202611302359` ([D-NAT-159](blueprint/15-decision-log.md)); provider set-up stays on the web |
| General workspace preferences | Native timezone control with existing audit and Undo | Timezone on TestFlight in build `202611302212`, without the audit line and Undo. The automatic naming switch of build `202611302359` is removed (D-NAT-177) |
| Daily plans, wakes and quiet hours | Native **Daily plan & wakes** section in a bot’s Details (with `Upcoming wakes`, `Active watches` and **Plan now**), **Daily plans** in Activity & logs, and Quiet hours in Settings, with the web’s Undo and revision checks | On TestFlight in build `202612151707` ([D-NAT-217](blueprint/15-decision-log.md), [D-NAT-219](blueprint/15-decision-log.md)) |
| Notifications | Native authorization, muted bots and test notification | N5 native registration and delivery proof remain open |

These slices must use the existing server contracts. More web links do not complete the native configuration requirement.
