# Browse steps on a host computer drop the page's form controls

Status: open.

## Problem

A bot that reads a page on a worker-hosted computer gets an empty `controls` list. After `open`, `click`, `fill` and `back` it gets no text, no controls and no count of filled fields. The `cloud_action` description in `server/computers/tools.ts` promises all of these, and it tells the bot to use them instead of an extra read.

The worker sends each control as an object: `{ tag, role, text, name }` (`BrowseControl` in `workers/protocol/computer-browse.ts`). `outcomeOf` in `server/computers/host-actions.ts` keeps only controls that are strings, so it removes every one. It copies `text`, `links` and `controls` for `read` only, and it never copies `filled` or `failed`.

`detectMfaPrompt` in `server/computers/tools.ts` reads the same `controls`, so it cannot use them to recognise a page that asks for a code.

## Evidence

On 26 December 2026 at `0b0af8c4f`, `act` from `server/computers/host-actions.ts` was called with a stand-in host. The host answered with one control, `{ tag: 'input', text: 'Postcode', name: 'postcode' }`, and the text `hello`.

- `read` returned `"controls": []`.
- `open` returned only `ok`, `op`, `url` and `title`.

Not checked with a bot on a real page. The tests in `test/computers/browse-action.test.ts` cover the worker's parser, not this step.

## Next step

Pass the structured controls through `outcomeOf` with the limits that the worker already uses. Do the same for the compact text, `filled` and `failed` on the other steps. Add a test that goes through `act`.
