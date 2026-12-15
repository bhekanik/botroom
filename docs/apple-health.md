# Connect Apple Health

Sync your Apple Health sleep, heart rate, HRV, body vitals, activity, and workouts into Botroom so your own bots can include morning readiness and daily exercise guidance in private chats and scheduled morning briefings.

## Sync from iPhone (recommended)

1. Install Botroom on iPhone (Household TestFlight build `202612091231` or newer).
2. Open **Settings > Tools > Apple Health** and select **Sync from Apple Health**.
3. Grant read access in the iOS Health prompt. Botroom requests read-only HealthKit access and never writes records back to Apple Health.

Botroom uploads an initial 14-day window to `POST /api/v1/apple-health/sync-pages` and installs `HKObserverQuery` background delivery on iPhone. When a background wake runs while the phone is locked, Botroom defers the read until `UIApplication.protectedDataDidBecomeAvailableNotification` fires on unlock.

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
| `apple_health_checkin` | Subjective 1-5 ratings (`stress`, `soreness`, `energy`, `mood`, `illnessFlag`, `notes`) | `state.change`, private | Private 1:1 chats only (excluded from initiative runs) |

Both tools enforce account-scoped privacy (`assertPrivate`) and are refused in shared or group chats. Every calculation runs deterministically in `server/connectors/apple-health/` before the model sees the result:

- Sleep staging uses an 18:00 D-1 to 18:00 D local window with winner-takes-night source selection and nap-safe efficiency (`server/connectors/apple-health/sleep.ts`).
- Overnight HRV filters readings to the sleep window, keeps `rmssd` and `sdnn` in separate rolling baselines, computes `ln(HRV)` 7-day versus 60-day smallest worthwhile change (SWC), and excludes flagged illness and 28-night median/MAD body-strain nights (`server/connectors/apple-health/vitals.ts`).
- Training load computes Edwards TRIMP (Z1 `0.3`), CTL/ATL/TSB/ACWR, a 10-day layoff guard before peaking, and conservative missing-wear bounds (`server/connectors/apple-health/training-load.ts`).
- Readiness re-normalises over present signals, withholds a score when primary sleep and vital signals are absent, and feeds a 12-rule daily session selector (`server/connectors/apple-health/readiness.ts`, `server/connectors/apple-health/session-suggestion.ts`).
- The bundled `health-coaching@1.0.0` skill (`server/skills/native-pack.ts`) tells bots how to present the `apple_health` packet concisely in morning briefings.

## Deduplicating Fitbit Air and Apple Watch wear

Botroom preserves `sourceBundleId`, `sourceName`, and `deviceName` across HealthKit change-pages, Health Auto Export, and Shortcuts (`server/connectors/apple-health/normalize-ingest.ts`). It normalises Fitbit app, Google Health, Google Fit, and Sync Solver writes into one Fitbit source bucket and deduplicates overlapping wear (`server/connectors/apple-health/sources.ts`):

- Cumulative metrics (steps, active energy, distance, exercise minutes) use exact interval subtraction in configured source-priority order so overlapping coarse buckets and granular watch bursts never double-count.
- Workouts drop lower-priority auto-detected envelopes that overlap a higher-priority logged workout.
- Sleep and overnight vitals pick one winning source per night and metric.

Adjust per-metric source priority, fitness focus (`general`, `endurance`, `strength`, `longevity`), birth year, or sex under **Settings > Tools > Apple Health**.

## Disconnect or delete stored health data

Open **Settings > Tools > Apple Health** and choose **Disconnect**. Botroom asks for confirmation before mutating state and separates stopping sync from erasing history:

1. Choose **Disconnect only** (`POST /api/v1/apple-health/disconnect` with `{"deleteData": false}`) to disable syncing and revoke the push webhook while keeping existing health history.
2. Choose **Disconnect and delete data** (`{"deleteData": true}`) to disable syncing, revoke the webhook, and erase all stored samples, daily derivations, baselines, and check-ins for your account.

Clearing a conversation never deletes Apple Health tables: all eight `apple_health_*` tables are classified `KEEP` in `server/store/table-classification.ts`.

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
