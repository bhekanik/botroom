# Scheduled runs stay `running` in `schedule_runs` and `schedule_deliveries` after the underlying run completes

Status: open.

## Problem

On 2026-12-24, two scheduled runs started immediately after a coordinator restart and reached `runs.status = 'completed'` at their 10-minute deadline with no `run_outcomes` row recorded. Both corresponding rows in `schedule_runs` and `schedule_deliveries` remained in `status = 'running'` for four hours until the next coordinator restart, when `resumeAtBoot` in `server/conversation/turn/recovery.ts` called `deliverSchedule` and moved them to `awaiting_outcome`.

Because those rows stayed `running` across the live session, release rehearsal reported them as changed existing rows on `start 1` and held the release.

## Next step

Inspect the run-completion path for scheduled runs that hit their deadline without recording `run_outcome` (`server/conversation/turn/run-tracking.ts`, `server/work/schedules/schedule-runs.ts`, and `server/conversation/turn/recovery.ts`). Make sure `schedule_runs` and `schedule_deliveries` settle out of `running` when the underlying run finishes instead of waiting for a restart.
