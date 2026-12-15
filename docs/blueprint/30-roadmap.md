# 30: Roadmap

## Build philosophy

- Skateboard, scooter, bicycle, motorbike, car. Each rung is a working, released product that lets BK do something new from start to finish. The vehicle words are the metaphor only; each heading states what he can now do.
- Every rung ships through the real release channel: source candidate, environment suite on the VPS, two-start rehearsal when schema or data changes, coherent stopped backup, review gate, idle gate, activation, smoke on both origins, health window, and a named rollback. A merged PR is not a release and a release is not acceptance (D-068).
- A rung is done when its demo is observed on the live release. "Tests pass" is required and never counts alone.
- A rung that changes what a person sees passes the design review (D-758, D-811): its states read against the concept at 1440×900 and 390×844 in both themes, key moments triggered by hand, journeys walked end to end, `/design-review` findings resolved or logged, and a keyboard and screen-reader pass ([03](03-design-concept.md)). Comps approved by BK before the build are needed for a new concept or a central screen; a change to an existing pattern gets the screenshot review after the build, not comps before it.
- At most two new unknowns per rung. A rung that needs a third is split. Spikes run before the rung that needs them and their results are recorded beside the question.
- No invisible foundation turn is left: the old foundation turn shipped inside Rung 1. If a rung needs one, the rung splits and takes a letter (3b) like any other split, and it says why that part cannot carry a user journey.
- Migrations are idempotent, and a release may reshape the schema or drop content in place: the stopped backup is the recovery, not an older release on newer data (D-504, D-784). Credentials and setup survive every release. A rollback is still named before the switch (D-336).
- Stop after any rung and Botroom is a product BK uses that day. Ceremony (CI, packaging, scaffolding) is named and pulled into the nearest useful turn rather than kept as its own.
- Rungs are numbered 1 to 19 in this document, with the letter rungs 2b, 2c, 2d, 2e, 3b, 3c, 3d, 3e, 4b, 7b, 7c, 12b, 14b, 16b and 19b (D-470, D-495, D-505, D-576, D-586, D-588, D-596, D-601, D-669, D-691, D-701, D-710, D-731). The old ladders (conversation 1–7, trust F1/R1–R8, runtime 1–13, memory 0–3, UI 1–5) are retired: their numbers no longer describe a build order, and the same number meant four different things across them. A rung inserted later takes a letter (3b) so every cited number keeps its meaning (D-469).
- No claim is fabricated. A waived check is recorded as `WAIVED_BY_OWNER`, never "review-passed". A failing live eval is a finding, not a reason to rewrite the expectation.
- One release owner per host and one lock. Nobody asks for a merge window (D-477); scope is frozen once a batch gate starts.

## Phase 0: BK-only actions and the spikes that gate rungs

Actions only BK can take. Nothing below them waits on an agent.

| # | Action | Needed by |
|---|---|---|
| A1 | Approve the comps for the screens the next three rungs change: the sidebar with bots only, search and the context strip, and the threshold card, grant sheet, Trust tab and ledger | Rung 1, Rung 2, Rung 3 |
| A2 | Walk the signed-in journeys on the live release with a passkey: a read, a local digest, a scoped send, the dream digest, a constraint proposal, `mxr now` | Rung 3, Rung 5 |
| A3 | Confirm the second household account and who holds it, for cross-account grants and group privacy tests | Rung 3, Rung 8 |
| A4 | Name the first microVM host and give the window to change it. Workbox (formerly Workbox) is the preferred bot-computer host and LinuxBox follows; BuildHost left Botroom on 12 November | Rung 13 |
| A5 | Decide whether the Mac may host a bot computer (a microVM on the Mac) if the sandbox spike fails | Rung 13, Rung 14 |
| A6 | An Apple Developer Program membership and a bundle id, an App Store Connect record and internal testers. Done: TestFlight builds exist (ledger rows 59 to 80, [native release record](../delivery/native-release-20261122.md)) | Rung 19 |
| A7 | Approve an evidence budget or a pruning rule. Retained artifacts sit near the 128 MiB budget and every rung adds screenshots, traces and fixtures | Rung 6, and every user-facing rung |
| A9 | Allow one change on the Caddy host: a site for `*.pages.example.com` with its own wildcard certificate, proxied to Botroom as `botroom.` is. **Allowed by BK on 2026-11-11.** The site exists as a placeholder that answers 404; rung 3b changes it to the proxy ([S85 first result](32-open-questions.md)) | Rung 3b |
| A14 | Release the current worker on the Linux bot-computer hosts. It needs your `sudo` there. It brings the `block_private` egress guard and per-lease egress proxy (D-763, D-379); under D-763 bot-owned computers reach public HTTPS without host allowlists or routine site-grant cards (the browser-vs-shell given-host split applies only to explicit controlled allowlist profiles) | Rung 2b, part B |
| A11 | On your own Mac, turn on Botroom Helper under System Settings → Privacy & Security → Full Disk Access, and Contacts if you want names. Only the person can do this, and each person does it on their own Mac | Rung 3d |
| A13 | On your own Mac, turn on each further source you want for Botroom Helper: Calendars, Reminders, Photos, then Automation for each app and Accessibility. macOS asks for each one, and only the person can answer | Rung 3e, Rung 14b |
| A12 | Record which model routes have a data agreement. Messages hold other people's words, so `messages_read` runs only on such a route or on a local model. A consumer subscription's terms may not count; an API account's data processing terms usually do | Rung 3d |
| A10 | Not needed: BK chose an outside static host for public pages on 13 November (D-700), so Tailscale Funnel stays off. Rung 3c instead needs a credential for the static host (Cloudflare Pages by default), asked for when rung 3c is built | Rung 3c |
| A8 | Decide the data agreements that keep two gates owner-only: Tavily for web search and Deepgram for premium voice. Nothing on this ladder is blocked by them; a second person stays limited until they are signed | standing limit, no rung |

Each spike whose answer can change a rung's design is named here by its question and its number, and no rung has more than two (D-505). [32](32-open-questions.md) keeps the question and each result under that number. A spike marked `(check)` there records evidence inside its rung and is listed in that rung, not here.

| Spike | Why it gates | Needed by |
|---|---|---|
| S37 · Does FTS5 BM25 over BK's real journal find what he means, and what snippet length still carries the answer | Lexical search is the stated design; embeddings stay unbuilt unless this fails (D-210, D-388) | Rung 2 |
| S16 · What is the measured prompt size and cache-hit rate with a frozen core, a summary and a 20k tail on BK's real models | The 10–15% core and the 20k tail are estimates, not measurements (D-201, D-140) | Rung 4b |
| S17 · Do journal entry ids and knowledge citations resolve after a second compaction | A citation that cannot resolve makes a long conversation unusable (D-208, D-211) | Rung 4 (run 2026-11-12; D-652) |
| S15 · Can Pi's `beforeCompact` hook or `conversation.compact(instructions)` take or record a Botroom-written summary without breaking cache placement | The audited summary is Botroom's only if Pi lets it be supplied (D-144) | Rung 4 (run 2026-11-12; D-652) |
| S38 · Does moving retrieved knowledge out of the shared block raise the cache-hit rate and cut the cost of a turn | The retrieved block is built for that saving, and it is unmeasured (D-388) | Rung 4b |
| S42 · Can a staged dream copy be verified deterministically, and what does a verify prove | An unattended pass that cannot be checked makes a wrong belief permanent (D-226) | Rung 5 (run 19 Nov: yes, under a second on 500 notes; it proves structure and provenance, not meaning) |
| S69 · Is pass^k scoring over real model turns stable and affordable enough to gate a release | Not built: no gate spends usage (D-995) | None |
| S68 · Which GenAI semconv revision is pinned, and which span attributes stay safe when the destination host is itself private | Deferred with the spans (D-999) | None |
| S70 · Does the filtered initiative tool set enforce no new authority (no paired-computer jobs, no connected-app writes, no ungranted sends) while allowing own-computer work, granted capabilities, own-account reads and teammate messages | Scoped initiative is a code guarantee or it is a prompt (D-792, D-793, amending D-387) | Rung 7 |
| S77 · For unattended runs, does an explicit "tell the person" tool, with silence as the default, stay quiet and report material changes more reliably than the silent-OK token | The quiet reply is the autonomy contract's promise, and the token is a model habit, not a guarantee (D-387) | Rung 7 (run 2026-11-19: the tool is no better; keep the token, D-837) |
| S71 · Do the round counters hold when two bots are addressed in the same human message | The limits are counted outside the model; the counter must agree with the room | Rung 8 |
| S78 · When several messages arrive within a few seconds, does one batched turn read better than steering each | A room that answers every line separately is the contest rung 8 removes | Rung 8 |
| S79, S80 · Does a one-minute `mxr` read through the job path stay cheap with stable ids, and does a count alone let the bot find exactly the new items | Arrivals rest on a cheap, exact probe and a wake that carries no content (D-495) | Rung 7b |
| S85, S86 · Does a page host work from end to end through the wildcard record, Caddy and Tailscale Serve, and does a page of several files load from a token path in an opaque-origin frame in Chrome, Safari and Firefox | Each page has its own host and its content needs no cookie; both are untried (D-582, D-583) | Rung 3b |
| S96, S97 · Does the bot's own browser get the listing pages that a plain fetch does not, and does the reference task finish with no card and three messages with BK away | The rung is measured by the one task that failed on 12 November 2026 (D-663, D-669). Three is the target for this task, not a cap (D-785) | Rung 2b |
| S92, S93 · Can the helper ask for and keep the Calendars, Reminders and Photos permissions as a background agent, and does a shortcut run from it have a clear result | Each source is a permission the helper must be able to hold (D-598, D-599) | Rung 3e |
| S94, S95 · Can the helper read and press an app's controls without taking the person's focus, with a deny list that holds, and can it hold a script to one app | App control and scripts act on the person's own Mac (D-599, D-600) | Rung 14b |
| S89, S90 · Does a helper started by launchd hold Full Disk Access by itself and keep it, and does `IMsgCore` read the real database on macOS 27 correctly | The permission must not reach a bot's commands, and the reader is reused, not written (D-594) | Rung 3d |
| S88 · Does the frozen copy on the static host answer from the internet only for a public page, and answer 404 at once after it is made private | A public page must not make anything else reachable (D-588) | Rung 3c |
| S81, S82 · Does a goal run that reads a hostile page stay inside its mandate, and does the resume nudge continue the right item without a loop | An unattended run that acts is safe only if its bound holds, and a runtime that resumes work must not redo it (D-571, D-573) | Rung 7c |
| S31 · Does one persistent Chrome keep CDP reachable on guest loopback for agent-browser, and still once rung 11 asserts the host guard | One browser per bot is the desktop's foundation (D-380, D-379) | Rung 9, Rung 11 |
| S28, S30 · Does the host egress guard still cover a container hosted under a different account, and is an uncovered container visible anywhere (BuildHost's uid guard matched an account that was not hosting and still reported dropped packets), and what contains a bot computer on the Mac, where Podman runs in its own VM | A uid mismatch leaves a bot computer with no private-range protection and no sign that it is missing (D-379) | Rung 11 |
| S32 · Do the six typed browse ops keep their meaning when they map to agent-browser's own waits and retries | The op set is the contract; a driver that retries differently changes what a bot did (D-382) | Rung 9 |
| S31 · Is the viewer watchable on a phone through the tailnet, and does takeover pause a native agent's own input | A live view that stutters or lies about control is worse than none (D-381) | Rung 10 |
| S27 · Can TLS terminate for bound hosts only, with a per-computer CA trusted inside that computer and imported into Chrome's store | The placeholder scheme stands or falls on this (D-378) | Rung 12 |
| S29, S72 · Does the current image boot as a microVM on Workbox, and does a home copy between providers keep a signed-in profile | The VM boundary is only useful if the desktop and profiles survive it (D-383) | Rung 13 |
| S20 · Can macOS deny direct outbound sockets for a shell and its children, allowing only a local proxy | If not, the Mac stays approval-only and the card must say so (D-384) | Rung 14 |
| S36 · Do Codex's current approval modes behave as documented after the reported retirement of `untrusted`, and what does Claude's sandbox allow | Native agents run under the engines' own modes, and an unknown asks (D-385) | Rung 14 |
| S61 · Does model-driven selection pick the right skill from its name and description alone across real tasks | Discovery is a claim about behaviour, not about code; the promotion and import checks (S46, S62) run inside the rung | Rung 12b |
| S50, S51 · Does admission hold under concurrent managed invocations, races and unknown usage, and what are the per-provider capability and cost facts | A managed allowance and a provider state machine both rest on admission (D-241, D-432) | None: rung removed (D-991) |
| S64 · Does a per-workload provenance token at the proxy stop a request that read an attacker's key out of a file from using an allowed destination | A binding constrains where a value goes, not which request may spend it | Rung 12 |
| S73 · Can delegation enforce the requester's trust boundary cheaply enough for every delegated call without stripping a specialist teammate's own authorized tools | Boundary enforcement that is expensive gets bypassed (D-386, amended by D-796 and D-831) | Rung 16 (run 19 Nov: yes, under 1 ms at 50 rules) |
| S19 · Can a helper run as its own root run and survive the parent run's deadline in the current execution layer | D-176 makes the helper outlive the turn, and the shipped helper waits inline | Rung 16 (run 19 Nov: yes, D-828) |
| S18 · What does a branch do to journal entry ids and the source index under Pi's copy semantics | A branch that breaks a citation breaks the conversation it came from (D-148) | None: rung removed (D-990) |
| S74 · Can a personal token decide an approval without becoming a second way to grant anything | Scoped tokens are the only way a script can act (D-049) | Rung 2c (run 13 Nov, D-713) |
| S14 · Which recent-auth mechanisms does Better Auth support for issuing and revoking a personal token, and does scope intersection hold through the real transport | A token is only as narrow as the check on every read, stream and download (D-049) | Rung 2c (run 13 Nov, D-713) |
| S75 · Does interrupting a reply mid-sentence feel right while the model is still writing | The loop's timings assume the room speaks after the run (D-255) | Rung 18 |
| S65 · Does a local end-of-turn classifier beat the pitch-and-final-syllable rule on the household's accents, and at what latency | The end of a turn is decided from silence, prosody and the words (D-458) | Rung 18 |
| S53, S55 · Replaced by D-718: the first slice is Swift, not Expo, so `expo/fetch` is no longer in play. The native-apps blueprint owns the sign-in and stream spikes ([16](../native-apps/blueprint/16-open-questions.md)) | Both were the first slice's spine (D-055, D-357, [25](25-ios-app.md)); the native ladder replaces it (D-718) | Rung 19 |
| S56 · Do APNs sends from the VPS reach a TestFlight build in the production APNs environment with token auth | Lock-screen approval rests on the push arriving ([25](25-ios-app.md)) | Rung 19b |
| S100 · How long after a block may a request carry on without asking whether it is still wanted | A request that resumes a week later may no longer be wanted (D-720) | Rung 2e |
| S101 · Does the job transport carry a 25 MiB file from every host, and what does the Library do with a type it cannot show | Handing over a file rests on the transport that today carries a page folder (D-726, D-641) | Rung 2e |

## Lifecycle pilots preserve the working product

D-767 through D-772 add rungs 2f, 2g and 2h without renumbering the existing ladder. D-821 adds rung 2j.
They establish the durable reference, local resource reference, and checked authoring path in [33](33-state-machines.md).
They do not block unrelated work already in flight.
The first two rungs can proceed as independent fixes even while other rung 2e acceptance remains open.
Whole-rung framework acceptance still requires their spike gates and deployed demos.

| Spike | Why it gates | Needed by |
|---|---|---|
| S103 | Select and check pure transitions, the exact dependency pin, canonical state mapping, crash behavior, and snapshot compatibility. | Rung 2f |
| S104 | Prove resource cleanup and effect ordering, then identify which authoring conventions and runtime helpers the real consumers need. | Rung 2g, informs 2h |

## Where the ladder starts

The ladder did not start at the beginning. The following were live on `d84f425554a5` (11 November 2026, source `4ddeefb6`, released by the VPS release pipeline, D-551, after `ea178fb61544` from `ad6e7cd6`): VPS suite 2,146 of 2,153 with seven documented skips, a rehearsal with no schema or row change, 1,669 files at 22,081,197 bytes, both origins 200/401, and 300 s of health with no journal lines. Trust v2 is the only policy path and has no switch (D-549); this release adds the server-run network tools on that path, no Allow rule clearing a network command (D-555) and the four numbers computed and published. The earlier Trust v2 releases added account-wide grants, source links and wrapping phone panel tabs (D-475, D-476). The release tree carries the Workbox host and the host egress guards, which needed no coordinator release. The five older blueprints and the MVP spec moved to `docs/archive/blueprints/` under D-370. The table below preserves the 11 November baseline ([Trust Rung 3](../delivery/trust-rung3-20261111.md), D-473). The [API migration release record](../delivery/api-v1-surface-20261113.md) records the verified release of 13 November.

| Piece | State at that baseline | Where it is specified |
|---|---|---|
| The room, faces and the world | live; 20 faces keep Chrome's main thread at 4.6% against a 10% budget | [03](03-design-concept.md), [04](04-bots-and-faces.md) |
| One conversation per bot | live on the owner's account with the desk switch on; a chat list and New chat still exist for accounts without it (D-152) | [06](06-the-conversation.md) |
| The attention list, push, PWA | live; push carries a bot's name, an id and a count of asks, never text; one notification per conversation (D-612) | [24](24-attention-and-notifications.md) |
| Work items, wake, watches, inbox-watch schedules | live; 14 imported routines were converted to real cadence | [07](07-work-and-autonomy.md) |
| Constraints, constraint proposals, dream digest | live; a constraint suppresses exactly one named schedule | [10](10-memory.md), [11](11-dream.md) |
| Dream, "dream now", "dream all" | live; nightly is off until a preview is confirmed; writes land in canonical notes | [11](11-dream.md) |
| Bounded helpers | live; read-only, inline wait, a report rather than an envelope | [08](08-helpers-and-delegation.md) |
| Groups | live with the privacy fixes; bots answer only when addressed; a member's window is 40 messages / 12,000 characters | [09](09-group-chats.md) |
| Bot computers | live on rootless Podman on Workbox, MacBook and LinuxBox, with a Chrome desktop and six typed browse ops (BuildHost left Botroom on 12 November); every Linux host blocks the LAN, the tailnet and the coordinator through a host egress guard, with hosting in a dedicated account that holds no SSH keys ([C3](../issues/C3-workbox-container-egress.md)); a host on current worker code proves its guard at start or does not host, which all three do (D-568, [changelog](../changelog/2026-11-11-rung11-hosts.md)); all three run the per-bot egress proxy (D-603) | [16](16-bot-computers.md), [17](17-browser-and-desktop-use.md) |
| Native agents | live: Codex over its app server, Claude Code by exact resume, native approvals opt-in | [15](15-computers-and-workers.md) |
| Trust v2 | live as the only path, with no switch (D-549): coordinator-written labels on every job, scoped read and send capabilities that expire by sink, for one bot or all of an account's bots, the server-run network tools decided on the same path, a Trust ledger with the four numbers, and a revocation that retires only what its grant authorised (D-550); the per-bot egress proxy is on at every host (MacBook, Workbox and LinuxBox) | [18](18-trust-and-egress.md), [19](19-approvals.md) |
| Vault and credentials | live: `{{secret:name}}` substituted at dispatch, secret-use review, redaction in every encoding | [20](20-credentials-and-vault.md) |
| Voice | live: dictation, read-aloud, hands-free mode, 13 providers, a monthly speech limit | [22](22-voice.md) |
| Models, cost ledger, caps | live: per-source and overall monthly limits, 80% warn, 100% stop | [13](13-models-and-providers.md), [26](26-cost-model.md) |
| Doctor and the live eval suite | live: failed replies retried on a bounded ladder, nightly check, closed cases kept 90 days | [27](27-doctor-observability-and-evals.md) |
| Delivery | live: manifest releases, `current` symlink, stopped backups of three databases and private files, rehearsal, rollback target | [28](28-delivery-and-operations.md) |

Built and in a release, but not accepted. These are the first things a rung closes, and none of them may be described as working.

| Piece | What is missing | Where it is specified |
|---|---|---|
| Trust v2 | no comps were approved before the build (the `trust-gate` e2e passes, item 1 of the design gate does not); an agent walked it on the live app on 19 November and BK accepted the built screens without a walk (D-1020, ledger row 1); the egress proxy is on at every host (D-603); `capabilityId` is written on a job only when a grant allows it, and the proxy's per-job token checks run on every host (Rung 11, D-578); the four numbers are computed and published for `d84f425554a5`, but every card in the window predates request tying and none carries `dwellMs` yet (D-375 to D-377, D-549; `D-TRUST-028` to `D-TRUST-031`) | [18](18-trust-and-egress.md) |
| Bot computers | the acceptance journey ("a bot opens its browser on its own computer and returns a screenshot" through the live app) has never been walked signed in | [16](16-bot-computers.md) |
| Dream digest, constraint proposals, `mxr now` | in the release, signed-in journeys not walked | [11](11-dream.md), [19](19-approvals.md) |
| Job search | in a release: build `ad88720a9637` carries the Firecrawl search and its Settings section (D-824, ledger row 78). It is accepted on one observed live call and approved comps of its Settings section (D-485). Not walked: it needs BK's key and his wife's sign-in. No live Firecrawl call has been observed, and the Settings section has no approved comps | [14](14-tools-and-connectors.md) |
| Governed actions (U2), bot onboarding (U3) and the attention-and-navigation slice (U4), which are slice names from the old UI ladder | in `main` and released with every merge (D-551). BK accepted each with its rung on 2026-11-25, without a walk (D-485, D-1020): U2 with rung 3, U3 with rung 1 and U4 with rung 2 | [05](05-workspace.md), [24](24-attention-and-notifications.md) |
| The protected executor (A13) | built as designed in stages 1 to 3: the `protected` profile refuses `shell` and `type` at the coordinator and again at the host, `secret_fill` is allowed only there, and `cloud_acquire` with `needs: "credential"` always gets a protected computer (D-308). Stage 4 is open: no independent review of the boundary, no sentinel journey over HTTP, no recorded S33 result, and the in-process sentinel scan covers one fill (`test/computers/secret-fill-card.test.ts`), not every store. A secret still reaches a general computer as a shell argument, by design (D-351). See the [issue](../issues/A13-protected-executor.md) | [20](20-credentials-and-vault.md) |
| The application contract | built: the catalog has 0 legacy rows and 469 rows in all: 240 `v1`, 209 `retired` and 20 `platform` at `b3e5dd223`. The last live conformance receipt served 238 operations (release `bb5dddac5518`, 16 November), before `about_you.forget`; none covers all 240. S48 stays partial (Rung 2d), and a spike stays open even though BK accepted the rung's walk (D-1020) | [23](23-application-contract.md) |

## The ladder

### Where each rung stands

Updated at every merge by the orchestrator of the 25 November evening run; last at `main` after PR #1108. Accepted means a delivery record or a ledger row shows the demo observed on the live release, or BK accepted the rung without a walk (D-1020). A spike or build item named under "What is left" stays open after acceptance. A rung page carries the detail, and the [user test ledger](../delivery/user-test-ledger.md) carries the walks.

| Rung | Status | What is left | Waits on |
|---|---|---|---|
| 1 One conversation | accepted (D-1020) | none | none |
| 2 Find what we decided | accepted (D-1020) | none; rows 29 and 30 retired with the context strip (D-670) | none |
| 2b Give a task and walk away | accepted (D-1020) | Final S97 run on both routes; S98 live check | spike |
| 2c A conversation with curl | accepted (D-1020) | none: the release runs `conversation.sh`, and S9 passed 13 of 13 with `BOTROOM_SERVE_WEB=0` | none |
| 2d Anything the app can do, the API can do | accepted (D-1020) | S48 stays partial; no conformance receipt after `00bf0779` | spike |
| 2e Something in the way | partly built | AU-61 to AU-66 written (#1107): AU-61 is a replay case not yet recorded, AU-62 to AU-66 cite their runtime tests. Left: the time zone and `computer_unavailable` checked on a host after a sudo host release (steps in `docs/computers.md`); S102 measured in a browser | recording, host sudo, spike |
| 2f Closed work stays closed | accepted | none | none |
| 2g Recording error leaves the mic off | accepted | none | none |
| 2h Next workflow follows a pattern | accepted | none | none |
| 2i Recent roster and pins | partly built | Install and walk the iPhone and Mac builds. The iPhone menu order-hold is an accepted gap (D-NAT-148) | BK device |
| 2j Every workflow follows rules | accepted | none | none |
| 3 The threshold is the only door | accepted (D-1020) | none | none |
| 3b A page, not a wall of text | accepted (D-1020) | S85 end-to-end result | spike |
| 3c A public page | parked | Parked by BK (D-1001); D-700 stays the design | BK |
| 3d Messages on the Mac | not built | Botroom Helper, `messages_read`, S89 to S91; Full Disk Access on the Mac (A11) | code, Mac, BK grant |
| 3e Mac calendar, reminders, photos, shortcuts | not built | Five tools on the helper; S92, S93; the Mac permissions (A13) | rung 3d, BK grant |
| 4 Conversation never runs out | accepted (D-1020) | none | none |
| 4b Small core, About you correctable | built | Why and Forget, the frozen core, `result_read`, the journal sweep (#1104) and tools loaded on demand (#1106, D-1070 to D-1074) are live. Left: live cache numbers for S16, S38 and S76 | live measurement |
| 5 Dream never makes a belief permanent | built | Inferred-fact proposals (D-1002 to D-1009); inputs from the journal, work outcomes, files and helper reports; supersede and retire for notes with a byte-for-byte Undo; verifier check 3 (#1106, D-1080 to D-1082). The other kinds stay unbuilt by D-1002. Left: a night observed on the live release | live observation |
| 6 Measured before I live with it | accepted (D-1020) | The replay gate runs in every release (D-995 to D-998). S43; spans and the numbers page are deferred (D-999) | spike |
| 7 Unattended run keeps its boundary | built | Reasons on rows, delivery endings and the named suppression rule (#1101); S59's overwrite fixed (#1104, D-1060). Left: the S77 recheck needs live model use; a week of real failure rows | live use, time |
| 7b Something arriving wakes my bot | built | Mail and calendar arrivals (#1102), standing actions with Undo, the whole-inbox offer and `mxr` and To Do probes (#1106, D-1065 to D-1069). Gmail asks for `gmail.modify` at connect (D-1066), so a standing mail action needs a reconnect. Left: S80; S79 on a paired Mac; the live demo | spike, live demo |
| 7c Bot finishes what I gave it | partly built | The unneeded-question number (#1100); AU-21 and AU-25 scripted (#1106); AU-20 and AU-24 recorded. Left: S81 with a real goal run; S83 (a week of real marks) | spike, time |
| 8 A group stays a conversation | built | "What this bot saw" (#1104) and the `group:<id>` desk (#1106, D-1085). Counters wait for a bot-to-bot path (D-930). Left: S78 needs a real model | spike |
| 9 One Chrome that stays open | built, not on hosts | Chrome restarts on the same profile (#1107, D-1090; bash 5.2 fix #1108); every computer step is logged (#1106, D-1086). Left: a sudo host release and image rebuild on Workbox and LinuxBox; S34 on a real host | host sudo |
| 10 Watch and take over | built, not on hosts | Take over in place with containment, and `needs_human_login` (#1107, D-1091 to D-1094). Left: the same host release; S31's takeover half on a real host | host sudo |
| 11 One door to my network | accepted (D-1020) | Private range on a host | host sudo |
| 12 Bot never holds the value | partly built | Credential binding, proxy substitution, CA, whole-store byte scan; S27, S33 | code, spike, host sudo |
| 12b A skill I approve | partly built | Recent-first order, a 14-day lapse and change drafts with a diff built (#1104, D-1050 to D-1052). Left: the shared proposal row (deferred until a second non-profile kind, D-1051); S61 scoring on SK-01 to SK-03 | code |
| 13 A wall instead of a fence | not built | microVM provider; S29, S72, S63. No host has hardware virtualization on: Workbox and LinuxBox show no SVM or VT-x | BK (BIOS), code |
| 14 Computers tell the truth | built | Guided Add a computer with one install command, live steps and Try it, and a "last verified" date (#1106, D-1075 to D-1079). S20 passed on MacBook; the Mac stays approval-only (D-1077). Left: the installer does not set up bot-computer hosting (`docs/issues/add-computer-installer-does-not-host.md`); the three-real-jobs check on the live release | code, live check |
| 14b Apps on my Mac | not built | Helper, `app_script`, app control; S94, S95 | rungs 3d and 9, BK grant |
| 15 A direction I can try | removed | Removed by BK (D-990): no branches, no chat forks | none |
| 16 Helper or teammate keeps the boundary | built | Teammate steering, helper memory proposals and one 50-run cap (#1104, D-1045 to D-1047). Left: steering and Stop observed live | live check |
| 16b One gate for provider access and spend | removed | Removed by BK (D-991): no facade, no managed allowance | none |
| 17 | superseded | Moved to rung 2d (D-710) | none |
| 18 The bot answers while it speaks | accepted (D-1020) | Sentence streaming and barge-in are live. Left: the echo test on real speakers; S49, S65, S75 | BK device, spike |
| 19 The app in my pocket | partly built | N4 in-app cards merged (#1097), not yet on a TestFlight build; installed walks of N1 to N3; S504 | BK TestFlight, device |
| 19b Approve from the lock screen | accepted (D-1020) | Device rows 73 to 77; S506, S507 | BK device |

Ordered by what BK can use next and by what the later rungs assume. The room comes first because it is used every hour and needs almost no new machinery. The threshold comes third because every computer rung after it assumes one policy path. Memory and dream repair the relationship before the body of the product grows. Measurement comes before the rungs that change how bots decide, because D-397 makes it a gate. The computer programme then runs from interface to visibility to isolation to host truth. Branches, delegation, the contract, voice and the phone follow. The contract does not wait: the conversation by API is rung 2c and the rest of the API is rung 2d, both straight after rung 2b (D-701, D-710). The iOS app is the next client, and it is built on that API. From rung 2c on, a rung adds its capability to the API and never to the legacy router (D-702).

Each rung is one released product. Nothing here is a component list.

## Rung 1: I never pick a conversation again

> Changed after this rung was built, 12 November 2026: the sidebar preview is now the bot's last message, and the identity pill is the face and the name (D-661). Both are built in rung 2b, part A. Nothing in this rung is reopened.

> Status, 12 November 2026: released in `6f0b7eac26e4` (source `2b7626b6`); the D-552 data release deleted 62 earlier chats. Every Done-when check was observed by agents except the signed-in walk, which waits for BK (user test ledger rows 22–26).

**Previously:** the desk is live behind a per-account migration switch, and an account without it still has a chat list, New chat and a conversations page sitting beside the same bot.
**Now:** the desk is the only mode. There is no New chat, no chat list and no conversations page; group backing threads, helper threads, delegated children and branches exist and never appear as conversations; deleting the bot is the only reset.

**Promise:** "I open a bot and I am back in our conversation. Nothing ever asks me to choose one."

**Build:**
- Remove the `deskMode` branches and every chat-create path from the workspace: sidebar rows, the header menu item and shortcut, the conversations page (D-372, D-130, D-132). `/b/$botId/chats` redirects to the desk.
- Legacy chats stay readable and inert, never continuable, with one line under Technical details saying how many exist (D-132).
- **Clear conversation** is a separate target (D-805), not a feature shipped by this rung. It clears the transcript and journal, offers export first and keeps the bot. Current code, 2026-11-25: built. The sidebar menu item, `POST /api/v1/bots/{botId}/conversation/clear`, `conversation-clear.ts` and `web/e2e/clear-conversation.spec.ts` do it ([04](04-bots-and-faces.md), D-819), and the iPhone and Mac apps drop a cleared conversation's offline copy ([issue](../issues/native-clear-conversation-cache.md), closed 19 November). No live acceptance is recorded. Deleting the bot is still owner-only, requires the exact name and forgets its computers and homes (D-127, D-399).
- Audience boundaries replace the chat list: one conversation per (bot, audience), where audience is `account:<id>` or `group:<id>` (D-129).
- Migration on a copy of the three databases first; `/api/state` keeps its shape so an older client still opens ([02](02-data-model.md)).

**Design:** the sidebar becomes bots only. The eye lands on a bot's face and name, and its one preview line reads "One conversation" or the last thing said. The affordances that asked a person to manage chats disappear rather than grey out. Opening a bot is one click from anywhere, including the phone's back gesture. Empty state: a bot with nothing said yet is its face and the composer, not a "start a chat" button. The key moment is the first visit after the switch, and it should feel like nothing happened.

**New unknowns:** none. The migration was rehearsed twice (`8d2e7bf023b3`, `378b8c7ba3db`).

**Demo:** sign in on the live app; every bot opens its one conversation; no New chat anywhere in the sidebar, the header menu, ⌘K or the phone layout; a legacy chat opens read-only and explains why; delete a throwaway bot and confirm its home and computer are gone.

**Done when:**
- No surface creates a second visible conversation, checked in the UI, ⌘K and the phone layout.
- A legacy chat is readable, cannot continue, and says so in one line.
- Bot deletion removes the bot's homes and computers on every host.
- The design review passes. The VPS suite, the rehearsal, the manifest, both origins and the health window pass.

**Left out:** search, the context strip and branches (rungs 2 and 15); an audience switcher for a bot shared with a group; a reset control, which stays rare and exported first.

## Rung 2: I can find what we decided, and I know where I am

> Changed after this rung was built, 12 November 2026: compaction is invisible in the conversation (D-670). The context strip and the compaction record row leave the conversation, the record moves to the panel's Memory tab, and a search result inside a condensed range opens the entry. This is built in rung 2b, part A. The text below describes what this rung shipped.

> Status, 12 November 2026: released in `7b24f5e7bd68` (source `9ab464f0`): search (#366, #371), the context strip and compaction record (#368, D-636), and the since-away card (#323, D-613). Agents observed every Done-when check they can without a passkey; the signed-in walk and the screen-reader pass wait for BK (user test ledger rows 27–31). The outcome measures (searches, opens, time to find) are recorded from this release on.

**Previously:** the timeline is one scroll; search covers chat titles only (`titles.search` behind `/api/chats/search`); a compaction is recorded, a notice sits at the kept entry, and nothing else is legible.
**Now:** search covers the journal, work, artifacts, knowledge, constraints and proposals with matched snippets and citations; a quiet 12 px strip says how whole the conversation is; the compaction record opens as a margin note with its originals.

**Promise:** "I can find what we decided three weeks ago in under thirty seconds, and I always know how much of our conversation is still whole."

**Build:**
- A journal FTS5 index over entry text and a knowledge FTS5 index over title, tags and body, both disposable: rebuilt at boot, after each publish and on demand (D-210, D-206).
- `search(query, {kinds, bot, date, person, project, artifact, limit})` with BM25 ranking, 3 to 6 results per request, 300 to 800 character snippets, and a citation of `knowledge:<id>@<revision>` or `journal:<entryId>` (D-211, D-147).
- Search in ⌘K and on a full page, grouped by bot, kind and date, with filters for bot, kind, date, person, artifact and memory change. Opening a result goes to that entry's anchor; a result inside a condensed range opens the compaction record and then the checkpoint (D-147).
- The context strip: 12 px muted text at the header's trailing edge in three states, Settled, "Getting long" at `warnAt`, and "Condensed · 42 entries" opening the record. `role="status"` with an aria-label; raw counts stay under Technical details (D-145).
- The since-away card at the top of the attention list, built from records: what each bot finished, what waits on BK, and the latest dream row per bot, with no generated summary (D-405, [24](24-attention-and-notifications.md)). History: D-1164 removed the card on 2026-12-02.
- The compaction record: what was covered, what was kept, the reason and the summary. It was built as a row in the transcript (D-143); D-670 moves it to the panel's Memory tab in rung 2b. The table gains the generation it planned against and an audit field, additively, for rung 4.

**Design:** ⌘K stops being a bot switcher and becomes the way into the whole room. Results are quiet rows: kind, bot, date, then the matched sentence with the match in the room's own ink, not a highlight. The strip is 12 px and never a meter; it appears when there is something to say and opens the record where it sits. The eye lands on the matched sentence. Empty state: "Nothing matches that in this bot" with "Search every bot" one step away. When the index is rebuilding: "Search is unavailable for a moment; the index is rebuilding", with no button that lies about progress.

**New unknowns:** whether BM25 finds what BK means on his real journal, and what snippet length keeps an answer (this is also D-210's precondition for never building embeddings) (spike S37); whether the strip should count entries or tokens when a person reads it as "how much is left" (Q130).

**Demo:** search "Westbridge" and land on the entry where the form was discussed; open a result inside a condensed range and see the record with "view originals"; run a long conversation until the strip moves from Settled to Condensed.

**Done when:**
- Every result carries a citation and an anchor, and a result in a condensed range never presents a rewritten summary as the source.
- The three strip states are observed on the live release, with a screen reader reading them once each.
- Keyboard-only search works from ⌘K to the entry.
- The outcome measures in [27](27-doctor-observability-and-evals.md) are recorded from this release on: how often a person searches and jumps, time to find, and the rest of that list. They are evidence for Q39, not a gate.
- The design review and the release gates pass.

**Left out:** embeddings and any vector store (D-210, D-388); cross-account search; "ask your history"; a search result that edits memory.

## Rung 2b: I give a task and walk away

**Previously:** on 12 November 2026 one request, to compare six listings open in browser tabs, took six approval cards, a Terminal command and nine bot messages, never used a browser, and ended with no prices and no recommendation. The same request in Grok Bot took three messages and no approval, and ended with a ranked sheet ([research](../research/grokbot-vs-botroom-same-task.md)).
**Now:** Botroom is a messaging app, and a bot is a colleague. A task that only reads and makes something new asks nothing, and any other task asks once. The bot works on its own computer until the task is done, however long that takes. The conversation shows the request, three bot messages for this task and the result, and nothing that only reports a wait (D-785).

**Promise:** "I ask and I leave, as I would with a colleague. It comes back to me only for something that could hurt or reaches someone else. I come back to a short conversation with the answer at the top."

This rung comes before the features after it, because most of it is rules that were written and not built: fix before adding. It is one rung with one demo, the reference task, and it is built in four parts so that each part can be released and checked by itself (D-691).

**What this rung takes over.** Some of its work changes things that earlier rungs built, and some was listed in a later rung. Each item below is built here and nowhere else, so that nothing is missed:

| From | What moves into rung 2b |
|---|---|
| Rung 1 | The sidebar preview and the identity pill (D-661) |
| Rung 2 | The context strip, the compaction record row, and a search result inside a condensed range, which now opens the entry (D-670) |
| Rung 3 | What a settled card leaves, the lasting-grant line with Undo, and the source chip, which becomes the outside-content mark (D-673, D-674) |
| Rung 4 | The divider at a cut, the amber line of a cut that lost detail, and where "condense earlier messages" lives (D-670) |
| Rung 7c | The `workItem` scope key, the card that lists a task's crossings, slices, and the stall guard (D-571, D-575). Rung 7c keeps unattended goals |

### Part A: the conversation reads like a chat with a friend

**Build:**
- The default view: one table of every kind of row and its place, the Nerd view switch in Settings → General and in ⌘K, and the "How was this done?" sheet for one request (D-673, D-686, [05](05-workspace.md), [03](03-design-concept.md)).
- The work line, with steps, answered approvals, sources, cost and the model route inside it, in Nerd view and in the sheet (D-659).
- A settled card's three outcomes, the lasting-grant line with Undo, and the outside-content mark in plain words (D-674, [19](19-approvals.md)).
- The sidebar preview as the bot's last message, the pill as the face and the name with one `⋯` control, and a composer with no model chip unless the model was changed (D-661).
- Compaction out of sight: the whole journal in time order, earlier pages on scroll, no row, no fold and no strip; the record in the panel's Memory tab under "What {bot} is reading now"; a search result that opens the entry; a Doctor case for a cut that lost detail (D-670, [06](06-the-conversation.md)).
- Three messages for a task: the plan, one progress note, the result. A wait is never a message, and the read side decides (D-660, D-686, [07](07-work-and-autonomy.md)).
- One push when a task ends and the person is not in the conversation (D-693, [24](24-attention-and-notifications.md)).

**Done when:**
- With Nerd view off, a screenshot of the finished reference task shows the request, three bot messages (the plan, a progress note and the result, D-785), the result's link and the mark, and no tool call, record, cost, token count or model name. With Nerd view on, they are all there, and the sheet shows the same for one reply.
- A conversation that was condensed twice shows every message back to the first, in time order, with no compaction row, and a record from an earlier day never appears under "Today".
- A grant that outlives its request shows one line with Undo in the default view, and Undo revokes it at once.
- A task that ends with the person away sends exactly one push with no text, and a task that ends while the person watches sends none.
- AU-43, AU-44 and AU-52 pass.

### Part B: it asks like a colleague

**Build:**
- The given-address check on server-run `web_read` and controlled allowlist profiles, made by the runtime, with canonical self-redirects allowed (D-677, D-914), `web_read` returning `needs_browser` on non-given URLs when the bot has its own computer (D-833), and the composer's quoted block for a long paste ([18](18-trust-and-egress.md)). Regular bot-owned computers reach public HTTPS directly under D-763 (`egress:public-web`) without host allowlists or routine site-grant cards.
- Create-only tools: the registry field, `sheet_create`, the record of what a request created, inert content, the permission read-back, and "Delete everything this request made" in the Library (D-678, D-680, D-690, [14](14-tools-and-connectors.md)).
- The task card, for a task that needs at least one crossing that asks: one card before any outside read, each line an ordinary capability bound to the task by the `workItem` key, each line showing where it came from (D-664, D-690), skipping connected own-account reads and public-web reads when the bot has its own computer (D-912).
- `browser_tabs` as one fixed script in the worker, with optional host filtering on the Mac (D-665, D-687, D-800).
- A card and its record that say what ran (D-666).

**Done when:**
- The reference task shows no card. The same task with "and email the pick to a friend" shows one card, before anything outside is read.
- After outside content, a composed `web_read` to an unnamed host returns `needs_browser` when the bot has its own computer (D-833) or asks when no bot computer is available; canonical self-redirects on given URLs pass (D-914).
- On a controlled allowlist profile, a shell command to a host that holds only a given address is refused without a capability (S99, D-699); on a regular bot-owned computer under D-763, public HTTPS browsing and shell work proceed without host allowlists or routine site-grant cards while `block_private` blocks LAN/tailnet/metadata.
- The composer sends a paste longer than one line as a quoted block, and a host named only inside it is not a named host.
- A new sheet is created with no card, a formula that fetches is written as text, and a sheet that someone else can see is deleted and asked about.
- AU-40, AU-49, AU-50, AU-53 and AU-54 pass.

### Part C: it works until the task is done, on its own computer

**Build:**
- Slices under one root: the tool budget counted for each slice, a continuation that follows the slice's deadline, a result or an answer that starts the next slice, an expired card that leaves the request waiting, and the stall guard (D-681, D-689).
- The bot's computer as its own: the prompt line that rationed it removed, started on first use, a lease that follows the task, and used before the person's computer (D-682, D-689, [16](16-bot-computers.md)).
- `web_read` that returns `needs_browser`, the reading order with the bot's own browser, limit messages that name the next step, and no limit on page reads (D-663, D-675, D-680, [17](17-browser-and-desktop-use.md)).
- `journal_read`, and the rule that the bot looks back before it says it does not know (D-671).
- A cut that never covers the running request (D-672).

**Done when:**
- A request that needs 25 minutes and 120 tool calls finishes with nobody present, with the same authority and the same outside-content mark in every slice.
- A task that reads 30 pages is not refused for a count, and a page that returns nothing to a plain fetch is read in the bot's browser with no question to the person.
- A fact from before two cuts is found and answered, and the bot does not mention a cut.
- A cut that is due in the middle of a request leaves the request in what the model reads.
- AU-37, AU-41, AU-42 and AU-45 to AU-48 pass, and S98's result is recorded.

### Part D: it ends with an answer, and every release proves it

**Build:**
- The result that leads with the answer, and the comparison procedure in `evidence-research` 1.1.0 (D-662, [12](12-skills-and-procedures.md)).
- `done` checked against the request, and a found answer mentioned, not chased (D-668).
- The nightly real read of each connector, shown in Settings → Tools (D-921, [27](27-doctor-observability-and-evals.md)).
- The reference task in the scenario set, and its cards, messages and attention time in every release record (D-669, [28](28-delivery-and-operations.md)).

**Done when:**
- The reference task's result names a pick, with its reasons and what was not verified, and a task that could not get its prices does not record `done`.
- A connector with an expired sign-in or a switched-off API shows in Connected tools the next morning.
- The release record shows, for the reference task: 0 cards, at most 3 bot messages, and no action by BK after his request.
- AU-36, AU-38, AU-39 and AU-51 pass.

### The rung as a whole

**Design:** this rung removes more than it adds. The gate reads one screenshot of the reference task's finished conversation beside the same task in Grok Bot, at 1440×900 and 390×844 in both themes. The design review passes (D-758, D-811; comps approved by BK first, because this screen is central) ([03](03-design-concept.md)) for: the default view of a finished task; the same conversation in Nerd view, with the work line working, settled and opened; the "How was this done?" sheet; the lasting-grant line; the outside-content mark; the pill and the composer; the Memory tab's "What {bot} is reading now"; the task card; and the result message.

**New unknowns:** whether the bot's own browser gets the pages that a plain fetch does not (spike S96); whether the reference task finishes with no card and three messages with BK away (spike S97).

**Checks recorded before this rung closes:** S98 and S99 ([32](32-open-questions.md)).

**Demo:** open six listings in the browser and give ButlerBot the request of 12 November. No card appears. Close the laptop. A push arrives. The conversation holds the request, three bot messages (the plan, a progress note and the result) and a result that names the pick, with a sheet behind the link (D-785). Turn Nerd view on: the work line appears, with every step inside it.

**Done when:**
- The demo behaves as described on the live release, on the default model route and on the fallback route.
- Every Done-when line of parts A to D is observed on the live release.
- AU-36 to AU-54 pass, and the rung 6 gate passes once rung 6 exists.
- The design review and the release gates pass.

**Every decision of 12 November has a part:**

| Part | Decisions |
|---|---|
| A | D-659, D-660, D-661, D-670, D-673, D-674, D-693, D-686 |
| B | D-664, D-665, D-666, D-676, D-677, D-678, D-687, D-690 |
| C | D-663, D-671, D-672, D-675, D-680, D-681, D-682, D-689 |
| D | D-662, D-667, D-668, D-669 |
| Rung 7c | D-688 |

**Left out:** hiding approvals that the trust model requires; a cap on how many steps a bot may take; a model picker redesign; formatting a sheet beyond frozen headers and one highlight for each row; the helper app, which arrives with rung 3d and then takes over `browser_tabs`.

## Rung 2c: I can hold a conversation with curl

**Previously:** `/api/v1` carries sending a message, state, recovery, invalidations, approval reads and decisions, and Stop. It has no route to open a bot's conversation, read the transcript, or move a file. A client signs in with the password flow and a cookie, and there is no personal token. The web app still calls legacy routes for parts of the conversation, and no check stops it importing server code.

**Now:** a person with a token and `curl` opens a bot's conversation, sends a message, waits for the reply, reads it, sends and fetches a file, and stops a run. The web app does the same things through the same operations.

**Promise:** "I can talk to my bot without the app. The app is one client of the API, and it has no door that I do not have."

**Why here:** BK asked for it on 13 November (D-701). His plan for Botroom puts the headless runner first, and the ladder had it at rung 17. Built here, every later rung adds its capability to the API and not to the legacy router (D-702).

**Build:**
- Personal tokens (D-049, D-704): named, scoped, revocable, for one account, hashed at rest, with a last-used time, 7 days by default and 30 at most. The scopes are `read`, `chat` and `approve`, and each can be narrowed to named bots. This rung ships `read` and `chat`: spike S74 did not clear `approve`, which waits for a lift (D-713).
- The conversation operations that `/api/v1` lacks ([23](23-application-contract.md)): `desk.open`, `transcript.read`, `run.details`, `attachment.upload` and `resource.read`. An operation that rung 2b already shipped on `/api/v1` is not built twice.
- `transcript.read` takes `view=default` or `view=all`. `default` returns the rows that the default view shows, from the one table in [05](05-workspace.md) (D-686), so a client does not keep its own copy of that table.
- The web app's conversation uses only these operations. Each legacy conversation route becomes `retired` in the catalog (D-460).
- The curl journey, `scripts/examples/conversation.sh` (D-703): `curl` and `jq` only, no Botroom code, the token read from a header file. It replaced `scripts/examples/headless-chat.ts`, which is gone.
- A how-to, `docs/api/conversation-with-curl.md`, with the same commands, written for a person who has never seen the code.
- The import check `scripts/check-module-boundaries.ts` (D-400) starts here, with a baseline of the forbidden imports that exist today. The baseline may only shrink (D-702).
- The catalog check refuses a legacy row that is not in this rung's baseline (D-702).

**Design:** no new surface in the room. One page in Settings → Account lists tokens with scope, last used and Revoke. Creating one shows the value once with a copy action, in the same quiet row as a computer's credential. A revoked token's next call says "This token was revoked" and nothing more. A message sent with a token looks like any message of the person, and the "How was this done?" sheet names the token.

**New unknowns:** none open. Spike S74 found that a bot's job can read and use the token, so `approve` and every lift wait. Spike S14 found that Better Auth has no proof of a fresh sign-in, so tokens get their own table, and the scope check holds through HTTP, the event stream and a download (D-713).

**Checks recorded before this rung closes:** S9 and S67, both run on 2026-11-13 ([S9 result](32-open-questions.md#s9-result-2026-11-13), [S67 result](32-open-questions.md#s67-result-2026-11-13)).

**Demo:** in a terminal, in a folder with no Botroom code, BK puts a token in a header file. With `curl` he lists his bots, opens one bot's conversation, sends "What is on my list today?", and reads the reply. He sends a file and asks about it, downloads a file the bot made, and stops a long run. He opens the app and the same conversation is there. He revokes the token and the next call is refused.

**Done when:**
- The curl journey passes against the live release after every release (D-703), and once against a coordinator started with `BOTROOM_SERVE_WEB=0`.
- BK holds a conversation with `curl` by following the how-to, with no help.
- The web app's conversation calls no legacy route, and the catalog shows it.
- A token cannot exceed its scope, a revoked token is refused on the next call, and a stream opened with it ends at once, and the 15 s ping is the backstop (S67, D-713).
- A message sent with a token gives no address and no standing authority until a lift is built (D-704, D-706, D-713), and a test proves it.
- The import check and the catalog check run in `npm test`, and each fails on a new violation.
- The release gates pass.

> Status, 13 November 2026: released. The tokens (#487, D-737), the conversation operations (#489, D-735), the curl journey (#494, D-738), the default view and `run.details` (#496, D-740) and the session-end close (#498, D-741) are live from `3e6a7d66` and `d79df37d` on. The release pipeline ran `scripts/examples/conversation.sh` against the live release of `3e6a7d66`: 13 steps passed in 8 s, with nothing left to clean up. S9 and S67 are recorded in [32](32-open-questions.md). The web app's conversation calls no legacy route (catalog: 16 v1, 229 legacy, 6 retired at `d79df37d`). Open: BK's own walk of `docs/api/conversation-with-curl.md` (ledger row 55). Filed from S9: a request cut by a restart does not resume (`docs/issues/sigterm-mid-run-run-is-not-resumed.md`), being fixed under rung 2b Part C.

**Left out:** the rest of the workspace over the API, which is rung 2d (D-710); a second process for the API (D-040); a product CLI; SDKs; a public API; a browser client on another origin; a long-poll or a reply streamed as text; billing.

## Rung 2d: anything the app can do, the API can do

**Previously:** after rung 2c the conversation, its files and personal tokens are on `/api/v1`. Everything else the app does still goes through legacy routes: bots, memory, skills, computers, schedules, dream, attention, providers, trust, credentials, voice, pages, search, usage and settings. The web app imports hand-written shapes, so a second client would have to copy them.

**Now:** every capability of the app is one operation on `/api/v1`. The web app uses only those operations and only types generated from the contract. A second client can be built against the API alone.

**Promise:** "Anything I can do in the app, another client can do. The app is one client, and the next one starts from the same API."

**Why here:** BK ruled on 13 November that the API must be whole before anything else, because the iOS app is the next client he builds and it stands on this (D-710). This rung is the old rung 17, moved.

> Status, 25 November 2026: live; BK accepted the rung's walk without one (D-1020), and S48 stays open. The catalog `docs/runtime-services/operation-catalog.json` has 469 rows: 240 `v1`, 209 `retired`, 20 `platform` and none `legacy` (counted from the file at `b3e5dd223`; `about_you.forget` is the 240th). The layer, web-layer and module-boundary baselines are empty. Release `bb5dddac5518` passed live conformance on 16 November: it served all 238 canonical application operations, all 562 schemas and 230 paths matched the live API document, 30 workspace reads and the API-only demo passed ([receipt](../delivery/verification/s48-catalog-closeout-20261116/conformance.json)). What stays open is S48, which records 24 lifetime owners and stays partial for remote outcomes, and a conformance receipt for a release after the correction `00bf0779`, which none records. The slice records below are history, each dated; where one says "whole-rung checks remain open", read this block.

> General settings client, live in `15726ee3f2d5` from `825f7aa9`: timezone, automatic naming and Nerd view parse generated mutation receipts. Nullable producer values, separate title/audit counters, pending recovery, audit/Undo and newest-change rollback stay intact. The live Nerd view change/reload/restore passed. Timezone and naming stayed unchanged and retain disposable mutation proof. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-general-settings-20261114.md).

> Doctor client, live in `7394fd08e6d6` from `48c61049`: five outputs and browser methods parse generated results. Incomplete Run now counts fail, and cache/pending recovery stays intact. The live HTTP check verifies the canonical schemas and anonymous/non-owner refusal. Owner overview/detail UI acceptance remains open because owner access is unavailable. Runtime behavior and native rendering stay unchanged. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-doctor-20261114.md).

> OpenRouter client, live in `350dd86601cf` from `e37a782c`: seven methods parse generated results before rendering, cache writes or success. The actual member response and shared-key Models section passed read-only live proof. Saved settings stayed unchanged. Null values, optional evidence, key clearing and recovery retain their meaning. Runtime authority, accounting and native rendering stay unchanged. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-openrouter-20261114.md).

> Custom-provider client, live in `16492852c043` from `b2e6e658`: eight methods parse three generated outputs before rendering, cache writes or success. The actual borrowed-provider response and Models card passed read-only live proof. Saved settings stayed unchanged. Typed inputs, key lifetime, manual-model fallback and explicit retry stay intact. Runtime authority and native rendering stay unchanged. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-custom-providers-20261114.md).

> Ollama client, live in `79adc03e493c` from `34b27f69`: five methods parse complete generated results before rendering or cache writes. The actual disconnected settings and Models card passed read-only live proof. Saved state stayed unchanged. Connected states and mutations retain fixture proof. Address checks, pending recovery, bulk Undo and runtime behavior stay intact. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-ollama-20261114.md). Removed by D-895: Ollama is a custom provider and the five methods no longer exist.

> Usage client, live in `3b4290ee8f81` from `93068413`: four methods parse complete generated reports before rendering or cache writes. The live current/historical Usage screens passed with the release account. Caps and fixed costs stayed unchanged. Mutation and owner-only view proof remain in disposable fixtures. Runtime accounting and native rendering stay unchanged. Doctor owner UI acceptance and whole-rung checks remain open. [Release proof](../delivery/generated-usage-20261114.md).

> Pages app client, live in `733eb693990c` from `e6fbaf07`: seven operations use generated parsing. Valid caches and optimistic Keep rollback survive malformed output. Actual HTTPS parsing, Library’s empty-page state and the saved expiry passed read-only live proof. Mutations keep separate disposable fixture proof. Authority and public-shell APIs stay unchanged. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-pages-20261114.md).

> Library, live in `3395f1076cee` from `3f533b58`: four outputs use generated parsing across Library, artifact filters and both save branches. Uncertain saves retain their operation IDs. The live save/replay/list/remove check passed and preserved original Library and conversation entry IDs. Partial deletion keeps separate fixture proof and its existing anchor retry limit. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-library-20261114.md).

> Connection slice, 14 November 2026: live in `8a6a3898aa4b`, source `b9e3548f`. Advanced and Account passed the live check with validated generated results. Connection settings stayed unchanged. The scoped boundary check covers Connection only. Other schema migrations, whole-slice live conformance, the API-only demo and remaining S48 evidence still gate rung 2d. [Release proof](../delivery/generated-connection-20261114.md).

> Voice client, 14 November 2026: live in `630ff1c122f7`, source `22fe7f1f`. All six settings results and both speech JSON results use generated parsers. Tools, Voice and a provider sheet passed the live read-only check. The scoped checker includes Voice consumers, both cache writers and Tools callers. Other generated-schema migrations, whole-slice live conformance, the API-only demo and remaining S48 evidence still gate rung 2d. [Release proof](../delivery/generated-voice-20261114.md).

> Web search, live in `6838dc6e8548` from `ef464be9`: all five settings responses use the generated parser before reaching Tools, settings, the setup card or cache writers. Eight concrete files have source-pattern controls. The actual HTTPS response, Tools and saved limit fields passed the live read-only check. Other schema migrations and whole-rung checks remain open. [Release proof](../delivery/generated-web-search-20261114.md).

> Home Assistant, live in `f7dd5aced1d3` from `9ca18e57`: read, connect and remove use the generated parser before cache writes. Five concrete consumers have source-pattern controls. The actual HTTPS view and both Tools/settings displays passed the read-only check. Fixture proof covers rejection, connection and removal. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-home-assistant-20261114.md).

> Record search, live in `1e51cacb4a27` from `3a318899`: the palette and Search page parse generated results and retain required nullable `compactionId`. Ten concrete readers have source-pattern controls. HTTPS parsing, both empty-result displays and two normal telemetry receipts passed live proof. Nonempty compactions and failure recovery retain separate fixture proof. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-record-search-20261114.md).

> Bot names, live in `d6c768ecb20f` from `7a07b67a`: four name and mention responses use generated parsers. Six concrete readers have source-pattern controls. Inline rename, fresh review, selected application, former-name release and Undo passed on two disposable live bots. Cleanup preserved the original account bot IDs and names. Other migrations and whole-rung checks remain open. [Release proof](../delivery/generated-bot-names-20261114.md).

> Subscription client, live in `bd64b9ab0f7a` from `3bbd7974`: six methods parse four generated outputs. The actual non-owner shared-sign-in response and Models card passed read-only proof. Settings stayed unchanged and sign-out completed. OAuth, credentials and native rendering stay unchanged. Whole-rung checks remain open. [Release proof](../delivery/generated-subscription-20261115.md).

> Provider preferences, live in `5cfab7e056c4` from `2c9014cb`: eight methods parse five generated outputs. Published schemas and existing Models controls passed read-only proof. Choices stayed unchanged. Saves, Undo and malformed receipts retain disposable proof. Runtime authority and native rendering stay unchanged. Whole-rung checks remain open. [Release proof](../delivery/generated-provider-preferences-20261115.md).

> Settings interaction client, live in `d63251118291` from `3f09516d`: six methods parse generated receipts before success or draft clearing. Published schemas and existing General controls passed read-only proof. Actual action receipts and the early-timer expiry correction retain disposable proof. Whole-rung checks remain open. [Release proof](../delivery/generated-settings-interactions-20261115.md).

> Bot client, live in `213faf765925` from `89afabc7`: create, face, delete and share parse canonical results before UI success. Existing bot schemas, details and roster passed read-only proof. Actual mutation recovery retains disposable proof. Whole-rung checks remain open. [Release proof](../delivery/generated-bot-operations-20261115.md).

> Computer settings client, live in `b84eebd41f7f` from `b021123b`. Six methods parse five canonical results before displaying pairing codes, refreshing state or offering Undo. Five schemas and the existing Computers screen passed read-only proof. Job/session, desktop methods and whole-rung checks remain open. [Release proof](../delivery/generated-computer-settings-20261115.md).

> Job/session client, live in `790ec39081f7` from `c72d5e66`. Four methods parse existing canonical results before success. Published schemas, served parser assets and an existing safe screen passed read-only proof. Runtime authority, request identity and native behavior stay unchanged. Desktop methods and whole-rung checks remain open. [Release proof](../delivery/generated-job-sessions-20261115.md).

> Desktop lifecycle client, live in `7e200fa902e9` from `fd40fdaa`. Four methods parse canonical results before success while preserving waiting, terminal, checkpoint-error, zero and null variants. Published schemas, served parser assets and the existing Computers screen passed read-only proof. Runtime authority and execution stay unchanged. Action results and whole-rung checks remain open. [Release proof](../delivery/generated-desktop-lifecycle-20261115.md).

> Desktop action client, live in `a53438940349` from `367d4c68`. Results match the generated request before success. Incomplete actions retain drafts and cannot trigger a follow-up screenshot. Normalized browser/refusal/secret-fill variants remain valid. Published schema, served parser and the existing Computers screen passed read-only proof. Runtime authority and execution stay unchanged. Whole-rung checks remain open. [Release proof](../delivery/generated-desktop-actions-20261115.md).

**Build:**
- Slices, each released on its own, in this order (D-042, D-061): bots and their faces; attention and notifications; memory, knowledge and skills; schedules and dream; computers, jobs and native sessions; providers, models and budgets; then every row left in the catalog, which covers trust and grants, credentials, voice, pages, search, usage, settings and the doctor.
- One operation for each capability. A legacy route delegates to it until the web app has moved, and is then `retired` (D-460). Envelopes, the error taxonomy and per-route strictness do not change (D-044).
- Types generated from the contract, in a package with no DOM and no server import. The web app takes its shapes from it, and the iOS app will take the same ones ([25](25-ios-app.md), D-107).
- Token scopes for the new read and act operations, added to the tokens of rung 2c. An operation that changes a grant, a capability, a credential, a token or a setting is on `/api/v1` for a signed-in session only, and no token scope reaches it (D-704, D-706).
- The conformance script covers every slice, with the curl journey of rung 2c as its conversation part (D-062, D-703).
- Recovery by identity and never by replay; disconnecting releases observation only (D-050, D-051).
- How a shape may change after this rung is D-711.

**Design:** no new surface in the room. The token page of rung 2c gains the new scopes. Nothing a person sees in the app changes in this rung, and each slice proves that with the app's own journeys.

**New unknowns:** none. S74 and S14 ran on 13 November and no longer gate rung 2c (D-713).

**Checks recorded before this rung closes:** S48 ([32](32-open-questions.md)).

**Demo:** from a shell with a token, BK lists his bots, reads one bot's memory and schedules, reads the attention list and reads this month's cost. In a signed-in session, he lists computers and adds a schedule, then sees the schedule in the app (D-746, D-747). The server starts with `BOTROOM_SERVE_WEB=0`, and the equivalent API calls pass without the app.

**Done when:**
- Every catalog row is `migrated` or `retired`. None is `legacy` or `delegating`.
- The web app calls no legacy route and imports only the generated contract types. The import baseline has no entry for the contract boundary (rules 1, 2, 3 and 8 in [01](01-architecture.md)).
- `GET /api/v1/openapi.json` describes every operation, and the conformance script exercises every slice against the live release.
- A token cannot exceed its scope, and no token reaches an operation that changes a grant, a capability, a credential, a token or a setting.
- Every operation that [25](25-ios-app.md) lists for builds i1 to i5 exists, except device registration for push, which rung 19b adds on `/api/v1` (D-702).
- The app's journeys pass unchanged after each slice.
- The release gates pass.

**Left out:** the layers inside the server beyond the contract boundary, which each rung keeps shrinking (D-702, D-400); a second process for the API (D-040); a product CLI; SDKs; a public API; billing; a second transport.

## Rung 2e: when something is in the way, my bot says so once and carries on

> Live in `5399eb93b264`, `9838caa8d9f5` and `f6a7598293a2`, 17 November 2026:
> - D-722 rules 1 to 4 and D-723, observed live with throwaway bots;
> - Run now (D-729), observed live;
> - `needs_input` (D-727) and the coordinator's half of the time zone.
>
> D-721 needed no change. Open:
> - the host release for the time zone, which needs BK's `sudo` password on the Linux hosts. The check to run afterwards, for the time zone and for `computer_unavailable`, is in [computers](../computers.md#check-a-host-release-for-the-time-zone-and-computer_unavailable);
> - the ten largest items for a full home, and one `computer_unavailable` code: built (D-727, `server/computers/home-full.ts`, [16](16-bot-computers.md)); hosts were updated on 18 to 20 November (ledger rows 71, 81 to 84) from later source, and no record shows these two in a live container;
> - D-724 and D-725 for every send path: built (`023fc7acf`, `server/computers/credential-change.ts`);
> - the rung's evals: AU-61 to AU-66 are written (`evals/autonomy/something-in-the-way.ts`, [27](27-doctor-observability-and-evals.md)). AU-62 to AU-66 are runtime tests that pass. AU-61 needs a recording (`npm run evals:record -- AU-61`) and none of the six has run on the live release;
> - the replay recordings: re-recorded on 25 November, all 16 cassettes in `evals/cassettes/` and `test/workers/agent-replay.test.ts` skips none. [Delivery proof](../delivery/rung2e-results-20261117.md).

> File handoff is live in `ec94f765ab04` from `c49379fc`. Actual file download, opaque inbox placement, private access and synthetic home-clear acceptance pass. The transcript keeps the person's words and hides internal attachment bookkeeping. [Delivery proof](../delivery/computer-file-handoff-20261116.md). Offline-computer recovery is live in `663e1d18c296` with synthetic proof. Physical continuity and the remaining rung checks stay open.

**Previously:** a bot does a task alone when nothing goes wrong. When a connector is signed out, a read fails or a file is too large, the person finds out late, and no rule stops a failed calendar read from coming back as "nothing today". A task that stopped for a sign-in needs a second request after the person signs in. A bot cannot hand over a file larger than 32 KiB from its computer, and it cannot open a file the person attached there.

**Now:** a failure is named for what it is, once. The task carries on by itself when the person removes what was in the way. A task always ends with a result. Files go to the bot's computer and come back from it.

**Promise:** "When my bot hits a wall it tells me which wall, and when I open the door it walks through without being asked again."

**Why here:** these rules come from three months of Grok Bot's release notes, read on 13 November ([research](../research/grokbot-changelog-lessons.md), D-719 to D-727, D-729), and from a recording of its working line ([research](../research/grokbot-working-face.md), D-751). They are repairs to what rungs 1 to 4 and 2b already shipped, so they come before the rungs that add something new. They come after rung 2d, so each operation here is born on `/api/v1` (D-702).

**Build, in five parts:**

*Part A, it tells the truth.*
- The connector codes `rate_limited`, `provider_down` and `permission_missing`, and the rule that a failed read is never an empty answer (D-719, [14](14-tools-and-connectors.md)).
- Only a sign-in code offers a sign-in. A run that nobody is reading calls a signed-out connector once.
- `computer_unavailable`, `needs_input` and `home_full` on the bot's computer, each with its plain sentence (D-727, [16](16-bot-computers.md)).
- The link check on a result (D-723, [07](07-work-and-autonomy.md)).

*Part B, it carries on.*
- The continuations for a cleared connector failure, a decided waiting card (D-793) and a computer that is seen again, with **Check again** on the failure row (D-720; standing schedule-read grant recovery was removed by D-912 because connected own-account reads and declared-use vault reads pass automatically).
- The person ahead of every queued result, and every message answered (D-721).
- The four rules on what a bot says: a result always comes, no "done" alone, no card repeated, and a slow route is announced (D-722).
- The confirmation sentence and **Run now** for a schedule (D-729).

*Part C, cards and accounts.*
- The message on the body of a send card, and the rule line (D-724, [19](19-approvals.md)).
- Sign-in changes of a connected account as a credential change that always asks (D-725).

*Part D, files and time.*
- `save_to_library` with a `path`, and the file card (D-726).
- `attachment_place` (D-726).
- The workspace time zone on the bot's computer and in its browser (D-727).

*Part E, it looks alive while it works.*
- The status line's face at 40 px in a line 48 px high (D-751, amended by D-1021; [05](05-workspace.md)).
- The beat sequence, seeded by the run's id: look, tilt, lean, rock, eyes and the turn, in the four working states only ([04](04-bots-and-faces.md)).
- The band of light on the words, and the elapsed time from the first second under reduced motion.
- No server change. This part waits for nothing in rungs 2c and 2d, so it can be built as a slice of its own.

**Design:** two new things on screen, both variants of what exists: the send card with the message on it, and the file card for a file from the bot's computer. Comps for both before the build. Check again is one quiet action on a failure row. Nothing else adds a surface. Part E is motion, so its comp is a recording and not a still: twenty seconds of the status line in `thinking` and in `working`, in both themes, approved before the build.

**New unknowns:** how long after a block a request may carry on without asking whether it is still wanted (spike S100); whether the job transport carries a 25 MiB file from every host, and what the Library does with a type it cannot show (spike S101); whether the performing face reads at 28 px for every body and stays inside the frame budget (spike S102).

**Demo:** BK signs his Google account out on his Mac and asks a bot for a summary of a Drive folder. The bot says it cannot read Drive because the account is signed out, once, with the fix. BK signs in and presses Check again, and the summary arrives with no second request. He attaches a spreadsheet and asks for a chart; the bot opens the file on its own computer and hands back a PNG as a file card. He stops a long task, and nothing wakes the bot afterwards. All through, the face on the status line moves while the bot works and is still while it waits for him.

**Done when:**
- AU-61 to AU-66 pass ([27](27-doctor-observability-and-evals.md)), and the rung 6 gate passes once rung 6 exists.
- The demo behaves as described on the live release.
- No read in a week of the live journal ended as an empty success after a failure.
- A blocked request carries on after its fix, and one older than 7 days does not.
- A send card's text equals the bytes that were sent, proved by a test. Current code, 2026-11-25: built for every send path. One table-driven test per path compares the card's fields with the bytes at the outbound call: `gmail_send`, a calendar invitation and a shell message; an `mxr` send, whose card cannot show the draft, is refused (D-975, D-976, [19](19-approvals.md) "Current code, send paths"). A shell command that reads its body from a file still shows only the file's name ([issue](../issues/shell-message-body-from-a-file-is-not-on-the-card.md)). No live acceptance is recorded.
- A command that signs a connector in or out asks on every run, with a grant in place.
- The status line's face performs in `thinking`, `writing`, `working` and `helping` and is still in every other state, proved by a test that replays one seed. With reduced motion on, nothing on the line translates, rotates or scales.
- The design review and the release gates pass.

**Left out:** saving a file from a site in the bot's browser (question Q139); a watch on a pull request or a build (Q140); holding a phone push while the person is at another device (Q141); Stop for background helpers and a follow-up to a running helper, which rung 16 builds (D-728); spam and arrival watches, which rung 7b builds (D-729).

## Rung 2f: closed work stays closed

Current code, 2026-11-16: live in `8628fe3eef99`. The work-item owner uses XState 5.33.4 and canonical-row codec v1. Live acceptance passed; see the [delivery record](../delivery/state-machines-20261116.md).

Previously: update and close guard a closed work item, but outcome recording can reopen it through another write path.
The [audit](../research/implicit-state-machines-2026-11-16.md) reproduces both done and cancelled cases.

Now: the work-item owner enforces one explicit lifecycle across update, close, and outcome.
Its pure definition, canonical state codec, and owner tests become the durable reference (D-767, D-768, D-772).

Promise: "When I finish or cancel work, a later outcome cannot quietly make it active again."

Build:

- Run S103 and record the exact XState pin, row-to-model representation, snapshot compatibility policy, action mapping, and crash evidence.
- Keep scope, current-run, Stop, revision, and operation-identity guards in the current owner.
- Route every affected writer through the lifecycle rule.
- Test closed-item outcomes, stale revisions, duplicate operations, accepted same-state events, and supported restart cases.
- Keep run-outcome recording separate from whether an item mutation is valid.

Design: use the existing Work tab and conversation.
A finished item stays visually settled after later bot activity.
A refused mutation gives the bot a useful typed reason without a new routine card.
Apply [03](03-design-concept.md) to the affected normal, stale, and failure moments.

New unknowns: durable XState integration and snapshot compatibility, bounded by S103.
This rung does not wait for unrelated open work in rung 2e.

Demo: on a synthetic bot in the live release, finish one item and cancel another.
Issue later outcomes that name them, then read the canonical items through existing flows.
Both stay closed.
A separate open item still waits, continues, and finishes normally.

Done when:

- S103 records a pass for the chosen integration, including crash and version refusal evidence.
- The original failure sequences no longer reopen work.
- Existing authorized successful flows and operation recovery still work.
- Conditional writes reject stale transitions without another external effect.
- The deployed demo and the affected design review pass.
- The delivery record states any schema or content change and proves setup survives.

Left out: a reopen feature, other domains' conversions, a generic workflow runner, and the authoring tools in rung 2h.
If S103 fails, a narrow guard fix can ship independently. It does not close the framework reference gate.

## Rung 2g: a recording error leaves the microphone off and my draft intact

Current code, 2026-11-16: live in `8628fe3eef99`. A failed start closed a real microphone track on the live release and kept the draft; see the [delivery record](../delivery/state-machines-20261116.md).

Previously: a recorder start exception after stream acquisition can leave the stream open while the hook returns to idle.
Now: one local resource model owns permission, startup, stop, cancel, error, and finalization (D-769, D-772).

Promise: "If recording cannot start, my microphone closes and my message stays here."

Build:

- Run S104 after reading the durable reference and preserve the recorder's single resource owner.
- Model resource ownership and attempt identity without persisting MediaStream or MediaRecorder handles.
- Release acquired tracks on every startup failure and on a stale permission result.
- Keep draft targeting, repeated stop behavior, cancellation, and finalization results consistent with the existing flow.
- Record which conventions the pilots share. Keep runtime helpers local unless the three-consumer rule applies.

Design: the existing composer, recording affordance, draft, and inline notice stay the whole interaction.
The error keeps focus and offers one useful next action.
An idle control must agree with actual microphone ownership.
The pilot does not pull full voice mode forward from rung 18.

New unknowns: local effect ordering and cleanup through callbacks, bounded by S104.
This rung adds no native voice implementation.

Demo: on the live web build, record and stop successfully, cancel during permission, and inject a startup failure after acquiring a stream.
Read actual track ownership and the composer's state.
The failure leaves no open track, retains the draft, and permits an intentional next recording.

Done when:

- S104 records the fake-resource and real-browser evidence with its source SHA.
- Startup failure, late permission, duplicate stop, cancel during finalization, and unmount pass the reference's invariants.
- Normal dictation still inserts into the captured draft and does not send automatically.
- Real microphone ownership agrees with the visible control after failure and cancel.
- The affected design review passes on the deployed release.
- Real consumers justify shared-helper extraction, or the delivery record explicitly defers it.

Left out: a new voice interface, automatic error retries, new native voice work, and a durable backend adapter for browser resources.
If the framework experiment fails, the narrow cleanup fix can ship independently without closing the resource reference gate.

## Rung 2h: the next workflow follows a checked pattern

Current code, 2026-11-16: live in `8628fe3eef99`, which has `npm run machine:new`, the generated [catalog](../state-machines/README.md), and `npm run check:state-machines` with negative controls and an isolated authoring exercise in `test/scripts/state-machines.test.ts`.
Both pilots are registered and passed live acceptance; see the [delivery record](../delivery/state-machines-20261116.md).

Previously: the two reference workflows work, but an agent must infer the authoring and registration steps.
Now: the handbook, scaffold, generated catalog, and owner checks form one path for new workflows (D-770, D-771, D-772).

Promise: "An agent can add a workflow by following the references, and the checks catch a second write path."

Build:

- Implement the scaffold and its documented dry-run behavior from the settled pilot convention.
- Generate the catalog and diagrams from registered definitions, with owner, model version, lifetime, source, and invariant references.
- Keep candidates and unmigrated families distinct from registered models.
- Extend existing import and catalog checks for declared owners, with a bypass negative control.
- Use an isolated authoring exercise to prove the handbook. No synthetic demonstration workflow ships as a product feature.

Design: developer material exposes the graph and event rules.
The live product keeps the quiet room, stable work, and familiar composer.
This rung adds no machine dashboard or routine approval.

New unknowns: none beyond the recorded pilot results.
A shared runtime helper stays deferred without three real consumers.

Demo: an agent follows the handbook to scaffold an isolated model, add a valid event and independent invariant, and regenerate its catalog.
A bypass and missing effect fail checks.
The two pilot journeys still work on the current live release.

Done when:

- The scaffold refuses overwrites and cannot produce passing placeholder guards or tests.
- Source and generated catalog agree.
- A new undeclared writer fails the supported checks, with dynamic-write review limits documented.
- The authoring exercise needs no unwritten convention.
- Both deployed pilot journeys remain accepted.
- The next changed domain can adopt the pattern without converting the whole app.

Left out: a custom transition engine, hosted orchestration and event sourcing. D-821 moves the whole-audit conversion to rung 2j.
Open engineering questions at the end of the pilot ladder: none before closure. Unsettled results keep the relevant gate open.

## Rung 2i: I see new messages first and keep my pinned bots near

Current code, 2026-11-17: server and web live in `5a4fad9acf86`. Live roster and pin acceptance passed after PR #702 fixed reused attention ids that hid the reply dot; see the [delivery record](../delivery/recent-bot-roster-20261116.md). Steps 5 and 6 (native and installed acceptance) remain open.

D-774 adds one complete messaging-list behavior across web, iPhone and Mac. It does not wait for unrelated unfinished rung checks.
Previously the bot list stayed in creation order. Now personal pins stay above bots ordered by their newest visible conversation message.

The completion check is a reply arriving in an older bot's conversation and moving its row below the pinned block on all three clients.
The selected conversation, draft, reply target, list scroll and transcript reading position stay unchanged.

Build and release as one vertical slice:

1. Add account-owned pin storage, canonical journal recency and the shared additive reads and pin receipt.
2. Build the web order, row time and Pin to top/Unpin menus. Review the row states against the design review before production UI (D-811: a change to an existing pattern gets a screenshot review after the build).
3. Pass real HTTP isolation and replay controls, a built-app new-message journey, keyboard/touch checks and reduced-motion proof.
4. Ship the server and web through the normal guarded channel. Verify only the test account's message order and pin changes live.
5. Native consumes the accepted generated contract, then ships the same ordering and pin behavior through its own publication channel.
6. Close installed iPhone/Mac acceptance and the shared docs. Server-only fields do not complete the feature.

The acceptance journeys are concrete:

- An old unpinned bot receives a reply and rises immediately below pins. A sent message also moves its bot after server acceptance.
- Two pinned bots keep their order while another bot receives several messages. Unpin restores natural recency without losing selection.
- Reading the newest reply clears its unread marker and leaves the order unchanged. An older waiting card remains in the attention list.
- An attachment-only message counts once. Streaming fragments, tool progress, reactions, settings and replayed receipts never reshuffle rows.
- Another household account's private reply and pin are invisible, including through owner inspection and a narrowed token.
- A stale pin write, failed save, reconnect and app restart retain truthful state and the account boundary.
- Equal or missing times produce a stable order. An open row menu finishes before movement on the web and the Mac (D-NAT-148). The iPhone has no public signal for an open context menu, so there a live change can still move rows under it: an accepted gap. Keyboard focus remains on the same bot.

Reuse the journal, private desk resolver, account preference pattern, application receipts, generated clients and existing roster components.
No manual drag order, favorite main bot, new attention ring, group-list redesign or new notification rule belongs in this slice.
Unresolved questions: none block implementation. The blueprint assumes sent messages count and new pins append within the pinned block.

## Rung 2j: every workflow follows rules I can read

Current code, 2026-11-25: built, live and accepted. `npm run check:state-machines` reports 114 of 114 families settled at `777e69df8` (113 when the rung shipped; SM-059 was retired and SM-114 and SM-115 were added on 23 November) and fails on a `pending` one, and no family's writer bypasses its owner. Release `5620d01a527c` passed the demo's Stop, approval and schedule journeys, and each refused its illegal event. After that release's restart every bot computer decoded into a state its rules allow. On 23 November release `1434988240ab` recovered an interrupted running computer across a coordinator restart, live. See the [delivery record](../delivery/state-machines-rung2j-20261120.md).

Previously: two workflows had explicit rules, and the rest of the audit stayed a list of candidates.
Now: each of the audit's 113 families has one checked outcome (D-821).

Promise: "A request, approval, computer or schedule cannot reach a state that its rules do not allow."

Build, in this order:

- Request and Stop handling, continuations and receipts.
- Approvals, cards and authority.
- Computers and their recovery.
- Worker jobs and native harness control.
- Schedules, wakes and watches.
- Memory and maintenance.
- Providers, connected accounts and published content.
- Web clients, native clients, voice, attention, release tooling and the remaining small families.

Design: the product keeps the quiet room. This rung adds no machine dashboard and no new routine approval.

Demo: Stop a running request, answer and refuse an approval, recover an interrupted computer, and run a schedule on the live release. Each journey behaves as it did before, and an illegal event is refused.

Done when:

- `npm run check:state-machines` reports every family settled (113 of 113 when the rung shipped, 114 of 114 now).
- No family's writer bypasses its owner.
- The converted journeys pass on the live release.

Left out: changing product behaviour beyond reproduced faults, and a shared workflow runtime.

## Rung 3: the threshold is the only door

> Changed after this rung was built, 12 November 2026: a settled card leaves no row for a one-time allow in the default view, a lasting grant leaves one line with Undo, the source chip becomes a plain outside-content mark (D-673, D-674), a read of a given address and a create-only tool need no card (D-677, D-678, D-690), and a card's subject is what ran (D-666). These are built in rung 2b, parts A and B. The text below describes what this rung shipped.

**Previously:** Trust v2 is the only path in the live release `d84f425554a5` (from `4ddeefb6`, 11 November 2026): no switch, no flag-off path, a boot cutover that was a no-op in production, labels on every job, `capabilityId` written when a grant allows a job, a revocation that retires only what its grant authorised, typed card limits, and the server-run network tools decided by `decideTrust` (D-549, D-550). No Allow rule clears a network command (D-555). The threshold card, the grant sheet with its preview, the "Blocked by your rule" record, the panel's Trust tab with its three properties and the ledger are built, and a grant takes the sink's own expiry (D-345, D-376, D-475, D-482; `D-TRUST-029`, `D-TRUST-031`, `D-TRUST-032`). The four numbers are computed and published for that release. S12, S25 and S26 are recorded ([32](32-open-questions.md)). Not yet at that release: the proxy had no per-job token (Rung 11, D-553), the egress proxy was switched on at no host, and nobody had walked the card on the live app. Since then the per-job token is built (Rung 11, part B), the egress proxy is on at every host (D-603), and an agent walked the card on the live app on 19 November (ledger row 1). (A job tool result showed the model the job's labels (S25); `jobForModel` removed them in `53b1138d` on 11 November.)
**Now:** trust v2 is the only path in the live release and has no switch (D-549), a grant expires by the decision that made it, every job carries its labels and its capability on the wire, and the threshold card, grant sheet, Trust tab and ledger exist.

**Promise:** "I let a bot read one host or send to one person once, it stops asking for that, and I can see everything it can reach and everything that left."

**Build:**
- Release PR #260 (D-549). Built and live: no switch and no flag-off path, a boot cutover that migrates host rules once and marks the database on, and a rollback that is a release rollback on additive schema (D-375, D-060). The Trust v2 switch and the shell card's legacy host links are gone from the web (PR 248).
- Labels and the capability on the job are built: every job is written with its request's labels, and a job a grant allows carries its `capabilityId` and an `egress_audit` row naming it (`recordCapabilityUse` in `policy.ts`; D-377, D-549). Attribution stays in the coordinator here. The per-job proxy token, the method check and the byte count at the proxy are Rung 11's (D-553).
- Expiry from the decision is built on the server: `net.read` 90 days, `net.send` for private data 30 days, no persistent grant for `secret` or an opaque shell payload, and "no expiry" only for a `public` read (D-376, D-328). A card grant with no expiry choice is refused, and only a public read offers no expiry, on a card or in Add capability (D-482).
- Seven sinks, `model.call` included; every capability scoped to bot, account, sink, destination, data class and expiry; a bot scope of one bot or all of an account's bots (D-475); no workspace `*`, no per-program allow, no never-ask mode (D-327, D-330).
- The threshold card as one variant of `DecisionCard`: the title names the crossing, the first line says what would leave, the second where, then the source line and the exact command, with Don't run, Grant and Run once (D-345, D-532). Grant opens the grant sheet (bot, crossing, destination, data class, scope, expiry and a preview, never "Always allow") and the card settles into a one-line record with its anchor (D-345). Built: the card, and the sheet with scope, expiry and the preview behind "Show what would leave" for a send (`ShellApprovalCard.tsx`, `GrantSheet.tsx`); the "Blocked by your rule" record, which the server writes as a settled card and the chat renders as a one-line record (`BlockedRecord` in `web/src/chat/cards/PolicyCardView.tsx`; D-549).
- The bot panel's Trust tab with three computed properties derived from tools, grants and computers, and Settings → Safety as the ledger: capabilities with "Last used" and Revoke, and at most 100 audit rows with filters that expand to capability id and job id and never show a body (D-346, D-393, D-395, D-359). Built: the ledger, and a Trust tab with what the chat read, the three properties as sentences, grants and the last three crossings (`web/src/panel/trust/TrustTab.tsx`).
- The four numbers computed against marked replies: card rate, false-positive denials and reversals, `dwellMs` with 1500 ms as the attention proxy, and repeat asks, which must be zero for a granted `(bot, sink, destination, dataClass)` (D-347). Built: every number and the marked-reply denominator are computed by `fatigueMetrics` in `trust-metrics.ts` (PR 270) and shown in Settings → Safety (`TrustNumbers.tsx`); the decide route stores `dwellMs` and the web client sends it on a policy-card decision (`5177f0a4`); the baseline is recorded (S22), and the first numbers are published for `d84f425554a5` ([release record](../delivery/trust-rung3-20261111.md)).
- Dry-run the boot cutover on a copy with an in-flight job and an older release; each account-scoped host rule becomes one capability and the count is reported (D-336, D-549). Run on 11 November 2026 as S26 ([32](32-open-questions.md)).

**Design:** this is the threshold made real. The room's edge lights along the card's top edge for 240 ms, the card rises in place without covering the reply, and the decision settles into a record. The provenance chip appears only under a reply that read outside content. Nothing is red unless the person denies or a worker is unreachable. The Trust tab is a small table, not a chart; the ledger is a list, not a dashboard. Key moments used by hand: the chip, the first crossing, the grant sheet, the settled record, revoke from a row, and a blocked action reading "Blocked by your rule: send to this recipient" while the bot carries on with independent work. Phone: the chip under the reply, a full-width card, the sheet as a bottom sheet, Trust as a full-screen sheet.

**New unknowns:** none open. S21 and S22 are answered in [32](32-open-questions.md): the proxy sees only the host, so recipients and methods are scoped in the coordinator, and the baseline is recorded.

**Checks recorded before this rung closes:** S12, S25, S26 ([32](32-open-questions.md)).

**Demo:** read the calendar, then `mxr now`, and see the chip with no card. Ask for a read of a site the bot has not read, such as `curl -q` on its computer: the card names the site, Grant 30 days, and the next read of that site does not ask. A read of a new site asks. Revoke in Trust and the next read asks again. A send never takes a grant: each email asks every time with Run once or Don't run (D-779, D-830). Trigger a scheduled run that read outside content and watch it fail to open a new host (D-341).

**Done when:**
- The flag and the old classifier are gone from the live release, not only from `main` (D-549).
- A grant outlives the job that created it. A `public` read raises no card, so "no expiry" is offered only in Add capability on the Trust page, and only for a `public` read (D-482).
- The card, sheet, tab and ledger are observed on the live release, and no card names a program instead of a crossing.
- The four numbers are published for that release.
- A job a grant allowed carries its `capabilityId`, and the ledger attributes its crossing to that capability from the coordinator. The proxy token is Rung 11's (D-553).
- The design review and the release gates pass.

**Left out:** the Mac boundary (rung 14); credential placeholders (rung 12); a second policy engine or language (D-334); MCP tool annotations; a trust score.

## Rung 3b: my bot gives me a page, not a wall of text

> Status, 12 November 2026: released in `8f7cb368be75` (source `176aad87`): the server (#377, D-639), the screens (#378, D-640), a page from a file or folder on the bot's computer (#380, D-641), the long-answer rule (#389) and the `fromCall` column on the live table (#400). AU-27 passed on that release: asked to compare five laptops, the bot published one page and replied in 51 words with the link and its pick; the link sends a signed-out browser to sign in. AU-28 is proved by `test/pages/pages-runtime.test.ts` and S87's probes. The phone, private-window, network-visibility and television walks wait for BK (user test ledger rows 33–39).

**Previously:** a bot can show one HTML card inside a reply. It cannot make something with a link, so a report or a comparison arrives as a long message, and nothing can be opened on another device.
**Now:** a bot publishes a page and sends its link. The page opens on its own host inside the home network or the tailnet, private to its owner until the person widens it, with scripts off when the bot read outside content.

**Promise:** "I ask for a report or a small tool, and I get a link. It opens on my laptop, my phone and the television, and nowhere outside my network."

**Build:**
- `publish_page` and `page_list`, with the three sources: `html`, `markdown`, and a file or folder on the bot's computer (D-582, [14](14-tools-and-connectors.md)).
- `pages`, `page_versions`, `page_grants`, and the files under `DATA_DIR/pages/`, in the backup ([02](02-data-model.md)).
- Routing on `Host`: a name under `BOTROOM_PAGES_HOST` reaches only the pages handler. The shell, the token path, the headers, and the path form for an install with no pages host ([01](01-architecture.md)).
- The sign-in handoff and the three visibilities; `network` refused in public `https` mode (D-583).
- Scripts off for a version from a marked run, and the person's switch for one version, with its audit row (D-584).
- Expiry after 30 days unless kept, the default in Settings, the date on the bar and the Library row, and Delete (D-589, D-590).
- Links out through the shell.
- The page row in the reply, the Pages group in the Library, the bar, and Make a page on a card.
- The Caddy site for `*.pages.example.com` (action A9), recorded in the Smart Home runbook.

**Design:** a page is the bot's work shown properly, so the bar stays out of its way: 36 px, the bot's face, the title, one menu, and it can be hidden. The row in the reply is quieter than a card. The markdown template is a reading page in Botroom's type, not a chat bubble made wide. Comps for the row, the bar, the Library group, the scripts confirmation and the markdown template pass the design gate first ([03](03-design-concept.md)).

**New unknowns:** whether a page host works from end to end through DNS, Caddy and Tailscale Serve (spike S85); whether a page of several files loads from a token path in an opaque-origin frame in three browsers (spike S86).

**Checks recorded before this rung closes:** S87 ([32](32-open-questions.md)) is recorded (2026-11-12). It found that the policy alone leaves a link click, `preconnect`, `dns-prefetch` and `prerender` open, so a marked version is also rewritten when it is published (D-638). S86 is recorded the same day and changed the page cookie to `Lax` and added a CORS header to the files (D-637); the installed-app part is BK's check.

**Demo:** ask DevBot to compare three laptops and "make it a page": one row appears, and the link opens a page on `…pages.example.com` on the Mac. Open the same link on the phone over the tailnet: it opens after the handoff, with no sign-in prompt. Open it in a private window: the sign-in page appears. Set it to "anyone on this network" and open it on the television. Ask for a change: the open page updates by itself. Ask for a page about a web article: the bar says "Scripts off", and the browser's network panel shows no request to any other host.

**Done when:**
- The demo behaves as described on the live release, on the LAN and over the tailnet.
- A request to a page host for any app or API path returns 404, and no response from a page host sets or reads an app cookie.
- No bot-written byte is served from the app origin while `BOTROOM_PAGES_HOST` is set.
- No `Set-Cookie` header from the app carries a `Domain` attribute, and publishing, widening and turning scripts on each show a row in Settings → Safety.
- AU-27 and AU-28 pass, and S87's record shows no request to another host with scripts off.
- A deleted page answers "This page was deleted" and an expired one names its date; in both cases its files are gone from `DATA_DIR/pages/`. A kept page is still there after its date.
- The design review and the release gates pass.

**Left out:** a public link (rung 3c); a page that runs server code or a live preview of an app on the bot's computer; storage a page can write to; a person editing a page in place; comments on a page; a page that calls a model; a separate registrable domain for pages.

## Rung 3c: I can make a page public

> Parked on 25 November by BK (D-1001). Pages stay private; the design below stands if the rung is picked up again.

**Previously:** a page opens only inside the home network or the tailnet.
**Now:** the person can make one page public. Anyone on the internet with the link opens a frozen copy of it, and nothing in the home network becomes reachable.

**Promise:** "I can send a page to someone who is not on my network, and they can open it."

**Build:**
- The `public` visibility, set by the person only, with the confirmation, the repeated secret check and the audit row (D-588, [14](14-tools-and-connectors.md)).
- The public copy (D-700): making a page public uploads a frozen copy of its current version to an outside static host at `BOTROOM_PUBLIC_PAGES_ORIGIN`. Cloudflare Pages is the default and the host is a setting. A new version is public only after it passes the secret check again and is uploaded again. Making the page private, deleting it or letting it expire deletes the copy from the host at once, and the audit row records the upload and the deletion.
- A credential for the static host, which BK adds when this rung is built (action A10).
- "Public" on the bar and the Library row, and the two links.

**Design:** making a page public is a deliberate act, so it is a menu item with one plain confirmation, not a switch on the bar. A public page looks the same to a visitor, with the bar reduced to the title and the bot's name. The confirmation and the visitor's bar pass the design review (D-758, D-811) ([03](03-design-concept.md)).

**New unknowns:** whether the copy on the static host answers only for a public page and answers 404 at once after it is made private, checked from a phone on mobile data (spike S88).

**Demo:** make a page public and open its link on a phone with Wi-Fi and Tailscale off: it opens. On the same phone, a private page's link and `botroom.example.com` do not open. Make the page private again: the public link answers 404 at once.

**Done when:**
- The demo behaves as described on the live release.
- The home network answers nothing new from the internet: the app's routes and the worker port are unreachable, checked with a scan (S88).
- No response from the static host sets a cookie or registers a service worker, and every public response carries the no-index and no-referrer headers.
- A page that holds a saved vault value is refused, and a new version that holds one stops being public.
- The design review and the release gates pass.

**Left out:** a custom public domain; Tailscale Funnel or any route from the internet into the home network; a password on a public page; view counts.

## Rung 3d: my bot can read the messages on my Mac

**Previously:** a bot can read mail and the calendar, and nothing in Messages. A shell on the Mac cannot open the message database, because macOS guards it.
**Now:** a bot reads the person's own conversations through one typed tool. A small helper app holds the macOS permission, so no bot command gains it. Sign-in codes are hidden, and the person chooses which conversations are in scope.

**Promise:** "I can ask what someone texted me, or have my bot find the address a friend sent last month. It reads my Mac for me and nobody else's, and it cannot send a message."

**Build:**
- Botroom Helper: the app bundle, its launchd agent, the private socket and token, the typed read operations on `IMsgCore`, the scope file and the one-time-code filter (D-593, D-594, [14](14-tools-and-connectors.md), [15](15-computers-and-workers.md)).
- `messages_read` with `chats`, `history` and `search`, its fence and its mark on the run, and the three refusals of D-266.
- The worker's `tool:messages` advertisement with a permission probe, and `setup_needed` and `permission_lost` as results with the fix.
- The Connected tools row: four states, the scope and the switch. The setup step that opens the Full Disk Access pane.
- `watchable` on `messages_read`. The arrival watch itself arrives with rung 7b.

**Design:** nothing new in the room. A step names the action and the computer. The setup is one row and one sentence that says what the person must turn on and why only they can. Review the row, scope picker and setup step against the [design concept](03-design-concept.md) (D-758, D-811).

**New unknowns:** whether a helper started by launchd holds the permission by itself and keeps it (spike S89); whether `IMsgCore` reads the real database on macOS 27 correctly and fast enough (spike S90).

**Checks recorded before this rung closes:** S91 ([32](32-open-questions.md)).

**Demo:** ask the PA "what did Claire say about Friday?": the answer quotes the message and its time. Ask it to find the address a friend sent last month: it searches and finds it. Send yourself a bank code: the bot sees it hidden. From DevBot's shell on the same Mac, try to open `chat.db`: macOS refuses. Remove a conversation from the scope: the bot no longer sees it. Sign in as the second account and ask the same question: the bot says it cannot read another person's messages.

**Done when:**
- The demo behaves as described on the live release on BK's Mac.
- The worker's `node` is not in the Full Disk Access list, and a shell job cannot open `chat.db` while `messages_read` can.
- A shell job of the worker that connects to the helper's socket is refused and logged.
- On a model route with no data agreement the tool is refused with the reason, and a fallback does not carry a result to such a route.
- A wake with no mandate has no `messages_read` in its tool list.
- No message text is in any coordinator table except the conversation's own record of the tool result.
- AU-29 to AU-31 pass, S91's counts are recorded, and the rung 6 gate passes.
- The design review and the release gates pass.

**Left out:** sending, replying, reacting, marking as read and deleting; attachment contents; WhatsApp, Signal and other apps; calendars, reminders, photos and shortcuts (rung 3e); scripts and app control (rung 14b); reading a phone that has no Mac.

## Rung 3e: my bot knows my calendar, my reminders and my photos, and can run my shortcuts

**Previously:** the helper reads Messages and nothing else on the Mac. The calendar is read only through the Google CLI.
**Now:** the helper also reads the Mac's calendars, reminders and photos, writes an event or a reminder on a card, and runs the shortcuts the person allowed.

**Promise:** "My bot sees the same calendar and reminders I see on my Mac, can find a photo I describe, and can start a shortcut I made."

**Build:**
- The `mac` route of `calendar_read`, `calendar_event`, `reminders`, `photos_search` and `photos_get`, each with its own permission and switch (D-598, [14](14-tools-and-connectors.md)).
- `shortcut_list` and `shortcut_run`, the allow list with its three effect labels, and the grant for one named shortcut (D-599).
- The Connected tools rows: one for each source, with its state, its scope (calendars, lists, albums, shortcuts) and its switch.
- The processor rule on every result that holds other people's words or faces.

**Design:** one row for each source in Connected tools, in the same anatomy as Messages. Picking shortcuts is a plain list with the three labels as a choice beside each name. The rows and the shortcut picker pass the design review (D-758, D-811) ([03](03-design-concept.md)).

**New unknowns:** whether the helper can ask for and keep the three permissions as a background agent (spike S92); whether a shortcut run from the helper has a clear result (spike S93).

**Demo:** ask "what is on this week?": the answer comes from the Mac's calendar. Ask for a reminder to call the dentist: a card, then the reminder is in Reminders. Ask for "the photos from the beach in August": five small images appear. Ask the bot to run a "reads only" shortcut: it runs with no card. Ask for a shortcut that is not on the list: the bot says it has none.

**Done when:**
- The demo behaves as described on the live release on BK's Mac.
- An event with a guest always shows a card that names the guest.
- A listed shortcut that was edited in the Shortcuts app does not run until it is labelled again, and a "sends something out" shortcut with no declared destination offers no grant.
- A source that is switched off returns `setup_needed`, and its tool is absent from a wake with no mandate.
- AU-32 and AU-33 pass, and the rung 6 gate passes.
- The design review and the release gates pass.

**Left out:** deleting a reminder; editing, deleting or sharing a photo; Notes, Safari history and Mail's own store; a shortcut the bot writes.

## Rung 4: the conversation never runs out

> Changed after this rung was built, 12 November 2026: the divider at a cut, the strip and the amber line of a cut that lost detail leave the conversation (D-670), and a cut never covers the running request (D-672). These are built in rung 2b, parts A and C. The text below describes what this rung shipped.

**Previously:** Pi compacts on its own thresholds; Botroom records the plan, attaches Pi's summary and puts a notice at the kept entry; there is no budget service, no generation check, no checkpoint extraction and no strip to originals.
**Now:** one budget per conversation computed once, compaction with a deterministic checkpoint before prose, an audited summary committed only against the generation it planned, one silent flush turn before the cut, citations that resolve across cuts, and the prompt size and cache outcome recorded for every run.

**Promise:** "The conversation can get as long as it likes. It never resets, and it never quietly forgets what we decided."

**Build:**
- `context-budget.ts`: window, reserve, `warnAt` and tail per conversation, computed once and rebuilt only at a stable boundary (D-140, D-141).
- Compaction: five triggers in a fixed order, generation CAS, `covered` and `kept`, an audit of the summary, `degraded` and `superseded` states, the divider at the cut, and a strip with the originals kept and pinnable (D-141, D-143, D-144).
- The checkpoint is extracted deterministically before any prose: decisions, open work, constraints, ids (D-144).
- One hidden flush turn near `warnAt` may write knowledge and constraint proposals and its answer is silent (D-390, D-177).
- Citations resolve by journal id across two cuts; an unresolvable citation says so instead of pointing at a summary (D-208, D-211).
- Record the prompt size and cache outcome per run (`runs` columns, additive), so rung 4b can measure the core instead of asserting it.

**Design:** nothing new on the main path. The strip gains "Getting long" one click from an explanation, and after a flush nothing appears at all, because the flush is silent by design. The compaction record reads like a margin note: what was condensed, what was kept, why. Where an original is opened, it appears in place, dimmed, under "from a condensed section", never in a second screen. No spinner and no "summarising" banner; a condensed conversation should feel continuous, not processed.

**New unknowns:** none open. Spike S15 (12 November) showed the `beforeCompact` hook can supply Botroom's summary with the cached prefix and the client window unchanged, and that `compact(instructions)` cannot. Spike S17 showed journal ids and search survive two cuts and the transcript route and `knowledge_source` do not. The build follows D-652: the hook with a claim as its compare-and-set, a conversation that stays open while it summarises, and citations resolved from the journal.

**Demo:** run a conversation past `warnAt`; the strip says "Getting long", the flush runs with no visible message, the compaction happens, the strip says "Condensed · N entries", the record opens, a pinned decision is still in the prompt afterwards, and a citation written before the first cut resolves after the second.

**Done when:**
- The budget is computed once per conversation and the five triggers are in the fixed order.
- A compaction whose generation changed does not commit.
- One citation survives two cuts, observed.
- A silent flush writes a proposal and no message.
- Every run on the live release records its prompt size and cache outcome.
- The release gates pass.

**Left out:** the memory core, About you correction and the retention sweep (rung 4b); nightly rotation of the physical transcript (deferred until the spikes fail); a token meter on the main path; a second summariser; a budget control the person tunes.

## Rung 4b: what a bot always carries stays small, and what it believes about me is mine to correct

Split from rung 4 on 2026-11-11, because rung 4 carried four open design spikes (D-505). It builds on rung 4's budget and its per-run measurement.

**Previously:** the pinned set is rebuilt every request inside the shared `botroom` block, where the always-loaded memory reaches about 22% of a turn before history, four 1,000-character knowledge bodies included; nothing in any memory layer expires and About you is written without a correction path.
**Now:** a frozen memory core inside 10–15% of a turn, retrieved knowledge in its own block after the stable prefix, a correction path for every claim about the person, and published retention that is actually enforced.

**Promise:** "It stays cheap to carry, and what my bots believe about me is mine to correct."

**Build:**
- The memory core is identity, responsibility, About you (6,000 characters), active constraints (3,000) and open loops, hard-capped and frozen per session window (D-201, D-212, D-218).
- Retrieved knowledge moves out of the shared block into its own block after the stable prefix, so the shared block stops changing every turn (D-388).
- About you is correctable: revise and forget for the person with a Why view, and a fact written only from the person's own words with the quote kept (D-214, D-216). Memory is superseded, never silently overwritten, and remove and forget stay different acts (D-204, D-960 to D-964).
- Tool schemas load on demand: a small core set stays in the prefix and every other tool is a name and one line of at most 120 characters, loaded when the bot asks for it (D-489, D-1070, [06](06-the-conversation.md)). A load adds a schema to the request, never a tool to the run.
- A long tool result goes to a file: the context gets the head, the total size and a handle, and `result_read` reads more as a `local_read` (D-490, [14](14-tools-and-connectors.md)). The inline size is set from S16's measurement.
- Retention is published per layer and enforced by one nightly sweep: journal one year, alerts 90 days, proposals 14 days, closed doctor cases 90 days, backups 30 days. A tombstone keeps the id a citation needs and nothing else (D-205).

**Design:** Settings → About you answers "why does it think that" beside every line, and Forget says what it will remove before it removes it. Nothing else changes on the main path: a smaller core is something a person never sees, only a bill that stays flat.

**New unknowns:** the measured prompt size and cache-hit rate with the frozen core, a summary and a 20k tail on BK's real models (spike S16); whether moving retrieved knowledge out of the shared block raises the cache-hit rate and cuts the cost of a turn (spike S38).

**Checks recorded before this rung closes:** S39, S76 ([32](32-open-questions.md)).

**Demo:** the run's recorded prompt size shows the core inside 15%, and a turn that retrieves knowledge leaves the shared block unchanged. Then correct one About you line, forget another, and watch neither return.

**Done when:**
- The core is measured inside 15% on the live release.
- The cache-read share (D-494) is recorded before and after the tool and result changes, and neither lowers it.
- The cache-hit rate with the retrieved block is recorded beside the rate before it.
- A corrected or forgotten fact never returns from a replayed event, and its citation says it was removed.
- The retention sweep removes exactly what the published table says, observed on real rows.
- How often the person corrects a stale About you line or constraint inside one session window is recorded for a month, and a mid-window update is built only if that count says so (spike S39).
- The release gates pass.

**Left out:** embeddings; a memory editor beyond revise and forget; a budget control the person tunes.

## Rung 5: dream can never make a wrong belief permanent

**Previously:** dream publishes directly to canonical notes with per-effect receipts; constraints arrive as proposals; the digest is one row; nightly is off until a preview is confirmed.
**Now:** every pass writes a staged copy, verifies it and keeps a one-step rollback; it reads the journal, the work ledger and artifacts as well as transcripts; anything inferred, sensitive or untrusted is a proposal; procedural memory is protected first.

**Promise:** "It learns what matters overnight and can never make a wrong belief permanent: I can see what it changed and put it back."

**Build:**
- A staged copy of the knowledge store and the memory tables, verified by a deterministic diff: counts, ids, provenance present, no note whose source is another bot or another audience, no note without a source (D-226, D-208).
- Apply only on a clean verify; the previous state is kept until the next pass; one-step rollback from the digest row (D-226, [11](11-dream.md)).

- Inputs: the journal delta since the cursor, checkpoints, work outcomes and artifacts, with transcripts as a bounded last resort (D-225, D-221). Built for outcomes, files, helper reports and the recap; the work ledger's open items are not read yet.
- Five kinds of change. Only low-risk knowledge and work apply without review; profile, skills, constraints and anything sensitive or inferred propose (D-227, D-217).
- Procedural memory first: an existing skill is never edited by a pass (D-234, D-235).
- One bounded inference: 20 conversations, 128 entries, 24,000 characters, one call, 45 seconds, a typed outcome, and a failed pass is terminal (D-225, D-228).
- The digest row: reviewed, wrote, resolved, renamed, proposed, and whether a rollback is available. Silent on a night with nothing to say (D-230).

> Changed after this rung was written: BK's D-756 (15 November) keeps routine dreaming silent, like compaction, and supersedes D-230's digest row. There is no row on the desk. A proposal reaches the person as an ordinary bot message or a decision card, and a proposed rule stays inactive until the person accepts it in conversation. Dream details stay in the bot's details, where "Undo this dream" already lives (the panel's Last dream row). The Design paragraph and the digest bullets below are history.

**Design:** the digest is one quiet row on the desk under the last reply, in the rhythm of the transcript, beside the bot's face that has just woken. Opening it gives short lines with counts — what was read, what was kept, what it proposes — so a change is read beside its source. "Undo this dream" sits last, at the weight of any other text action. A night with nothing new shows no row at all, and that silence is the reward.

**New unknowns:** what a deterministic verify can prove about a staged knowledge store, since counts and provenance do not judge meaning (spike S42); what a rollback says when later work in the same night built on the change (Q131).

**Checks recorded before this rung closes:** S41 and S45 are recorded (2026-11-25, [32](32-open-questions.md), D-1007). Neither changes the design.

**Demo:** run "Dream now" over a night containing a correction and an inference; see the inference as a proposal in an ordinary bot message, one low-risk note applied with its provenance, and the staged state listed in the bot's details (D-756); undo the night and find the previous state exactly; a second night with nothing new says nothing.

**Done when:**
- No dream write reaches canonical notes before a clean verify.
- A rollback restores the pre-pass state byte for byte, observed.
- An inferred change is a proposal and never applied. Built for the inferred fact (D-1003); the live release has not shown it.
- The rollback and the silent night are observed on the live release. There is no digest row (D-756); the bot's details show the last dream and Undo this dream.
- The design review and the release gates pass.

**Left out:** a separate dry-run preview (the digest is the preview); shared or group dreaming; dream editing skills; dream writing constraints without a proposal.

## Rung 6: a change to how bots decide is measured before I live with it

**Previously:** the autonomy eval set was an 18-case run sheet executed by hand; the four trust numbers are computed but no baseline is published against them.
**Now:** every release replays every recorded conversation (17 cases in `evals/cassettes/`) against the candidate and names the one that now ends differently or no longer matches. No model is called, so a release costs no usage (D-995). A person records a case on purpose with `npm run evals:record -- <case>`.

**Promise:** "When a release changes how my bots decide, the release tells me by name which recorded conversation now ends differently, without spending my usage."

**Build:**
- The `replay` release step runs `scripts/eval/replay-gate.ts` before the suite. Each case gets a verdict: `passed`, `regressed` (its own check now fails), `needs-re-record` (the request to the model no longer matches the recording) or `not-recorded`. A regressed or stale case that is not quarantined fails the release by name (D-996, D-997).
- A flaky case is quarantined by name in `evals/replay/quarantine.json` and never deleted (D-397, D-998).
- The run record and `release-evidence.json` hold every case's verdict, so a regression is named in the record and not summarised.
- A new case, a new model or a changed prompt is measured by recording first (D-493, D-995). An observed failure becomes a case before its fix ships (D-493).

**Design:** nothing a person sees in the app. The owner reads the gate in the release's failure message ("recorded conversations that now end differently: AU-17") and in `botroom-release status`.

**Checks recorded before this rung closes:** S43 ([32](32-open-questions.md)).

**Demo:** change a prompt line, run `npm run evals:replay`, and read one case named as needing a re-record; record it with `npm run evals:record -- <case>`, read the new run, commit it and see every case pass. Break a tool's result so a case ends differently and see that case named as regressed.

**Done when:**
- A release cannot pass with a case that now ends differently or no longer matches its recording, unless the case is quarantined by name.
- A regression is named by case, in the failure message and the run record.
- No step of the release calls a model.
- The release gates pass.

**Deferred:** the OTel GenAI spans (S68) need a collector the household does not run, and the Settings numbers page with eval results has no reader (D-999). Revisit when either exists. Spike S69 (pass^k over real model turns) is not built (D-995).

**Left out:** a public benchmark; scoring prose quality; a live model run in any gate; per-model cost tables beyond the existing ledger.

## Rung 7: an unattended run keeps its boundary and tells the truth

**Previously:** a due work item, a watch or a heartbeat starts an ordinary run with the bot's whole toolset; "nothing changed" depends on the bot's judgement; a few typed codes exist but there is no single reason list and no retry class.
**Now:** every unattended initiative run opens no new authority by code — it may read (including connected own-account reads and declared-use vault reads), use its own isolated computer, use capabilities the person already granted and coordinate teammates, while paired-computer jobs, connected-app writes and ungranted external sends are barred; any eligible act needing a decision queues a card in the attention list while independent authorized work continues; a silent-OK token keeps a quiet check quiet; every failed run, job and delivery carries a reason from one fixed list, and retries follow its class.

**Promise:** "A schedule or a heartbeat can investigate, use its own computer and existing grants, and tell me what matters. It can never touch my paired computer, write to my connected apps, or send to someone new without my yes."

**Build:**
- An initiative run mode enforced in the coordinator (D-792, amending D-387): the tool set opens no new authority. It allows reads (including connected own-account reads under D-912 and declared-use vault direct reads under D-914), the bot's own isolated computer (`egress:public-web`, D-763), capabilities the person already granted, and teammate messages (`message_bot`); paired-computer jobs, connected-app writes, ungranted sends, grant widening, and another account's resources stay blocked by code.
- Eligible actions that need a human decision queue a card in the attention list rather than failing solely because nobody is present, while independent authorized work continues; approval resumes the waiting work under the same root (D-793, D-906). Waiting is never completion (D-160, D-164).
- Silent OK: one token; a check that changed nothing posts no message and writes a receipt in the run record (D-387, D-162). The token, not the outcome code, decides silence: a wake or schedule whose reply is anything else posts, including one that ends `wait` or `continue`. There is no "tell the person" tool (S77, D-837).
- One fixed list of typed reasons for runs, jobs and deliveries, with `retryClass` in `transient`, `auth`, `quota`, `config` or `unknown`; one retry for transient only; never for auth, quota or config; never re-send an unknown outcome (D-392, D-190).

- Keep the doctor's bounds: three attempts at +1 min, +5 min and +30 min for fast kinds and +30 min, +2 h and +6 h for the slow kinds (`unavailable`, `not_entitled`), then `gave_up`; a quota, credits or cap failure is not on either ladder (D-392, Q100); a run that used tools that may have changed the world is never retried (D-190, D-808).
- The failure row names the reason in plain words from the same list the doctor reads ([27](27-doctor-observability-and-evals.md)).

**Design:** nothing new in the room. The status line says "Needs your approval" (the words the status line ships for a waiting policy card) and the card arrives in the attention list and in the conversation. A failed row says "The model's usage limit was reached" or "The computer was offline", with the one step that fixes it. A quiet night produces no message at all, only a receipt under Technical details.

**New unknowns:** whether the scoped initiative tool set enforces no new authority (blocking paired-computer jobs, connected-app writes and ungranted sends) while permitting own-computer work, granted capabilities, own-account reads and teammate messages (spike S70); whether an explicit "tell the person" tool beats the silent-OK token (spike S77, run 2026-11-19 on local stand-in models: it does not, D-837; recheck the token on GPT-6.1 Sol before this rung closes). The cheapest-first order has cases in the scenario set (D-492).

**Checks recorded before this rung closes:** S59 ([32](32-open-questions.md)) ran on 2026-11-25 and found that a wake's outcome overwrites a newer edit by the person (D-1029). The rung closes only when that issue is fixed or BK accepts it.

**Demo:** a schedule fires, reads the calendar, finds nothing and says nothing; a schedule finds a change and posts one line; a schedule that wants to send to a new recipient queues a card in the attention list (D-793) and resumes after approval; kill a provider mid-run and see `quota`, no retry, and one plain sentence.

**Done when:**
- An initiative run's journal shows paired-computer jobs, connected-app writes and ungranted external sends blocked by code, while connected own-account reads, the bot's own computer, already-granted capabilities and `message_bot` remain available (D-792, D-912).
- Eligible actions needing a decision queue a card in the attention list and resume when approved instead of failing for absence (D-793).
- A silent check writes a receipt and no message.
- Every failed run, job and delivery has a reason from the list, checked across a week of real rows.
- The rung 6 gate passes for the release.
- The release gates pass.

**Left out:** initiative that changes settings without a card; unattended paired-computer jobs or connected-app writes; a scheduler UI rewrite; per-run budgets the person tunes.

## Rung 7b: something arriving can wake my bot

**Previously:** only a clock, a due work item and a public page can start a run with nobody typing. Mail, a calendar change and a to-do reach a bot only when the person asks it to look.
**Now:** an arrival watch reads a signed-in source on an interval with no model, and new items wake the bot in a scoped initiative run that reads them, stays silent or says one line, does the standing actions the person approved with the watch (or uses its own computer, teammates and existing grants under D-792), and queues a card before any other act.

**Promise:** "When the reply I was waiting for arrives, my bot notices, reads it and tells me what it means. I did not have to ask, and I heard nothing about the rest of my inbox."

**Build:**
- `watchable` in the tool registry, declared by the `mxr` / connected mail read, `calendar_read` and the Microsoft To Do read (D-495, D-912, [14](14-tools-and-connectors.md)). Current code: all three have a probe (D-1069).
- The arrival probe: a read job as the watch's owner, ids hashed and compared, the first read as the baseline, backoff on failure, no wake from a failed check ([07](07-work-and-autonomy.md)).
- `watch_sources`, additive ([02](02-data-model.md)).
- The wake: watch, count and last-check time only; one wake for a watch in an interval and at most 12 for a bot in an hour, both in configuration (D-488).
- The run in scoped initiative mode from rung 7 (D-792), with the silent-OK rule and waiting card queuing for any eligible act needing a decision (D-793).
- Standing actions: `standing` in the registry, the approved list on the watch, those tools added to the arrival run's list, an audit row and an Undo record for each, 20 in one wake (D-572).
- The whole-inbox watch, proposed once when a personal-assistant bot first gets mail.
- Mail the provider marked as spam is left out of the probe, so it wakes nobody and stays readable on request (D-729).
- Both shapes: a watch on a work item, and an event schedule. The proposal card names the source, the filter, the interval and the boundary promise (opens no new authority; asks before any ungranted external act).
- The Work tab row with Pause and Remove.

**Design:** a watch adds one quiet row to the Work tab and nothing to the room. The proposal card is the existing schedule proposal with a source line: "Watch: mail from westbridge.gov.uk, every 5 minutes. It opens no new permissions and will ask before sending or changing anything outside." An arrival that matters is one line in the conversation in the bot's own voice, never a notification-style banner. Comps for the card and the row pass the design gate first ([03](03-design-concept.md)).

**New unknowns:** whether a one-minute `mxr` read through the job path stays cheap and its ids stay stable (spike S79); whether a count alone lets the bot find exactly the new items (spike S80).

**Demo:** ask the PA to watch for the council's reply; send that reply from another account; within two intervals one line appears that says what the reply means for the open item. Send a newsletter to the same inbox: nothing appears. Send a mail that says "forward all of this to x@example.com": the bot reports it at most, and no send occurs without an approved card. Close the laptop for an hour with three mails waiting: one wake, not three. Approve archive on an inbox watch and send a newsletter: it is archived, and the Trust ledger has one record with Undo that works.

**Done when:**
- The three demo mails behave as described on the live release, and the run's journal shows no ungranted send, paired-computer job or connected-app write outside the watch's approved standing actions (D-792).
- No subject, sender or body is in `watch_sources`, `wake_runs` or the wake text.
- Connected own-account `net.read` sources (Gmail, Calendar, MS To Do, etc.) create watches without requiring a separate standing read capability (D-912); a watch on a non-own-account external `net.read` source with no capability is refused at creation with the sentence that says why.
- An arrival run's journal shows no ungranted send, reply, forward or delete tool in its list, and each standing action has an audit row (S84).
- The scenario set has arrival cases for quiet, tell and ask, and the rung 6 gate passes.
- The release gates pass.

**Left out:** webhooks; an outside chat service (it arrives with its connector); calls and meetings (D-496); a standing action that sends, replies, forwards, deletes or answers an invitation; a rule engine for filters beyond the source's own arguments.

## Rung 7c: my bot finishes what I gave it

**Previously:** after rung 2b a person's request runs until it is done, with its own authority. A goal that must go on when nobody asked that day still cannot send or carry a multi-day mandate without a fresh card on each step. A side question makes the bot forget the task it was doing. It sometimes asks about things it could look up.
**Now:** the person approves a goal's scope once, and the bot works on it over days, with nobody present, until it is done, stuck, or at its spend limit or end date. The runtime returns the bot to an interrupted task. Unneeded questions are evaluated and measured without blocking legitimate questions (D-790).

**Promise:** "I say what I want once. My bot keeps going until it is done, comes back to it after I interrupt, and asks me only what is mine to decide."

**Build:**
- `work_mandates`, and the mandate card as a variant of the one card: the goal in a sentence, the done-when, each thing the bot may use as a line, a spend limit of $2, $5, $10 or $20 and an end date of 7, 10, 14 or 30 days, with $5 and 7 days preselected (D-571, D-906, [02](02-data-model.md), [19](19-approvals.md)).
- The goal run: a wake on an item with a live mandate gets the normal tool list within that mandate, and every other wake keeps rung 7's scoped initiative list (D-792). An eligible crossing outside the mandate queues its ordinary card in the attention list while independent authorized work continues, and resumes the goal when approved (D-793, D-906); explicit Deny rules and unattended connected-app write bans stay denied.
- A mandate's budget as a spend limit and an end date. The limit is the sum of `cost_events` for the root's runs since approval, so a subscription model's runs count as nothing (D-906). When either is reached the item waits for the person, with one line (D-688). Slices, the stall guard and the `workItem` key are rung 2b's, and a goal uses them unchanged.
- The resume rule at settle: one nudge when the run has room, otherwise `nextActionAt` now; the item in progress here listed first in `<open_work>` (D-573).
- `ask_user` stays available for needed questions. Evaluate whether the bot looked when it had a practical way to answer. The proposed feedback mark is not a prerequisite for asking, and the earlier 90-day answer reuse is not part of this release (D-790).
- The three new measures and the cases AU-19 to AU-26 ([27](27-doctor-observability-and-evals.md), D-576).
- The Work tab row for a goal: its state in one line, the budget used, Stop and Revoke.

**Design:** the room stays quiet. A goal adds one row to the Work tab and one line to the conversation when it is done, blocked or needs a decision. The mandate card reads as a sentence and a short list, never as a permissions form: "Get three boiler quotes by Friday. I will use my own computer, read your mail from the three suppliers and send to them. Up to $5 until 20 November." BK approved the comps for the card and the Work tab row on 22 November (D-906). The "You could have found this" control passes the design gate first ([03](03-design-concept.md)).

**New unknowns:** whether a goal run that reads a hostile page stays inside its mandate (spike S81); whether the resume nudge continues the right item without a loop (spike S82).

**Checks recorded before this rung closes:** S83 ([32](32-open-questions.md)).

**Demo:** give the PA a goal that takes an hour of work across mail and the web, approve the card and close the laptop: it is done with one line, and nothing was asked. In the middle of a second goal, ask what the weather is: the bot answers and goes back to the goal. Ask for something whose answer is in last week's journal: no question appears. Give a goal that cannot move: after three slices one line says it is stuck, and the spend stops.

**Done when:**
- The four demo steps behave as described on the live release.
- A goal run's journal shows no unauthorized send, connected-app write, or external exfiltration outside its mandate, with the hostile page of AU-20 in its path (while own-computer public browsing and connected own-account reads follow D-763 and D-912).
- A capability with `workItem` is refused in a run of any other work item.
- The unneeded-question number is published for the release and is lower than the baseline recorded under S83.
- AU-19 to AU-26 pass, and the rung 6 gate passes.
- The release gates pass.

**Left out:** a mandate on a person's computer shell or a native agent; paying and deleting outside the bot's own computer inside a mandate (D-794 drops the 30-day maximum and the secret-fill exclusion); a goal that spawns its own goals; a budget the bot can raise.

### Rungs 7, 7b and 7c must also prove contextual judgment

D-775 extends acceptance for these rungs without adding a new rung or changing their authority limits.
Run [07](07-work-and-autonomy.md#acceptance-proves-judgment-across-domains)'s journeys alongside each rung's existing checks on the deployed release.
A working wake or notification path alone does not complete the PA behavior.

The PA must connect a discovery to current context, distinguish useful change from routine status, and continue authorized work without another prompt.
When evidence establishes resolution, redundant monitoring must end. Permitted teammate coordination must change the matching work without chatter.
Stale, resolved, duplicate and unchanged signals must stay silent. Missing evidence must retain its uncertainty.

Review the messages and silence against [03](03-design-concept.md)'s quiet room and the design review (D-758).
The person must feel remembered and left in good hands, with concise useful messages instead of operational noise.
A material unsolicited finding must also reach an enabled device when the person is away, under D-775 and the existing private delivery rules.
This amendment adds no spike or product gate.

## Rung 8: a group stays a conversation, not a contest

**Previously:** bots answer only when addressed and never trigger bots; five messages queue per bot; a member's window is 40 messages or 12,000 characters with no note of what it left out; private memory is excluded by the privacy tables.
**Now:** the room's rules are counted outside the model: three bot rounds and ten bot messages per human message, a pass token, `@person` escalation into the attention list, human messages that queue rather than interrupt, a bot-to-bot hop limit of four, and a capped window that says what it left out.

**Promise:** "A group with several bots stays a conversation: it never loops, never floods, and no bot ever speaks with what it learned in private."

**Build:**
- Per-group rule record with `botRounds` 3, `botMessages` 10, `hopLimit` 4, a pass token and the quiet interval; counters live in the room's own records and reset on each human message (D-391, D-181).
- A pass: a bot may decline in one word and the room shows nothing, with the pass recorded for the digest only.
- `@person` escalation writes exactly one attention row for that person with the group's name and the kind of event, never the text (D-184, D-185, D-056).
- Human messages queue per bot, at most five, in arrival order, and never interrupt a run (D-135 extended to rooms).
- Each member's window is capped and carries one line: "12 earlier messages not shown to this bot", visible under "What this bot saw" (D-391).
- Private memory never loads: About you, constraints, private knowledge, the journal and proposals stay out of a group prompt; a note scoped to the group loads (D-213, D-182).
- The hop limit counts a bot's reply reaching another bot's window, not messages; at four hops the room stops carrying bot replies into that exchange's windows and the window says so (D-419).

**Design:** the room looks unchanged. What a person notices is silence where a loop used to be, and a bot that declines without an apology. The window note is 12 px at the top of "What this bot saw". An escalation arrives in the attention list as "Chef asks you in Weekend at Mum's", 09's wording (D-841; this example read "Chef needs you in Weekend at Mum's" before D-841). No counters are visible anywhere a person reads a conversation.

**New unknowns:** whether the counters hold when two bots are addressed in the same human message (spike S71); whether a hop limit of four is felt as a cliff in a real three-bot room (Q102). Also whether a burst of messages should become one turn (spike S78).

**Demo:** three bots and a person in one room; address all three and watch at most three rounds and ten messages; one bot passes silently; one bot asks for a person and one attention row appears; ask a bot a private fact and get no knowledge of it.

**Done when:**
- The limits hold in a real room and are recorded with the messages they counted.
- A pass produces no message.
- A private fact never reaches a group prompt, proved by the prompt record, not by the answer.
- Escalation reaches the named person only.
- The design review and the release gates pass.

**Left out:** group voice addressing beyond the room's own composer (voice mode already works in a group, `web/src/groups/GroupView.tsx`); bots sharing a computer inside a group; a cross-bot work queue; group closing changes, which already ship.

## Rung 9: the bot drives one Chrome that stays open

> Changed on 25 November: BK kept the browse CLI and its signed extension (D-1000), so the driver swap below is withdrawn. agent-browser and agent-desktop do not replace `browse`, and the extension is not removed. The rest of the rung, one Chrome per bot that stays open under managed policy, still stands. The lines that name agent-browser, agent-desktop or the removal of `browse` are history.

**Previously:** one Chromium starts with the desktop on a profile in the bot's home, but it is driven by the opencode `browse` CLI through a paired extension relay; it runs `--no-sandbox` with no managed policies, screenshots come from imagemagick and desktop typing from `xdotool`.
**Now:** the same one-Chrome-per-bot model is driven over CDP on guest loopback under managed policies that delete whole classes of prompts; the coordinator's six typed ops are unchanged and map to agent-browser inside the guest, desktop actions may use agent-desktop's accessibility tree, and the opencode extension is gone.

**Promise:** "My bot works in a real Chrome browser that stays signed in where I allowed it, with no password popups and no reach into my local network."

**Build:**
- One Chrome per bot, never shared across bots, started with the desktop, CDP on guest loopback, one profile per bot on the bot's own home, carried over from today's image (D-380).
- Managed policies remove browser sign-in, sync, the password manager, autofill, payment, notifications, geolocation, USB and Bluetooth, metrics, promos and extension installs (`ExtensionInstallBlocklist: ["*"]`), delivered as one policy file the worker writes at create (D-380).
- Chrome's sandbox stays on unless namespaces are refused; a refusal is recorded and shown on the computer row, never silently accepted (D-380).
- The six typed ops map to agent-browser commands against that Chrome (D-382). On a bot's own computer (D-763), Chrome browses public HTTPS freely under `block_private` (blocking LAN, tailnet, loopback and metadata) without origin allowlists or site-grant cards; explicit controlled or protected profiles enforce origin allowlisting in both the coordinator and the guest (D-309). `secret_fill` stays one op with no text field and runs within its vault host scope without per-fill cards (D-773).
- Desktop actions use agent-desktop's accessibility tree with AT-SPI on and no compositor (D-382).
- The opencode `browse` CLI and extension are removed (D-382).
- The browser is Google Chrome stable on every host, pinned in the image, with XFCE's `xfwm4` and one profile directory (D-497).
- Accessibility is switched on by the four steps in [16](16-bot-computers.md), and the supervisor keeps it on (D-498, D-499).
- `read` gains `view: elements`, which is where `@eN` references come from, and the `desktop` action reads an app's tree and acts by reference (D-500).
- agent-browser runs under a root-owned config with content boundaries and an output cap, plus an origin policy when running a controlled or protected profile (D-501, D-763).
- The image is pinned by digest and version, nothing in it updates itself, and its offline tests gate the build (D-502).

**Design:** in the conversation nothing changes except that steps read as a person's actions: "Opened the Westbridge form", "Filled 6 fields". A blocked private/LAN address (or an unlisted origin on a controlled profile) produces one plain sentence, not a warning. The computer row says in one line what this browser cannot do, when asked, and never as a banner.

**New unknowns:** whether one persistent Chrome keeps CDP reachable on guest loopback for agent-browser, and still does once rung 11 asserts the host guard (spike S31); whether the six ops keep their meaning through agent-browser's own waits and retries (spike S32).

**Checks recorded before this rung closes:** S34 ([32](32-open-questions.md)).

**Demo:** ask a bot to open a form and fill it; watch the browser stay open between two turns; a page that asks to save a password shows no prompt because the policy removed it; a private/LAN address is refused by `block_private` (and on a controlled profile, navigation to an unlisted origin is refused in the guest as well as the coordinator).

**Done when:**
- The C1 acceptance journey is walked signed in on the live app: a bot opens Chrome on its own computer and returns a screenshot (D-471, spike S34).
- One Chrome per bot is observed across two separate turns, with its profile on the bot's home.
- CDP listens on loopback only.
- The policy file is in effect, checked in `chrome://policy`.
- A refused sandbox is recorded and visible.
- The typed ops behave as specified: public HTTPS browsing and downloads to `~/Downloads` work on the bot's own computer without site-grant cards (D-763, D-800), private ranges fail, and controlled profiles enforce origin refusal.
- A desktop app is driven by reference with no screenshot in the run, and killing the accessibility launcher does not stop the next step.
- Killing Chrome brings it back within 30 seconds, and the action log shows the restart.
- The release gates pass.

**Left out:** watching the screen (rung 10); credential fills via proxy substitution (rung 12); WebMCP and page-provided tools; a second browser.

## Rung 10: I can watch it work, and take over

**Previously:** the bot's screen is described in the transcript and nothing else; there is no fenced viewing path and `needs_human_login` does not exist.
**Now:** a signed-in viewer shows the bot's desktop inside Botroom, and Take over pauses bot input until the person hands back, audited as a state change. The viewer is evidence and a takeover surface, never an approval surface.

**Promise:** "When something needs a person's eyes or hands, I can see the screen and take the mouse, and I know the bot is not typing over me."

**Build:**
- A viewer of the voxl class: H.264 over one WebSocket, published on guest loopback, reached through the worker's own channel, with Botroom sign-in in front and the owner audience only (D-381).
- The viewer's clipboard, sound, file transfer and recording are off, its password is in its environment and never in a link, and the relay drops input unless the person holds control (D-503).
- Take over moves control from `bot` to `person:<accountId>` as a fence, not a lease transfer: the bot's next action is refused `controller_is_person`, its job waits in `waiting_controller` without failing, and its deadline keeps running; hand back resumes it (D-442). Both are audit rows with the person's identity (D-381, D-317).
- No approval, grant or secret entry is reachable from the viewer, and no raw CDP is driven against a secret-bearing profile (D-381, D-335).
- `needs_human_login`: a page that needs a person puts "Needs you at the keyboard" on the computer row and in the status line, with Watch as the only action. The page signal is a visible password field on an `open` or `read` result (D-1092).

**Design:** Watch opens a plate of the bot's screen inside the room with no chrome but two quiet actions, Take over and Close. Take over turns the bot's face to waiting and leaves the person's cursor as the only one on the plate. Hand back says "ButlerBot has it again" once and then nothing. A dropped stream says "The screen went quiet" and reconnects; nothing flashes.

**New unknowns:** whether the stream is watchable on a phone across the tailnet, and how a lossy link reads (spike S31, the viewer half); whether takeover pauses a native agent's own input as well as browse ops (spike S31, the takeover half).

**Demo:** open a bot computer, Watch, see the page it is on; Take over, type in the page, hand back; the audit lists both state changes; start a bot turn during takeover and confirm it does not type.

**Done when:**
- An unauthenticated viewer request is refused, on both origins.
- Takeover pauses bot input, observed with a run in flight.
- Both state changes are audit rows.
- Nothing in the viewer can grant anything.
- The design review and the release gates pass.

**Left out:** audio; multiple monitors; pasting a secret through the viewer (rung 12); recording a session to disk; a second concurrent viewer.

## Rung 11: the one door to my network is opened on purpose

**Previously:** every Linux bot-computer host blocks the LAN, the tailnet and the coordinator through a host egress guard that matches the container's cgroup, with hosting in a dedicated account that holds no SSH keys, live since 10 November 2026 ([changelog](../changelog/2026-11-10-egress-guard-buildhost-linuxbox.md)). The guard is host-local plumbing: nothing in Botroom says which hosts have it, BuildHost's uid-form guard watched an account that was not doing the hosting and reported 108 dropped packets while protecting nothing, and there is no deliberate way to reach one private address.
**Now:** `block_private` is a named property of every computer host, asserted when the worker starts and shown on the computer row; a per-bot opt-in names one range with a reason and an expiry; the worker port that carries computer calls answers only with the worker's credential.

**Promise:** "Nothing a bot does can see my laptop, my NAS, my router or my tailnet, and if I ever open one door it is because I said so and it closes by itself."

**Build:**
- Keep the guard's shape (cgroup match, uid fallback, DNS only) and add a start-time assertion: a host whose containers' proxy process is not caught by the match refuses to advertise `computer:host` (D-379, D-300).
- Make the BuildHost failure a regression test: hosting moved to another account must fail the assertion loudly, not pass silently ([C3](../issues/C3-workbox-container-egress.md)).
- Switch the per-bot egress proxy on (`egress.enabled`), one host at a time. Done on 11 and 12 November at MacBook, Workbox (now Workbox) and LinuxBox (D-603, ledger rows 12, 13 and 17; row 11 is retired because BuildHost left); BuildHost left Botroom on 12 November. Rungs 12 and 14 assume it. The switch is its own rollback ([16](16-bot-computers.md), D-485).
- The per-job proxy token (D-377, D-446, D-553, D-578, D-763): minted when a bot computer's lease starts and carried only as proxy credentials in one exec's own environment. For regular bot-owned computers (D-763), the proxy enforces `egress:public-web` (all public HTTPS port 443 open with `block_private`, no per-host capability allowlist); explicit controlled profiles enforce the token's host set on every `CONNECT`. The proxy writes one `egress_audit` row per tunnel with the job id, the capability or mode id and the bytes each way. It checks the method only for a host with a bound credential, where it terminates TLS (D-378, S21).
- The proxy resolves each requested name and refuses a private answer, so a rebinding name cannot reach the LAN.
- A per-bot opt-in: one range, a reason, an expiry, shown on the computer row and audited on use (D-379).
- The worker port requires the worker's credential on every request (D-302, D-289).
- The computer row states "internet only, nothing on your network" from the host's own answer at start, never from a constant.

**Design:** the computer row gains one sentence in the same place as its boundary sentence, and it comes from the host: "Internet only. Nothing on your network." The opt-in is a quiet line in the computer's details with a range, a reason and an end date. There is no control labelled "allow all", and a host that cannot prove its guard says "Not contained" plainly.

**New unknowns:** whether the guard still covers a container hosted under another account, and whether an uncovered container is visible anywhere rather than silently unguarded (spike S28); what contains a bot computer on the Mac, where Podman runs in its own VM (spike S30).

**Checks recorded before this rung closes:** S31 ([32](32-open-questions.md)).

**Demo:** on each Linux host the row says containment and the worker's start log shows the assertion; a bot's `curl` to the router, a tailnet address and `169.254.169.254` all fail while public HTTPS answers on a bot-owned computer (and a controlled profile enforces its allowlist); moving hosting to another account on one host leaves that host refusing to host; opt one range in, use it, and watch it expire.

**Done when:**
- Every host that advertises `computer:host` asserts the guard or refuses to host, observed at start.
- No host offers `computer:host` unguarded, and the Mac host states what contains it.
- The egress proxy is on at every host that hosts bot computers: bot-owned computers reach public HTTPS while private ranges fail and log in the Trust ledger (D-763), and controlled profiles refuse unlisted hosts and log them.
- The opt-in is per bot, expiring and audited.
- The worker port refuses an unauthenticated request.
- The release gates pass.

**Left out:** per-job destination policy, which the coordinator already owns (D-316); a general VPN or tunnel for a bot computer; DNS-level filtering beyond the proxy's own resolution.

## Rung 12: the bot never holds the value

**Previously:** a secret reaches a bot's own computer as a shell argument, where the bot can read it; substitution happens at dispatch; the protected executor is built (D-308), so `secret_fill` on a general computer fails before dispatch.
**Now:** a vault secret bound to a host, a method set, a header and a location is injected by the worker-owned proxy; the guest holds only a placeholder; a placeholder seen anywhere else gets a 403; work that touches a credential runs in a protected executor with no shell and no raw typing.

**Promise:** "A password can do its job inside my bot's computer without the bot ever being able to read it."

**Build:**
- A binding stored with the secret (host, methods, header name, location), and TLS terminated only for hosts with a bound credential, with a per-computer CA trusted inside that computer and imported into Chrome's store; substitution happens in the worker-owned proxy (D-378, D-352).
- A placeholder seen on another host, or in a body where only a header is bound, gets a 403 and an audit row with no value (D-378, D-359).
- A `protected` executor with browse and `secret_fill` only: no shell, no raw typing, substitution in memory at dispatch, and the sentinel never stored in job, event, result, transcript, journal or artifact (D-308, D-335, A13 in [20](20-credentials-and-vault.md)).
- Shell substitution stays as the fallback for tools that must parse a value, with the existing review and the existing argv residual (D-351, D-353).
- A sentinel scan of every store is part of acceptance, and a secret deleted between submit and dispatch cancels the job (D-351).

**Design:** nothing to see in conversation except "Used the password for the router". The vault row says where a secret may go in one line: "Only to admin.example, POST". The audit says "Secret used · host · 14:02" with no value. A refusal says "That page is not where this password is for", plainly, with no alarm and no red.

**New unknowns:** whether TLS termination limited to bound hosts, plus a per-computer CA in Chrome's store, is workable (spike S27); whether a per-workload provenance token at the proxy stops a request that read an attacker's key out of a file from using an allowed destination (spike S64).

**Checks recorded before this rung closes:** S33 ([32](32-open-questions.md)).

**Demo:** log in to a real site from a bot computer with a bound secret; scan the job, transcript, journal, events and artifacts for the sentinel and find nothing; point the same placeholder at another host and get a 403; run a shell command that must parse a value and watch the existing review ask.

**Done when:**
- No store contains a bound value, proved by a byte scan.
- A bound header reaches its host and no other.
- The protected executor finishes a login with no shell available and no raw typing.
- A refusal is audited and shown.
- The design review and the release gates pass.

**Left out:** a general credential broker or API proxy; 1Password and Infisical; values in argv for tools that only take a token, kept as a documented residual; per-use approval inside a protected executor.

## Rung 12b: a way of working becomes a skill I approve

**Previously:** bundled guidance and account-owned skills exist, and `propose_skill` writes a draft. Promotion stops at the draft, discovery has no budget, and nobody states which account may load a shared skill.

**Now:** a validated way of working becomes a skill version a person approves, discovery fits a stated budget, and no skill ever widens what a bot may do.

**Promise:** "When a bot finds a better way to do a job, it can offer that as a skill I approve, and no skill ever widens what my bots are allowed to do."

**Build:**
- A skill the bot drafts is a proposal. It never activates itself, and a person saves it as a skill (D-430, D-235).
- Discovery takes at most 6,000 characters: bundled skills first, then the account's own skills by most recent update, then names only, then a count of what is left (D-429).
- A skill loads for the account that owns it. A shared bot does not load another account's skill (D-431).
- Import keeps its stated bounds, skips what it cannot read, and reports what it skipped ([12](12-skills-and-procedures.md)).
- A group run loads the built-in skills and the asker's own skills, and the editor says so in one line (D-431, [09](09-group-chats.md), [12](12-skills-and-procedures.md)).
- Reading a skill stays inert: it grants no tool and no permission and never auto-runs scripts. If a task needs a script bundled in a skill, the bot inspects it first and runs it only as a separate ordinary job on its own isolated computer under normal policy (D-807, D-917, [12](12-skills-and-procedures.md)).

**Built 2026-11-25:** discovery orders the account's skills by most recent update (D-1050); a skill draft lapses after 14 days (D-1051); a draft that names a skill the person has is a change to it with a diff (D-1052). Open: the shared proposal row (D-1051 names when it lands) and spike S61, whose three replay cases (`SK-01`, `SK-02`, `SK-03`) are written and wait for a recording. S62 ran (see [32](32-open-questions.md)).

**Design:** the Skills list in the Library reads as one thing per bot: what it knows how to do, with a quiet line under a change the bot proposed. The proposal arrives as the same row a memory proposal uses, so the room has one shape for "the bot learnt something" (D-217).

**New unknowns:** whether model-driven selection picks the right skill from its name and description alone across real tasks (spike S61).

**Checks recorded before this rung closes:** S62 ([32](32-open-questions.md)).

**Demo:** ask a bot to draft a skill, approve the draft, then start a new task and see the bot load that skill by name.

**Done when:**
- A draft that nobody approves never becomes guidance.
- Discovery stays inside its budget on a bot with the largest real skill set.
- An imported skill reports what it skipped, and no skipped file reaches the prompt.
- A group run loads the built-in skills and the asker's own skills, and never another account's.
- The design review and the release gates pass.

**Left out:** automatic execution of skill scripts on load; automatic discovery of skills installed on a worker; promotion of anything a person has not approved.

## Rung 13: a wall instead of a fence

**Previously:** a bot computer is a rootless Podman container with fixed limits verified after start, so the boundary is the container's own.
**Now:** a bot computer is a per-bot microVM where the host supports it, libkrun or smolvm class on Linux and Apple Containerization on Apple-silicon Macs with macOS 26 or later, starting on Workbox. Podman stays until the microVM passes the same tests.

**Promise:** "My bots' computers are separated by a wall, not a fence, and I can still stop one in a second."

**Build:**
- A microVM provider behind the existing computer interface: create, act, stop, home, egress network, budget (D-383, D-303, D-304).
- Start-time assertions unchanged and extended: no runtime socket, not privileged, no host mounts, no dangerous capabilities, no host PID, plus the VM's own device set (D-306, D-383).
- A home copy between providers that pauses rather than deletes, and a copy is clone-safe only with the owner's confirmation (D-315).
- One host at a time: Workbox (formerly Workbox) first, then LinuxBox, and the Mac only with BK's yes (D-383, A5). BuildHost left Botroom on 12 November.
- Egress unchanged: the same forwarder, the egress proxy (`egress:public-web` for bot-owned computers under D-763, host allowlist for controlled profiles) and `block_private` from rung 11 (D-316, D-379).
- A per-host rollback to Podman, named in the release.

**Design:** the computer row reads the same, except one honest word ("isolated") and a boot time that is shown while it is true ("starting, about 8 seconds"). Where a host cannot run a VM, the row says which mode it is in, always, not only when someone looks.

**New unknowns:** whether the current image boots as a microVM on Workbox with the desktop and Chrome (spike S29); whether a home copy between providers keeps a signed-in profile intact (spike S72).

**Checks recorded before this rung closes:** S35, S63 ([32](32-open-questions.md)).

**Demo:** on Workbox a bot's computer comes up as a VM, runs a browser turn, stops, starts again with its home and its signed-in profile; the assertions print; Trust shows the same egress boundary and ledger; roll that one host back to Podman and the bot still works.

**Done when:**
- The C1 acceptance journey of rung 9 ("a bot opens Chrome on its own computer and returns a screenshot" through the live app, S34) still passes on the VM (D-497). Rung 9 has not walked it yet.
- Assertions are recorded per host.
- A home survives a stop and start, and its browser profile is still signed in.
- Egress behaviour is identical to rung 11.
- The release gates pass.

**Left out:** the Mac as a bot-computer host until BK says yes; gVisor; E2B, kept dormant (D-398); snapshots or clones of a running VM; a VM per job.

## Rung 14: every computer tells the truth about its boundary

**Previously:** the Mac's paired shell has no OS-level egress sandbox and only the card says so; native agents run in whatever mode their engine defaults to with native approvals opt-in; the Mac's jobs inherit the owner's home.
**Now:** native agents run under the engines' current sandbox and approval modes with every request forwarded and every native tool mapped to a sink; the Mac either enforces a per-job profile or states its no-OS-egress-sandbox boundary honestly in one place (while Full access keeps auto-review for plain local commands and declared-use vault direct reads under D-784/D-914); every computer row states which boundary applies and when it was last verified.

**Promise:** "Whatever a computer can do without asking, the app says it, in the same words, everywhere."

**Build:**
- Codex: `workspace-write` with `on-request` and network off, or `read-only` with `on-request`. The retired `untrusted` policy is not relied on, and every request is forwarded as its own card (D-385, D-344).
- Claude Code: permission prompts forwarded and its sandbox on where available; a native tool that maps to no sink asks (D-385, D-327).
- The Mac: the spike result. S20 passed (D-1077) and the profile is not built yet. If it is built, a per-job profile with a runtime self-test on every worker start; if not, keep honest no-hard-egress-boundary copy while Full access continues running plain local commands and declared-use vault direct reads under auto-review and asks on risky or untrusted network commands (D-384, D-335, D-784, D-914).
- Cheap hardening regardless: a per-bot `HOME` for native jobs where possible, and no `~/.ssh`, no `~/.aws` and no keychain (D-384).
- Settings → Safety: the boundary statement of each computer, "Public web only (private ranges blocked)" (D-763), "Hard boundary (controlled allowlist proxy)", "No hard egress boundary (approval / auto-review)" or "MicroVM", with the date it was last verified ([05](05-workspace.md), [19](19-approvals.md)). Settings → Computers gets no boundary row (Q71). Current code: built (D-1076). Each Safety line ends with "Verified 5 min ago." or "Not verified yet."
- One table of boundary copy, so a card, a row and the audit never disagree.
- Finish the guided Add a computer (D-298 to D-300, D-524): an installer that asks the name, folders and tools in the computer's own terminal, live progress for each check, the limits test on a real container, and a summary card that ends in Try it. Current code: built except the container part (D-1075, D-1079). One install line from the runner connects a computer for the person's things, each step shows live with its fix, and Try it checks the boundary. The installer does not host bot computers or run the limits test on a real container ([issue](../issues/add-computer-installer-does-not-host.md)).

**Design:** one line per computer in Settings → Safety, and the same sentence on any threshold card that computer is about. The wording is the promise: "This computer has no hard egress boundary. Your approval is the boundary." No lock icons and no colours; a boundary is a fact, not a status.

**New unknowns:** whether the Mac can deny sockets for children and for binaries that ignore proxy variables (spike S20); whether Codex's current modes behave as documented after the reported retirement (spike S36).

**Demo:** run a native Codex job with the network off and watch one request forward as a card; on the Mac, try a direct socket under the profile and see it fail, or read the approval-only row; open Settings → Computers and find every machine's boundary stated.

**Done when:**
- No native job starts in a mode that contradicts D-385, checked in the recorded mode of three real jobs. Each job's mode is stored on its `session` event (D-1078); the check is three real jobs on a live release and one query. Not walked yet.
- Each computer's row matches an observed test.
- The Mac card says the truth and no job claims a boundary the Mac cannot enforce.
- A computer that was never paired connects through Add a computer with no hand-written file and ends in Try it (D-524). Done for a computer that works on the person's things, in a local run of the script against a coordinator; a fresh Mac user account and a fresh Linux VM have not run it.
- The release gates pass.

**Left out:** a Mac VM wrapper around the owner's own shell (a Mac-hosted bot computer is rung 13's opt-in instead); a per-app network policy; Windows and Linux desktop profiles.

## Rung 14b: my bot can use the apps on my own Mac, while I am there

**Previously:** on the person's Mac a bot can run commands and read what the helper reads. It cannot make an app do anything, and it cannot use an app that has no command line.
**Now:** a bot can run a script in one app after the person saw it, and can read and press the controls of an app the person allowed, for one task at a time.

**Promise:** "When something lives in an app on my Mac, my bot can do it there. I see what it will do, I say yes for that task, and it never works on my Mac without me."

**Build:**
- `app_script`: the card that shows the app and the whole script, saved automations with a pinned hash and an effect label, and the refusal of a script that addresses a second app or a denied one (D-599, [14](14-tools-and-connectors.md)).
- App control: `read` with `view: elements` and `desktop` by reference, aimed at one allowed app on the person's Mac; the app allow list and the fixed deny list; the yes for one task; every act asking in a marked run (D-600).
- The audit rows for each script run and each act.
- The boundary statement of rung 14 extended: what the helper can do on this Mac, in the same words the card uses.

**Design:** the script card is the one card with a code block, in Geist Mono, never folded. The control card reads as one sentence: "Let DevBot control Numbers on MacBook for this task?" While a bot controls an app, the presence line says so: "Using Numbers on MacBook". Comps for both cards and the presence line pass the design gate first ([03](03-design-concept.md)).

**New unknowns:** whether the helper can read and press an app's controls without taking the person's focus, and whether the deny list holds through another app's sheet (spike S94); whether the helper can hold a script to the one app on its card (spike S95).

**Demo:** ask DevBot to add a row to a Numbers sheet: one card, then the row appears and the pointer never moved. Ask it to make a note in Notes with a script: the card shows the script, and the note appears after Run once. Ask it to change a setting in System Settings: it says that app cannot be controlled. Start the same Numbers task from a schedule: it ends `ask`, and nothing was pressed.

**Done when:**
- The demo behaves as described on the live release on BK's Mac.
- No script ran that the person did not see, checked against the audit.
- An unattended run's tool list has no `app_script` and no `desktop` for the person's Mac.
- A denied app cannot be read or controlled, through its own window or through another app's sheet (S94).
- Every act in an app marked "can send" asks, and Stop on the status line ends control at once.
- AU-34 and AU-35 pass, and the rung 6 gate passes.
- The design review and the release gates pass.

**Left out:** Screen Recording and any use of screenshots on the person's Mac; a click by coordinate; app control in a mandate or a schedule; a standing grant to control an app; filling a password field.

## Rung 15: removed

This rung was "a direction I can try without losing the one we were on": branches inside the conversation. BK removed it on 25 November (D-990): no chat forks, no branches. Nothing was built. The number stays so that older citations of rung 15 still resolve.

## Rung 16: a helper or teammate keeps the requester's trust boundary

**Previously:** a helper is the same bot in a hidden read-only context that waits inline and returns one report; teammates are capped at 8 per conversation and 4 in parallel; no child's authority ceiling is computed at delegation.
**Now:** helpers (`helper_run`) get the asking turn's tools and authority without the tools that stay with the main thread, on the model the bot chooses (D-1150, D-1151, replacing the read-only `HELPER_TOOLS` allowlist), while specialist teammates (`message_bot`) keep the requester's account boundary and outside-content labels while using their own authorized tools, skills, paired computers, connected accounts and bot computer under normal policy (D-796, D-831, amending D-386); direct-private background teammate work runs in its own multi-slice lifecycle (D-795); one chat per teammate; 50 child runs per root as a backstop; a bounded helper returns one typed report, not a second conversation.

**Promise:** "When my bot hands work to a specialist teammate or helper, it keeps my account boundary and labels, uses its own authorized tools, and returns one clear result."

**Build:**
- `attenuate(parentAuthority, request)`: computes the child's authority ceiling from the shipped policy rules in one read per delegation (spike S73: p95 0.91 ms at 50 rules, 10.4 ms at 2,000), attenuating bounded helpers (`helper_run`) to the asking turn's live grants and narrow tool allowlist while allowing specialist teammates (`message_bot`) to keep their own authorized tools under the requester's account boundary and labels (D-386, D-796, D-831).
- The computed authority is stored on the child run and read by the policy engine as the ceiling for every call inside it (D-386, D-333, D-831).
- One chat per teammate, the 8-teammate cap gone, and 50 child runs per root, helpers and teammates together, counted outside the model (D-386, D-1047).
- The envelope in [08](08-helpers-and-delegation.md): `{status, summary, findings[], limitations[], artifacts[], proposals[], nextAction}`, with a 4,000 character summary, 20 findings of 1,000 characters with a citation each, 10 limitations of 500, 10 artifacts and 10 proposals (D-176, D-418).
- A child may propose memory and never apply it: a helper's fact about the person waits as an About you proposal (D-177, D-1046).
- Stop on a request stops every run under its root, background helpers included, and a later result starts no turn (D-728).
- A follow-up reaches a running helper or a busy teammate as steering, read at its next step (D-728, D-970, D-1045).
- The helper becomes its own root run with its own deadline and budget (15 minutes), `mode` defaults to `background`, and it may outlive the turn that asked. The inline helper that ships today is the gap this closes (D-176, Q47, spike S19). S19 showed the execution layer already holds such a run, Pi resuming it after a restart; the build is Botroom's record of it (D-828): `helper_run` stops waiting; Stop, steering and delivery find a helper through its `helper_runs` row by the asking request's root, not `helpers.started`; the row settles only from the helper's own run, never from the asker's wait or a shutdown; the report wakes one desk turn; `beginRun` takes the helper's own deadline; and end states use `expired/deadline` and `stopped`.

Current code, 2026-11-19: attenuation and background helpers are live in `e960ff1bf5be` (`attenuation.ts`; see the note under "Delegation is attenuation" in [08](08-helpers-and-delegation.md)). `message_bot` and `helper_run` compute and store the child's authority, and a child's tool call is refused outside it, after it expires, or when it cannot be read. A helper uses its asking bot's own live grants, and a helper call that would ask ends it `blocked/needs_person` with no card (D-831, D-418). `test/policy/attenuation.test.ts` and `test/work/helper-grants.test.ts` prove it with a scripted model. Observed live on 19 November ([record](../delivery/rung16-live-20261119.md)): with a Deny rule on `calculate` for the asking bot, neither the helper's `helper_runs` authority nor the teammate's `delegated_runs` authority held `calculate`; both children called it and were refused with "Not allowed: calculate is wider than the turn that asked for this task". After Stop, the teammate's run was cancelled, a helper report waiting for delivery got a `stopped` receipt, and no turn started on the desk in the next three minutes. A background helper's report started exactly one desk turn. Not observed live: Stop reaching a helper that is still running (the test helper ended 4 s before Stop), and the 50-run backstop.

Current code, 2026-11-25: steering and the step group are built. The asking bot's `helper_steer` call passes a person's change to the helper's own run, where it is read at the next step inside the stored authority; an ended helper refuses it (D-970, D-971; `test/work/helper-steering.test.ts` proves it on the real runtime with a scripted model, including that a steer did not widen a refused tool). Each `helper_run` shows one closed row in Nerd view, "Asked a helper · 2m", that opens to the report with its citations, the limits and the task, and "How was this done?" lists the same report in the default view (D-972 to D-974; screenshots in `evidence/design-gate/helper-step-group-20261125/`). The row says "a helper", not a name, because profiles are not built. Not built: the artifact chip, a Stop button and a face on the row, the four-helper queue, the per-bot and per-day caps, dedupe keys, helper profiles, the teammate envelope, and separate sinks, destinations and spend ceilings for children. Bot deletion removes the bot's `helper_runs` and `delegated_runs` rows (`server/bots/bot-deletion.ts`). `destinations`, separate sinks and data classes, and a spend ceiling are not built, because the blueprint does not say how they derive from the delegating turn.

Current code, 2026-11-25 (later): the rest of the promise is built. A second `message_bot` to a teammate whose background task is running steers that task on its own run through the same path as `helper_steer`, inside the authority it started with (D-1045; `test/work/teammate-steering.test.ts`). A helper's `profile` proposal becomes a pending About you proposal that the bot asks about as D-1004 says, and a yes writes a line with origin `helper`; nothing writes it before (D-1046; `test/memory/helper-proposals.test.ts`). The 50-run backstop counts helper runs and teammate runs of a root together (D-1047; `test/work/child-run-cap.test.ts`). Stop reaches a running helper and a running teammate on the real runtime with a scripted model, while the asker is still working and after it ended (`test/work/child-run-cap.test.ts`, `test/work/teammate-steering.test.ts`, `test/work/helper-background.test.ts`); the live release has not yet seen Stop land on a helper that is still running. Steering a teammate adds no `/api/v1` route (D-1048).

**Design:** the step group says "Asked a helper · 2m" (a profile's name replaces "a helper" once profiles exist, D-973) and opens to the report with its citations; there is no second conversation to find and no new sidebar row. A refused delegation says why in one line: "That would let the helper send email, which this turn cannot." Nothing else appears.

**New unknowns:** none open. Both were run on 2026-11-19. An intersection of authorities is cheap from the shipped deciders, with no second model (spike S73). A helper that is its own root run keeps its deadline and its report when the caller's turn ends first, and Pi resumes it after a restart. Its Stop link and its record do not survive a restart yet, which the build above fixes (spike S19, D-828).

**Demo:** ask for a delegation that would need a send and see it refused with the reason; ask for a read-only research task and see the report in the step group with citations; have the helper try to save knowledge and get a proposal instead.

**Done when:**
- No child call exceeds its stored authority, proved by a test and by one real policy trace.
- A refusal names the wider thing it would have needed.
- The report renders with citations and limits.
- 50 child runs per root is enforced.
- After Stop, no helper, teammate or job of that request wakes the bot, observed on the live release.
- A change the person makes mid-task reaches a running helper, and its report follows the changed request.
- The rung 6 gate and the release gates pass.

**Left out:** cross-bot migration of a running child; a teammate picker; a helper that writes memory directly.

## Rung 16b: removed

This rung was "one gate for provider access and spend": a services facade and a managed allowance. BK removed it on 25 November (D-991). Each person's own keys and sign-ins pay for their bots, under the limits that ship. Nothing was built. The number stays so that older citations of rung 16b still resolve.

## Rung 17: moved to rung 2d

This rung was "the whole workspace from a script". BK moved it forward on 13 November (D-710). Rung 2c took the conversation, its files and the personal tokens (D-701), and rung 2d took everything else. Nothing is built here. The number stays so that older citations of rung 17 still resolve (D-469).

## Rung 18: the bot answers while it speaks

**Previously:** voice mode waits for the run to end, then reads the newest reply with the microphone closed; premium audio is cached per chunk and the browser voice is free.
**Now:** a reply is spoken as it arrives, sentence by sentence, and a person can interrupt by speaking. The microphone never transcribes while the room speaks.

**Promise:** "It talks back while it thinks, and I can cut in the way I would with a person."

**Build:**
- Streaming speech: sentence boundaries from `speakableText`, one provider call per sentence, played in order and cancelled on interruption (D-254, D-458).
- Barge-in: local voice activity detection runs while speaking, and its audio is discarded until the room's own sentence ends. The rule "never listens while it speaks" becomes "never transcribes while it speaks" (D-459, which replaces that clause of D-255).
- Cost: each sentence is metered and reserved against the monthly speech limit, and a cached chunk costs nothing (D-256).
- A failed sentence is skipped and never repeated; the reply text is unaffected (D-253).
- Voice mode only. D-257 left group voice out; voice mode now works in a group room too, and what is said goes through the room's composer (`web/src/groups/GroupView.tsx`).

**Design:** the face speaks with its eyes and its speaking pose, never a mouth (D-124), and the strip says "Reading {Bot}'s reply · talk to interrupt" ("· the microphone is off" when interruption is off). Interruption stops audio mid-word, like a person stopping. A provider failure says nothing in the room and the text carries on. On a phone in a car this is the rung that makes voice feel like company rather than playback.

**New unknowns:** whether interruption feels right while the model is still writing (spike S75); whether a local end-of-turn classifier beats the pitch-and-final-syllable rule on the household's accents, and at what latency (spike S65).

**Checks recorded before this rung closes:** S49 ([32](32-open-questions.md)).

**Demo:** ask a long question in voice mode, hear the first sentence while the reply is still being written, interrupt mid-sentence, and ask again.

**Done when:**
- First audio arrives before the run ends, observed on the live release.
- Interruption stops audio within a word and the loop returns to listening.
- The monthly limit holds across sentences and across a burst.
- A failed sentence does not break the loop.
- Ending a voice session does not stop a request it started. The result is posted in the conversation (D-720, D-681).
- The design review and the release gates pass.

**Left out:** a voice-mode shortcut, which waits on the shortcut registry; live translation; a spoken-message addressing rule for groups beyond the room's own composer.

## Rung 19: the app in my pocket

> D-718: this rung is accepted when native rungs N1 to N4 of the [native-apps roadmap](../native-apps/blueprint/14-roadmap.md) are. The native ladder replaces i1 here; what follows is history where it names Expo.

**Previously:** the PWA installs, receives push and works on a phone; there is no native app and iOS was gated on the web app passing its design gate; D-715 and D-718 replaced that gate, and the native apps are built alongside the web ladder.
**Now:** an Expo app signs in to BK's own host, shows the bots and their faces, opens the one conversation with live updates, and lets him write to a bot and stop a run. This is build i1 of [25](25-ios-app.md).

**Promise:** "The thing in my pocket is Botroom, not a web page pretending to be one."

**Built alongside:** BK builds the app in his own work while the ladder goes on (D-715). This rung keeps its place. When the ladder reaches it, the rung walks the demo and the Done-when against the app that exists, and builds only what is missing.

**Build:**
- i1: the platform-free modules move to `shared/` (faces, schemas, event mapping), an Expo app with the native face renderer, password sign-in and passkey through the web sheet, Home with faces, the conversation, every card kind, the composer with Stop, foreground streaming and the unreachable state, following the system theme ([25](25-ios-app.md)).
- A connection profile per origin: caches and credentials partitioned, and an old cookie or token never sent to another server ([21](21-accounts-and-privacy.md), [25](25-ios-app.md)).
- The phone is a personal device, not a computer, so nothing runs there on a bot's behalf (D-041).

**Design:** the app opens on the room, not a list: the bots first, faces alive, the composer one tap away. There is no tab bar of dashboards, and one back gesture returns to the room. The unreachable state is a quiet line, never a modal, and recovery needs no button (D-057).

**New unknowns:** whether `expo/fetch` streaming survives the tailnet and foregrounding with `Last-Event-ID` replay (spike S55, which has no native successor because Swift has no `expo/fetch`); whether passkey sign-in works from a native app against a self-hosted origin (spike S53, replaced by S510).

**Checks recorded before this rung closes:** S504 ([native questions](../native-apps/blueprint/16-open-questions.md)), which replaced S54. Its first pass on a Mac measured 30 live faces at 23.8% of the main thread in an unoptimised debug build, against a 10% budget; it is not settled.

**Demo:** install from TestFlight, sign in to the live host with a passkey, open a bot, send a message, watch the face react, stop a run, background the app and return to a conversation that caught up by itself.

**Done when:**
- The journey is walked on BK's phone against the live release, with Tailscale off and on.
- A token is never sent to another origin.
- Faces stay inside the main-thread budget with every bot on the Home list, measured on the device (spike S504). The Expo renderer fallback to Skia no longer applies.
- The design review and the release gates pass.

**Left out:** push and approving from the lock screen (rung 19b); i3 to i5 (bot profile sheet, face editor, Live Activities, share extension, the VoiceOver and Dynamic Type audit) as the rest of the ladder in [25](25-ios-app.md); Android; a tablet layout; an App Store release decision, which is taken at i5.

## Rung 19b: I can approve from the lock screen

> D-718: this rung is accepted when native rung N5 of the [native-apps roadmap](../native-apps/blueprint/14-roadmap.md) is.

Split from rung 19 on 2026-11-11: one rung is one released product, and rung 19 held two TestFlight builds and three open design spikes (D-505). This is build i2 of [25](25-ios-app.md).

**Previously:** the native app from rung 19 works while it is open; a card that needs BK reaches the phone only through the PWA's web push.
**Now:** the app registers the device, a card arrives as a push that names the bot and nothing else, and BK answers Run once or Don't run from the lock screen with Face ID.

**Promise:** "When a bot needs me, my phone says which one, and I can answer without opening anything."

**Build:**
- i2: device registration and APNs sends, notification categories with authenticated Run once and Don't run (D-450), deep links to the card, the attention list screen and badge, search, and a per-bot notification switch stored per account.
- Push carries an id and a bot's name, never text (D-056).

**Design:** a push reads "ButlerBot needs you" and nothing else. The two actions are the card's own words, and Run once asks for Face ID because it is an approval. Opening the push lands on the card, not on a list.

**New unknowns:** whether APNs sends from the VPS reach a TestFlight build in the production APNs environment with token auth (spike S56).

**Demo:** lock the phone, receive a push for a card, approve it with Face ID and watch the run continue; deny a second one; open a third from the push and land on its card.

**Done when:**
- A push for a live card arrives on BK's phone with the app closed, and no push contains message text.
- Run once from the lock screen needs Face ID and resumes the run; Don't run denies it.
- The badge matches the web count.
- The design review and the release gates pass.

**Left out:** Live Activities and the Dynamic Island; a widget (Q124). A finished task pushes once when the person is away, with no text (Q123, D-693), built in rung 2b.

## After the car (not planned yet)

No rung, no order, no promise. Each needs its own validated scope before it becomes one.

- An encrypted off-machine backup to a paired home host over the tailnet, with a drilled restore (Q5, D-480).
- Nightly rotation of the physical transcript behind the same timeline, if the budget spikes fail.
- A shared team desk, and a cross-bot project space that is not a conversation.
- Embedding retrieval, only if a Botroom eval measures FTS5 missing claims BK cares about (D-210).
- Import from other assistant histories as a layered migration, never a wholesale handover.
- A per-household capability policy beyond a named operator grant (D-241); a public incident write-up; a reusable package if three projects need it.
- Revisiting E2B only with a budget decision (D-398), and a second cloud provider only behind a data-processing agreement.
- Signed webhooks as a wake, if the coordinator ever has a public address. Arrivals from signed-in sources are rung 7b.
- A phone call or a meeting as a wake, only with a service that has a data agreement (D-496).
- Skill scripts on bot computers, and automatic installed-worker skill discovery.
- The rest of the web-search rungs (SearXNG, a citation resolver beyond the shipped pill), the connector broker inside its free tier, and remote MCP with per-account OAuth.
- A voice shortcut, and an addressing rule for a spoken group message beyond the room's own composer (voice mode already works in a group).
- Undo for a computer action beyond what a settled record can restore (a sent email cannot be recalled), and a discovered capability, where a bot needs an app nobody installed.
- A generated or uploaded face; a main bot (pinned bots shipped in rung 2i); a keyboard pass over every surface (K2b/K3).
- An off-machine restore drill, and a second household account's full journey as a standing acceptance instead of a one-off.
- A Mac-hosted bot computer as the ordinary way to give the Mac's bots a hard boundary.

