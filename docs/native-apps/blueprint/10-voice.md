# 10: Voice

[Call a bot](../../live-calls.md) from a conversation or answer an incoming ring on iPhone. The apps share the [server speech engines](../../blueprint/22-voice.md#realtime-calls) with the web. Streaming requires a chat ID, a compatible audio device implementation and a call engine other than `call-classic`. The original N12 design below describes classic mode.

## Full-screen live calls (current code)

Active realtime calls on iPhone and Mac take over the conversation view with `LiveCallScreen.swift` rather than keeping an inline strip over the composer.

- `LiveCallScreen` renders the bot's face at `FaceSize.hero` with a single status line. It switches from `RosterFace` to `PerformingFace` whenever the call is thinking, running a tool (`store.toolStatus`), or the bot activity is thinking, working, or writing.
- Streaming `transcript.user` and `transcript.assistant` frames render in an auto-scrolling, gradient-masked view below the face, controlled by `Speaker`, `Mute`, `Transcript`, and `End`.
- Selecting `Chat` reveals the conversation thread behind a single `ActiveCallBanner` to return. During an active call, the duplicate header call pill, composer voice/dictation/stop controls, inline `VoiceModeBar`, and `AutoReadReplies` stay hidden or paused.
- `RealtimeCallClient.swift` and `VoiceModeStore.swift` close the call on server `call.end` frames from `end_call`. `CallCoordinator.swift` sets `AVAudioSession` to `.playAndRecord` with `.allowBluetoothHFP` only (no `.allowBluetoothA2DP`) so AirPods keep both speaker output and microphone capture on HFP.

## The face is the voice UI (N12 classic voice mode)

In voice mode the person talks to a colleague, so the colleague's face is what they look at. The bot's face shows that it is listening, then that it is speaking, with its eyes, as it does everything else ([06](06-faces-and-the-room.md)). There is no full-screen orb, no waveform that fills the screen and no mouth.

```
iPhone, voice mode, listening                    iPhone, voice mode, speaking
┌───────────────────────────────┐                ┌───────────────────────────────┐
│ (‹) (◕◕ ButlerBot)        (▭) │                │ (‹) (◕◕ ButlerBot)        (▭) │
│ … transcript, still visible … │                │ ╭───────────────────────────╮ │
│        ╭────────────────────╮ │                │ │ It went through on the    │ │
│        │ did the council tax │ │                │ │ 3rd. The receipt is in…   │ │
│        │ go through          │ │                │ ╰───────────────────────────╯ │
│        ╰────────────────────╯ │                │                               │
│ ╭───────────────────────────╮ │                │ ╭───────────────────────────╮ │
│ │ ◕◕  Listening · Groq 0:07 │ │                │ │ ◕◕  Speaking · tap to     │ │
│ │ 44  ● ▂▃▅▃▂   Send now  ■ │ │                │ │ 44  interrupt     Skip  ■ │ │
│ ╰───────────────────────────╯ │                │ ╰───────────────────────────╯ │
│ (+) ╭─ Message ButlerBot ──╮  │                │ (+) ╭─ Message ButlerBot ──╮  │
└───────────────────────────────┘                └───────────────────────────────┘
  the strip sits above the composer; the composer stays, still and quiet
```

**What the eye lands on** is the bot's 44 pt face at the left of the voice strip. Its pose says the phase before any word does. The words in the strip say the same thing for anyone who cannot see the face. The transcript stays visible behind, so what was heard and what was answered land as ordinary text. The composer stays where it is, quiet ([22](../../blueprint/22-voice.md)). The red recording dot and the square Stop are different shapes, so "recording" and "stop" are never confused.

### Two voice poses, and no mouth (D-NAT-069)

Voice mode adds two client-side poses. Like `done`, they are overlays that the app plays on top of the server-derived state, only on the faces in the voice strip and the header pill of the conversation in voice mode. The roster and every other surface keep showing the server's state (writing, working), because voice mode is a fact about this device, not about the bot.

| Phase | Pose | What it reads as |
|---|---|---|
| `listening` with the microphone live | Engine `listening` (the settled lean-in) with the `wide` expression, gaze straight at the viewer | "I'm all ears" |
| `listening`, speech heard | The same, plus one eye squash on the first 250 ms of speech, the engine's expression pulse | "I heard you start" |
| `transcribing`, `sending`, `thinking` | No overlay: the server's own state shows (usually `thinking`) | The bot is working on it, as anywhere else |
| `speaking` | Engine `humming` (a gentle 2.8 s breathing, the web engine's row, which does not blink) with the `rest` expression, gaze at the viewer | "I'm telling you" |
| `paused`, `idle` | No overlay | |

A needs-you or failed state from the server always wins over a voice pose, because those are about the person ([04](../../blueprint/04-bots-and-faces.md)). Under Reduce Motion the poses keep their eye shapes and lose the body motion, as every pose does.

**Current code:** the apps show both poses (D-NAT-182); the eye squash when speech is first heard is not built. The web's strip has no face and no voice pose yet.

Both poses use engine states and expressions the engine already has, so no new eye ring is drawn. They are added to `activity-pose.ts` on the web as `VOICE_POSE` in main rung 18, and to the face fixtures, so a bot in voice mode looks the same on the web, the iPhone and the Mac. Main rung 18's design line says "the face speaks with its mouth" ([30](../../blueprint/30-roadmap.md), rung 18). That contradicts [04](../../blueprint/04-bots-and-faces.md)'s "No mouth, ever" and D-124; the apps follow 04, and rung 18 should use these two poses.

Options rejected: a mouth (04 rules it out; the eyes carry all the acting); an animated orb or a full-screen waveform, as Open Relay and most voice assistants use (a second identity in place of the face); a CallKit call screen for voice mode started in the app (it would make a colleague a phone call and hide the transcript). A call the bot places is the exception: nothing but CallKit rings a locked iPhone, so that call uses the system call screen, and the voice strip takes over after unlock (D-NAT-091).

## Dictation writes into the draft and never sends (N6)

Dictation is the composer's microphone, on both apps. It follows [22](../../blueprint/22-voice.md) and D-458 exactly.

```
┌───────────────────────────────┐
│ ● Listening · Groq   0:07 / 2:00 │  red dot, five level bars, timer, destination
│   ▂▃▅▃▂                    ✕  │
│ (+) ╭ Message ButlerBot [mic]╮ │  the mic is filled while recording
└───────────────────────────────┘
```

- **Two gestures, one recording.** Hold the mic and speak, release to transcribe (push-to-talk, the natural phone gesture). Tap the mic, speak, tap again (hands-free, for a paragraph). A release under 300 ms with nothing heard starts hands-free instead of ending an empty recording. On the Mac, ⌘D does the same: hold to talk, tap for hands-free ([08](08-the-mac-app.md)).
- **The strip names the destination** from the first use, in one muted word: "Listening · Groq", "Listening · MacBook Mac". The word comes from the account's dictation provider in the voice settings that the app reads when a conversation opens. A recording is the only moment content leaves the room before the person has seen it written, so the word is the threshold applied to sound ([22](../../blueprint/22-voice.md)).
- **The draft is the destination, always.** The words are added after the draft's text (D-NAT-168), in the conversation it started in, even if the person moved to another bot meanwhile. After Cancel, Esc or leaving, a late answer is dropped, never appended (D-252).
- **Nothing is sent for the person.** Send is disabled while transcribing, because a send mid-transcription would race the text.
- **States:** `idle` → `starting` (permission pending; the strip says "Waiting for the microphone", never "Listening") → `recording` → `transcribing` → `idle`. Cancel (`✕`) or Esc ends `starting` and `recording` at once.

### Recording on device

| Rule | Value | Source |
|---|---|---|
| Format | AAC in an MP4 container, uploaded as `audio/mp4`, mono, 16 kHz, about 32 kbit/s | B6; the server already accepts Safari's `audio/mp4` |
| Size | 1,000 B to 8 MiB; under the minimum: "That recording was too short to hear anything." | B6, [22](../../blueprint/22-voice.md) |
| Length | 120 s; at the cap the recorder stops and transcribes, it does not discard. 120 s at 32 kbit/s is about 480 KB | B6 |
| One at a time | Per account, enforced by the server: "Another recording is still being transcribed." | [22](../../blueprint/22-voice.md) |
| Dictation and voice mode | Never at once; starting one disables the other with "Finish dictating first" | [22](../../blueprint/22-voice.md) |
| Upload | The v1 transcription operation from rung 2d, never the legacy `/api/voice/transcribe` (D-NAT-004) | D-NAT-034 |
| Silence | An empty transcript leaves the draft as it was and the strip says "Didn't catch anything. Try again closer to the microphone." | The web's words (`web/src/voice/use-dictation.ts:63`), [22](../../blueprint/22-voice.md) |

Capture is one `AVAudioEngine` input tap, encoded to AAC. The level meter matches the web's: the root mean square of each 256-sample window, times 3.5, clamped to 1 (`levelOf`, `web/src/voice/recorder.ts:46-49`). The same number drives the five bars and, in voice mode, the silence detector, so the web's thresholds mean the same thing on device. S513 checks that calibration.

## Read-aloud and voice mode come after the web has them (N12)

### Read-aloud

- **Entry:** "Listen" (the web's label, D-NAT-056) in a bot message's long-press menu (iPhone) or context menu (Mac), ⇧⌘R on the Mac for the latest reply, and automatic reading when the account's "Read replies aloud automatically" is on. Automatic reading reads only a reply that arrives while that conversation is on screen ([22](../../blueprint/22-voice.md), D-257).
- **The voice:** the server resolves it per message (the bot's own voice, the account's default, the fallback; D-458). When the answer is the device voice (the web's "browser voice", `{browser: true}`), the app speaks with `AVSpeechSynthesizer` and the device's default voice for the language. That is free and never leaves the device (doc 25). A premium voice streams from the server's speak operation and plays from memory.
- **Sentence by sentence:** the first complete sentence is fetched as soon as it exists; at most three sentences queue ahead and one fetch is in flight beyond the one playing; first sound within 700 ms on a warm self-hosted server and 1.2 s on a hosted one ([22](../../blueprint/22-voice.md)).
- **The player** (`MessagePlaybackBar` in `apple/Packages/BotroomKit/Sources/BotroomFeatures/MessageReadAloud.swift`) is a compact capsule bar above the composer, and at the bottom of Home (D-NAT-175, D-NAT-209). It omits the bot face, same-chat bot name, "Playing" text, and chunk counter, showing the bot name and a Return button only when you leave that chat. Controls include `-30s` rewind, pause/resume, `+15s` forward, a scrubber, a native SwiftUI `Menu` speed picker (`0.75×`, `1×`, `1.25×`, `1.5×`, `1.75×`, `2×`, pitch preserved so it never splits the server's cache), an opt-in spoken script drawer (`captions.bubble`) with clickable timestamp jumps, and Stop. Stopping or switching messages persists a bookmark (`UserDefaults`, 40 entries, 24 h TTL) so messages show a **Resume m:ss** pill (`ReplyReader.State`).
- **On a locked iPhone** reading continues (D-NAT-175): the audio session is `.playback` with mode `.spokenAudio`, and the lock screen shows Now Playing controls and `MPRemoteCommandCenter` play, pause, scrub, and skip commands with the bot's name. It never writes audio to disk (D-254).
- **What is never read, and structured blocks:** tool steps, the status line, attachments, and the acknowledgement are skipped. Code blocks, Markdown tables, and dense technical syntax are adapted for speech through `POST /api/v1/voice/prepare` before synthesis ([22](../../blueprint/22-voice.md)).

### Voice mode is the web's state machine, ported

The web's `VoiceSession` (`web/src/voice/voice-session.ts`) is a browser-free state machine: the host supplies the microphone, transcription, send and voice as effects and reports back. It is ported to Swift as `VoiceSession` in `BotroomCore`, with a `VoiceSessionEffects` protocol and the web's seven phases: `idle`, `listening` (microphone `opening` or `live`), `transcribing`, `sending`, `thinking`, `speaking`, `paused` (D-NAT-182). Its tests are ported one for one into Swift Testing, with the end-of-turn thresholds as a table test. The host side is `VoiceModeStore`, the port of `use-voice-mode.ts`, with the engine behind a `VoiceModeAudio` protocol.

The numbers are the web's, unchanged:

| Rule | With the speech detector | With the loudness meter |
|---|---|---|
| Speech | probability ≥ 0.6 for ≥ 200 ms | level ≥ 0.12 for ≥ 250 ms |
| Quiet | probability < 0.35 | level < 0.07; between the two, nothing changes |
| End of turn | 1 s of quiet after speech | 1.4 s of quiet after speech |
| Barge-in while it speaks | 400 ms of speech, gaps count half; after two false barge-ins it stops interrupting for the session | never: the microphone closes while it speaks |
| Too short | a recording under 600 ms is not sent | the same |
| Utterance cap | 120 s; **Send now** ends it early once speech is heard | the same |
| Nothing heard | 30 s ends the mode: "Voice mode stopped: nothing heard for 30 seconds." | the same |
| End of the bot's turn | 2 s after the run ends, or 20 s after the send when no run starts | the same |

The speech detector is Apple's sound classifier (`SNClassifySoundRequest`, `.version1`, the `speech` class), with a 0.5 s window and a result every 31.25 ms, timed by the audio it read. The web uses Silero at 32 ms frames. The strip says "Listening" only after the detector reads a frame of that microphone (D-1144). After 4 s without a frame, it uses the loudness meter for the rest of the session.

The loop: listen, end the turn, transcribe through the same operation as dictation, send through the composer's send (operation id, the double-send guard, D-NAT-029), think, speak the reply sentence by sentence as it arrives, listen again. Words said while the bot works are sent at once, as a steer, as on the web. When a send fails, voice mode stops with "Couldn’t send that. Your words are in the message box." and the words are in the draft. In a group, the spoken words go as their own message and never replace text typed in the box. If the group refuses them, they go into the box after the typed text. If the send is not confirmed, the group's **Send again** keeps them, as for a typed message.

While voice mode runs, it is the only thing that reads aloud. Listen, ⇧⌘R and automatic reading do not play, because their player is outside voice mode's echo-cancelled engine and the microphone would hear it. Voice mode reads each reply itself. Starting voice mode stops a Listen that is playing before it opens the microphone. Listen and ⇧⌘R are greyed out while voice mode runs. The voice test in Settings → Tools → Voice plays and records outside the engine too, so its buttons are greyed out with "Stop voice mode to test a voice.", and starting voice mode stops a test that plays or records. The test does not end voice mode itself, because the person did not ask to stop talking to the bot.

The strip has the web's words: "Waiting for the microphone", "Listening", "Listening · sends when you pause" with **Send now**, "Transcribing", "Sending", "{bot} is working · I’m listening", "Reading {bot}’s reply · talk to interrupt" with **Skip**, and **Stop**. When it cannot interrupt (the loudness meter only, or after two false barge-ins), it says "Reading {bot}’s reply · it listens again when the reply ends". It does not say that the microphone is off, because voice processing keeps the input running while the voice plays. Over 80% of the monthly speech limit, it says "You’ve used over 80% of your monthly speech limit." Voice mode works in a group as on the web, without a face in the strip.

**Current code:** the acknowledgement phrase is not spoken, because the apps do not show the request acknowledgement yet.

### Barge-in uses the device's echo cancellation

While the bot speaks, the microphone stays open only to hear the person start talking. Nothing is transcribed in `speaking`, so the bot's own voice can never become words (D-459). On device this needs one `AVAudioEngine` that owns both capture and playback, with voice processing turned on (`inputNode.setVoiceProcessingEnabled(true)`), which enables echo cancellation, noise suppression and gain control together (R14). Rules that make it work:

- Voice processing is set before the engine starts, and the engine is not reconfigured mid-mode, because route changes mid-call can drop input or output (R14). A route change (headphones in or out) or an engine configuration change holds the voice, installs the microphone tap again with the new input format, restarts the engine and goes on from the half second that was playing. The voice is scheduled in half-second pieces, and only the pieces not yet played are scheduled again, so a route change repeats at most half a second. If the engine does not start again, voice mode stops with "The microphone stopped working. Try again." If the new route has no microphone, it stops with "No microphone found. Connect one and try again." If the microphone does not start when voice mode begins, it says "The microphone didn’t start. Try again."
- Every change to the engine and to its state runs in order on one serial queue: start, stop, listening, playing, pausing and route changes. Stop right after start waits for the start to finish and then closes everything. A sound is played only while the engine runs; sound that arrives while it is stopped waits in the player.
- A start that fails after the iPhone's audio session is active stops the engine and deactivates the session, so other apps get their audio back.
- Each spoken sentence ramps its volume up over 200 ms, because the echo canceller needs about that long to settle (R14).
- Barge-in is the web's rule: 400 ms of speech by the speech detector. It stops the voice at once, drops the sentences queued and returns to `listening`. If the words turn out empty, the dropped sentences are read again (a false barge-in).
- The engine pauses when the microphone is closed and nothing plays, so the microphone indicator goes off. It also pauses while voice mode is paused, so "The microphone is off" is true. The device voice keeps writing into the paused player, and none of it plays until voice mode resumes. While the bot speaks without the speech detector, the input runs because voice processing joins input and output, and its samples are dropped (D-NAT-182).
- Premium audio from the server plays through an `AVAudioPlayerNode` on the same engine. The device voice (`AVSpeechSynthesizer`) is routed into the engine with `write(_:toBufferCallback:)`, so the echo canceller hears it too.

The audio session for voice mode is `.playAndRecord` with the voice-processing mode, speaker by default, Bluetooth headsets allowed.

S513 (N12) proves full duplex on a real iPhone and Mac: barge-in fires on the person's speech and never on the bot's own voice from the speaker, the level calibration matches the web's thresholds, and first sound arrives within budget.

### Leaving the app ends voice mode

| Event | iPhone | Mac |
|---|---|---|
| The app goes to the background, the screen locks | Voice mode ends: the microphone closes. A sentence already playing finishes as read-aloud, then stops. The one exception is a CallKit call (below, D-NAT-097) | (screen lock, sleep) Voice mode ends |
| The app is briefly inactive (Control Center, a banner pulled down) | Paused: "Paused. The microphone is off." Resumes when active | |
| Botroom stops being the active app | | Paused, as the web's hidden tab: "Paused while Botroom is in the background. The microphone is off." Resumes when active |
| The conversation leaves the screen (back, another bot, the window that holds it closed or minimised, ⌘H) | Ends | Ends; minimising another Botroom window does not end it |
| A call or another app takes the microphone | Ends: "Voice mode stopped because a call or another app took the microphone." | |
| Typing in the composer | Paused, resumes when the box is empty ([22](../../blueprint/22-voice.md)) | Same |
| Stop (`■`), Esc, ⇧⌘D again | Ends at once from any phase | Same |

A backgrounded iPhone app has no business holding a microphone, and the household must be able to trust that a phone in a pocket never listens (B6). The app requests background audio only for a CallKit call, where the system's call screen and microphone indicator show that it listens (D-NAT-097). Errors end the mode with the reason and one button to the place that fixes it, and the mode never restarts itself ([22](../../blueprint/22-voice.md)).

### The microphone is asked for once, with the reason first

The first time the person taps the mic (or ⌘D, or Voice Mode), a one-line card appears above the composer before the system prompt: "Botroom hears you only while the strip says Listening, and sends what you say to {destination} to turn it into text." with **Continue**. Continue shows the system's permission prompt, with the usage string from [08](08-the-mac-app.md). While the prompt is open, the strip says "Waiting for the microphone".

If permission is refused, the strip says "The microphone is off for Botroom." with **Open Settings** (the app's page in iPhone Settings; System Settings → Privacy & Security → Microphone on the Mac). It never asks again on its own.

If the account has no usable dictation provider, the strip says the web's sentence, such as "Dictation needs Groq Whisper set up.", with the reason and **Open Voice settings** (D-NAT-168), which opens Tools → Voice in the app, where the key's link, steps and test are ([22](../../blueprint/22-voice.md), D-NAT-174).

## A call is voice mode started by a ring (N12b)

When you answer a [bot call](09-the-iphone-app.md#a-bot-can-call-this-iphone-n12b-n12c), the app starts voice mode for that conversation. The call record tracks the ring and answer. Realtime audio travels over a separate WebSocket. The original CallKit design follows.

| What | In a call | Why |
|---|---|---|
| Who owns the audio session | CallKit. The app starts its voice-processing `AVAudioEngine` in `provider(_:didActivate:)` and stops it in `didDeactivate`, as the companion app does (`CallKitActions.swift:68-89` at `d50aae65`). The engine is never configured before `didActivate` | CallKit activates and deactivates the session around the call; an engine started earlier loses its input (D-NAT-097) |
| The route | The system's call routing: receiver or speaker, Bluetooth headsets and AirPods, configured in `CallCoordinator.swift` with `.playAndRecord`, `.voiceChat`, and `.allowBluetoothHFP` only (no `.allowBluetoothA2DP`) | Keeps both AirPods playback and microphone capture on HFP instead of falling back to the handset mic |
| Locked and background | Voice mode keeps running while the iPhone is locked or Botroom is in the background, with `UIBackgroundModes` `voip` and `audio`, for the call only | The system's call screen and microphone indicator are the visible "Listening" ([22](../../blueprint/22-voice.md)) |
| Before unlock | When Botroom App Lock is off, voice connects immediately on the lock screen using the `AfterFirstUnlock` session. When App Lock is on, the device voice (`AVSpeechSynthesizer`, offline) says "It's {bot}. Unlock your iPhone to hear it." once, and the session starts as soon as protected data becomes available | Hands-free check-in calls work on the lock screen by default, while App Lock keeps the unlock boundary before bot speech plays (D-NAT-096) |

Everything else is voice mode's: the thresholds, barge-in through the echo canceller, the acknowledgement, 30 s of silence ending the mode, and Stop. Hanging up ends voice mode and closes the microphone; ending voice mode by silence or Stop ends the call. A needs-you call says the card's eyebrow and title and shows the card on screen, and the person taps it; a spoken yes never decides a card (D-NAT-098). A done call reads the reply under read-aloud's rules, then listens. The monthly speech limit applies to an answered call as to voice mode (D-256, D-NAT-100).

Use S523 to check first sound after unlock, interruption on the speaker and AirPods, and unlock notifications on a locked iPhone. A server test cannot verify these steps.

## Audio is never kept

- The recorder writes AAC to a file in the app's own caches directory with complete file protection, because the encoder needs a file. The file is read into memory and deleted when the recording ends or is cancelled, and any file left there is deleted at launch. A recording kept for Retry stays in memory only (D-NAT-168). Nothing is written to the app group, iCloud, Photos or a backup.
- The server stores no recording ([22](../../blueprint/22-voice.md) privacy). The transcript becomes ordinary draft text and follows the conversation's rules.
- Premium read-aloud audio is held in memory only, for the sentence being played and the ones queued, and released on Stop. It is never written to disk (D-254).
- Logs carry sizes and timings, never text or audio.

## Direct realtime providers are rejected (D-NAT-034)

The apps connect to Botroom. The server chooses the provider and holds its key. This still follows D-NAT-034 even when the server connects to a realtime provider.

## Where each part lands

| Rung | What voice gains on the apps |
|---|---|
| N6 | Dictation on both apps: hold and tap, the strip with its destination, `audio/mp4` upload through the v1 operation, permission priming, ⌘D on the Mac |
| N12 | Read-aloud (device voice and premium), the player, automatic reading (D-NAT-175); voice mode with the ported `VoiceSession` in a bot's conversation and in a group, barge-in on one voice-processing engine, the listening and speaking poses (D-NAT-069, D-NAT-182); ⇧⌘D and ⇧⌘R on the Mac; S513 |
| N12b | Voice mode inside a CallKit call on the iPhone: the engine started by CallKit, the unlock line, running while locked (D-NAT-096, D-NAT-097); S523 |
