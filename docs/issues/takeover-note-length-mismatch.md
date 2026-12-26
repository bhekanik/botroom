# A long takeover note in non-Latin text is refused without a clear reason

Status: open.

## Problem

`BotComputerTakeover` in `contracts/schemas/computers.ts` accepts a note of 500 characters. `takeover` in `server/computers/cloud-steps.ts` cuts the note to 500 characters. `text(note, 'note', 500)` in `server/computers/lease-control.ts` then refuses more than 500 bytes. A note of 167 Chinese characters is 501 bytes, so it passes the first two checks and fails the third. `controlError` does not name `invalid_note`, so the caller gets the raw error.

Found by reading the code on 26 December 2026 at `0b0af8c4f`. No web or Apple screen sends a note today, so only a direct API call can reach this.

## Next step

Cut the note by UTF-8 bytes without splitting a character, and answer `invalid_note` with a 400.
