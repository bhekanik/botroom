---
title: Call a bot and let it ring your iPhone
description: Check two-way audio and set up scheduled or urgent iPhone calls.
---

# Call a bot and let it ring your iPhone

Open a direct chat. On iPhone or Mac, choose **Call** beside the bot’s name. On the web, choose **Start voice mode**. Allow microphone access. The dictation button only puts words in your draft.

## Check both directions

On a realtime call, wait for the bot to introduce itself. Then say something it could only know from your microphone.

```text
Please repeat these words back to me. Green umbrella.
```

Listen for both the greeting and “green umbrella”. A greeting alone only checks playback. If you hear it but get no answer, check mute, microphone access and the selected input. If you hear neither, check where the phone is sending audio, including any connected headset. Classic voice mode waits for you to speak first.

Ask for a daily brief to check your calendar, urgent mail and tasks together. If a job takes more than eight seconds, the bot can keep talking while it checks the outcome. A pending job may still be waiting for a computer or permission. Check the call summary for anything unresolved when you hung up.

You can ask for an Excel file during the call. The bot can create it in your private Library after you hang up, even when your computer is offline. Saving a file and sending it by WhatsApp are separate steps. If delivery fails, look for the file in the Library.

## Read along, peek at chat, and hang up

On iPhone and Mac, `LiveCallScreen` takes over the conversation view with the bot's face, a single status line, and the `Speaker`, `Mute`, `Transcript`, and `End` controls. While the bot thinks or runs a tool, the face switches to its working animation.

`LiveCallScreen` streams both your words and the bot's reply below the face as you talk. Select **Transcript** to hide or reopen the live transcript without ending the call. Speaking over the bot finalises its interrupted line and opens a fresh turn in place. Select **Chat** to peek at the conversation thread while the call stays active, and tap the top banner to return.

Calls stay separate from your chat thread. While you speak, nothing is posted into the conversation chat, and the bot treats the call primarily as a conversation and to-do gathering session rather than starting background actions mid-call.

- **Silent background lookups:** If the bot needs to check a live fact during the call (such as an email, calendar, task list, or memory), it runs a silent read-only lookup off-chat while the call moves on to the next item, and reports back as soon as the result arrives. The bot will not end the call while a promised lookup is still running or unreported unless you explicitly tell it to hang up and leave the answer in chat. If you speak over an answer, the bot gives it again. If the call ends before you hear an answer, the answer goes into the call summary. The summary waits up to 30 seconds after you hang up for work that is still running, then reports what finished and what did not. If you start a call yourself, the bot opens from the notes of its last scheduled briefing in the past 24 hours.
- **Actions wait until after hangup (unless you ask now):** Decisions, dismissals, deferrals, and follow-up tasks are gathered during the call without launching mid-call writes, unless you explicitly say to do an action right now on the call, for example “send it now” or “go ahead and book it”. A question, or a phrase such as “not now” or “wait”, never starts an action.
- **Post-call summary and follow-up:** When the call finishes, the server keeps the call transcript separately for 30 days on `calls.transcriptJson`, and the bot reads the transcript to post one clean call summary in chat and carry out the gathered actions. If an immediate action takes more than eight seconds, the conversation can continue while it runs. The summary distinguishes confirmed results from attempts that still need verification. Moving to the next topic leaves earlier requests assigned to the bot unless you say otherwise. On the web, the call summary shows a **View transcript** button right above the summary, and past voice calls also expose their verbatim transcripts under **Activity > Calls**. On iPhone and Mac, select **View transcript** on the card that appears when a call ends, or beside a call under **Recent calls** in the bot’s logs.
- **Long or dropped calls:** The server saves the transcript after each turn, so a dropped call keeps what was said. For a very long call, the transcript keeps the start and the end and marks the missing middle. The bot then asks you about anything unclear instead of acting on it. A call that loses its connection ends after 90 seconds, so it does not block the next one.

On the web, active live calls display an elapsed timer, a non-blocking background lookup pill while the bot checks tools off-chat, and a collapsible live read-along transcript showing both your words and the bot's replies.

During a call, the bot only lists items that are waiting on you. Botroom leaves out the bot's own checks, scheduled follow-ups and items that wait only on a company or another bot.

To finish a call, select **End**, say goodbye, or ask the bot to hang up. On speech-to-speech engines, the bot finishes its closing line and ends the call through `end_call`; on **Streaming Cascade** and **Fish Audio Live**, explicit hangup requests also end the call cleanly after the closing reply finishes playing.

On iPhone, two-way calls use Bluetooth HFP only (`CallCoordinator.swift`), so AirPods carry both playback and your microphone instead of falling back to the handset mic.

## Talk or start a call from Apple Watch

Open **Botroom** on Apple Watch and tap **Talk**. Recording starts straight away. Speak, then tap **Send**. Your iPhone sends the clip to your Botroom server, which turns it into text and gives it to the bot. The reply appears on the Watch and is read aloud. A Talk clip can be up to 2 minutes long. Tap **Cancel** to throw it away.

- To type instead, tap **Type**. This opens the watchOS keyboard and Scribble.
- To record a longer note, tap **Note**. A note can be up to 4 hours long. If your iPhone is out of reach, the note waits on the Watch and is sent when the iPhone reconnects.
- The **Botroom** complication on the watch face starts a Talk recording.
- In a bot thread on the Watch, select **Call** to start a live call on your iPhone.

## Let a bot ring your iPhone

In **Settings > Notifications**, turn on **Phone calls on iPhone**. Wait for **This iPhone is ready to ring**. If registration is pending, keep the app signed in with notifications allowed. Check Focus and Sleep if the phone stays quiet.

To let a bot interrupt you on its own, unmute it and turn on **Call me for urgent needs** for that bot. Leave this off if you only want calls you request. Routine questions and approvals stay in the app. For an urgent call, the bot must say what it needs from you and why waiting would matter. When you answer on a locked iPhone, voice connects right away unless Botroom App Lock is turned on, in which case the phone asks you to unlock before the bot speaks. You still decide any approval on its card.

For a one-off test, send this in the direct chat.

```text
Call me back in 10 minutes to check the audio.
```

A callback leaves recurring schedules alone. To hear about a particular task, include “call me when you finish” or “call me if you need me” in the request.

## Schedule a briefing

Ask the bot that should call you. For example, send your PA this request.

```text
Call me every Monday through Friday at noon, Europe/London time,
with a general briefing. Include what needs my attention today.
```

Botroom saves the schedule straight away and shows it in the chat. Check the days, time zone and **call me** delivery there. If the bot had to read mail or a web page first, it shows a card for you to approve instead. On the web, open the bot’s **Work > Schedules** to review or pause the schedule.

At noon the PA starts work. Once the reply reaches chat, Botroom tries to ring. When you answer, the bot greets you and asks if you have a few minutes. If you say yes, it goes through the items that need you one at a time, most urgent first (including today's upcoming appointments), and gathers your decisions and follow-ups without posting mid-call chat messages. If it needs to check an email or calendar live, it runs a silent read-only lookup in the background while moving on to the next item. Once you hang up, the full recorded transcript is processed in one wrap-up pass that posts a call summary in chat and carries out every gathered decision and follow-up. If you are busy, it offers to leave the brief in chat or call back. If you say you want to stop or say "that's everything", it says goodbye without raising more items. The full brief stays in chat.

With the **Fish Audio Live** and **Streaming Cascade** engines, the bot still checks in first, but it may cover several items in one turn.

If the reply is there but the phone never rang, check the call settings and registration before creating another schedule. A muted bot, another active call or four rings in the past hour can prevent a ring.

To call a business or another person, use [outbound phone calling](outbound-phone.md). That requires a phone provider and a separate approval for each dial.
