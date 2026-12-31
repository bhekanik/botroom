# Use native approvals

Enable this only when you want Botroom to forward supported native Codex or Claude Code permission requests to the owner UI. The default remains safe-deny. Local command approval was exercised with installed Codex 0.166.0, and an exact Write approval with Claude Code 2.1.314. Other versions still need verification.

## Opt in on both sides

1. Add `"approvals": true` to the worker's owner-managed JSON config.
2. During owner enrollment, include `approval:native` in that worker's capability allowlist and grant only the intended bot IDs.
3. Restart the worker and confirm its online inventory includes `approval:native` in Computers.
4. Keep the native engine, workspace, and authentication grants in place. All are still required; a model job cannot grant approval capability.

Both the worker's local opt-in and the owner's enrollment grant must be present. Old workers do not advertise the capability, so a mixed-version worker stays deny-by-default. Stop and settle active native jobs before downgrading the coordinator or worker.

## Review and decide

When an opted-in native job requests permission, Botroom persists a card in the selected chat. Expand **Show exact action** to inspect the request details, original worker, workspace, native session, and job expiry. Choose **Run once**, **Don’t run**, or **Cancel task**. The card is nonmodal; after the current model turn settles, you can still use the composer for other work. Native model-tool calls in the same chat are still sequential, so this is not a general parallel-chat scheduler.

An allow or deny applies to that one action. Botroom binds the decision to the canonical complete review payload and a SHA-256 fingerprint. It rejects changed/stale requests and changed repeat decisions. Repeating the same decision is idempotent. The owner-only `POST /api/v1/approvals/:approvalId/decision` operation is not a model tool.

Codex supports exact local command requests and file-change requests with complete started-item diffs. Explicit `local` environments and older omitted environment IDs are supported; unknown environments, network/stdin requests, broader permission grants and missing/oversized reviews deny safely. Claude uses the installed CLI's manual permission mode and host-control stream, returning the original tool input unchanged and no permission updates. Denial interrupts the native task rather than allowing it to find another route.

The native request payload is limited to 16 KiB and is never truncated for review. Botroom accepts at most 32 approval requests per job and 100 pending requests globally. At those limits it cancels the affected job rather than silently dropping a request.

Each persisted approval records `id`, `jobId`, `generation`, `workerId`, `fingerprint`, `payload`, `status`, `decision`, `acknowledged`, `review`, `checkError`, `released`, `created`, and `updated`. The canonical fingerprint covers the full payload: job, generation, workspace, deadline, engine, request kind, native request ID, session ID, and exact request details. The worker journals each request before sending it and retains durable replay fences. It compacts older acknowledged settled details while retaining the newest 256 and all uncertain/pending work; see [worker retention](workers.md).

## Decide from WhatsApp

If you linked WhatsApp, you can also react with a thumbs up or down, or reply `approve` or `deny`, there to an approval from a bot you own. See [answer an approval or a question](whatsapp.md#answer-an-approval-or-a-question).

## Retry a failed native check without running the action

If classification or a required audit fails, the exact action stays pending with a persisted check error.
The card says “Not run. Botroom couldn't check this action.” and offers **Try again**.
**Don’t run** and **Cancel task** remain available. Ordinary allow, coordinator ticks, restart and worker reconnect cannot clear the hold.

**Try again** checks the saved action against current ownership, worker authority, generation, native session, policy, access and expiry.
It preserves the exact payload and fingerprint. It records the check without using a capability or sending an allow frame.
If the check passes, the refreshed card offers a separate **Run once** decision against that review’s revision.
If the check fails, the card keeps its action and error. If policy denies the action, retry cannot turn that denial into an allow.
An expired action cannot resume. Cancel its task to stop waiting.

The coordinator commits required audits before it makes an approval dispatchable.
An owner allow first saves a durable hold, so an audit failure or process restart cannot restore the old allow path.
Older pending or unacknowledged allow rows without a recorded check enter the same hold and can be rechecked.
An old unacknowledged allow may have reached its computer. Its card says that the earlier decision is uncertain and asks for a new check.
A possibly sent allow is tracked separately. A later context change invalidates that decision without claiming that its action was not run. Lost authority also cancels the task.
See [the HTTP contract](http-api.md#native-recheck-never-runs-the-action) for retry identity and receipt recovery.

## Approve a scheduled task

When you ask for a reminder or a schedule in your own words, such as “remind me to shower every day at 7am,” Botroom saves it without a second approval. The server decides from your message, so a model cannot claim that you asked. The chat shows the saved reminder or schedule with **Undo / Pause reminder** or **Undo / Pause schedule**.

If the bot read mail, a web page or anything else from outside while it answered, Botroom saves only a plain reminder. A plain reminder posts its text and cannot run tools or call you. Any other schedule from that reply shows a card.

If timezone is missing, choose a city/timezone from the in-chat dropdown or use **Use this device’s timezone**, then select **Save & continue**. Saving the preference and creating this already-requested reminder happen atomically. Save it once; subsequent daily reminders reuse it. A newer preference cannot be silently overwritten by a stale card. Cancel or Stop invalidates an unanswered request.

You also get a card in a group chat, when the bot suggests the schedule itself, when an access rule says to ask, or when the reply used a secret. On the card, review the prompt, recurrence, timezone and next runs, then choose **Change it** to save the schedule or **Don’t change** to refuse it. Approval adds no worker/account grant. Existing pending proposals are not retroactively approved by the direct-reminder feature. To stop future occurrences, switch the schedule off under **Schedules** in the bot panel's **Work** tab. Results appear in Botroom. A schedule with **call me** delivery also rings you. Bots can offer a timezone-change card with `request_workspace_timezone`, but only an authenticated human can save a new preference.

Schedule approval uses its existing immutable persisted proposal ID and one terminal decision; it does not reuse or broaden a native action fingerprint. Standing rules use separate typed policy cards, not native or schedule cards; see [the policy contract](action-policy.md).

## Continue independent work

Typed file and command policy reviews and narrow standing rules are separate ([policy contract](action-policy.md)). They do not turn native callbacks into standing approvals. Deferred typed command/file jobs also use automatic result delivery. See [Safety](safety.md) for edit/test/revocation steps and candidate limits; this is not a deployed-U2 claim.

The native job returns promptly as `waiting_approval`. It retains its original absolute deadline, which is at most ten minutes and does not extend while it waits. The owner decision is revalidated against the job, worker, generation, native session, capability grants and deadline before delivery. A decision is retried durably to the same worker and generation.

Declare job prerequisites with `dependsOn: ["<existing-job-id>"]` when submitting a worker command, native-agent or file job. The list accepts at most eight existing jobs in the same bot and chat. A dependent job waits until every prerequisite completes successfully. A failed, cancelled, or `needs_review` prerequisite cancels its dependent without dispatch. This is explicit dependency tracking, not automatic dependency inference or a general workflow scheduler.

A paused native process keeps its worker slot and reserves its configured workspace until the native job settles, including after approval. Do not run conflicting writes in that workspace. Independent work can proceed on another eligible worker or a nonconflicting workspace when capacity permits. There is still only one active native job per engine per chat. Workspace IDs are logical owner-defined scopes, not OS filesystem locks; Botroom cannot detect a person's external edits, aliases, or writers outside its job records. If an approval arrives while another active job conflicts in that workspace, Botroom cancels the approval-requesting job rather than grant potentially conflicting access.

After a bot-submitted native job settles, Botroom can submit its result to the original chat within the original request's persisted absolute deadline. The collapsed automatic task result retains that root's tool budget. Waiting, retries and coordinator restarts cannot grant another ten minutes. Legacy pending records are clamped to their exact original root, never a newer owner turn. Manually submitted jobs remain inspectable under **Recent jobs** in the bot panel's **Computer** tab; they do not invent a new bot request.

If the original request has ended when the job settles, Botroom starts no model turn and gives no new budget. It keeps the result as a late result and tells it once, as data, to your next request in that chat (D-558). Only the job's requester is told: other people in a group chat never see it, and it is never a chat message. If the job read outside content, that next request is marked untrusted, as an on-time result would mark its own. A job that has not settled when its request ends becomes `needs_review`. Open **Recent jobs** in the bot panel's **Computer** tab to inspect the retained job and output. Send a new request if you want more work; the old result cannot renew its own authority. Admission rechecks the original context after asynchronous waits and model configuration.

## Recover safely

- A coordinator restart or ordinary socket loss can preserve a live paused native process. Botroom replays the exact pending card or the same decision to its original worker/generation.
- If a recovered bot tool receives the native result inline, Botroom does not also submit a duplicate automatic result turn.
- A worker restart loses the in-memory native approval callback. Botroom marks unsettled work `needs_review`; it does not replay the native process or migrate its session.
- Denial interrupts the affected native task. Other independent authorized tasks remain eligible.
- **Stop** cancels the chat task tree and invalidates pending approvals. It starts no turn for a waiting result. Your next request in that chat is told once that the task was stopped: that it did not run, or, if it was already running, that its effect is unknown, and that any card for it is cancelled (D-592). A late result that was already waiting stays. **Cancel task** cancels the selected job and its declared dependent work.
- **Stop** after the turn has finished still ends the work the turn left waiting, such as an approval card or a queued command, but only in a chat nobody else sees. In a group chat it leaves other people's waiting work alone (D-558).
- Expired, revoked, stale, changed, or post-cancellation decisions cannot grant permission. Inspect uncertain native effects before starting a new job.
- A late result is never retried automatically. The bot is told not to continue the earlier request's remaining steps unless you ask. Inspect its output under **Recent jobs**.

This remains `trusted-host` execution. A same-user command can access files and credentials available to that account; approval forwarding is not vault isolation or a guarantee that arbitrary code obeys semantic limits. No deployment, source publishing, real credentials, data reset, or new cloud service is part of this local feature.

## Verify the limits

The deterministic checks are in `test/trust/approvals.test.ts`, `test/workers/approval-worker.test.ts`, `test/trust/approval-runtime.test.ts` and `test/workers/native-approval-adapters.test.ts`; the authenticated route is covered in `test/http/server.test.ts`. The browser fixture `scripts/serve-approval-fixture.ts` exercises a real local runtime, paired WebSocket, and disposable synthetic Codex process without model cost. It is not installed-agent proof.

For an opt-in real subscription check, run this from the project directory with the actual binary path:

```sh
BOTROOM_NATIVE_LIVE=1 BOTROOM_APPROVAL_ENGINE=codex \
  BOTROOM_CODEX_BINARY=/absolute/path/codex npm run test:approvals-live
```

Use `BOTROOM_APPROVAL_ENGINE=claude` and `BOTROOM_CLAUDE_BINARY=/absolute/path/claude` for Claude. The check uses real bot reasoning and an installed agent, requires B to finish before granting A, and verifies a disposable file and automatic result continuation. Its automated owner fixture only approves the exact requested temporary-file command or Write input; unexpected proposals fail closed. It retains scoped diagnostic app data, evidence and native session history.
