# Your own computer session says that the bot is paused

Status: open.

## Problem

A person can take over a bot's running work, or start the bot's computer for their own session. The server sends `controlledBy: 'you'` for both (`server/computers/cloud-views.ts`). `web/src/chat/BotComputerBar.tsx` treats both as a takeover. In your own session the bar says "You have control of {bot}'s browser" and "{bot} is paused until you hand control back", but there is no **Hand back** button, because no bot work is waiting.

`ConversationComputerBar.swift` in the Apple apps reads the same field. Its behaviour in this case is not checked.

Found by reading the code on 26 December 2026 at `0b0af8c4f`.

## Next step

Tell the two apart in the bar, and say "Your session" with **Open screen** when no bot work is held.
