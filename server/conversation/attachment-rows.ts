export type AttachmentStatus = 'ready' | 'linked' | 'deleted';

export type AttachmentRow = {
  id: string;
  chatId: string;
  accountId: string;
  name: string;
  mime: string;
  bytes: number;
  hash: string;
  details: string;
  created: number;
  expires: number;
  status: AttachmentStatus;
};
export type InputReceiptRow = {
  runId: string;
  chatId: string;
  requestId: string;
  inputHash: string;
  fileIds: string;
  provider: string;
  model: string;
  token: string;
};
export type SteeringReceiptRow = {
  id: number;
  chatId: string;
  requestId: string;
  runId: string;
  rootRunId: string;
  account: string;
  deadline: number;
  inputHash: string;
  fileIds: string;
  token: string;
  provider: string;
  model: string;
  scope: string;
};
export type AcceptedInput =
  | (InputReceiptRow & { kind: 'botroom.input'; piRequestId: string })
  | (SteeringReceiptRow & { fileIds: string; kind: 'botroom.steer'; piRequestId: string });
