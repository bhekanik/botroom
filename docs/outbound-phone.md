# Connect outbound phone calling

Let your bots place real outbound phone calls on your behalf (booking a table, confirming an appointment, or chasing an order) with an exact pre-call approval card in chat before every dial.

## Connect a phone provider

Open **Settings > Tools > Phone** and choose a provider:

1. **Vapi (recommended for BYOC carrier caller ID and live call controls):**
   - Import your carrier number (such as a Twilio voice number) in the Vapi dashboard.
   - Paste your Vapi private API key under **Settings > Tools > Phone** (`POST /api/v1/phone/key`).
   - Select your outbound caller ID from the synced number list (`GET /api/v1/phone/numbers`) and save a `transferNumber` (`POST /api/v1/phone/settings`) so you can take over a live call on your own phone.
2. **AgentPhone (fast US/Canada setup):**
   - Enter your email to request a verification code (`POST /api/v1/phone/agentphone/signup`), then submit the OTP (`POST /api/v1/phone/agentphone/verify`). Botroom provisions a number and encrypts the returned API key in your account vault.
   - Or paste an existing AgentPhone key directly via `POST /api/v1/phone/key`.

| Provider | BYOC caller ID | Live listen | Mid-call whisper | Instant takeover |
| --- | --- | --- | --- | --- |
| `vapi` | Yes | Yes | Yes | Yes |
| `agentphone` | No | No | No | No |

Twilio Direct is unavailable. If you used it before, Botroom keeps your selection until you choose Vapi or AgentPhone. Changing providers leaves your transfer number and disclosure drafts unsaved. Choose **Save preferences** to apply those edits.

Botroom encrypts provider API keys per account under `outbound-phone:<provider>` (`server/voice/outbound-phone.ts`). Keys never appear in transcripts, settings responses, or logs.

## Place a call and approve the card

Ask a bot in a private 1:1 chat to place a call, for example: "Call Dishoom at +442079460958 to ask if they have a table for two at 7pm. Do not book yet."

1. The bot invokes `phone_call_outbound` (`server/work/call-tools.ts`) with `toNumber`, `calleeName`, `goal`, optional `allowedDetails`, `canCommit` (defaults to `false`, inquire only), and optional `initialGreeting`.
2. Before dialing, Botroom checks the owner boundary, rejects unattended or initiative runs, validates E.164 format, and creates an exact one-shot Pre-Call Approval Card in chat (`server/policy/outbound-phone-decision.ts`).
3. Review the destination number, goal, commit scope, and allowed details on the card, then choose **Run once** or **Don't run**. The card stays open for 30 minutes after the bot finishes its turn. Only a tap on the card approves the call; a typed "I approve" does not. Outbound calls never accept standing grants or remembered allow rules.
4. Approving the card resumes the same request automatically, spends the one-shot approval (`spendToolCard`), and dials the recipient.

Every call prompt instructs the voice assistant to disclose early that it is an AI assistant calling on behalf of its owner (`DEFAULT_DISCLOSURE_PREFIX` in `server/voice/outbound-phone-rules.ts`, customizable in **Settings > Tools > Phone**).

## Live call controls and history

While a Vapi call is active, open the call banner in chat or **Settings > Tools > Phone**:

- **Live listen:** Streams call audio through the authenticated WebSocket PCM proxy at `/api/v1/phone/calls/:callId/listen/ws` (`server/http/outbound-phone-listen.ts`).
- **Whisper, take over, or hang up:** Sends a control action to `POST /api/v1/phone/calls/:callId/control` (`steer` to whisper guidance into the call, `transfer` to your saved `transferNumber`, or `hangup`).
- **Refresh status:** Polls the provider immediately with `POST /api/v1/phone/calls/:callId/refresh`.
- **Call log:** Lists recent calls and transcripts via `GET /api/v1/phone/calls` (optional `botId` filter).

When a call finishes, Botroom records the status, duration, and transcript from provider webhooks (`POST /api/phone/webhooks/vapi` verified by `x-vapi-secret`, or `POST /api/phone/webhooks/agentphone` verified by `x-agentphone-signature`, capped at 256 KiB and 120 requests/minute in `server/http/outbound-phone-webhook.ts`) with a 5-second background polling fallback (`server/voice/outbound-phone.ts`).

## Safety boundaries and blocked numbers

Botroom enforces these rules outside the model before creating a card or dialing (`server/voice/outbound-phone-rules.ts`, `server/policy/outbound-phone-decision.ts`):

- Only the bot owner in a direct 1:1 conversation can request or approve `phone_call_outbound`. Group chats, shared chats, helpers, and unattended or initiative runs are refused.
- An explicit `deny` rule on `connector_write` for `phone_call_outbound` blocks the tool immediately before any card is created (`server/runtime/tool-wrapper-execute.ts`).
- Emergency numbers and short codes (`999`, `112`, `911`, `111`, `101`, `105`, `119`, `988`, `000`, `110`, `118`, `123`, `1471`, N11 codes) and UK/US premium-rate prefixes (`+44 9xx`, `+44 87x`, `+44 84x`, `+44 70x`, `+1 900`, `+1 976`) are mechanically refused.

## Disconnect and data retention

Open **Settings > Tools > Phone** and select **Disconnect**. Check the provider name and confirm. Botroom removes that provider’s key (`POST /api/v1/phone/key/delete`). Other providers keep their keys. Clearing a conversation removes its `outbound_calls` rows while preserving `outbound_phone_settings` (`server/store/table-classification.ts`, `server/conversation/conversation-clear-tables.ts`).

## Verify locally

Run the outbound phone safety, wrapper approval, and Vapi control tests without placing live carrier calls:

```sh
node --test test/voice/outbound-phone.test.ts test/voice/outbound-phone-vapi.test.ts
```

## See also

- [Governed action reference](action-policy.md)
- [HTTP API operations](http-api.md)
- [Botroom native calling blueprint](native-apps/blueprint/11-server-changes.md)
