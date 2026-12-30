import type { DatabaseSync } from 'node:sqlite';

export const KEEP = Object.freeze({
  starter_bot_seeded:
    'Tracks whether an account has already received or created its first bot so deleting PA never respawns it.',
  watch_offers:
    'Which inbox was already offered the one-time whole-inbox watch; clearing content must not offer it again.',
  app_connections:
    'Each account’s connected apps are account setup; Composio holds their sign-ins (D-778).',
  mcp_servers:
    'Each account’s custom MCP server definitions; secret HTTP headers live in the encrypted vault.',
  connector_usage:
    'Calls already spent this month; clearing content must not reset the monthly limit (D-782).',
  connector_usage_reported:
    'Composio’s own count for the month, which the monthly limit depends on (D-782).',
  workspace_settings: 'Workspace timezone.',
  workspace_quiet_hours: 'Each account’s workspace quiet hours for bot heartbeats.',
  model_settings: 'Which models the pickers list and which model each AI job uses.',
  account_job_models:
    'Each person’s own background-job models; they belong to an account, not to a bot or chat.',
  chat_operation_identities:
    'Account-scoped command IDs cannot authorize another effect after content is erased; no chat, run, payload or output is retained.',
  message_reaction_identities:
    'Account-scoped reaction command IDs cannot be reused after conversation content is erased; no message or choice is retained.',
  subscription_installation: 'Device identity of the ChatGPT/Pi subscription login.',
  subscription_expiry: 'Account ChatGPT expiry state',
  subscription_accounts:
    "Which accounts signed in to their own ChatGPT; each one's credential lives in its own Pi store, not in app.sqlite.",
  subscription_audit: 'When each account signed in to or out of its own ChatGPT.',
  subscription_live_models:
    'Cached live OpenAI subscription model definitions fetched from OpenAI /v1/models; provider catalog metadata, no workspace content.',
  execution_workers: 'Paired workers.',
  execution_enrollments: 'Outstanding worker pairing codes.',
  execution_file_grants: 'Worker file grants.',
  policy_state: 'Global policy revision.',
  policy_audit: 'Global policy audit.',
  native_skill_versions: 'Skill definitions.',
  user_skills:
    'Skills people wrote or imported; they belong to an account, not to a bot or chat. A bot choice left behind names a bot that no longer exists and does nothing.',
  user_skill_versions: 'Every saved version of those skills.',
  user_skill_audit: 'The edit history of those skills.',
  user_skill_bundle_files:
    'Which files (stored by hash under skill-files/) each version of an imported skill holds.',
  user_skill_version_meta: 'Frontmatter kept beside those skills, such as license.',
  user_skill_imports:
    'Skill zips or folders read for a preview and not yet saved; each expires within an hour.',
  cloud_budget_limit: 'Workspace cloud budget ceiling.',
  cloud_monthly_limit: "Each bot owner's computer minutes per calendar month.",
  botroom_computers_state: "Worker-computer workspace identity and each bot's computer record.",
  computer_home_labels: 'Computer homes keep their labels until the person clears their bytes.',
  botroom_computers_forget:
    'Owner requests to forget a computer stranded on a host that stopped hosting, with each outcome; names only computer ids (D-624).',
  computer_settings: "Each computer's owner account and access level.",
  computer_enrollment_settings: 'Owner account and access level for outstanding pairing codes.',
  policy_settings: 'Workspace auto-review setting.',
  computer_tool_changes:
    "Each computer's tool-list changes, which Undo reads; computer settings, not bot content.",
  connector_defaults: "Each account's chosen Google account for connector reads.",
  computer_audit: 'Security audit of commands run on computers; kept like the global policy audit.',
  capability_usage: 'Egress usage audit; kept like the computer audit, with no message body.',
  egress_audit: 'Egress decision audit; kept like the computer audit, with no message body.',
  computer_action_log:
    'What a bot did on a computer, kept for 90 days like the egress audit; it holds no typed value, page body or screenshot.',
  trust_settings: 'Trust-v2 feature flag and revision; a workspace setting, not bot content.',
  trust_migrations:
    'The one-time trust migrations this database has run (D-607); kept so none runs twice.',
  treg_settings: "Each account's switch for Treg social searches and product reviews.",
  provider_keys:
    "Each account's own encrypted provider keys (OpenRouter, every speech provider, web search and Home Assistant).",
  home_assistant_links: "Each account's own Home Assistant address; its token is in provider_keys.",
  whatsapp_connections:
    "Each account's linked WhatsApp bot connection metadata and owner recipient number.",
  whatsapp_auth_state:
    "Each account's AES-256-GCM encrypted WhatsApp Linked Device credentials and Signal keys.",
  apple_health_connections:
    "Each account's Apple Health connector settings, source priorities, and hashed webhook token.",
  apple_health_samples:
    "Each account's synced Apple Health samples kept per account so scores can be recomputed.",
  apple_health_deletions:
    "Each account's deleted Apple Health sample tombstones so removed HealthKit entries stay deleted.",
  apple_health_sync_checkpoints: "Each account's per-device HealthKit anchored query cursors.",
  apple_health_sync_receipts: "Each account's Apple Health sync idempotency receipts.",
  apple_health_daily_features:
    "Each account's derived daily Apple Health sleep, readiness, load, and exercise summaries.",
  apple_health_checkins:
    "Each account's optional daily subjective stress, soreness, energy, and mood check-ins.",
  apple_health_workout_rpe: "Each account's optional workout RPE ratings.",
  voice_settings: "Each account's dictation and read-aloud settings, defaults and fallbacks.",
  voice_provider_config:
    "Each account's own speech provider settings: models, voices and self-hosted server addresses.",
  household_sharing_off:
    'Which services the owner switched off for the household (D-646); a chosen setting.',
  openrouter_settings: "Each account's monthly OpenRouter limit.",
  openrouter_picker_choices: 'Which OpenRouter models each account shows in its pickers.',
  openrouter_models:
    'Cached live OpenRouter model definitions fetched from OpenRouter /models; public catalog metadata, no workspace content.',
  model_ranking_cache:
    'The last good Artificial Analysis and OpenRouter speed data behind the measured Fast and Strongest groups; public benchmarks, no workspace content.',
  custom_providers:
    "Each account's OpenAI-compatible providers: name, address, model filter (D-657). The key is in provider_keys.",
  custom_provider_models:
    'The models each OpenAI-compatible provider offers and which an account shows in its pickers.',
  cost_events: 'The append-only cost ledger; money already spent stays on record.',
  model_fallback: 'Each account\'s ordered "If a model fails" list.',
  model_routes: 'Each account\'s "Try the same model through my other providers first" setting.',
  doctor_settings: "The workspace owner's on/off switch for the conversation doctor.",
  doctor_nightly: "The time of the doctor's nightly checkup, a setting of the workspace owner's.",
  connector_checks:
    'The latest nightly read of each Google service for each signed-in account: ok or the failure with its fix. A status of a sign-in, never what was read (D-667).',
  cost_caps: "Each account's monthly limits on metered sources other than OpenRouter.",
  starling_credential_reviews:
    'Owner approvals for read-only Starling access tied to a vault secret and bot.',
  vault_secrets:
    "Each account's credential vault: secrets belong to the person, not to a bot or chat. A scope that names a deleted bot simply allows nobody.",
  vault_values: 'The encrypted values of the vault.',
  vault_retired:
    'Recently replaced or deleted values, kept encrypted for 15 minutes so redaction covers a command still running.',
  vault_audit:
    'Vault audit (saves, scope changes, uses by name), kept like the computer audit; it holds no values.',
  cost_fixed:
    'Fixed costs the owner entered (a server, a domain); past months keep counting them, like the ledger.',
  push_vapid: "The server's encrypted notification signing key; devices stay subscribed to it.",
  push_devices:
    'Native app registrations belong to accounts and sessions, so content resets keep them.',
  live_activities:
    'Lock-screen activities a phone is showing now; each row goes when its activity ends, and the ending push needs it.',
  call_accounts:
    "Each account's Calls on/off preference; belongs to the account, not to a bot or chat.",
  outbound_phone_settings:
    "Each account's outbound phone provider, caller ID, transfer mobile number, and disclosure prefix; belongs to the account, not to a bot or chat.",
  push_subscriptions:
    "Each account's notification devices; they belong to accounts and sessions, not to bots or chats.",
  privacy_migration:
    'Marks that existing bots were shared once with the people already using them; it must never run again on new content.',
  sharing_audit: 'Append-only record of who shared what with whom; kept like the policy audit.',
  about_you:
    'What each person told their bots about themselves belongs to the account (D-UI-234), not to a bot or chat. Its bot, chat and entry ids are only provenance and are never followed.',
  about_you_settings: "Each account's About you on/off choice.",
  about_you_actions:
    'Idempotency records for About you edits, so a retried request after a reset still answers the same.',
  about_you_history:
    "Earlier wordings of a person's own About you lines, which Why shows; they belong to the account like the lines (D-961).",
  about_you_blocked:
    'Salted hashes of wordings a person forgot, so no bot saves them again; they hold no text and belong to the account (D-963).',
  people:
    "Each account's shared People directory (names, aliases, relationships, and notes across bots). Belongs to the account, not to a bot or chat.",
  view_settings:
    "Each account's Nerd view switch (D-673): a chosen setting that changes only what the conversation shows, not content.",
  page_settings:
    "Each account's default for how long a page lasts (7, 30 or 90 days): a chosen setting, not content.",
});

export const PARTIAL = Object.freeze({
  preference_audit: {
    where:
      "setting<>'timezone' AND setting NOT LIKE 'model_fallback:%' AND setting NOT LIKE 'model_routes:%' AND setting NOT LIKE 'background_models:%' AND setting NOT IN ('doctor','doctor_nightly')",
    why: "Per-bot and per-chat preference audit goes; timezone, each account's fallback-list and same-model-route audit, background-model audit, and the doctor switch's and nightly time's audit stay.",
  },
  native_skill_scopes: {
    where: "scope LIKE 'bot:%'",
    why: 'Per-bot skill choices go; workspace skill choices stay.',
  },
  native_skill_audit: {
    where: "scope LIKE 'bot:%'",
    why: 'Per-bot skill audit goes; workspace skill audit stays.',
  },
  policy_rules: {
    where: "json_extract(rule,'$.botId') IS NOT NULL",
    why: 'Rules scoped to a bot go (revoked through Policy, with audit); global rules stay.',
  },
});

export const DELETE = Object.freeze([
  'bots',
  'bot_faces',
  'bot_aliases',
  'bot_onboarding',
  'threads',
  'journal_entries',
  'journal_pruned',
  'journal_fts',
  'records_fts',
  'knowledge_fts',
  'search_events',
  'compaction_runs',
  'context_budgets',
  'episodes',
  'wake_runs',
  'chats',
  'conversation_recaps',
  'chat_briefs',
  'chat_models',
  'chat_thinking',
  'activity',
  'conversation_goals',
  'conversation_goal_updates',
  'conversation_goal_extras',
  'route_limits',
  'work_items',
  'standing_tainted',
  'work_item_actions',
  'work_item_nudges',
  'run_outcomes',
  'work_watches',
  'work_watch_actions',
  'whatsapp_messages',
  't3_thread_watches',
  'watch_sources',
  'standing_actions',
  'work_mandates',
  'helper_reports',
  'descendant_work_holds',
  'helper_runs',
  'delivery_receipts',
  'compactions',
  'constraints',
  'constraint_actions',
  'memory_proposals',
  'steering_receipts',
  'work_item_execution_runs',
  'work_item_execution_resources',
  'work_item_resource_receipts',
  'work_item_result_releases',
  'continuation_work_holds',
  'work_item_execution_origins',
  'work_item_control_authority',
  'work_item_resume_queue',
  'work_item_execution_references',
  'work_item_suspensions',
  'public_research_contexts',
  'public_research_authorizations',
  'bot_owners',
  'bot_shares',
  'chat_owners',
  'sharing_actions',
  'groups',
  'group_members',
  'group_messages',
  'group_cursors',
  'group_queue',
  'group_actions',
  'group_reads',
  'group_message_inputs',
  'group_run_inputs',
  'group_windows',
  'group_window_notes',
  'group_message_reactions',
  'group_message_reaction_operations',
  'group_escalations',
  'chat_operation_references',
  'operation_request_dispatches',
  'chat_stop_epochs',
  'message_reactions',
  'message_reaction_operations',
  'message_reply_sources',
  'runs',
  'run_retry_safe_tools',
  'run_tools',
  'run_offered_tools',
  'run_slice_tools',
  'run_slices',
  'run_untrusted',
  'run_labels',
  'run_done_when',
  'work_owner_corrections',
  'run_follow_through',
  'run_given_addresses',
  'run_door_hosts',
  'run_origins',
  'run_requesters',
  'input_receipts',
  'run_follow_through_meta',
  'run_follow_through_slices',
  'run_completion_briefs',
  'capabilities',
  'knowledge_index',
  'knowledge_store',
  'schedules',
  'meetings',
  'outbound_calls',
  'schedule_runs',
  'schedule_deliveries',
  'schedule_occurrences',
  'schedule_proposals',
  'schedule_requests',
  'schedule_requesters',
  'schedule_trash',
  'schedule_changes',
  'webhook_triggers',
  'webhook_requests',
  'webhook_deliveries',
  'webhook_trusted_tasks',
  'bot_heartbeats',
  'bot_routine_scripts',
  'script_runs',
  'script_calls',
  'script_events',
  'heartbeat_runs',
  'heartbeat_dedupe',
  'heartbeat_outcomes',
  'reminder_requests',
  'setting_cards',
  'setting_card_aliases',
  'dream_jobs',
  'dream_cursors',
  'dream_progress',
  'dream_note_reads',
  'dream_requests',
  'dream_effects',
  'dream_settings',
  'dream_previews',
  'dream_metadata',
  'dream_receipts',
  'dream_rollbacks',
  'dream_staging',
  'dream_all_runs',
  'dream_all_items',
  'dream_all_previews',
  'attention_events',
  'attention_reads',
  'failure_seen',
  'push_sent',
  'push_active',
  'push_muted_bots',
  'calls',
  'call_bots',
  'bot_voices',
  'bot_roster_preferences',
  'result_link_removals',
  'attachments',
  'artifacts',
  'artifact_saves',
  'pages',
  'page_versions',
  'page_grants',
  'page_audit',
  'library_links',
  'library_hidden',
  'created_items',
  'execution_jobs',
  'execution_events',
  'execution_sessions',
  'execution_approvals',
  'execution_todo_jobs',
  'execution_native_authorities',
  'execution_native_leases',
  'execution_native_cursors',
  'todo_operations',
  'cloud_bindings',
  'cloud_binding_requesters',
  'cloud_checkpoint_approvals',
  'cloud_cancelled_roots',
  'computer_private_ranges',
  'app_writes',
  'email_inline_images',
  'app_reconnect_requests',
  'subscription_reconnect_requests',
  'conversation_requests',
  'conversation_question_answers',
  'conversation_question_deliveries',
  'intent_questions',
  'question_feedback',
  'credential_requests',
  'policy_cards',
  'policy_outcomes',
  'policy_card_settled',
  'policy_card_dwell',
  'action_continuations',
  'native_continuations',
  'blocked_requests',
  'native_skill_runs',
  'native_skill_used',
  'native_skill_calls',
  'skill_proposals',
  'conversation_life',
  'conversation_life_actions',
  'provider_sessions',
  'run_model_attempts',
  'run_usage',
  'delegated_models',
  'delegated_runs',
  'run_failures',
  'doctor_cases',
  'doctor_case_refs',
  'doctor_events',
  'doctor_judgements',
  'doctor_judge_calls',
]);

export function dataTables(db: DatabaseSync): string[] {
  const all = db
    .prepare(
      "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .all() as { name: string; sql: string | null }[];
  const virtual = all
    .filter((row) => /^CREATE VIRTUAL TABLE/i.test(row.sql ?? ''))
    .map((row) => row.name);
  return all
    .map((row) => row.name)
    .filter(
      (name) =>
        !virtual.some((base) =>
          ['data', 'idx', 'content', 'docsize', 'config'].some(
            (part) => name === `${base}_${part}`,
          ),
        ),
    );
}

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
