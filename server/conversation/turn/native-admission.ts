export type NativeAdmission = Readonly<
  | {
      kind: 'run';
      inputKind: 'botroom.input' | 'botroom.steer';
      originalRequestId: string;
      chatId: string;
      requestId: string;
      runId: string;
      rootRunId: string;
      deadline: number;
      requester: string;
    }
  | {
      kind: 'dream';
      chatId: string;
      requestId: string;
      jobId: string;
      botId: string;
    }
>;

export type AdmissionNotification = (admission: NativeAdmission) => unknown;

export function notifyAdmission(
  callback: AdmissionNotification | null | undefined,
  admission: NativeAdmission,
): void {
  if (callback === null || callback === undefined) return;
  if (typeof callback !== 'function')
    throw new Error('Admission notification must be a host function.');
  const result = callback(Object.freeze(admission));
  if (result !== undefined)
    throw new Error('Admission notification must be synchronous and return nothing.');
}
