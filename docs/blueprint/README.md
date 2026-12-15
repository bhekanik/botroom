# Botroom: technical blueprint

> A private, self-hosted workspace of persistent bots, each a colleague with a face, a responsibility and a memory, that you talk to in one continuous conversation and that do real work on your paired computers and their own desktops, inside a trust boundary that decides what they may read and what may leave.

This blueprint defines the product, including work that remains open. Read the chapter for the area you change, and check the code and tests for shipped behaviour. Earlier blueprints and their decision IDs are indexed in the [archive](../archive/blueprints/ID-MAP.md).

## Chapters by domain

| # | Document | What it covers |
|---|---|---|
| 00 | [Overview](00-overview.md) | What Botroom is, who it is for, the core loop, how it should feel, principles, scope, non-goals, glossary |
| 01 | [Architecture](01-architecture.md) | Machines and processes, why this shape, module tree and its rules, transport, loops, config and flags |
| 02 | [Data model](02-data-model.md) | The three databases, conventions, migration rules, every table, idempotency, deletion, retention, backup |
| 03 | [Design concept](03-design-concept.md) | "A quiet room with living colleagues", the threshold at its edge, journeys, patterns, tokens, motion, screens, the design gate |
| 04 | [Bots and faces](04-bots-and-faces.md) | A bot's identity, responsibility and shared prompt; the faces engine and activity states; creation, rename, deletion, sharing |
| 05 | [Workspace](05-workspace.md) | Layout, sidebar of bots, the conversation surface, panel tabs, Settings sections, palette, keyboard, phone |
| 06 | [The conversation](06-the-conversation.md) | One continuous conversation per bot; the turn, steering, prompt assembly, context budget, compaction, search |
| 07 | [Work and autonomy](07-work-and-autonomy.md) | The autonomy contract, work items, wake, watches, schedules, continuations, quiet replies, scoped initiative, typed failures |
| 08 | [Helpers and delegation](08-helpers-and-delegation.md) | Helpers, teammates, limits, delegation as attenuation, typed results |
| 09 | [Group chats](09-group-chats.md) | Rooms of people and bots, addressing, room rules counted outside the model, memory scoping, closing |
| 10 | [Memory](10-memory.md) | About you, responsibility, constraints, knowledge, journal, recall with FTS5, proposals, the Memory tab |
| 11 | [Dream](11-dream.md) | Nightly consolidation into a staged copy, the verifier, one-step undo, the digest |
| 12 | [Skills](12-skills-and-procedures.md) | Bundled and user skills, discovery and loading, `propose_skill`, import safety |
| 13 | [Models and providers](13-models-and-providers.md) | Per-person subscriptions, OpenRouter keys, Ollama, model choice, same-model routes, fallback, admission |
| 14 | [Tools and connectors](14-tools-and-connectors.md) | Every bot tool with its sink and data class; Google via `gog`, mail via `mxr`, web search and read, cards, media |
| 15 | [Computers and workers](15-computers-and-workers.md) | The trusted-host worker, enrolment, protocol, general execution, native Codex and Claude, the journal, adding a computer |
| 16 | [Bot computers](16-bot-computers.md) | Each bot's own desktop on a paired host: image, isolation, network, profiles, actions, placement, leases, the microVM path |
| 17 | [Browser and desktop use](17-browser-and-desktop-use.md) | Typed browse, one Chrome per bot, agent-browser and agent-desktop, the viewer and takeover, protected login |
| 18 | [Trust and egress](18-trust-and-egress.md) | Threat model, labels, sinks, capabilities, the policy engine, the egress proxy, boundary statements |
| 19 | [Approvals](19-approvals.md) | The one card, its kinds and lifecycle, the grant sheet, rules, auto-review, the Trust page, approval metrics |
| 20 | [Credentials and the vault](20-credentials-and-vault.md) | The write-only vault, references, the three carriers including host-side injection, secret-use review, redaction |
| 21 | [Accounts and privacy](21-accounts-and-privacy.md) | Passkeys, the household, ownership, sharing, export and deletion, workspace reset |
| 22 | [Voice](22-voice.md) | Dictation, voice mode, end of turn, streamed read-aloud, providers, local Parakeet and Kokoro |
| 23 | [Application contract](23-application-contract.md) | Hono on Node, `/api/v1`, operations and receipts, the operation catalog, events as invalidations, the headless client |
| 24 | [Attention and notifications](24-attention-and-notifications.md) | The attention list, unread, the activity rail, the live client, web push, the PWA |
| 25 | [iOS app](25-ios-app.md) | The PWA until the native apps; the server-side push, device and Live Activity rules. The native iPhone and Mac apps are in the [native-apps blueprint](../native-apps/blueprint/README.md) (D-718) |
| 26 | [Cost model](26-cost-model.md) | The cost ledger, reservations, caps, attribution, prompt-cache economics, Usage |
| 27 | [Doctor, observability and evals](27-doctor-observability-and-evals.md) | The doctor, typed failure reasons, audit, OpenTelemetry, eval suites and the pass^k gate |
| 28 | [Delivery and operations](28-delivery-and-operations.md) | Topology, the guarded release channel, proof rules, rollback, backups, CI target |
| 33 | [Explicit state machines](33-state-machines.md) | Domain-owned transitions, XState v5 integration, durable and local references, authoring tools, and migration checks. The generated [state-machine catalog](../state-machines/README.md) lists registered models. |
| 29 | [Reuse map](29-reuse-map.md) | What we adapt from BK's repos and others, at which commit, and what we deliberately do not reuse |
| 30 | [Roadmap](30-roadmap.md) | The live baseline and usable releases, including lifecycle pilots 2f, 2g and 2h. |
| 31 | [Decision log](31-decision-log.md) | Every decision, consolidated, with rejected options and reversals |
| 32 | [Open questions and spikes](32-open-questions.md) | Spike gates, recorded results, and product questions. |

Research behind these decisions:

- [State-machine convention](../research/state-machine-conventions-20261116.md) and [implicit-state audit](../research/implicit-state-machines-2026-11-16.md): checked framework facts, two reproduced faults, and the gated reference workflows (D-767 through D-772).

- [Managed app connections](../managed-connectors/IMPLEMENTATION.md) (Composio, D-778) and the [comparison](../research/managed-connectors-2026.md). The older feature blueprint is history in [archive](../archive/managed-connectors-blueprint/README.md). Botroom owns the app contracts; vendor adapters remain replaceable.
- [../research/state-of-the-art-agents-2026.md](../research/state-of-the-art-agents-2026.md): persistent-agent products, memory architectures, long conversations, agent UX and evals, as of November 2026.
- [../research/state-of-the-art-trust-execution-2026.md](../research/state-of-the-art-trust-execution-2026.md): prompt-injection defences, sandboxes and microVMs, host-side credential injection, approval fatigue, shared human-and-agent browsers.
- [../research/always-on-agents-scorecard.md](../research/always-on-agents-scorecard.md): the 44 principles from Lee Robinson's lecture on always-on agents, the blueprint's score against each, and the adjustments it led to (D-488 to D-494).
- [../research/wrapvm-implementation-notes.md](../research/wrapvm-implementation-notes.md): what wrapvm's code and tests do, read in full, and the seven corrections it led to (D-497 to D-503).
- [../research/native-apple-clients-2026.md](../research/native-apple-clients-2026.md) and [../research/grokbot-native-study.md](../research/grokbot-native-study.md): native Swift clients in 2026 and Grok Bot on the iPhone and the Mac, behind the native-apps blueprint (D-718).
- [../research/grokbot-vs-botroom-same-task.md](../research/grokbot-vs-botroom-same-task.md): one task run in Grok Bot and in Botroom on 12 November 2026, what each did, and the lessons and rulings that followed (D-659 to D-691).
- [../research/mac-messages-access.md](../research/mac-messages-access.md): reading Messages on a person's Mac, why the permission sits on a helper, and what each macOS permission would give (D-593 to D-601).
- [../research/agent-published-pages.md](../research/agent-published-pages.md): how Google, Claude Artifacts and the self-hosted artifact servers host agent-written HTML, and what Botroom's pages take from them (D-582 to D-586, D-588 to D-590).
- [../research/trust-egress-prior-art.md](../research/trust-egress-prior-art.md): the lethal trifecta, Rule of Two, CaMeL, FIDES and the egress designs the trust model borrows from.
- [../research/one-thread-architectures.md](../research/one-thread-architectures.md), [one-thread-ux.md](../research/one-thread-ux.md), [one-thread-context-helpers-dream.md](../research/one-thread-context-helpers-dream.md), [one-thread-current-model.md](../research/one-thread-current-model.md): why one continuous conversation per bot, and how others keep it from running out.
- [../research/agent-autonomy.md](../research/agent-autonomy.md): the autonomy contract and the PA responsibility.
- [../research/runtime-services.md](../research/runtime-services.md) and [runtime-services-spikes/](../research/runtime-services-spikes/F1.md): the application contract and its spikes.
- [../research/agent-faces.md](../research/agent-faces.md), [face-engines.md](../research/face-engines.md): the faces engine choice.
- [../research/grokbot-working-face.md](../research/grokbot-working-face.md): Grok Bot's working line recorded at 57 frames a second on 13 November 2026, and the performing face it led to (D-751).
- [../research/voice-providers.md](../research/voice-providers.md), [react-shadcn-stack.md](../research/react-shadcn-stack.md), [conversation-navigation.md](../research/conversation-navigation.md).
- [../research/agent-context/report.md](../research/agent-context/report.md) and [pass-2-report.md](../research/agent-context/pass-2-report.md): blinded ablations behind the minimal `AGENTS.md` (later extended with D-1207 reliability invariants), pruned blueprint code restatements, and executable governance and doc-truth checks (D-1204, D-1206).

## Summary

- **The product is a bot, not a chat.** One continuous conversation per bot and audience; group and delegated threads are hidden; no branches or forks (D-990); no chat lists, no "New chat". (D-372, D-129, D-130, D-412)
- **The conversation never runs out.** A budgeted prompt with a stable, cached prefix; recorded compaction with audit and a memory flush before it; FTS5 search over what came before. (D-138, D-140, D-388, D-390)
- **Bots keep working.** Work items, wake, watches, arrivals from mail and the calendar (D-495) and schedules carry work forward; a reply is not completion; initiative opens no new authority but may use the bot's own computer, granted capabilities and its teammates, and a card it needs waits in the attention list; "nothing changed" stays silent. Every failure carries a typed reason. (D-160, D-792, D-793, D-414, D-392)
- **Memory is layered and reviewable.** About you, responsibility, constraints, knowledge and the journal; anything inferred, sensitive or untrusted is a proposal; dream writes a staged copy, verifies it and offers one-step undo. (D-200, D-217, D-389, D-427)
- **Three kinds of computer.** Your own computers through a trusted-host worker with an honest boundary statement; each bot's own desktop on a paired host (Workbox first), moving from rootless Podman to a per-bot microVM; dormant E2B. (D-280, D-383, D-384, D-398, D-438)
- **A browser you can watch and take over.** One persistent Chrome per bot, driven by typed browse ops through agent-browser and agent-desktop, locked down by managed policy, with an authenticated viewer; a takeover pauses the bot. (D-380, D-381, D-382, D-442)
- **The trust boundary is enforced outside the model.** Containment first, then coordinator-written labels, typed sinks and scoped, expiring capabilities, then a card as the last line. Trust v2 is the only path. No blanket allow. (D-320–D-337, D-375, D-376, D-377, D-549)
- **The bot never holds a secret.** A write-only vault; on bot computers a placeholder is swapped for the real header by the egress proxy for bound hosts only; shell substitution and protected `secret_fill` for the rest. (D-348, D-378, D-452, D-453)
- **Each person brings their own.** Per-person subscriptions, keys, computers and background models; two accounts share a house, not a diary; never silent API billing. (D-354, D-356, D-240)
- **Dropped or deferred:** many chats per bot, the classic UI, E2B as the production provider, Infisical, a homegrown website password manager, a policy language or Cedar/OPA, macaroons, CaMeL's interpreter, vector stores before an eval shows the need, a Mac VM wrapping the owner's own shell. (D-372, D-398, D-388, D-384, [29](29-reuse-map.md))

Lifecycle rules use one domain owner. Prefer XState v5 for complex asynchronous lifecycles; plain code is fine when it makes the transitions clearer (D-813). The library does not replace receipts, storage, or authority checks. (D-767 through D-772, [33](33-state-machines.md))

## Authority order when documents seem to disagree

1. The newest decision in [31](31-decision-log.md). Blocks D-370 onward were made during consolidation or after it and win over earlier blocks. An agent's entry is a default and does not outrank BK's own words because it is newer; where they disagree, BK's words win until he decides otherwise (D-783). A conflict is settled toward the stated reason, not toward the stricter rule.
2. The domain document that owns the subject (D-373): conversation and workspace own the nouns and shape; [23](23-application-contract.md) owns transport, envelopes and receipts; [18](18-trust-and-egress.md) owns whether a crossing is allowed; [10](10-memory.md) owns memory content and write gating; [13](13-models-and-providers.md) and [26](26-cost-model.md) own which credential, model and budget an allowed call uses.
3. [02](02-data-model.md) for names of tables and fields.
4. Anything in `docs/archive/` is history only, and it is worth reading for one thing: the original, narrower scope of a rule that now reads wider (D-783).

## Decisions and acceptance

Record a changed decision with its reason and the decision it replaces. Update the owning chapter. If a change replaces a feature, remove its old path in the same change. Start with the case BK corrected (D-783, D-862). [Decision log](31-decision-log.md).

Run the spikes that gate the rung. Record their results in the relevant chapter. [Open questions and spikes](32-open-questions.md).

Use the owning chapters for the design review, lifecycle and release acceptance. [Design review](03-design-concept.md). [State transitions](33-state-machines.md). [Release acceptance](28-delivery-and-operations.md).
