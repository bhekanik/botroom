import { dataTables, KEPT } from '../store/index.ts';
import type { DatabaseSync } from 'node:sqlite';
type PartialClear = { keep: string; why: string };
type NameRow = { name: string };

export const CHAT_COLUMNS = ['chatId', 'chat_id'];
export const RUN_COLUMNS = ['runId', 'rootRunId'];

export const CLEARED = Object.freeze({
  journal_entries: 'The transcript.',
  journal_fts: 'The search index of the transcript.',
  journal_pruned:
    'The ids of transcript entries that retention removed; the cleared transcript has nothing to cite.',
  episodes: 'Chapters of the cleared transcript; a new one opens with the next message.',
  compactions: 'Summaries of the cleared transcript.',
  context_budgets:
    'Numbers worked out for the cleared context; the next turn works them out again.',
  compaction_runs: 'Which runs a summary covered.',
  conversation_recaps: 'Recaps of the cleared transcript.',
  chat_briefs: 'Briefs written from the cleared transcript.',
  runs: 'Every turn of the cleared conversation.',
  work_item_nudges:
    'Nudges that cleared turns gave a work item; they hold ids and a revision, and the item keeps its own state.',
  run_retry_safe_tools: 'Tool facts of a cleared run.',
  run_tools: 'Tool facts of a cleared run.',
  run_offered_tools: 'Tool facts of a cleared run.',
  run_slice_tools: 'Tool facts of a cleared run.',
  run_slices: 'Slices of a cleared run.',
  run_untrusted: 'Trust marks of a cleared run.',
  run_labels: 'Trust labels of a cleared run.',
  run_done_when: 'What a cleared run was asked to finish.',
  work_owner_corrections: 'Verified owner cancellations for cleared Work.',
  run_follow_through: 'The next turn a cleared request still owed.',
  run_follow_through_meta: 'The reason for a cleared request’s owed turn.',
  run_completion_briefs: 'Prepared completion criteria of a cleared private request.',
  work_mandates:
    'A goal approved in a cleared request: its request is gone, so it cannot continue, and the task sweep retires what it allowed.',
  run_given_addresses: 'Addresses the person gave in a cleared run.',
  run_door_hosts: 'Hosts a cleared run opened.',
  run_origins: 'Where a cleared run came from.',
  run_requesters: 'Who asked for a cleared run.',
  run_model_attempts: 'Model attempts of a cleared run.',
  run_usage: 'Token counts of a cleared run.',
  run_failures: 'Failure facts of a cleared run.',
  input_receipts: 'What each message carried, by run.',
  steering_receipts: 'Mid-run messages of a cleared run.',
  operation_request_dispatches:
    'Dispatch evidence of a cleared run; the operation identities stay in chat_operation_identities.',
  chat_operation_references:
    'Binds an operation to a cleared run and holds the hash of the message; the identity stays in chat_operation_identities.',
  message_reactions: 'Reactions to cleared messages.',
  message_reaction_operations:
    'Reaction commands for cleared messages; the identities stay in message_reaction_identities.',
  message_reply_sources: 'Quoted text of cleared messages.',
  attention_events: 'Attention events of the cleared conversation.',
  calls: 'Voice calls placed in or from the cleared conversation.',
  meetings: 'Meeting captures processed in the cleared conversation.',
  outbound_calls: 'Outbound phone calls placed from the cleared conversation.',
  whatsapp_messages: 'WhatsApp reply-routing ids for messages in the cleared conversation.',
  whatsapp_turns:
    'Encrypted WhatsApp messages of the cleared conversation and whether they were answered.',
  whatsapp_follow: 'How far WhatsApp has read the cleared conversation.',
  whatsapp_asks: 'Approvals and questions of the cleared conversation that were sent to WhatsApp.',
  failure_seen: 'Which failures of cleared runs a person saw.',
  doctor_cases: 'Doctor cases of cleared runs.',
  doctor_judgements: 'Doctor judgements of cleared runs.',
  dream_cursors: 'Where Dreaming stopped reading, which points into the cleared transcript.',
  dream_jobs:
    'Dreaming passes over the cleared transcript, whichever chat they ran from; their windows hold its text.',
  dream_requests: 'Which request started a Dreaming pass over the cleared conversation.',
  action_continuations: 'Pending continuations of cleared runs.',
  native_continuations: 'Pending continuations of cleared runs.',
  blocked_requests: 'Blocked requests of cleared runs.',
  conversation_requests: 'Questions the bot asked in the cleared conversation.',
  conversation_question_answers: 'Private answer references for cleared conversational questions.',
  conversation_question_deliveries: 'Original-task continuation receipts for cleared questions.',
  question_feedback: 'Feedback references to questions in the cleared conversation.',
  intent_questions: 'Question cards of the cleared conversation.',
  credential_requests: 'Credential cards of the cleared conversation.',
  app_writes: 'Receipts of connected-app changes made in the cleared conversation.',
  email_inline_images: 'Hosted inline PNG email assets generated during the cleared conversation.',
  setting_cards: 'Setting cards of the cleared conversation.',
  setting_card_aliases: 'Aliases of those cards.',
  app_reconnect_requests:
    'Requests to sign in to an app again that the cleared conversation showed; while the account stays broken, the next bot that meets it or the next start asks again.',
  subscription_reconnect_requests:
    'Requests to sign in to ChatGPT again that the cleared conversation showed; while the sign-in stays expired, the next start asks again.',
  skill_proposals: 'Skill drafts proposed in the cleared conversation.',
  memory_proposals:
    'About you lines dreaming proposed from the cleared conversation, which hold the person’s words as their quote; a decided row holds no words and no chat.',
  schedule_proposals:
    'Schedule proposals made in the cleared conversation; schedules the person accepted stay.',
  schedule_changes: 'Schedule change proposals made in the cleared conversation.',
  todo_operations: 'To-do operations of cleared runs.',
  schedule_runs:
    'Each scheduled run delivered into the cleared conversation, with its prompt and result.',
  script_runs: 'Script runs of scheduled tasks delivered into the cleared conversation.',
  script_calls: 'What those script runs read, kept only while they were open.',
  script_events: 'Events sent to those script runs that they had not read yet.',
  schedule_deliveries: 'The result each scheduled run delivered into the conversation.',
  helper_reports: 'Reports of helpers that worked inside the cleared conversation.',
  helper_runs: 'The record of each helper run of a cleared request, with its typed report.',
  delivery_receipts: 'Receipts of the helper results delivered into the cleared conversation.',
  public_research_contexts: 'Research briefs of the cleared conversation.',
  public_research_authorizations: 'Research authorizations of the cleared conversation.',
  delegated_models: 'Models a bot asked for in a delegated chat, for a request that is cleared.',
  delegated_runs: 'The count of teammate runs of a request that is cleared.',
  result_link_removals: 'Links left out of cleared replies.',
  native_skill_runs: 'Skills used by cleared runs.',
  native_skill_used: 'Skills used by cleared runs.',
  native_skill_calls: 'Which cleared run made each skill tool call.',
  execution_jobs: 'Commands run for the cleared conversation, with their input and output.',
  execution_sessions: 'Engine sessions that would resume the cleared conversation.',
  t3_thread_watches: 'Background T3 Code thread watches started by the cleared conversation.',
  heartbeat_outcomes: 'Structured heartbeat outcome records of cleared heartbeat runs.',
  attachments: 'Files uploaded into the cleared conversation, bytes included.',
  activity:
    'Diagnostic lines, which can quote the conversation; security audits are kept in their own tables.',
});

export const PARTIAL: Readonly<Record<string, PartialClear>> = Object.freeze({
  policy_cards: {
    keep: `COALESCE(status='applied' AND json_extract(payload,'$.kind')='knowledge' AND EXISTS (SELECT 1 FROM knowledge_index k
      WHERE json_extract(k.record,'$.scope')='shared' AND json_extract(k.record,'$.reviewReceipt.id')=policy_cards.id), 0)`,
    why: 'An applied approval of sharing a note with the workspace stays while that note is still shared, because the note names it as its review and the runtime checks it at every start; every other approval card of the cleared conversation goes.',
  },
  reminder_requests: {
    keep: 'COALESCE(scheduleId IN (SELECT id FROM schedules) OR scheduleId IN (SELECT id FROM schedule_trash), 0)',
    why: 'A request whose reminder schedule still exists (or sits in the trash) stays, because it limits every occurrence to a notification; a request that never became a schedule holds what the person said and goes.',
  },
  run_outcomes: {
    keep: 'workItemId IS NOT NULL',
    why: 'An outcome recorded against a work item is part of that item’s history, which stays; every other outcome goes with its run.',
  },
});

const SPECIAL = Object.freeze({
  chats:
    'The conversation and every chat under it keep their rows, empty; the label of a thread under it goes, because it holds words of the cleared transcript.',
  threads:
    'Thread rows stay with their chats; they say what kind of chat each is and hold no content.',
  records_fts:
    'It follows work items, constraints, proposals and files; the entries of removed proposals and job files leave it and the rest stay.',
});

export const CHILD_ROWS = Object.freeze([
  {
    parent: 'conversation_requests',
    key: 'id',
    child: 'conversation_question_answers',
    column: 'requestId',
  },
  {
    parent: 'run_follow_through',
    key: 'sourceRunId',
    child: 'conversation_question_deliveries',
    column: 'rootRunId',
  },
  {
    parent: 'run_follow_through',
    key: 'sourceRunId',
    child: 'run_completion_briefs',
    column: 'sourceRunId',
  },
  {
    parent: 'run_follow_through',
    key: 'sourceRunId',
    child: 'run_follow_through_meta',
    column: 'sourceRunId',
  },
  { parent: 'execution_jobs', key: 'id', child: 'execution_events', column: 'jobId' },
  { parent: 'execution_jobs', key: 'id', child: 'execution_approvals', column: 'jobId' },
  { parent: 'execution_jobs', key: 'id', child: 'execution_todo_jobs', column: 'jobId' },
  { parent: 'execution_jobs', key: 'id', child: 'execution_native_authorities', column: 'jobId' },
  { parent: 'execution_jobs', key: 'id', child: 'execution_native_leases', column: 'jobId' },
  { parent: 'execution_jobs', key: 'id', child: 'execution_native_cursors', column: 'jobId' },
  { parent: 'execution_jobs', key: 'id', child: 'cloud_checkpoint_approvals', column: 'jobId' },
  { parent: 'dream_jobs', key: 'id', child: 'dream_effects', column: 'jobId' },
  { parent: 'dream_jobs', key: 'id', child: 'dream_metadata', column: 'jobId' },
  { parent: 'dream_jobs', key: 'id', child: 'dream_requests', column: 'jobId' },
  { parent: 'dream_jobs', key: 'id', child: 'dream_receipts', column: 'jobId' },
  { parent: 'dream_jobs', key: 'id', child: 'dream_rollbacks', column: 'jobId' },
  { parent: 'dream_jobs', key: 'id', child: 'dream_staging', column: 'jobId' },
  { parent: 'doctor_cases', key: 'id', child: 'doctor_case_refs', column: 'caseId' },
  { parent: 'doctor_cases', key: 'id', child: 'doctor_events', column: 'caseId' },
  { parent: 'policy_cards', key: 'id', child: 'policy_outcomes', column: 'cardId' },
  { parent: 'policy_cards', key: 'id', child: 'policy_card_settled', column: 'cardId' },
  { parent: 'policy_cards', key: 'id', child: 'policy_card_dwell', column: 'cardId' },
  { parent: 'attention_events', key: 'id', child: 'attention_reads', column: 'eventId' },
]);

export const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
const marks = (ids: readonly unknown[]) => ids.map(() => '?').join(',');
const classified = (name: string) =>
  name in CLEARED || name in KEPT || name in PARTIAL || name in SPECIAL;

export function unclassifiedTables(db: DatabaseSync): string[] {
  const scope = new Set([...CHAT_COLUMNS, ...RUN_COLUMNS]);
  return dataTables(db).filter(
    (table) =>
      !classified(table) &&
      (db.prepare(`PRAGMA table_info(${quote(table)})`).all() as NameRow[]).some((column) =>
        scope.has(column.name),
      ),
  );
}
