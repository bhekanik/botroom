# Decide who may see a shared bot's last screen

Status: open. Needs a decision.

## Problem

`GET /api/v1/bots/{botId}/computer/still` returns the last picture of a bot's computer. In `server/application/computers.ts`, `readBotComputerStill` checks that the person can see the bot (`seeBot`). It does not check that they own it (`ownsBot`). The live screen and the list of recent actions check both. So a person who can see a shared bot may get a picture of a page that the owner is signed in to.

Found by reading the code on 26 December 2026 at `0b0af8c4f`. Not tried with a second account. `test/application/computers-http.test.ts` covers an account that cannot see the bot, and an access token. It does not cover an account that can see the bot and does not own it.

## Next step

Decide whether the last picture is for the owner only, like the live screen. If it is, add `ownsBot` and a test with an account the bot is shared with. If it is not, record the reason in the decision log.
