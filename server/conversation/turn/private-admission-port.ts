type PrivateAdmission = {
  sourceRunId: string;
  chatId: string;
  rootRunId: string;
  account: string;
  scope: string;
  stopEpoch: number;
};
type CompletionBrief = {
  classification: 'simple' | 'standard' | 'multi_part';
  successCriteria: readonly string[];
};
export type PrivateAdmissionPort = {
  observe(admission: PrivateAdmission): void;
  original(runId: string): PrivateAdmission | null;
  assertCurrent(admission: PrivateAdmission): void;
  inherit(runId: string): void;
  settleObserved(runId: string): void;
  saveCompletionBrief(runId: string, steeringVersion: number, brief: CompletionBrief): void;
  completionExpected(rootRunId: string): boolean;
  completionBrief(runId: string, steeringVersion: number): CompletionBrief | null;
};
