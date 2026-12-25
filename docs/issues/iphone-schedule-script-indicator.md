# iPhone app does not show when a schedule has a script attached

Status: open.

## Problem

Under D-1266 (PR 152), a time-based schedule can attach a saved `code_mode` script (`spec.script`) that runs before the bot turn. The iPhone app schedule UI does not display that a schedule has an attached script or name the script.

## Next step

Surface the attached `script.name` indicator in the native iOS schedule list and detail views in `apple/Packages/BotroomKit`, matching the web app.
