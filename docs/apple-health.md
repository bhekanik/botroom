# Connect Apple Health

Sync your Apple Health sleep, heart rate, HRV, body vitals, activity, and workouts into Botroom so your own bots can include morning readiness and daily exercise guidance in private chats and scheduled morning briefings.

## Sync from iPhone (recommended)

1. Sign in to your own server with the latest Botroom app on iPhone.
2. Open **Settings > Tools > Apple Health** and tap **Sync from Apple Health**.
3. Review where your data goes. Tap **Allow sync**, then choose which categories Botroom can read in Apple Health. Botroom never writes to Apple Health.

Your iPhone sends up to 14 days of recent samples to your server. Your server may share health information with its AI providers to prepare fitness summaries. Ask a healthcare professional for medical advice.

When you connect, the app enables sync with `POST /api/v1/apple-health/config` and `{"enabled": true}` before it sends samples to `POST /api/v1/apple-health/sync-pages`. The phone listens for updates in the background. It waits for you to unlock the phone if it needs to read protected data. Signing out stops these updates.

## Push from Health Auto Export or Apple Shortcuts

Use the webhook endpoint when you want to push JSON snapshots from Health Auto Export or an iOS Shortcut without opening the native app.

1. Open **Settings > Tools > Apple Health** on web and select **Generate URL**.
2. Copy the generated `POST /api/webhooks/apple-health/<token>` URL (`brh_` prefix). Botroom shows the full token once; only the last four characters stay visible afterward.
3. Configure your sender to post JSON payloads up to 2 MiB to that URL.

To replace an active URL, select **Rotate URL** and confirm. The old URL stops working immediately. Update the sender with the new URL. To stop receiving data at this URL, select **Revoke** and confirm. Both actions keep saved samples.

Verify the endpoint rejects an unknown token before configuring an automation:

```sh
curl -i -X POST https://botroom.example.com/api/webhooks/apple-health/brh_invalid_probe_0000 \
  -H 'content-type: application/json' \
  -d '{}'
```

Expected response: HTTP `404` with `{"error":"Webhook endpoint not found."}`.

## What bots can read and record

| Tool | Actions | Sink and class | Scope |
| --- | --- | --- | --- |
| `apple_health` | `today`, `sleep`, `trends`, `workouts`, `pillars`, `status` | `local_read`, private | Private 1:1 chats and scheduled morning briefings (in `CORE_TOOLS` and the initiative read-only allow-list) |
| `apple_health_checkin` | Ratings from 1 to 5 (`stress`, `soreness`, `energy`, `mood`), `workoutRpe` from 1 to 10 with `workoutStartAt`, and `notes` | `state.change`, private | Private 1:1 chats only (excluded from initiative runs) |

Both tools enforce account-scoped privacy (`assertPrivate`) and are refused in shared or group chats. Every calculation runs deterministically in `server/connectors/apple-health/` before the model sees the result:

- Sleep staging uses an 18:00 D-1 to 18:00 D local window with winner-takes-night source selection and nap-safe efficiency (`server/connectors/apple-health/sleep.ts`).
- Overnight HRV filters readings to the sleep window, keeps `rmssd` and `sdnn` in separate rolling baselines, computes `ln(HRV)` 7-day versus 60-day smallest worthwhile change (SWC), and excludes nights that the 28-night median/MAD check flags as body strain (`server/connectors/apple-health/vitals.ts`).
- Training load computes Edwards TRIMP (Z1 `0.3`), CTL/ATL/TSB/ACWR, a 10-day layoff guard before peaking, and conservative missing-wear bounds (`server/connectors/apple-health/training-load.ts`).
- Readiness re-normalises over present signals, withholds a score when primary sleep and vital signals are absent, and feeds a 12-rule daily session selector (`server/connectors/apple-health/readiness.ts`, `server/connectors/apple-health/session-suggestion.ts`).
- The bundled `health-coaching@1.1.0` skill (`server/skills/native-pack.ts`) tells bots how to present the `apple_health` packet concisely in morning briefings.

## Deduplicating Fitbit Air and Apple Watch wear

Botroom preserves `sourceBundleId`, `sourceName`, and `deviceName` across HealthKit change-pages, Health Auto Export, and Shortcuts (`server/connectors/apple-health/normalize-ingest.ts`). It normalises Fitbit app, Google Health, Google Fit, and Sync Solver writes into one Fitbit source bucket and deduplicates overlapping wear (`server/connectors/apple-health/sources.ts`):

- Cumulative metrics (steps, active energy, distance, exercise minutes) use exact interval subtraction in configured source-priority order so overlapping coarse buckets and granular watch bursts never double-count.
- Workouts drop lower-priority auto-detected envelopes that overlap a higher-priority logged workout.
- Sleep and overnight vitals pick one winning source per night and metric.

Adjust per-metric source priority, fitness focus (`general`, `endurance`, `strength`, `longevity`), birth year, or sex under **Settings > Tools > Apple Health**.

## Disconnect or delete stored health data

Open **Settings > Tools > Apple Health**. To stop uploads, choose **Disconnect**. This also revokes the upload link. Apple Health keeps the original records.

- To keep your samples, choose **Disconnect only**. On the web, leave the deletion box empty and choose **Disconnect**.
- To delete your samples, history and Apple Health preferences from your server, choose **Disconnect and delete data**. On the web, tick the deletion box first.
- If you already stopped syncing, choose **Delete synced data**. Choose it again in the dialog.

The apps send `POST /api/v1/apple-health/disconnect`. With `deleteData: true`, the server deletes the account’s samples, daily summaries, baselines, check-ins and Apple Health preferences.

Your server rejects further uploads until you connect again. Saving your fitness preferences leaves sync off. Past chats can still contain health information.

Clearing a conversation never deletes Apple Health tables. `server/store/table-classification.ts` marks all eight `apple_health_*` tables as `KEEP`.

## Verify locally

Run the connector, policy, and bundled-skill tests without spending model tokens:

```sh
node --test test/connectors/apple-health.test.ts \
  test/policy/initiative-read-only.test.ts \
  test/skills/native-pack-versions.test.ts
```

## See also

- [Governed action reference](action-policy.md)
- [HTTP API operations](http-api.md#settings-and-services-operations)
- [Built-in skills](native-skills.md)
- [Native Apple build and TestFlight release](../apple/README.md#release-to-testflight)
