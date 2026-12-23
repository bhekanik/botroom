# Requests shows what the bot asked you for

Open items waiting on you appear in the conversation, in the sidebar attention list and in the bot panel's **Work** tab (D-900, D-1137, D-1211). Full request history (answered, withdrawn and expired items) lives on **Activity & logs** (`/logs`, or via **Activity & logs** at the bottom of a bot's **Details** tab) under the **Requests** filter. Legacy `?panel=requests` links open **Work**.
Open a row to return to its original message or card. Non-desk child threads show a **Back to {bot}** header link so you can return to the bot's main conversation. On a phone, the panel closes so you can reply in the conversation.
The list does not collect credentials or decide cards. Use the original card for those actions.
The ledger covers secure inputs, questions, permissions, settings, computer approvals, skills, schedules and schedule changes.
Ordinary questions stay in messages and also receive a request record. No question card interrupts a direct conversation.

Each model request receives up to 40 current records, with pending requests first and exact totals by status.
The `user_requests` tool reads an exact request ID or pages through older records with `offset` and `limit`.
`app_status` also includes the ledger. Records contain identity, title, response type, status, deadline and delivery state.
An exact input-request lookup also returns its field definitions and setup guidance, so the bot can renew an expired form without guessing.
Records never contain credential values or the person's answers.

`answerable` means that the request still needs the person's response.
Credential inputs and intent question cards have no response deadline. Ordinary tracked conversation questions (`conversation_requests`) expire automatically as `withdrawn` (`lastResolution: 'expired'`) after 7 days via the post-boot and retention sweeps (`server/conversation/conversation-requests.ts`, `server/runtime/wire/sweeps.ts`), and can be cleared immediately from the composer status bar via **Dismiss** (`POST /api/v1/chats/:chatId/conversation-requests/:requestId/dismiss`). Pausing or removing a schedule closes the questions its runs still have open (D-1098). Legacy expired requests remain settled. A denied or cancelled request is not permission to try again.
When the person resumes a task, the bot checks current state before reusing a card.
If a legacy expired input is still needed, the bot requests it again through its normal tool. New input requests wait until answered or cancelled.
Expired credential rows do not fill the limit for pending requests.

## Botroom asks you to sign in to an app again

When an App connection needs a new sign-in, the server raises one reconnect request (D-1146). No bot has to say it.
The request is on the row of the bot whose conversation met the break. With no conversation, it is on your private conversation with the latest run.
The row says "Needs you to sign in to an app again". It pushes once. Opening it on the web, the iPhone or the Mac opens Settings → Tools → App connections (D-1161).
Failures while the account stays broken raise no second request. When you sign in again, the request is answered. When you remove the account, it is withdrawn.
A new break after a good sign-in raises a new request and a new notification.
Each start raises a request for an account that is already broken and has none.
The ledger lists it as kind `reconnect` with the title "Sign in again to {app} ({account})". It has no deadline.
Only the account that owns the connection sees it. A cleared conversation removes it; the next bot that meets the broken account, or the next start, raises it again.

## Botroom asks you to sign in to ChatGPT again

When OpenAI refuses to renew your ChatGPT sign-in, the server raises one request (D-1260). No bot has to say it, and your bots use your fallback models until you sign in.
The request is on the row of the bot in your private conversation with the latest run. The row says "Needs you to sign in to ChatGPT again". It pushes once. Opening it on the web, the iPhone or the Mac opens Settings → Models.
When you sign in again, the request is answered. When you sign out, it is withdrawn. Each start raises a request for a sign-in that is already expired and has none.
A renewal that fails for another reason, such as no network, raises nothing and keeps your ChatGPT models.
The ledger does not list it, because no bot can act on it. Only the account that owns the sign-in sees it.

## You keep or drop a rule the overnight review proposed

Dream can propose a rule from your own stop or always words. It does nothing until you decide (D-220, D-1161).
The rule is a card in the bot's own conversation, on the web, the iPhone and the Mac. The row says "Needs you to decide a rule".
The card says the rule's words, its kind and that the overnight memory review proposed it, with the time. It links to the message the rule came from. When that message is no longer in the conversation, the card says so.
Keep rule makes the rule active. Drop records it as rejected, and dream does not propose it again. Either way the card stays as one record line.
The card and the bot's `decide_constraint` use the same owner, `constraints.decide`. The bot uses its tool only when you answer it in a message.
The ledger lists the proposal as kind `constraint`, with the rule's words as its title. Pending rule proposals that fail the concrete-object guard (`hasConcreteConstraintObject`) or stay undecided for more than 14 days are automatically rejected by the post-boot and retention sweeps (`Constraints.expire` in `server/memory/constraints.ts`, wired in `server/runtime/wire/sweeps.ts`). One-off commands to pause, stop, cancel, or delete a specific schedule, task, or run are excluded from becoming permanent rules (`server/memory/dream-generator.ts`).

## An item that cannot be shown never says it was handled

A row, a notification or a link opens the item it names. When the item is not there, the client checks the attention list from the same read.
If the item is still open, the client says it is still waiting and points to the bot's waiting items. Only an item that is no longer open says "That item was already handled". In the Apple apps, `"That item was already handled."` renders in neutral muted text (`Palette.muted`) and auto-dismisses after four seconds, while open waiting notices and failed reads stay visible in destructive red (`ConversationStore.swift`, `ConversationView.swift`).

## A bot's drafted setting change waits for your tap

When you ask a bot for a trust-boundary setting change, a connector setup such as `apple_health`, or a direct Settings shortcut (`open_settings`), it raises a setting card of kind `change` (D-1162). The card shows the exact change as its title and the bot's reason as its purpose.
The ledger lists it as kind `setting` with response `decide` and the change as its title. A timezone card stays `provide`.
Apply runs the change with your session and then answers the card. Cancel marks it cancelled, and nothing changes. The bot cannot answer it.
The card has no deadline and renders on the web, iPhone and Mac. On iPhone, applying `apple_health` enables the connector on the server, requests HealthKit authorization, runs a 14-day sync, and settles the card only after sync succeeds. Applying `open_settings` opens the named Settings section or Doctor view directly.

## Each card separates the person's step from the bot's purpose

The shared card has separate instruction and purpose slots.
A secure input asks the person to enter their own details. A permission asks them to review an action and decide.
A question asks them to choose a suggestion or write an answer.
Labels, purposes, fields and setup steps come from request data. No site-specific template supplies them.
Format hints appear beside empty fields, with accessible descriptions. They do not look like supplied values.

The bot writes a credential purpose from its own perspective: what it will do with the supplied details.
The card supplies the person's input instruction separately. Setup guidance appears only when the person must find or create the requested details elsewhere.
A form does not send the person to another site to enter information they already know.
Existing card payloads remain valid, so older cards gain the same clear structure.

## The ledger keeps the original account and permission boundaries

The ledger is available only in the requesting account's private conversation with its own bot.
Shared and group conversations do not receive it.
Inspection policy still applies to the ledger and its sources. Reading a request never approves it or releases an action.
Public research does not receive this private context.

Card stores own card state and expiry. The additive `conversation_requests` table stores ordinary question metadata and survives restarts.
An older coordinator ignores this table. Keep the live databases during a code rollback. No worker update is needed.
A new card kind needs a source adapter in `user-requests.ts`.
That adapter reads the card's own state and returns metadata, not answers or permission.

## The bot tracks questions without turning them into cards

In a direct private conversation started by the person, including continuation runs after answering a credential or approval card, `ask_user` registers one question without creating a card (`humanTurn(chat) && !privacy.isGroupChat(chat.id)` in `server/runtime/wire/tools-groups.ts`). A successful tool receipt binds it to Requests, whose row title contains the recorded question. The bot can phrase its normal reply naturally. The tool result itself is not a visible question in the default transcript. Drafts without a successful receipt stay hidden.
Scheduled, delegated, helper and group runs retain their question cards.

On a later answer, `resolve_user_request` names one request and its current revision.
It requires an exact quote from the person's current committed message. The public ledger keeps the answer's run ID, not the answer text. The private continuation sidecar retains that validated quote and its input reference for the original task.
Unrelated messages leave other questions pending. The bot can withdraw a question it no longer needs or correct a mistaken resolution.

The ordinary-answer candidate resumes the original private task only after the exact answer submission settles. It reuses the original root, account, model, labels and immutable admission scope. Repeated answers do not enqueue another turn. Several answers for one root coalesce. A side question defers the continuation instead of replacing it. Reopening or withdrawing a question invalidates its unsent answer. Answers provide task data, not consent.

Pause holds an exact item-bound obligation. Owner Resume rechecks the existing scope and execution generation. Stop and audience changes invalidate it. An original-root completion or the exact linked item's terminal state prevents needless continuation. An unrelated answer-root `done` does not complete the original task. Other continuations reconcile existing results before further work, without repeating finished effects.

Legacy questions without an immutable original admission do not gain automatic recovery. The candidate uses separate named-column question tables, not new reasons or columns in `run_follow_through`. No live acceptance is claimed.
A card's state cannot be changed through this tool. Questions written before this feature are not backfilled from prose.

The web uses the session-only `GET /api/v1/chats/{chatId}/requests` operation.
It accepts an `offset` of zero or more and a `limit` from 1 to 100 and returns requests, totals, counts and `nextOffset`.
The selected workspace snapshot includes the first 40 records. Request metadata follows the same private-account and inspection checks as the bot's ledger.

Necessary credential inputs and question cards survive run timeouts and coordinator restarts without a deadline; ordinary tracked conversation questions survive restarts for up to 7 days unless answered, withdrawn, or dismissed via **Dismiss**.
Stop and relevant access changes still cancel the wait. Each resumed run keeps its own execution limits.
See [the global operating principles](blueprint/07-work-and-autonomy.md#bots-investigate-use-granted-access-and-wait-for-answers).

## Mark a question the bot could have answered

In **Activity & logs** → **Requests** (or on a waiting item in **Work**), select "You could have found this" beneath a question. Pending feedback uses the existing Waiting on you row.
For an answered question, filter **Activity & logs** by **Requests** (or open **Activity & logs** from the bot's **Details** tab). "Feedback saved" confirms the mark.
The question stays available to answer. Feedback does not answer, cancel, resume or approve anything.
If saving fails, the row retains the action and shows the error.

`ask_user` requires top-level `kind` (`decision`, `consent`, `credential` or `missing_fact`) and requires a non-empty `tried` list (up to ten steps, each at most 500 characters) for `missing_fact` and `decision` (D-1152).
Bots must complete all unblocked work first and use sensible reversible defaults rather than asking clarifying trivia; reserve `ask_user` for ambiguous irreversible actions, direct memory contradictions, or blocking missing secrets.
Permission and credential requests still use their existing channels, regardless of the label.

The session-only `POST /api/v1/chats/{chatId}/question-feedback` operation accepts `{"requestId":"conversation-<id>"}` or an `intent-<id>`.
It returns `{"requestId":"conversation-<id>","unneeded":true}`. Repeating the mark preserves the original record and timestamp.
Every call checks current ownership, private audience and inspection access, including repeats. Tokens receive 403.
Unknown, unpublished, hidden and non-question IDs receive the same 404 question refusal within a visible conversation.

`UserRequests` owns `question_feedback`. Each row stores the account, request ID, chat ID, run ID, optional message entry ID and timestamp.
It stores no copied question, answer or credential content. Ordinary question metadata lives in `conversation_requests.metadataJson`.
Card metadata lives in the existing question payload. Feedback and metadata survive restarts and leave with a conversation clear or deletion.
An evaluation can join the private feedback references to the original question and its metadata inside the account's authorized environment.
This candidate does not export private records into replay fixtures, select scenarios automatically or add a release gate.
`GET /api/v1/trust` counts the marks against questions asked over 30 days as `metrics.unneededQuestions` (D-1030). Scenario selection and a metric baseline remain open under S83.

Older callers work without metadata. Existing card fingerprints remain unchanged when metadata is absent.
Older clients ignore the new optional ledger fields. New clients hide feedback controls when an older server omits `unneeded`.
An older server does not accept the new mutation or tool metadata. Rollback must retain the additive database column and feedback table.
No worker update, credential change or chosen-setting change is required.
