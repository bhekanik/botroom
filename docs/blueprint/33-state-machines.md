# 33: Each domain owns its state transitions

Status: live in `8628fe3eef99`, 2026-11-16. Blueprint baseline: origin/main at ec1f3bf9653443f8f919ee71b73edaaeadb9f3e6.

Use this convention when adding or changing a workflow whose state depends on several events, callers, asynchronous results, or recovery paths.
D-767 through D-772 define the direction.
This chapter is the authoring handbook.
It specifies target behavior and tooling.
The [S103 result](../research/s103-work-item-state-machine-20261116.md) selects XState 5.33.4 and canonical-row codec v1.
The work-item reference (PR 694) and the recorder reference (PR 695, [S104 result](../research/s104-recorder-state-machine-20261116.md)) passed live acceptance in release `8628fe3eef99` ([delivery record](../delivery/state-machines-20261116.md)).
Rung 2h adds the scaffold, the generated [catalog](../state-machines/README.md), and the owner checks. They are on main.

## One library and one owner make the next workflow predictable

Prefer XState v5 when it makes a complex lifecycle easier to follow, especially when asynchronous events, cancellation and recovery interact (D-813). Use plain code when it makes the transitions clearer. In either case, test the failure and recovery paths and keep writes with the domain owner.
Use its typed definitions, named guards, and named effects through one documented integration pattern.
Do not build another transition engine.

Keep a small existing table, reducer, or central event model when its full rules remain clear.
Register its owner and test evidence when bringing it into the catalog.

Native progress leases extend the existing job and receipt owners, not the native approval lifecycle. Submission captures an immutable mandate proof. A validated engine cursor moves an active lease to a persisted pending grant. An exact durable worker ACK accepts that grant. No ACK leaves the coordinator deadline unchanged. Cancellation or expiry fences both messages before any write. A worker restart marks an unsettled process `needs_review` and never starts the effect again. Native approval fingerprints use the immutable authority deadline, not the mutable runtime lease. The focused owner journey lives in `test/workers/native-progress-lease.test.ts`.
A simple dialog flag does not require XState.
Derived values such as activity and attention keep their canonical inputs and selectors.

The substantial-request candidate keeps private admission and owed-turn state with `FollowThroughs`. Its completion-brief sidecar records validated advisory criteria by run and steering version. Capturing an admission or a brief does not schedule work. Only settlement promotes an eligible missing outcome into the existing pending repair. Root admission fields stay immutable across automatic successors. Boot settles terminal observations. The existing table layouts and positional rollback writers remain unchanged. See the [candidate handover](../build-log/substantial-request-outcomes-20261125.md) for verification status.

The [audit](../research/implicit-state-machines-2026-11-16.md) groups 113 workflow families.
It does not identify 113 defects, and not every family needs XState.
Each family ends with one checked outcome in `scripts/state-machines/families.json` (D-821): `machine`, `table`, `derived` or `retired`.
Rung 2j settled all 113 on 19 November 2026, and the check now fails on a `pending` family. A family that joins the audit arrives with its outcome.
Two `table` families share one writer: native approvals (SM-026, `APPROVAL_EDGES`) and policy cards (SM-027, `CARD_EVENTS`) each keep their own event table and move a status only through `moveStatus` in `server/store/status-move.ts`. They stay two families because a person sees two lifecycles (D-893).

Run S103 before the durable pilot and S104 before the resource pilot.
Record an unsuccessful result as a blocked integration decision.
Fix an evidenced guard or cleanup fault independently when the framework experiment cannot yet proceed.

## The definition stays beside the code that owns the work

The first durable reference extends the current work-item owner.
The first local reference extends the recorder.
Do not move unrelated modules to adopt the pattern.

Proposed placement for the pilots:

```text
work-items.ts                         authorized owner and existing persistence
work-items.machine.ts                  pure lifecycle definition and typed events
test/work/work-items.test.ts                owner behavior and independent invariants

web/src/voice/recorder.ts               microphone resource owner
web/src/voice/recorder.machine.ts       local lifecycle and effect descriptions
web/test/voice/recorder.test.ts         resource and cancellation evidence

scripts/state-machines/registry.ts      build-time list of registered descriptors
scripts/check-state-machines.ts         owner checks and catalog generator
scripts/state-machines/new.ts           scaffold
docs/state-machines/README.md           generated catalog and diagrams
docs/blueprint/33-state-machines.md     this authoring handbook
```

These are target roles, not a required file split for every small workflow.
Keep the definition visible beside its owner.
Follow [01](01-architecture.md) if that owner later moves into the target domain tree.
A top-level directory containing every machine would hide the domain relationship.

Each registered definition supplies these facts:

| Field | Meaning |
|---|---|
| machineId | Stable developer identity. It is distinct from a runtime instance or an operation identity. |
| engine | XState v5, an existing explicit table or reducer, or a native model. |
| modelVersion | Compatibility identity for that definition's persisted representation, where persistence applies. |
| owner | Module that admits events, owns mutations, and handles recovery. |
| lifetime | Durable application, durable worker, local resource, or derived view. |
| source | Definition path and symbol. Native entries name the native source. |
| invariants | References to independent behavioral checks, not a copied transition table. |
| recovery | Defined restart behavior or an explicit statement that the model is local and does not resume. |

The descriptor belongs with its definition.
Export it from the definition module as `<name>MachineDescriptor`, as `workItemMachineDescriptor` and `recorderMachineDescriptor` do.
The build-time registry `scripts/state-machines/registry.ts` imports these descriptors without constructing resources or loading application instances.
It contains no account state, credentials, or saved authorization.
Zod validates each field when the registry loads.
Each registry entry also lists the files allowed to import the definition and the SQL lifecycle columns that only the owner may write.

## Every event has a typed and explicit disposition

A model names its valid states and the data each requires.
A transition names an event, its guards, its next state, and its effects.
Guards receive bounded facts that the owner checked.
The owner constructs authority facts. A model-supplied claim cannot substitute for those checks.
They do not perform SQL, network calls, resource acquisition, or hidden clock reads.

The owner distinguishes these dispositions:

| Disposition | Required meaning |
|---|---|
| Applied | The event is valid. It produces the declared state and effects. A valid transition can retain the same status. |
| Refused | The command is invalid in the current state or lacks current authority. Return a typed reason and an allowed recovery action. |
| Replayed | The same operation identity and payload already have a result. Return that result through current scope checks without repeating the effect. |
| Ignored | A named observation policy discards this duplicate, stale, or late event. Record the bounded reason where the domain requires it. |

These are internal owner outcomes.
Map them through the existing application contract and its error taxonomy.
Do not expose XState snapshots or a generic event-dispatch operation as a new public interface.

State whether each external command, internal observation, deadline, and cancellation can apply.
Do not infer refusal from an unchanged status.
Do not rely on an omitted handler to define the product's error or replay behavior.

For each asynchronous result, carry the relevant operation identity, revision, generation, lease, request root, and Stop epoch.
Use only the identities that the domain owns.
An old result cannot replace current state merely because it names a known event.

Terminal behavior belongs to the particular model.
For example, closed work cannot reopen through an outcome.
An expired slice that the existing slice protocol can finish is a different model.
Preserve documented recovery edges instead of adding one global terminal-state rule.

## Durable transitions preserve the existing commit protocol

For SQL-owned state, use the following sequence:

1. Check the principal, command schema, scope, and bounded event payload.
2. Check the operation identity and payload fingerprint through the existing receipt owner.
3. Load current domain state, revision, and fresh guard facts.
4. Calculate the transition without external effects.
5. Commit state, effect intent, and required audit evidence in the owner's transaction.
6. Dispatch the effect outside the transaction through its existing execution path.
7. Return its observed result as an event with the original identity.

Check state and authority again after an await that can invalidate them.
Use conditional writes against the state and revision read for the transition.
A stale write returns the existing conflict behavior.
It never overwrites a later event.

For the work-item reference, a new command that targets a closed item refuses the combined item mutation atomically.
It does not partially overwrite the run outcome before returning a refusal.
The bot can record a valid run-only outcome by omitting the work item.
An exact receipt replay returns its earlier result without another mutation.
This keeps the item guard explicit without requiring a new reopen operation.

Work-item suspension uses the same owner and machine. Pause enters `pausing` before cancellation starts. Only confirmed quiescence can enter `paused`. Resume checks current authority before it restores the prior active state. Old-generation outcomes cannot reopen the item. The internal interpreter aborts exact bound runs. Native and action continuations retain nonterminal holds with exact-reference releases. The descendant journal retains helper/delegate modes and follow-through status outside old runner selectors. Helper settlement remains durable while the held row stays protected from old trimming. Parent wiring, resource acknowledgment and full runtime recovery proofs still block public controls.

The external effect is not atomic with SQLite.
A crash after dispatch can leave its outcome unknown.
Existing receipts, worker journals, and dispatch fences still decide whether recovery can repeat or only inspect the operation.
The model must not convert unknown into a fresh attempt.

A file-owned or worker-owned protocol keeps its actual commit and recovery rules.
Do not claim one SQL transaction covers a knowledge-file rename or an effect on another host.
Identify each durable handoff and the evidence that resolves it.

XState's pure transition functions return a next snapshot and executable action descriptions.
Map supported actions to typed domain effect descriptors through an explicit allowlist.
Do not persist those executable action objects as JSON.
Assignments affect the next state.
Resource and external effects need a named handler and a tested ordering rule.
Unsupported action forms fail the integration check.

Use the existing audit owner.
Record the event kind, old and new state, disposition, reason, revision, and relevant operation identity.
Do not copy private content or secret values into a transition log.
A required audit failure prevents the commit or dispatch under the existing domain rule.

## Snapshot versions and timers need restart evidence

Every persisted representation has a declared compatibility policy.
S103 maps existing work-item columns through codec v1 without adding a persisted snapshot or version column.
Current domain columns remain the authority.
A serialized actor tree cannot become a second copy of their status.

Test the chosen codec with the exact installed package.
Do not assume that an XState snapshot remains compatible after a definition or dependency update.
An unsupported version or corrupt snapshot cannot fall back to a fresh initial state that repeats work.
Return the owner's explicit recovery state or refusal.

An initial entry effect also needs identity and commit handling.
Initialization cannot dispatch an external effect before the owner records its intent.

For a durable deadline, save the absolute due time and the identity of that deadline.
An existing loop or recovery path supplies the due event.
Recheck the due time and identity before applying it.
An in-memory actor timer alone is not a durable scheduler.

Keep the current lifetime policies.
D-760 permits household computers to keep running.
Network token expiry is not a physical shutdown deadline.
D-763 permits ordinary actions on bot-owned computers without routine site cards.
Making a lifecycle explicit creates no new approval requirement.

D-504 still governs releases and data retention.
Content need not be migrated merely to preserve old examples.
Credentials, sign-ins, account and computer setup, and chosen settings must survive.
The pilot must state its schema effect and use the stopped backup before release.

## Local resource models own cleanup rather than persistence

The recorder owns its stream, MediaRecorder, meter, timers, and finalization promise.
Its local state names which resources exist and which attempt owns them.
A serializable model can describe those resources.
The handles themselves remain in the local owner.

Treat permission completion, recording startup, stop, cancel, error, and finalization as events.
Keep cancellation valid while permission is pending.
A late permission result releases its stream when its attempt is no longer current.

Every failure after stream acquisition must release the acquired tracks.
Startup failure cannot leave the hook idle while the recorder still owns an active stream.
Keep the person's draft and use the existing inline failure notice.

S104 must test effect ordering and re-entrant callbacks.
It must cover startup exceptions, duplicate stop, cancel during finalization, late permission, and unmount.
A local effect interpreter can use an actor where it makes this protocol clearer.
The spike must prove its resource behavior instead of applying the backend persistence adapter to it.

This pilot does not pull full voice mode forward from rung 18.
It does not require a new native voice implementation.
When a native port is due, use Swift enums and reducers with shared event-trace fixtures under the native reuse rule.

## Independent regions keep the model small

| Domain | Separate lifecycles |
|---|---|
| Work execution | Root request, slice, worker job, continuation, result delivery. |
| Approval | Decision, current validity, review, release, acknowledgement, effect consumption. |
| Computer | Provider state, lease, action uncertainty, checkpoint, persistent home label. |
| Client | Account, transport, snapshot freshness, command outcome, draft, reading position. |
| Scheduling | Schedule enablement, proposal, occurrence, watch probe, result delivery. |
| Memory | Note lifecycle, revision, sharing, review receipt, source suppression, Dream effect. |

Use a clear interface or an identity-bound event where models interact.
Each owner rechecks the facts that it owns.
No aggregate writes another domain's status columns.
Parallel regions are appropriate only where they belong to the same owner and lifetime.
Do not flatten independent owners into a cross-product status enum.

## The authoring path makes a new workflow discoverable

Run the [machine scaffold](../../scripts/state-machines/new.ts) to inspect the planned definition, owner, invariant test and registration.

```sh
npm run machine:new -- --domain <domain> --name <name> --owner <path> --lifetime <lifetime>
```

Add `--write` to create the files. Replace the example with a transition and an independent product invariant. Register the model and its lifecycle writes, then regenerate the catalog.

A completed authoring change contains:

- The definition and its event schema, guards, effect mappings, and recovery policy.
- An owner that routes every affected writer through those rules.
- Independent invariants and relevant integration traces.
- Descriptor registration and regenerated catalog evidence.
- The observed workflow and any deliberate behavior change.

`npm run machines:catalog` writes [docs/state-machines/README.md](../state-machines/README.md) from the registry and the XState definitions.
It includes owner and source links, model versions, lifetime, recovery, permitted importers, and test references.
Each model has a Mermaid diagram with guard labels and a transition table in evaluation order.
The catalog states its diagram limits.
A static graph does not enumerate arbitrary data or prove cross-owner authorization.

The catalog lists every audited family with its outcome.
A `table` or `derived` outcome names an exported owner and a test that exercises it. A TypeScript test exercises the owner when the owner's file is in the test's import closure; a Swift test, when it imports the owner's module (D-892). A `machine` outcome names registered models.
The catalog must not claim that registering one machine converts its whole domain.

## Checks prevent a second write path

`npm run check:state-machines` runs `scripts/check-state-machines.ts`.
`test/scripts/state-machines.test.ts` runs the same check in the root suite.
For each registered model, the check rejects:

- An import of the definition module from a file other than its declared importers. The owner and its declared tests are the importers. The registry may import the descriptor alone.
- A SQL statement outside the owner that sets a declared lifecycle column, such as `work_items.status`. An interpolated `SET` clause or column list on that table also counts.
- A `*.machine.*` file or a `machineId:` descriptor that the registry does not list.
- A descriptor whose source, owner, invariants, or importers are missing, or whose definition module does not export it.
- A guard or action that the definition names without an implementation, and an unnamed inline guard or action.
- A declared importer that no longer imports the definition.
- A catalog that differs from the generated output.
- An audited family with no outcome, a listed family the audit does not contain, or an outcome whose machine, owner or evidence does not exist.

Tests may seed canonical rows directly, so the writer scan skips `test/`, `web/test/`, `web/e2e/`, and `*.test.*` files.
`scripts/state-machines/writers-baseline.json` lists reviewed writers outside an owner.
It is empty: no product module outside `work-items.ts` writes `work_items.status`.
An entry whose write is gone fails, so the baseline only shrinks.

The check reads source with reviewed patterns, as the module-boundary and runtime-catalog checks do.
It cannot prove every write.
Review these cases by hand: a table name built at run time, a write through a view, trigger, or alias, a statement passed into a helper as data, a computed `import()` path, and an import alias other than web's `@/`.

The test's negative controls run in temporary copies.
An owner bypass, a second writer, an orphan descriptor, a missing guard or effect, and a stale catalog each fail.
An isolated exercise scaffolds a model, registers it, regenerates the catalog, and passes, and then a bypass and a missing effect fail.
No demonstration model enters the product registry.
Keep existing domain tests through the public owner interface.

Business invariants come from the product contract, independently of the generated transition graph.
The first references must prove that:

- A done or cancelled work item cannot reopen through outcome recording.
- A failed recorder startup leaves no acquired microphone track open.
- A duplicate operation preserves its effect identity.
- Stop and restart cannot restore cancelled authority.
- A refused event changes neither canonical state nor external effect count.
- An accepted same-state event receives its declared handling.
- Another account cannot drive the instance or inspect its private recovery result.

Generated paths supplement these checks.
They cannot replace race, restart, resource, and ownership tests around actual effects.

## The person sees stable work and honest recovery

Inherit [03](03-design-concept.md), including existing typography, color, motion, and platform conventions.
Q142 records that the existing design concept and surfaces suffice.

| Moment | Intended experience | Observable behavior |
|---|---|---|
| Work finishes | The item feels settled. | Later outcomes cannot make closed work look active again. |
| Recording fails to start | The draft remains safe and the person regains control. | The stream closes. One inline notice explains the next action. Focus and draft remain. |
| Stop meets a late result | The stop remains meaningful. | No cancelled authority resumes. An uncertain remote effect keeps its honest existing status. |
| A response is lost | The app is clear about what it knows. | Recovery checks the original identity instead of inviting a duplicate action. |
| A client reconnects | The conversation and available actions become current together. | Connection and snapshot freshness remain distinct inputs to command readiness. |

Keep the current quiet-room hierarchy.
The person's result, draft, or pending decision stays primary.
Internal event names and diagrams stay in developer documentation.
Do not add another approval or progress feed to explain the refactor.

Rungs 2f and 2g need the design gate on their affected moments.
Record normal and failure behavior on the live release.
The resource reference needs real microphone ownership evidence as well as fake-resource tests.
The durable reference needs existing successful tool and work flows as well as the terminal-state refusal.

## The pilots precede reusable runtime helpers

Rung 2f delivers the guarded work-item reference after S103.
Rung 2g delivers the resource reference after S104.
Rung 2h proves the handbook, scaffold, generated catalog, and owner checks with those references.

Keep adapters local until [29](29-reuse-map.md)'s three-consumer rule justifies a new shared runtime helper.
The pilots can demonstrate that only the library, descriptor shape, and test vocabulary need to be shared.
That is a valid result.

Then settle every family, area by area (D-821, [rung 2j](30-roadmap.md#rung-2j-every-workflow-follows-rules-i-can-read)).
Work in this order: request and Stop handling, approvals, computer recovery, client uncertainty, schedules, maintenance, then the rest.
Do not block unrelated work in flight on this conversion.

S103 settles the dependency pin and work-item codec in its [result](../research/s103-work-item-state-machine-20261116.md).
The [S104 result](../research/s104-recorder-state-machine-20261116.md) records recorder effect ordering.
It finds that the pilots share only the library, the descriptor fields, and the disposition vocabulary.
Rung 2h follows that result: the scaffold generates local adapters, and no shared runtime helper exists.
