import type { HelperReportStatus } from './helper-reports.ts';
import type { Timestamp } from './units.ts';

export const HELPER_MODES = Object.freeze(['background', 'inline'] as const);
export type HelperMode = (typeof HELPER_MODES)[number];
export type HelperRunStatus = 'running' | HelperReportStatus | 'stopped' | 'no_report';
export type HelperRunRow = {
  id: string;
  deskChatId: string;
  childChatId: string;
  parentRunId: string;
  rootRunId: string;
  anchorId: string | null;
  profile: string | null;
  goal: string;
  doneWhen: string | null;
  inputsJson: string | null;
  toolsJson: string | null;
  authority: string;
  authorityJson: string | null;
  labelsJson: string | null;
  requester: string;
  budgetJson: string | null;
  mode: HelperMode | 'work_held';
  dedupeKey: string | null;
  status: HelperRunStatus;
  progress: string | null;
  resultJson: string | null;
  artifactIdsJson: string | null;
  errorCode: string | null;
  errorText: string | null;
  sourceEntryId: string | null;
  workItemId: string | null;
  startedAt: Timestamp;
  endedAt: Timestamp | null;
  createdAt: Timestamp;
  modelJson: string | null;
  startedBy: HelperStart;
  trailJson: string | null;
  round: number;
};
export type HelperModel = { provider: string; model: string; name: string };
export const HELPER_STARTS = Object.freeze(['bot', 'stall'] as const);
export type HelperStart = (typeof HELPER_STARTS)[number];
export type TrailStep = { tool: string; args: string; result?: string; error?: string };

export const DELIVERY_KEY_SQL =
  "'helper-result-'||h.id||CASE WHEN h.round>0 THEN '-'||h.round ELSE '' END";
export const deliveryKeyOf = (rowId: string, round = 0) =>
  round > 0 ? `helper-result-${rowId}-${round}` : `helper-result-${rowId}`;
export type UndeliveredHelperRow = HelperRunRow & { askingChatId: string };
