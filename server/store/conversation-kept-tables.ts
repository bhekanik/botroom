export const KEPT = Object.freeze({
  standing_actions:
    'What a watch did on its own stays when its conversation is cleared, so the person can still undo it; a row holds ids and a plain sentence, never mail or an event.',
  watch_sources:
    'An approved watch stays when its conversation is cleared, like the schedule that holds it; its chat id only says where results land, and it stores hashed ids and a filter, never mail or events.',
  about_you:
    'Facts a person told their bots belong to the account; chat and entry ids are only provenance and are never followed.',
  people:
    "Each account's shared People directory belongs to the account; bot and chat ids are only provenance and are never followed.",
  artifact_saves: 'Files saved to the Library stay; the entry they came from is only provenance.',
  chat_models: 'The model chosen for the conversation is a setting.',
  chat_thinking: 'The thinking level chosen for the conversation is a setting.',
  chat_owners: 'Who owns the conversation.',
  chat_stop_epochs:
    'Stop counts only grow, so a stale run can never write into the cleared conversation.',
  cloud_bindings: 'The bot’s computer and its bindings stay.',
  computer_audit: 'Security audit of commands run on computers.',
  egress_audit: 'Security audit of network access.',
  computer_action_log: 'Audit of what a bot did on a computer; it holds no content.',
  live_activities:
    'A phone still shows the activity after its conversation is cleared; the row goes with the push that ends it.',
  push_active:
    'Alerts still showing on the person’s devices stay, so the stale sweep can withdraw them and then drop the row; a row holds ids and a tag, never message text.',
  vault_audit: 'Security audit of secret use; it holds no values.',
  cost_events: 'The cost ledger is append-only; money already spent stays on record.',
  conversation_goals: 'Goals stay attached to the conversation.',
  conversation_goal_extras: 'Goal details stay with their goals.',
  conversation_goal_updates: 'Idempotency records of goal updates; they hold ids and a hash.',
  conversation_life: 'Chosen settings of the conversation, such as excluded from Dreaming.',
  conversation_life_actions: 'Idempotency records of those settings.',
  chat_operation_identities:
    'Account-scoped command IDs, so a replayed command cannot become a new effect.',
  created_items: 'Items the bot made in the person’s connected apps and their Library links stay.',
  library_links: 'Files in the bot’s Library stay.',
  page_versions: 'Pages the bot published stay; the run that made one is only provenance.',
  pages: 'Pages the bot published stay.',
  work_items: 'Work items stay.',
  work_item_execution_runs:
    'An item’s exact run bindings stay with its ledger. A cleared run cannot become an unbound execution.',
  work_item_execution_resources:
    'Exact job and lease bindings stay with the work item, including uncertain effects.',
  work_item_resource_receipts:
    'Confirmed resource-stop acknowledgments remain with their exact effect identities.',
  work_item_result_releases:
    'Exact retained-result releases stay fenced to their checked generation without refreshing source runs.',
  continuation_work_holds:
    'Held result identities and hashes stay with the work item. Cleared payloads cannot be reconstructed or released.',
  descendant_work_holds:
    'Exact helper, teammate and follow-through holds retain hashes and generation fences, not another copy of cleared content.',
  work_item_execution_origins:
    'The original admitted requester, audience and Stop epoch remain with the durable work item.',
  work_item_control_authority:
    'Pause retains original authority checks without issuing permission.',
  work_item_resume_queue:
    'An explicitly resumed item retains its source history and unique continuation identity.',
  work_item_execution_references:
    'An item’s result references retain their execution generation. They contain no result text.',
  work_item_suspensions:
    'A paused item stays paused when its conversation is cleared. The original scope and Stop count cannot authorize a resume.',
  schedules: 'Schedules stay.',
  schedule_trash: 'Schedules the person deleted and can undo stay with the schedules.',
  webhook_triggers:
    'Inbound webhook triggers stay when a conversation is cleared, like schedules and watch_sources; chatId says only where future wakes land.',
  webhook_deliveries:
    'Webhook delivery idempotency and audit rows stay with their webhook triggers; runId is provenance only and is never followed.',
  provider_sessions:
    'Maps the provider session to the conversation for cost reporting; it holds no content.',
  group_run_inputs: 'Group runs are never part of a bot’s private conversation.',
  group_windows:
    'What a bot was shown in a group belongs to the group, never to a private conversation.',
  group_window_notes:
    'Which notes a bot could use in a group run belong to the group, never to a private conversation.',
  group_message_reactions:
    'Reactions in a group belong to the group, never to a private conversation.',
  group_message_reaction_operations:
    'Reaction commands in a group belong to the group, never to a private conversation.',
  group_escalations:
    'A bot asking a person in a group belongs to the group, never to a private conversation.',
  dream_all_items: 'Its runId names a Dreaming pass over all bots, not a conversation run.',
  wake_runs:
    'The record of each wake of a work item; the clear blanks the text a wake delivered into the conversation and keeps the identity that stops a wake from running twice.',
  bot_heartbeats:
    'Each bot’s self-managed heartbeat rhythm, agenda, and per-bot quiet windows stay; the clear blanks lastSummary.',
  bot_routine_scripts:
    'Each bot’s saved code-mode routine scripts and bounded cursors belong to the bot and account for recurring schedules, not one chat history.',
  heartbeat_runs:
    'The record of each heartbeat check; the clear blanks summary, error, and failureSignature and keeps the identity that stops a beat from running twice.',
  heartbeat_dedupe:
    'Heartbeat alert cooldown keys stay so clearing a chat does not re-alert on the same item.',
});
