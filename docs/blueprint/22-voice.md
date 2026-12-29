# 22: Voice

Use dictation to put words in the composer, read-aloud to hear a reply, or [voice mode](../live-calls.md) for a conversation. The diagram below shows the classic speech path.

## Realtime calls

With a chat ID, the web client and streaming-capable Apple clients use the [server relay](../http-api.md) unless you choose `call-classic`. The default `call-auto` tries OpenAI Live, Gemini Live, Grok Voice, Fish Audio Realtime1-Mini, Fish Audio Live and then the streaming cascade. The resolver skips providers without a required key. The cascade combines separate speech and conversation services. Classic mode uses the turn loop below.

The relay asks live providers to say hello and introduce the bot, without tools or private details. The cascade speaks its own greeting. Fish Audio Live (`fish-live`) and the cascade have no voice model of their own, so the driver speaks the greeting itself (D-1243). Fish Audio Realtime1-Mini (`fish-realtime`) is a speech-to-speech model and speaks its own greeting. A greeting does not submit a user request. To test the relay locally without placing a call, run this test.

```sh
node --test test/voice/realtime-voice.test.ts
```

The Gemini fixture checks that the driver sends the greeting once and uses `realtimeInput.audio` for samples captured both before and after setup. It cannot check a live provider or the phone speaker. The Fish fixture checks the same for its MessagePack duplex: the session it asks for, the 20 ms audio clock, the reply text it streams for a committed turn, its audio back, and the cancel it sends on a barge-in.

Fish Audio Realtime1-Mini (`fish-realtime`, `server/voice/realtime/openai-realtime.ts`) connects to `wss://api.fish.audio/v1/realtime?model=realtime-1-mini` ($1.20/hour billed per second) using the OpenAI Realtime GA event protocol with `botroom_act` and `end_call` tool calls and Reese or any 32-hex Fish Voice Library ID (`D-1244`). All speech-to-speech drivers (`fish-realtime`, `openai-live`, `grok-voice`, and `gemini-live`) register `end_call` so the bot can hang up after finishing its goodbye, queue returning tool outputs while the bot is still speaking so fast tools do not cut off a sentence, accumulate incoming user transcription deltas into full growing captions, and attach the caller's verbatim transcript (`createCallerTranscriptTracker` in `server/voice/realtime/caller-transcript.ts`, `buildVoiceToolPrompt` in `server/voice/realtime/call-context.ts`) to `botroom_act` calls so the backend answers what the caller actually asked when a speech-to-speech bridge drifts (`D-1291`). While `botroom_act` is in flight on `fish-realtime`, `createToolWaitGate` (`server/voice/realtime/tool-wait-gate.ts`) allows at most one waiting utterance per tool wait (reset on caller barge-in), keeps phase on `thinking`, surfaces `response.done` failures via `onError`, and drops repeated provider-injected hold lines so the phone stays quiet until the result returns (`D-1251`). Live `botroom_act` tool calls and their inline `message_bot` teammate runs inject a `<live_voice_call>` prompt section (`isVoiceCallRun` and `withVoiceCallSection` in `server/conversation/prompt/voice-call-context.ts`, placed in `CHANGING_LAST` in `section-order.ts`) for fast, spoken-ready summaries (at most 2 tool rounds, no `result_read` pagination, today/tomorrow calendar window), batched paired-computer CLI checks, and immediate stops on `usage_cap`, and hand off to chat cleanly after 45 s via `waitForVoiceTurn` (`server/voice/realtime/call-turns.ts`, `relay.ts`) well before Fish Realtime's 120 s tool-result limit drops the turn (`D-1262`, `D-1265`). `buildVoiceSystemPrompt` (`server/voice/realtime/call-context.ts`) includes privacy-filtered teammate and workspace waiting summaries, 1,000-character context for the latest two assistant replies, phonetic ASR disambiguation, misunderstanding recovery (never repeating a wrong answer when the caller challenges it), once-per-call pending-item discipline (only when asked or in a briefing, never unasked during wrap-up or goodbye), focused scope for targeted questions, and explicit-item confirmation before calling `botroom_act` to dismiss or close work (`D-1251`, `D-1265`, `D-1291`). Apple live-call audio (`apple/Packages/BotroomKit/Sources/BotroomCore/VoiceMode/PCMStreamResampler.swift`, `VoiceModeDevice.swift`, `VoiceModeEngine.swift`, `RealtimeCallClient.swift`, `VoiceModeStore.swift`) uses stateful continuous resampling with odd-byte carry across WebSocket frames, a 120 ms jitter pre-roll with 40 ms coalesced chunks and `audio.done` tail flushing, bypassed `AVAudioUnitTimePitch` at 1.0x on live calls, and full player-format reconnection when route changes alter the output sample rate (`D-1291`). Fish Realtime (`server/voice/realtime/openai-session.ts`) normalises unset or `auto` account languages to `en` for both input transcription and `fish.language` while preserving explicit language tags (`D-1265`). Scheduled calls keep up to 4,000 boundary-trimmed characters in `CALL_REASON_MAX` (`server/notifications/call-store.ts`), open with a natural check-in, go through the brief one item at a time, persist deferrals and "stop reminding me" dismissals via `botroom_act`, and stop cleanly on wrap-up phrases without raising pending items while saying goodbye (`briefingCheckIn` and `callSystemPrompt` in `server/voice/realtime/protocol.ts`, `D-1255`, `D-1262`). Pending items list only what waits on the person, and confirmations of sorted items are saved during the call (`D-1253`). Spoken turns buffer in memory on `server/voice/realtime/relay.ts` instead of writing `botroom.voice_turn` rows into `pi.sqlite` mid-run (which breaks no-prefill models during active `botroom_act` tool calls). On hang-up, the relay stores the transcript on `calls.transcriptJson` (`server/notifications/call-store.ts`) for 30 days so Dream passes can read ended calls without cluttering chat bubbles.

Fish Audio Live (`fish-live`, `server/voice/realtime/fish-duplex.ts`) is the other half of a duplex call: Fish hears the caller, decides the turn, and speaks while the driver sends the bot's own words as `reply.text` frames and runs every committed turn through the bot (`D-1243`). Its audio clock runs whether or not the microphone is speaking, because Fish closes a session after 30 s without caller audio. Silence is sent at a fixed 20 ms cadence. Eager turns are off, so a turn that the caller resumes never starts a Botroom run or a tool. The vendor caps one Duplex session at 30 minutes and bills $1.00 an hour, per second.

Streaming Cascade (`server/voice/realtime/streaming-tts.ts`) supports a self-hosted Caramel-2 backend (`caramel-pcm`) alongside ElevenLabs, Deepgram, and Cartesia. When an account selects the `caramel` provider (`server/voice/speech-registry.ts`, `server/voice/speech-adapters.ts`), the cascade streams chunked 24 kHz signed 16-bit mono PCM from `POST /v1/audio/speech` with `response_format: "pcm"`, using the saved `voice` (`caramel-2-female` or `caramel-2-male`) and `tone` (`normal`, `thinking`, `happy`, `excited`, `serious`, or `shout`). The `realtime-voice.test.ts` suite pins the chunked PCM framing and abort handling.

```
      you, across the room                     the bot

  "Butler, did the council tax go through?"
                    │
        ┌───────────▼───────────┐
        │  dictation (STT)      │   your voice leaves only if you chose a
        │  Groq · Parakeet · …  │   provider outside the room
        └───────────┬───────────┘
                    │ text, in the draft, for review
        ┌───────────▼───────────┐
        │  the conversation     │
        └───────────┬───────────┘
                    │ "On it."                     ┌──────────────────┐
        ┌───────────▼───────────┐                  │ read-aloud (TTS) │
        │  the reply, streaming │─────────────────▶│ Kokoro · browser │
        └───────────────────────┘   sentence by    │ Gemini · …       │
                                    sentence       └──────────────────┘
```

Dictation and read-aloud are separate operations with separate defaults, because they fail for different reasons and cost money in different units (seconds in, characters out). Every provider that was compared is kept and configurable, because a choice nobody picked is not a choice that was rejected (D-253). What the words do after they arrive is [06](06-the-conversation.md).

## Talking across the room is the whole feel

The reference is a colleague two metres away, not a phone menu. Four things make that land, and every rule below exists to protect one of them.

1. **The room answers at conversational pace.** A person's own turn-ends are ~0.7 s, and a colleague starts answering immediately. So the bot starts a spoken acknowledgement in under a second and starts the real answer on its first complete sentence, not after the whole reply is written.
2. **Silence is visible, never ambiguous.** The microphone is on only while a strip says it is, with a level meter and a timer. Nothing records behind a closed UI. This is the one promise voice breaks most often, in other products, and it is not negotiable.
3. **Speech goes somewhere, and the strip says where.** A recording is the only moment content leaves the room before a person has seen it written down. So the listening strip names the destination in one muted word (`Groq`, `MacBook Mac`) from the first use, not after three uses. That word is the threshold in miniature, applied to sound (D-253).
4. **The bot never fills silence with noise.** One acknowledgement, once. Never a "still working" chime, never a re-read, never a spoken error mid-sentence. If it stops, it stops; the strip says why in the same words the text UI would use.

What the eye lands on when voice mode is running: the strip, because it is the only thing moving in an otherwise still conversation. What recedes: the composer (it sits still, unusable without need), the transcript (it scrolls quietly behind), the buttons (Stop is present, never primary-looking). The recording indicator is a round red pulse and the composer's Stop is a square, so "recording" and "stop the bot" can never be confused.

The micro-interactions that make it feel like a room:

| Moment | What happens |
|---|---|
| Press the mic | It fills with the bot's attention colour while the permission prompt is open; the strip says "Waiting for the microphone", never "Listening" |
| You speak | One small red dot pulses; five level bars widen; a `0:07 / 2:00` timer runs in tabular figures |
| You stop | The strip says "Listening · sends when you pause"; the bars hold, then sink |
| The turn ends | The recording ends without a click; the strip says "Transcribing"; your words appear in the draft as ordinary text |
| It sends | The strip says the bot is working; within a beat the voice says one short thing |
| The reply starts | The text streams and the first sentence is spoken while the rest is still arriving; a soft caret in the bot's colour runs with the words |
| You interrupt | Stop cuts the voice within 150 ms; the microphone stays open only to hear a barge-in and never transcribes while it speaks (D-459) |
| It fails | One sentence in the strip, one link to the place that fixes it, and the mode stays off until you start it again |

Copy for the sentences that matter. They are the same words everywhere: strip, notice, tooltip.

- First use without a provider: "Dictation needs a speech provider. Add your Groq key, or point Botroom at your own server." with **Set up voice**.
- Recording: "Listening". With the destination: "Listening · Groq". With speech detected: "Listening · sends when you pause".
- Nothing heard: "I didn't catch anything. Try again." (dictation) / the mode simply listens again (voice mode).
- Limit reached: "Your monthly speech limit is reached ($5.00). Dictation and paid voices stop until next month or a higher limit in Settings › Usage & costs. The browser voice and your own servers still work."
- No speech for 30 s: "Stopped after 30 seconds of silence."
- Provider down: "Groq isn't answering, so I didn't catch that. Try again." / "MacBook Mac is asleep, so the browser voice read that."

## The three surfaces

| | Dictation | Read-aloud | Voice mode |
|---|---|---|---|
| Entry | the mic in the composer, and a hold | the speaker in a bot message's hover bar (or mobile action sheet), the compact player bar above the composer, or automatic reading | the round slot beside the mic, while the message box is empty (D-924) |
| Input | your voice → draft text | a reply → speech | both, in a loop |
| What you review | the text, before sending | nothing; it plays | the transcript as it lands |
| Sends for you | never (D-252) | — | yes, once the turn ends |
| Limit | 120 s per recording | 2,000 characters per call | 120 s per utterance, 30 s of silence ends it |
| Default | Groq `whisper-large-v3-turbo` on your key | the browser's own voice, free | read-aloud's default |
| Feels like | talking into a colleague's ear | being read to by the colleague | a conversation |

Voice mode works in a group room too (`web/src/groups/GroupView.tsx`, changelog `2026-11-22-one-place-for-each-thing.md`). What a person says goes through the room's own composer, so the To chip and `@bot` decide who answers, and no separate addressing rule exists (Q91, D-255; D-180 covers the room).

## Dictation is push-to-talk and tap-to-talk, and it never sends

Two gestures, one recording, no new state:

- **Hold** the mic and speak; release and it transcribes. This is push-to-talk, for a quick sentence and for phone use.
- **Tap** the mic; speak; tap again. This is hands-free dictation, for a paragraph.
- The gesture decides only when the recording starts: a release under 300 ms with nothing heard starts hands-free dictation instead of ending an empty recording. Both write the same audio, so nothing else in the system knows the difference.

The draft is the destination, always. The transcript is appended at the caret position that existed when the recording started, in the conversation the recording started in, even if the person moved to another conversation meanwhile (D-252). After Esc, Cancel or leaving, a late answer is dropped rather than appended. Nothing is ever sent for you.

States: `idle` → `starting` (microphone permission pending; the microphone is released the moment it is granted if cancelled) → `recording` → `transcribing` → `idle`. `recording` ends at the length cap, at a second tap or at the release, and then sends what was said. Esc cancels from `recording` and from `starting`.

Limits, all enforced on the server as well as in the UI:

- 120 s per recording. The recorder stops at the cap and transcribes; it does not discard.
- 1,000 bytes minimum ("That recording was too short to hear anything."), 8 MiB maximum ("That recording is too long. Keep it under two minutes.").
- The recording type is whichever the browser records best: `audio/webm;codecs=opus`, `audio/webm`, `audio/mp4` (Safari), `audio/ogg;codecs=opus`. MP3 and WAV are accepted too. A hard-coded type is why the prior art broke on Safari.
- One recording at a time per account; a second gets "Another recording is still being transcribed."
- A 60 s provider timeout. 10,000 characters of transcript are kept, and the rest is dropped.
- Whisper invents a sentence for silence ("Thank you."). When every segment reports `no_speech_prob > 0.9` the server returns an empty transcript and the composer says it did not catch anything.

The send position is off while dictating, because a send mid-transcription would race the text. Dictation and voice mode never hold the microphone at once: starting one disables the other, with "Finish dictating first" on the tooltip rather than a disabled button that cannot explain itself.

## Voice mode is a loop with seven phases, and it can hear you in three of them

```
idle ──▶ listening ──▶ transcribing ──▶ sending ──▶ thinking ◀──▶ speaking
              ▲                │ no words, run still going ──▶ thinking      │
              │                                                              │
              ├── you speak while it works ◀── thinking                     │
              ├── you talk over it ◀───────────────────────────── speaking ─┘
              └── the run has ended ◀── thinking
listening or speaking ──▶ paused ◀── hidden tab or typing ──▶ resume
any phase ──▶ idle   (stopped, error, 30 s of silence, left the conversation)
```

| Phase | Microphone | Strip |
|---|---|---|
| `listening` (opening) | closed | "Waiting for the microphone" |
| `listening` (live, nothing heard) | **live** | "Listening" + meter + destination |
| `listening` (live, speech heard) | **live** | "Listening · sends when you pause" + **Send now** |
| `transcribing` | closed | "Transcribing" |
| `sending` | closed | "Sending" |
| `thinking` | **live**, closed while you type | "{Bot} is working · I'm listening" + meter; "{Bot} is working · I'll read it out as it answers" while the microphone is closed |
| `speaking` | **live** for a barge-in, only with the speech detector; a barge-in starts a fresh recording, so the bot's own voice is never transcribed (D-459) | "Reading {Bot}'s reply · talk to interrupt" + meter + **Skip**; "· the microphone is off" without barge-in |
| `paused` | closed | "Paused while this tab is hidden. The microphone is off" / "Paused while you type. The microphone is off. It listens again when the message box is empty" |

The loop, with the guards that make it safe:

1. **Listen.** A speech detector on the device (Silero VAD v5 through `@ricky0123/vad-web`, D-926) reads the microphone in 32 ms frames. Speech is a probability of 0.6 or more for at least 200 ms; quiet is below 0.35. No audio leaves the device for this. The detector loads when voice mode starts. Where the browser supports workers, a worker from the same origin runs the detector so the controls can respond while it starts (D-1290). Each time the microphone opens, the strip says "Waiting for the microphone" until the detector has read its first frame, and only then "Listening". It waits up to 4 s; after that this opening uses the loudness meter, and the next one does not wait until the detector reads a frame. Its time is the audio it read, 32 ms a frame, so a page that runs late does not shorten what was said (D-1144). If it cannot load, the loudness meter is the fallback: speech is a level of 0.12 or more for 250 ms, quiet is below 0.07, and barge-in is off.
2. **End the turn.** See the next section. A tap on **Send now** always ends it early; an utterance is capped at 120 s; 30 s with no speech at all ends the mode.
3. **Send.** The words are transcribed through the dictation route and sent through the composer, so attachments, a first conversation, the request id and the double-send guard apply. An empty transcript just listens again.
4. **Talk while it works.** The microphone stays open while the bot works. What you say is sent at once and steers the run, as a typed message does (D-135). An utterance with no words, such as a cough, goes back to `thinking` and is not a new turn (D-926).
5. **Answer.** The bot's reply is spoken as it streams, in its own voice (D-458). The request's acknowledgement is said first when the bot has written nothing yet. Each finished sentence is said as soon as the bot writes it, and the rest when the run ends, so a long run is not silent until its end (D-925). Skip stops this reply and stays quiet until the next turn. Text that arrives while the person types waits until the box is empty again. While it speaks, the microphone listens only for a barge-in (D-459). 400 ms of speech, counted so that short gaps between words do not reset it, stops the voice, drops what it had not said yet and starts a fresh recording, so the bot's own voice is never transcribed. If that barge-in held no words, it was a cough or the bot hearing itself: the cut sentence is said again and the reading carries on. After two such false barge-ins, barge-in turns off for the session and the strip says the microphone is off while it speaks (D-926).
6. **Listen again**, once the reply's last sentence has finished, or at once when the person interrupts.

Stopping and pausing:

- **Esc, Stop, the toolbar button or leaving the conversation** end it at once from any phase, closing the microphone and the voice. A late provider answer is dropped, never spoken.
- A **hidden tab** (a phone locking, switching apps) closes the microphone and pauses reading. When the tab is back it carries on from where it was. **Typing in the message box** does the same and resumes when the box is empty. A paused mode says which one it is; it never pretends to listen.
- **Errors end the mode** with the reason and one button to the place that fixes it: Settings › Tools › Voice for a blocked or missing microphone, no provider, or a refused key; Settings › Usage & costs for a reached limit. The mode does not silently retry in a loop.

The whole decision logic lives in a browser-free state machine (`voice-session.ts` in the shipped app): the host supplies the microphone, transcription, send and voice as effects and reports back. That is what lets the rules above be tested one at a time, and the only reason a phase table this size stays correct.

## The end of a turn is decided from the words, not only from the silence

A fixed silence length is wrong in both directions: 1.4 s cuts off a thinking pause, and 2.0 s feels dead after "yes". The target uses three signals, in this order, and none of them adds a round trip: the transcript, when there is one, comes from the dictation call that was going to happen anyway.

1. **Quiet, 0.7 s.** After speech, 0.7 s below 0.07 is a *candidate* end. Nothing is sent yet. This is the average human turn gap.
2. **The shape of the utterance.** Two cheap, local features: whether the loudness fell over the last 300 ms of speech (a finished phrase falls; a held thought stays flat), and whether the final syllable was longer than 1.35× the utterance's median. Both are computed from the level meter the recorder already has.
3. **The end of the words.** When a streaming partial transcript is available, the newest partial's tail is classified complete or incomplete. When there is no partial, the transcription at the candidate point is used once and kept, so a second decision costs nothing.

The decision:

| Candidate at 0.7 s | Result |
|---|---|
| Falls + final syllable + text ends a clause | **send now**, at 0.7 s |
| Text ends mid-clause ("and", "the", a trailing comma, no verb) | keep listening, show "Still listening…", send at 2.4 s of quiet |
| No signal either way | keep listening to 1.4 s, then send (the shipped behaviour) |

This rule replaces D-255's fixed 1.4 s pause (D-458). A false end costs one short utterance and a "sorry, go on" from the person; a missed end costs a whole extra round trip. So the tie always breaks towards waiting. The 120 s cap and **Send now** stay as the hard backstops.

The classifier is a small local model on the same machine as the speech servers (Kokoro's and Parakeet's host), fed the last 2 s of audio and the partial text, so no audio crosses the threshold for it and the processor rule does not apply. Without it, rule 2 and the 1.4 s ceiling give the shipped behaviour, which is why it can be added later without a migration.

(spike S65: the end-of-turn classifier)

## While the model works, the bot says one short thing

`thinking` is the dead air in voice mode, and dead air is what makes a spoken assistant feel like a machine. So the bot speaks one short acknowledgement, once per turn, and only when the answer is actually late.

- **When.** The utterance is sent (`sending` → `thinking`) and no complete sentence of the reply exists after **900 ms**. If the first sentence arrives in time, nothing is said and the reply simply starts. That is the common case with a fast model, and the reason this feels like a colleague rather than a call centre.
- **What, first tier.** The acknowledgement the conversation already prepares for a private request (D-187): its first sentence, cut at 120 characters. It is written from the request before the work starts and marked advisory, so it describes what the bot is about to do rather than inventing progress.
- **What, second tier.** With no prepared acknowledgement, one phrase from a fixed pool of four: "On it." / "Right." / "Looking." / "One moment." Chosen by hashing the run id, never the same phrase twice in a row. Fixed, not generated: a generated line costs a call, can be wrong, and cannot be audited.
- **How long.** One phrase, one time. Never a second acknowledgement, never a "still working", never a progress percentage. If the run takes a minute, the silence after "On it." is the honest answer.
- **Cost.** Nothing extra: the phrase goes through read-aloud's cache (24 MiB, 30 minutes) keyed by text, provider and voice, so a bot's whole pool costs under $0.001 the first time and nothing after that. On the browser voice it is free.
- **Off.** A per-account switch "Say something while it works", on for voice mode only. Read-aloud outside voice mode never speaks it, because the person is already reading.
- **Precedence.** If the acknowledgement is speaking when the first sentence arrives, the reply queues behind it and the acknowledgement is not cut: cutting speech mid-word sounds broken, and the acknowledgement is under 1.2 s.

Nothing is transcribed while the acknowledgement plays, so it cannot be heard as speech (D-459). The acknowledgement is not repeated in the transcript and is not read again by the reply.

## Read-aloud begins on the first complete sentence

Today a reply is spoken after it is finished. That is fine for reading a document and wrong for a conversation: a five-second reply means five seconds of silence before the voice starts. D-255 waited for the run to end; D-458 replaces that, and the target speaks as the reply streams.

- **Sentence boundaries.** `.` `!` `?` `…` or a paragraph break, preceded by at least 12 characters, followed by whitespace or the end of a block, and never inside a fenced code block, a table row, an inline code span or a URL. A boundary inside `**bold**` or a link's text is fine; a trailing partial sentence is held.
- **First audio.** The first complete sentence is fetched the moment it exists. Budget 700 ms to first sound on a warm self-hosted server (Kokoro's first bytes measure 0.34–0.42 s), 1.2 s on a hosted provider. The reply's own text appears at the same time, so the person hears and reads the same words.
- **Queue depth.** At most three sentences are spoken ahead of the audio, and at most one fetch is in flight beyond the one playing. Deeper queues waste money on text that Stop will cancel; shallower queues gap between sentences.
- **Steady state.** The next chunk is fetched while the current one plays, so a long reply is continuous from the first sentence to the last.
- **Cancel.** Stop, Skip, a mode end or a new message cut the audio within 150 ms and abort the fetch. Nothing already spoken is re-spoken. If the reply is regenerated or edited, speech resumes at the first sentence not yet spoken of the final text.
- **Cost.** Chunking adds no characters, so a spoken reply costs what its text costs. Chunk *boundaries* change the cache key, so per-chunk caching only pays when the same sentence repeats. That is why the cache is byte-bounded and the queue shallow, not a reason to cache every fragment for a day.
- **What is never read, and how structured blocks are adapted.** Tool steps, the status line, step groups, attachments, the acknowledgement, and anything in a step group's detail are skipped. For messages that contain fenced code blocks, Markdown tables, or dense technical syntax, `POST /api/v1/voice/prepare` (`server/voice/narration.ts`, `server/voice/narration-markdown.ts`) adapts only those special blocks into natural spoken English via the account's utility model while plain prose passes through unchanged. Every adapted block is checked for raw syntax leaks and falls back to deterministic narration (`narrateCodeDeterministic` / `narrateTableDeterministic`) when no model is available or a block fails validation. Prepared narration is cached in memory (120 entries, 30 minutes). A bare address reads as "link". An HTML card reads its title once, and nothing inside it.

## The speaker button, the player and automatic reading

- Every bot message has a speaker in its hover bar (and **Listen** in the mobile `ActionSheet`). Pressing it reads that message; pressing it again pauses or resumes it. Stopping or switching messages saves the current timestamp as a bookmark (`web/src/voice/voice-bookmarks.ts`, 40 entries, 24 h TTL in `sessionStorage`), so returning messages show a **Resume m:ss** pill. One message plays at a time: starting another stops the first.
- The player floats directly above the message composer in direct chats (`web/src/chat/conversation-view.tsx`) and group chats (`web/src/groups/GroupView.tsx`) so the message box stays anchored at the bottom when playback starts or stops, and docks at the bottom of `web/src/app/WorkspaceFrame.tsx` on non-chat routes so audio continues while navigating (D-1217).
- On desktop the collapsed bar is a 46 px frosted pill capsule (`web/src/voice/ReadAloud.tsx`, `web/src/voice/VoiceWave.tsx`, `web/src/voice/PlayerExtras.tsx`); on phone it is an 88 px two-row strip with 44×44 px touch targets. It omits the bot face, bot name (when inside that bot's chat), "Playing" text, and chunk counters, showing the bot name and a Return button only when you navigate to another view. Controls include a 3-bar equalizer that pauses with playback and respects reduced motion, `-30s` rewind, pause/resume, `+15s` forward, an interactive scrubber with hover timestamp preview and section boundary notches, a 1-tap speed popover (`0.75×`, `1×`, `1.25×`, `1.5×`, `1.75×`, `2×`, applied as `playbackRate` with pitch preserved so the audio cache never splits, D-253), an opt-in **Spoken script** drawer showing each spoken section with clickable timestamp jumps and an adapted-summary label when code or tables were converted for speech, and Stop.
- Desktop keyboard shortcuts work while the player is active (`Space` or `K` pause/resume, `J` rewind 30 s, `L` forward 15 s, `[` and `]` step speed, `C` toggle the spoken script drawer, `Esc` stop) and ignore keystrokes inside inputs, textareas, contenteditable elements, dialogs, or active voice mode.
- Media Session metadata and lock-screen controls sync with playback (`web/src/voice/player-timeline.ts`) so mobile web and desktop hardware keys control pause, resume, and seeking.
- **Read replies aloud automatically** is off by default (D-257). When on, it reads only a reply that arrives while that conversation is open and the tab is visible; replies already there when the conversation opens are never read.
- The browser voice is chunked at 160 characters for the first chunk and 240 after (long utterances stall in Chrome); server voices at 300 and 1,200, with a 2,000-character cap per call. These are engine limits, not style.
- Every await is guarded by a session number, so Stop, switching messages, or a Pause racing a slow fetch cannot play stale audio.
- Speed on the browser voice is the utterance rate; on server voices it is `Audio.playbackRate`. Both preserve pitch, so 1.5× is faster, not higher.

## Each bot can have its own voice

A room of colleagues who all speak in the same voice is a call centre. So each bot may be given its own read-aloud voice.

- **The setting.** A bot setting `voice`, the same shape and the same audit as the bot's name, face and model: either `null` ("same as yours") or `{provider, voice}`. Every write is a preference record with Undo, visible in the conversation where it was made, like the bot's other settings.
- **Resolution order**, per message:
  1. the bot's own voice, if its provider is usable for this account;
  2. the account's read-aloud default;
  3. the account's read-aloud fallback;
  4. the browser voice (always the terminal step for a self-hosted voice that is not answering).
- **When the bot's voice becomes unusable** (its key removed, its server forgotten), the bot keeps its choice and falls to step 2. The panel row then reads "Falls back to your voice" with the reason. Silently rewriting a person's choice is worse than a visible fallback. For a provider whose `voice` field is a fixed `select` list (such as `caramel`), `read-aloud.ts` applies a per-bot voice override only when the override value is in that provider's `options`, so a saved `aura-2-*` override cannot break a Caramel-2 voice selection.
- **The picker** is in the bot panel's Details tab, one row "Voice", opening a list of every provider the account can use, each with its voices. Every row has a speaker to hear it. It ends with "Same as yours" to clear. Two bots on the same voice get a quiet line: "ButlerBot and ResearchBot both use af_heart." Nothing is blocked.
- **A bot cannot change its own voice.** It has no tool for it. A bot reads untrusted content, and a voice is recognition: a swapped voice is a way to be mistaken for another bot, and no task needs it.
- **Cache.** The read-aloud cache key includes the voice, so per-bot voices never serve each other's audio and each keeps its own cache.
- **Groups.** In a group room, the speaker on a message in a room plays that bot's own voice, so the person can tell who said it by ear. That needs no addressing decision, because voice mode sends through the room's composer.

## Every provider that was compared stays in the app

The registry is data, one entry per provider, and one adapter each. Nothing that was evaluated is dropped: any of them can be configured and made an account's default or fallback (D-253).

| Provider (id) | Kind | Credential | Processor status | Price | Starts as |
|---|---|---|---|---|---|
| Browser voice (`browser`) | read aloud | none | no processor (a few Chrome voices are cloud voices) | free | **default** |
| Kokoro / any OpenAI-compatible server (`kokoro`) | read aloud | server address, optional bearer | no processor | free | — |
| Caramel-2, Apple Silicon MLX (`caramel`) | read aloud, live cascade PCM | server address, optional bearer | no processor | free | — |
| Gemini TTS (`gemini-tts`) | read aloud | Gemini key (billed project) | DPA on paid keys; free tier may train | $16.50 / 1M chars (Flash), $11.00 (Flash-Lite) | — |
| Google Cloud TTS, Chirp 3 HD (`google-tts`) | read aloud | service-account JSON | Cloud DPA | $30 / 1M chars, first 1M free each month | — |
| Deepgram Aura (`deepgram`) | read aloud | key | **no public DPA: owner only** | $30 / 1M chars (Aura-2), $15 (Aura-1) | — |
| OpenAI voices (`openai-tts`) | read aloud | key | DPA | $15 / 1M chars | — · Retiring 6 Jan 2027 |
| ElevenLabs (`elevenlabs`) | read aloud | key | DPA | $40 / 1M chars (Flash), $80 (v3) | — |
| Cartesia Sonic (`cartesia`) | read aloud | key | DPA | $65 / 1M chars | — |
| Groq Whisper (`groq`) | dictation | key | DPA | $0.04 / audio hour (10 s minimum per request) | **default** |
| OpenAI `gpt-transcribe` (`openai-stt`) | dictation | key | DPA | $0.27 / audio hour | — |
| Google Cloud STT, Chirp (`google-stt`) | dictation | service-account JSON + region | Cloud DPA | $0.96 / audio hour | — |
| Deepgram Nova (`deepgram-stt`) | dictation | key | **no public DPA: owner only** | $0.26 / audio hour | — |
| Self-hosted speech-to-text (`whisper-local`) | dictation | server address, optional bearer, model | no processor | free | — |

Four things in that table are load-bearing:

- **OpenAI TTS is kept and labelled, not recommended.** `tts-1`, `tts-1-hd` and `gpt-4o-mini-tts` shut down on 2027-01-06 and score below Gemini on the Artificial Analysis arena (1086 and 1106 against 1282). The row says "Retiring 6 Jan 2027" so nobody builds on it by accident. `whisper-1` is not offered at all: it is removed on 2027-02-26.
- **Deepgram runs on the owner's key** because no public data processing addendum could be found, twice; a household member's own dictation may use it (D-802). The gate is a per-provider `ownerOnly` flag, not a special case for Deepgram (D-253).
- **Gemini needs a billed key** because Google's data processing terms cover a billed project; the free tier may train on the audio. The row carries that sentence as a caveat. Botroom cannot see whether a project is billed, so this is a stated caveat, not a gate; the processor flag on the row stays "terms published".
- **Google Cloud uses a service-account JSON**, not an API key: Cloud TTS and Speech-to-Text v2 (Chirp 3) document OAuth bearer tokens and application default credentials. Botroom signs a JWT with the file (RS256, `cloud-platform`), exchanges it at Google's own token address (never one named in the file), and caches the token until a minute before it expires. The file never leaves the server.

Piper, Orpheus and Chatterbox are not rows of their own: Piper and Orpheus are served by an OpenAI-compatible server and are reached through the `kokoro` entry, whose label says "Kokoro or other OpenAI-compatible server", and Chatterbox is retired research. A new engine that speaks the OpenAI audio shape needs no code, and an engine that does not needs one adapter and one registry row.

South African languages are a coverage gap, stated plainly rather than papered over. No TTS engine checked has an en-ZA or isiZulu voice. For dictation, Google Chirp is the only candidate with documented zu-ZA (plus af-ZA, xh-ZA, nso-ZA), at about 24 times Groq's price with unpublished accuracy, so it is offered and not recommended. Parakeet covers 25 European languages and no African ones, and ignores the language field: with the language set to `zu` it returns a confident wrong English transcript rather than an error. The dictation language is a per-account setting, `auto` by default, passed as `language` (Whisper-style), `languages[]` (`gpt-transcribe`), `language` (Deepgram) or `languageCodes` (Google).

## A default must be usable, and a fallback must be a different thing

Every use re-checks the gate and the key, so a stale default can never send anything. The chain, exactly, with the per-bot voice of the section above as its first entry:

```
use(kind, bot):                      # a message being read, or a recording being sent
  ids = []
  if kind == 'tts' and bot.voice: ids.push(bot.voice.provider)   # per-bot voice, see above
  ids.push(account.default(kind))
  if account.fallback(kind): ids.push(account.fallback(kind))
  if kind == 'tts' and ids[0] is self-hosted and not account.fallback('tts'): ids.push('browser')
  return ids                         # each id is tried in turn, and the first real error is the one shown
```

- **What can be a default.** Only a provider that is set up and, where it is owner-only, allowed. The initial dictation default is the exception: it may be chosen before its key exists, so a fresh account can see where to start.
- **A fallback must differ** from the default; choosing the same one clears it, and choosing it explicitly says "The fallback has to be a different voice from the default."
- **Removing a key or a server** moves any default or fallback that needed it back to the initial one, and clears a fallback that now equals the default. A stored provider id that no longer exists reads as the initial default.
- **A failing provider falls back** on: missing key, refused key, no credit, rate limit, provider error, timeout, unreachable server, unreadable answer, a closed gate, the monthly limit. If both fail, the default's error is the one shown, because that is the person's choice.
- **Bad input never falls back**: a recording that is too short or too large, text that is too long, a `chat` that does not exist. Falling back would pay a second provider for the same mistake.
- **A self-hosted voice that is offline falls back to the browser voice**, even with no fallback chosen, because a Mac that is asleep should not silence a reply.
- **The browser voice answers `{browser: true}`** from the server with a reason, and the page reads the rest of the message from the same place. This is how a fallback crosses from a server engine to a client engine without a second protocol.

## Local speech on the Mac

Two servers on BK's Mac ("MacBook", an M3 Max) give Botroom private speech with no processor and no per-character cost. Both are registered as ordinary self-hosted providers; nothing about them is special-cased in the app.

| | Kokoro (read aloud) | Parakeet (dictation) |
|---|---|---|
| Software | Kokoro-FastAPI v0.9.2, PyTorch MPS | parakeet-api 0.2.1 on parakeet-mlx 0.7.0, MLX |
| Model | Kokoro-82M, voice `af_heart` | `parakeet-tdt-0.6b-v3` (2.3 GB) |
| Local port | 127.0.0.1:8880 | 127.0.0.1:8881 |
| launchd | `com.botroom.kokoro`, `ProcessType Interactive` | `com.botroom.parakeet`, same |
| Reachable in Settings as | `https://macbook-2.tail1234.ts.net:8880` or `https://kokoro.example.com` | `https://parakeet.example.com` or `https://macbook-2.tail1234.ts.net:8881` |
| Model field | `kokoro` (accepted by the server) | `parakeet-tdt-0.6b-v3` (the server ignores it) |
| Warm speed | 277-char reply: 0.59–0.61 s total, 0.34–0.42 s to first streamed bytes | 30.5 s clip: 0.34 s model, 0.47–0.54 s through the server |
| Cold first request | 4.6 s (plus a 10.9 s warm-up at start) | 3.6 s (model loads on first request) |
| Health | `GET /health` → 200 `{"status":"healthy"}` | same |
| Cost | $0 | $0 |

- **Everything is tailnet-only.** Tailscale Serve publishes each port over TLS; Caddy on the LAN refuses non-tailnet sources with 403 "…available over Tailscale only." No bearer token is set, because every tailnet node is BK's; the provider's optional token field stays empty and exists for anyone whose server does ask.
- **From the Mac itself, use `127.0.0.1` or the Caddy name.** The MagicDNS `https://macbook-2…` name resets the TLS handshake from MacBook and works from the VPS. The old `macbook.tail1234.ts.net` name does not resolve; `macbook-2` is the machine.
- **When the Mac sleeps, it is simply offline.** On AC power it idle-sleeps, and then Tailscale is down too, so the request times out rather than getting a 502; both are treated as offline and the fallback runs. Kokoro's fallback is Gemini Flash TTS (BK's choice, W51); Parakeet's fallback is Groq. Neither is an error state the person has to act on.
- **Logs never carry content.** Kokoro runs at `API_LOG_LEVEL=WARNING` (DEBUG and INFO log the text being read aloud), Parakeet at WARNING. Neither log is rotated; that is acceptable at WARNING and would need `newsyslog` otherwise.
- **Parakeet's weaknesses, stated:** one maintainer, no push since 2026-05-10, placeholder segment timestamps, a fixed `no_speech_prob`, and inference inside the request handler, so concurrent recordings queue. None of that affects Botroom today because the server returns empty text for silence and voice mode is one utterance at a time.
- **Adding it to an account** is four steps in Settings › Tools › Voice: enter the address (the server must answer `/health` before it is saved), a model, then Test with a real clip, then **Make default**. Groq becomes the fallback for dictation; Gemini Flash TTS (or the browser voice) for read-aloud.

## The registry, the adapters and the errors

| Module | Job |
|---|---|
| `speech-registry.ts` | Provider definitions, prices, rates, `ttsMicros` and `sttMicros`. Re-exports the public field catalogs and contracts. |
| `speech-fields.ts` | Voice and language choices, endpoint fields, and field builders. |
| `speech-contracts.ts` | Provider, field, configuration, and rate contracts. |
| `speech-adapters.ts` | One adapter per provider: the exact request and how its answer is read. Never touches keys, cost or settings. |
| `speech-errors.ts` | `VoiceError` (message, HTTP status, code) and every numeric limit in one place. |
| `voice.ts` | The `Voice` class: its state, its start and its tables. Each method passes to the function of the same name in one of the six files below. |
| `voice-settings.ts` | Settings, defaults and their repair, a provider's saved fields, each provider's state, and the view Settings shows. |
| `voice-keys.ts` | Keys and tokens: their shape, the check with the provider before a key is saved, and what Settings shows about one. |
| `speech-spend.ts` | The monthly limit, the hold a paid call takes before it is sent, and the cost rows. |
| `provider-calls.ts` | The transport and health of a self-hosted server, the context an adapter gets, failure words, the gates before a call, the chain and its fallbacks. |
| `dictation.ts` | Speech to text: the input limits, the one-recording slot, and the call with its hold and cost row. |
| `read-aloud.ts` | Text to speech: the cache, the sharing of an identical request, the parallel limit, and the call with its hold and cost row. |
| `narration.ts` | Pre-synthesis spoken narration: plain-prose passthrough, LLM adaptation of code/tables/dense syntax with leak validation (including Caramel-2 pause token guidance when `caramel` is the active TTS engine), deterministic fallback, and 120-entry 30-minute memory cache keyed per target engine. |
| `caramel-text.ts` | Deterministic Caramel-2 formatting (paragraph `<p:500>` and line `<p:200>` pacing plus version, range, and unit expansion) applied only on `caramel` and `caramel-pcm`, paired with `stripCaramelAnnotations` enforced before every non-Caramel TTS fallback, browser speechSynthesis, Spoken Script drawer, and Apple `AVSpeechUtterance`. |
| `narration-markdown.ts` | Markdown block extraction, syntax-leak checks, and deterministic code and table narration fallbacks. |

The adapter contract is small on purpose: `ctx.call(url, init)`, `ctx.fail(response)`, `ctx.key`, `ctx.config`, `ctx.base(name)`, `ctx.language`. Failure modes are created in one place, so every provider reads the same to the person: the provider's body is never echoed, because it can quote the request. Every call is one crossing of the `speech` outbound family, so its credential owner, policy owner and usage owner are named once in that catalogue rather than per provider ([23](23-application-contract.md)).

API shapes (all account-scoped, all through the application contract in [23](23-application-contract.md)). The `/api/v1/voice*` names below are the shipped ones, as `voice.read`, `voice.settings`, `voice.key.set`, `voice.key.remove`, `voice.provider.save`, `voice.provider.remove`, `voice.transcribe`, `voice.speak`, and `voice.prepare` (D-750, D-1217). Each answers in the contract's envelope, and a failure carries its cause as `error.reason` (`missing_key`, `bad_key`, `cap_reached`, `too_short`, `too_large`). All of them are for a signed-in session, and a recording needs the `X-Botroom-Context` header of that session. In the target they are the provider-feature entries of the same seam that serves chat and search ([13](13-models-and-providers.md)), with the same fields and the same codes.

| Call | Purpose |
|---|---|
| `GET /api/v1/voice` | Your settings, every provider with state, reason, price, privacy, fields, which is default and fallback, your keys (last four only), this month's spend and cap state, the limits. Probes self-hosted servers, waiting at most 1.5 s. |
| `POST /api/v1/voice/settings` | `sttProvider`, `ttsEngine`, `voice`, `speed`, `autoRead`, `sttFallback`, `ttsFallback`, `language`. Validated against the registry and the gate. |
| `POST /api/v1/voice/keys` · `/api/v1/voice/keys/remove` | Add (checked with the provider before saving) or remove a credential. Removing repairs defaults. |
| `POST /api/v1/voice/providers` · `/api/v1/voice/providers/remove` | A self-hosted server's address, reach-through IP, model, voice, optional token. Probed via `/health` before saving. |
| `POST /api/v1/voice/transcribe?chat=` | Audio in (`audio/*`), `{text, seconds, provider, cap}` out. The `chat` scopes the cost row and enforces visibility. |
| `POST /api/v1/voice/speak?chat=` | `{text, provider?, voice?}` in, audio out as `audio/*`, or `{browser: true, reason}`. `provider` is accepted only for a one-off Test, which never falls back; `voice` accepts allowlisted Deepgram preview/per-bot voices. |
| `POST /api/v1/voice/prepare?chat=` | `{text, mode?}` in (up to 40,000 characters), `{text, segments, mode, cached, specialBlocks}` out. Bypasses plain prose and adapts code blocks, tables, and dense syntax for speech with deterministic fallback. |

Errors are plain and typed. `code` is what the client branches on; the message is what the person reads. A fallback is tried only for the codes marked, and only where a provider was actually reached or its credential tried. These are the speech layer's own codes; on the wire three of them take the contract's provider codes, with a repair action and without changing what the person reads: `bad_key` reports as `auth_required`, `cap_reached` as `budget_exceeded`, `not_allowed` as `processor_not_allowed` ([23](23-application-contract.md), D-044).

| `code` | HTTP | Message | Falls back |
|---|---|---|---|
| `missing_key` | 409 | "Add your Groq API key in Settings › Tools › Voice first." | yes |
| `bad_key` | 424 | "Groq didn't accept that key. Replace it in Settings › Tools › Voice." | yes |
| `no_credit` | 424 | "Groq says your account is out of credit." | yes |
| `rate_limited` | 429 | "Groq is rate limiting your key. Try again in a moment." | yes |
| `provider_unreachable` | 502 | "Groq isn't answering. It may be asleep or offline." (self-hosted: "Your speech server isn't answering. It may be asleep or offline.") | yes |
| `provider_error` | 502 | "Groq couldn't handle that (status 503)." | yes |
| `provider_response` | 502 | "The transcript wasn't readable." / "Groq sent something that isn't audio." | yes |
| `timeout` | 504 | "Groq took too long. Try a shorter recording." | yes |
| `not_allowed` | 403 | "Deepgram is limited to the workspace owner until its data processing terms are confirmed. The browser voice is free for everyone." | yes |
| `cap_reached` | 402 | the monthly-limit sentence above | yes |
| `too_short` | 400 | "That recording was too short to hear anything." | **no** |
| `too_large` | 413 | "That recording is too long. Keep it under two minutes." | **no** |
| `busy` | 429 | "Another recording is still being transcribed." / "Too many voices are being made at once. Try again in a moment." | **no** |
| `no_storage` | 409 | "Key storage needs the server secret. Ask whoever runs Botroom." | **no** |
| `browser_voice` | 409 | "Your read-aloud voice is the browser's own. Nothing is read by the server." | **no** |

Limits live in one object so no route can invent its own: 120 s recording, 1,000 B–8 MiB audio, 2,000 characters per speech call, 5 MiB of audio back, 10,000 characters of transcript, 1 MiB of provider JSON, 60 s provider timeout, 24 MiB of cache for 30 minutes, 3 speech calls in flight per account, one recording in flight per account.

## Cost

Speech is a metered source with its own monthly cap, on the same machinery as cloud computers (D-250, D-251, D-256).

| What | Rate | In practice |
|---|---|---|
| Dictation on Groq | $0.04 per audio hour, 10 s minimum per request | 10 minutes of dictation = $0.0067; 30 minutes a day for a month = $0.60 |
| Dictation on Parakeet or speaches | $0 | $0 |
| Dictation on Google Chirp | $0.96 per audio hour | 30 min a day for a month = $14.40 |
| Read-aloud on the browser voice or Kokoro | $0 | $0 |
| Read-aloud on Gemini Flash TTS | $16.50 per 1M chars | 20 replies of 1,000 chars a day = $9.90 a month |
| Read-aloud on Deepgram Aura-2 | $30 per 1M chars | the same = $18.00 a month |
| The spoken acknowledgement | 6–30 characters, then cached | under $0.001 ever |

- **Every paid call writes one cost row**: source `speech`, kind `transcription` or `speech_synthesis`, resource `<provider>/<voice or model>`, quantity in seconds or characters, integer micro-dollars, `meta.provider`, and `meta.estimated: true` because list prices are estimates, not invoices.
- **Self-hosted calls write a zero-cost row** marked free. They are never counted against the cap and never refused, so the private path keeps working at the limit.
- **A provider that returns no duration** has it estimated from the byte size at 16 kbit/s, which errs high; a minimum charge is applied where the provider has one (Groq bills at least 10 s).
- **The cap is checked before the call, with the estimate held**: spent this month in the workspace timezone plus everything in flight, so a burst cannot all pass at the edge. A cached reply costs nothing and is not refused.
- **Warn at 80%, stop at 100%.** At 100% the next dictation, utterance or premium read-aloud is refused with the number and a link, before anything is sent. The browser voice and self-hosted servers still work.
- **Per-bot attribution.** The cost row carries the bot and conversation it was spent for, so Usage & costs shows "Voice" per bot and the ten dearest runs.
- **Usage & costs** shows speech as its own money source, "Voice", with the month's spend and the limit from Settings › Usage & costs. Settings › Tools › Voice repeats this month's spend at the top, because that is where the person is when they wonder.

## Privacy

The rule is the general one (D-802): another person's private content may reach a processor only with a contract covering it (D-253; D-259 stated the same rule for search). A household member's own voice and their own query to a search or weather service are their own data, and may use a service the owner's account holds (D-802). Voice is where that rule is easiest to break by accident, because a microphone is always one tap from a permanent record.

- **Audio is forwarded and dropped.** Botroom stores no recording, on disk or in the database, at any point. The request body is read, forwarded, and released.
- **The transcript becomes ordinary text.** Once dictated, the words are a message like any other and follow the conversation's retention and sharing rules. The audio still crossed to the provider you chose.
- **The read-aloud cache is memory only**: 24 MiB, 30 minutes, keyed by account, provider, key id/settings and text, so one account never hears another's audio and a replaced key starts fresh. Nothing is written to disk, which is what keeps conversation content off it.
- **Keys are per account, encrypted, and never used for another account outside the household sharing (D-646).** Only the last four characters ever come back to the browser. A member with no speech key of their own uses the owner's, on the owner's switch, and their own wins once added. A malformed or undecryptable key is a repair state ("Your saved key can't be read. Remove it and add it again."), never a fallback to someone else's money.
- **The processor gate is per provider and shown.** "Data processing terms published" / "No outside processor" / "No public data processing terms", with one sentence on what it means. A provider with no public DPA is owner-only with the reason stated in place, not a hidden 403.
- **No provider body is ever echoed**, in a message, a log or a transcript. Provider answers can quote the request.
- **Logs carry filenames, sizes and timings, never text.** The two Mac servers run at WARNING for exactly this reason.
- **The browser voice is a device setting.** The chosen voice name is kept on that device, not on the account, because voice lists differ per browser and OS.

## Failure states

| What the person sees | What is true | Where the fix is |
|---|---|---|
| "Waiting for the microphone" that never changes | Permission was refused or the browser is blocking it | the microphone icon in the address bar; Settings › Tools › Voice explains what to allow |
| "Dictation needs a speech provider…" | No usable default and no fallback | Settings › Tools › Voice |
| "Groq didn't accept that key." | The key was revoked or mistyped after saving | replace the key in Settings › Tools › Voice |
| "Groq isn't answering, so I didn't catch that. Try again." | The provider did not answer; nothing was transcribed | Settings › Tools › Voice, or ask whoever runs the server |
| "MacBook Mac is asleep, so the browser voice read that." | The self-hosted server did not answer; the fallback ran | nothing; it is a status, not an error |
| Words appear in a different conversation than the one on screen | The recording started in that conversation; that is where its text belongs | switch back; the text is where it was dictated |
| "I didn't catch anything." | Silence, or a Whisper hallucination suppressed by the no-speech rule | try again |
| "Your monthly speech limit is reached ($5.00)." | 100% of the account's speech cap | Settings › Usage & costs |
| Voice mode stops by itself | 30 s of silence, a hidden tab, an error, or leaving the conversation | the strip says which; the mode never restarts itself |
| The voice stops mid-reply | Stop was pressed, the message changed, or the provider failed | the player shows the error once, inline above the composer |
| "Couldn't load your voice settings." | The settings request failed | **Try again**; a member is told who can fix a workspace-level fault |

Diagnosis order for "voice is broken", because these fail in a fixed sequence: (1) is the microphone open at all (strip, permission); (2) is there a usable provider for this account (Settings row states); (3) does a Test through that one provider work (key, credit, server); (4) does the browser voice work (device); (5) is the cap reached (Usage).

## The browser, the headers and the device

Voice adds exactly three things to the document policy and nothing else (D-257, D-926):

```
Content-Security-Policy: default-src 'self'; img-src 'self' blob: data:; style-src 'self';
  script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; media-src blob:; frame-src 'self';
  frame-ancestors 'none';
  base-uri 'none'; form-action 'self'
Permissions-Policy: microphone=(self), camera=(), geolocation=()
```

- **`'wasm-unsafe-eval'` and nothing wider.** The speech detector runs as WebAssembly, and a browser compiles WebAssembly only with this source. It does not allow JavaScript `eval`, and `'unsafe-eval'` and `'unsafe-inline'` stay refused. The model and runtime are served from this origin under `/vad/`, never from a CDN (D-926).
- **`media-src blob:` and no provider origin.** Every provider's audio comes back through `POST /api/v1/voice/speak` and plays from a `blob:` URL, revoked after use. A provider URL in `media-src` would let a third party set cookies on this origin and would leak the request to it directly. Audio in, audio out, always this origin.
- **`microphone=(self)` only.** No camera, no geolocation, and no cross-origin frame may request the microphone. The one place the policy is tightened further is an attachment or artifact response, which sets `microphone=()`.
- **The microphone is requested only on a gesture.** Never on page load, never on a settings visit, never for a Preview.
- **Autoplay.** The browser permits audio after a gesture; voice mode starts with one, so its playback is allowed. A speaker press is also a gesture. If a device still blocks it, the player pauses and says "Your browser blocked automatic playback. Tap play." with a play button, never a silent failure.
- **The phone.** Safari records `audio/mp4`; the recorder picks it and the server accepts it. Locking the screen hides the tab, which closes the microphone and pauses reading, so a voice mode never listens from a pocket. Push-to-talk (hold) is the natural phone gesture for a one-line message.
- **One microphone user per tab.** Dictation and voice mode exclude each other, and a second tab is a second session: the strip in each tab tells the truth about its own microphone.

## Settings › Tools › Voice

Two lists, **Read aloud** and **Dictation**, each showing every provider with its state (Ready, Not set up, Offline, Owner only, with the reason), its price, and whether it is Default or Fallback. A row's subtitle is the price, or the reason it cannot be used. This account has Kokoro as its default and Gemini as its fallback:

```
Read aloud
 ● Kokoro or other OpenAI-compatible server
   Free (you run the server).                    Default
 ● Browser voice
   Free, runs on this device.                    Ready
 ○ Gemini TTS
   About $16.50 per million characters.          Fallback
 ○ Deepgram Aura
   Limited to the workspace owner for now.       Owner only
 ○ OpenAI voices          [Retiring 6 Jan 2027]
   About $15 per million characters.             Not set up
```

A row opens that provider's sheet:

- the state and its reason, the privacy status and what it means, and the retirement notice where it applies;
- **Make default**, **Use as fallback**, **Test** once usable. Test reads a short phrase through that one provider with no fallback, or records a clip of up to 8 seconds and shows what was heard. One test at a time; closing the sheet cancels it;
- **Set up**: a "Get a key" link that opens the provider's key page in a new tab, two or three short steps, a "What it costs" line, and a caveat where there is one. A self-hosted server gets the exact start command and the guide's link instead;
- the key field (add, replace, remove; checked with the provider, stored encrypted, only the last four characters returned) and the provider's own fields (model, voice, region, server address, reach-through IP);
- for a self-hosted server, the reach-through field is the Ollama one (D-249): an IP pinned like `curl --resolve`, with TLS keeping the hostname, `https` only except on this machine, no credentials, query or fragment in the address, a 2 s probe, a health state cached 30 s, and `/health` must answer before the server is saved. Redirects are not followed, and a failed test names the fault: a redirect to a mistyped name, a missing route, a refused sign-in, an unreachable server, a certificate for another name.

Below the lists: the browser voice (kept on this device), speed with a Preview, the dictation language, "Read replies aloud automatically", "Say something while it works", and this month's speech spend with its limit. A row is only shown when it is relevant: the spend line appears once the account has a speech key, a limit or any spend.

Where each key is made, with the link the sheet shows: Groq `console.groq.com/keys`, OpenAI `platform.openai.com/api-keys`, Gemini `aistudio.google.com/apikey`, Google Cloud service accounts `console.cloud.google.com/iam-admin/serviceaccounts`, Deepgram `console.deepgram.com`, ElevenLabs `elevenlabs.io/app/developers/api-keys`, Cartesia `play.cartesia.ai/keys`, and Kokoro-FastAPI, Caramel-2 (`github.com/naklecha/caramel-2`) and speaches on GitHub. A person is never left at a key box without a link, short steps and a price (D-099, and D-253's key flow).

## Not in voice yet

- **A group addressing rule for speech.** Voice mode already works in a room and sends through the room's composer, so the To chip decides who answers. A rule of its own (who a spoken message is for, and whether it counts as a human message in the room's limits) is not built. Read-aloud in a room uses each bot's own voice.
- **A wake word or an always-listening microphone.** Rejected, not deferred: an always-open microphone is a permanent record in the one room where people are most candid.
- **Streaming dictation partials.** Nice for long paragraphs; it changes the silence rule from "words at the end" to "words as they arrive", so it comes with the end-of-turn model or not at all.
- **Meeting transcription, diarisation, translation.** Live bot calls retain a 30-day turn transcript on `calls.transcriptJson` for Dream memory and debugging, while multi-speaker meeting diarisation and translation remain a different product with a different data story.
- **Global voice-mode and dictation shortcuts.** Read-aloud playback shortcuts (`Space`/`K`, `J`, `L`, `[`/`]`, `C`, `Esc`) are shipped in `web/src/voice/PlayerExtras.tsx`. Global voice-mode and dictation shortcut registry wiring (`toggle()`, `sendNow()`, `skip()`) remains pending; `Esc` works now.
- **A local engine for the browser voice on Firefox and Safari,** where the voice list is whatever the OS has.

## The tests that pin this

- Adapters against a fake server per provider: request shape, auth header, every error status, a hung provider timing out, size caps, silence handling.
- Defaults, fallbacks and gates: the full chain, the browser fallback for an offline server, the owner-only gate, per-account isolation, stale defaults after a key is removed, racing Test presses, and what a failed test says.
- The voice session with no browser: every phase, talking while it works, barge-in and its false-barge guard, a hidden tab, typing, Esc from each phase, a late answer dropped, 30 s of silence, the 120 s cap.
- The real browser with a recorded voice on a fake microphone: the speech detector loads from `/vad/`, hears the words, and a barge-in over the reply stops it and sends the new words (`web/e2e/voice.spec.ts`).
- The end-of-turn rule: the table above, as a table test, including "tie breaks towards waiting".
- Speech text and chunking: code, tables, links, headings, a 2,000-character cap, sentence boundaries that must not fall inside a URL or a fence.
- The player: stale audio, Pause racing a fetch, autoplay blocked, a mid-message handover to the browser voice, per-bot voices never crossing.
- Cost: one row per paid call, zero-cost rows for self-hosted, reservations against the cap, cached audio not refused.
- End to end: a fake microphone and a fake provider at desktop and phone, light and dark, with no console errors and no CSP violations.

## Decisions this document adds

These five are D-458 in the log, which owns the wording; the table keeps them here in builder terms.

| Decision | Why |
|---|---|
| Push-to-talk: hold the mic to record, release to transcribe; tap for hands-free dictation | A phone wants a voice-note gesture and a desk wants a paragraph; one control serves both without a mode |
| The end of a turn is decided from the silence, the prosody and the words, and ties break towards waiting | A fixed 1.4 s is wrong in both directions; a wrong end costs a round trip |
| Read-aloud speaks the reply sentence by sentence as it streams, not after the run ends | Conversational pace is the whole point of speech; it replaces D-255's "reads the newest reply after the run ends" |
| One short spoken acknowledgement per turn, from the prepared acknowledgement or a fixed pool, only after 900 ms | Dead air is what makes a spoken assistant sound like a machine; it must never invent progress |
| Each bot may have its own read-aloud voice, resolved bot → account default → fallback → browser | A room of colleagues should not share one voice; it is a bot setting like name and face |

## Open questions

Every product question (Q) named here is decided in [32](32-open-questions.md) under D-480, and where this section says "assumes", that is the decision. The spikes (S) are still open.

- Does Deepgram offer a DPA to self-serve accounts? Until it does, premium voices stay owner-only (D-253).
- Is `GET https://api.deepgram.com/v1/projects` the right way to check a Deepgram key? Its docs list no validation endpoint; 401 is a bad key, 403 is accepted, and this is unverified against the live API.
- Is Kokoro's quality acceptable to BK in daily use, compared with Gemini Flash TTS? The arena says 1061 against 1282; the room may not care.
- Which Chrome voices are cloud voices? Some are, so "the browser voice never leaves this device" is true of a local voice, not of every voice.
- Chirp 3's synchronous limit for clips over a minute: Settings caps a recording at 120 s, and Google may refuse longer ones.
- (Q120: whether a bot may propose its own voice)
- (Q121: whether an isiZulu voice is wanted)
