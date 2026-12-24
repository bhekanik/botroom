import { BotRosterUpdate, BotRosterUpdated } from '../../contracts/index.ts';
import { describeNormalizedOutputs } from '../../contracts/index.ts';
import { CLIENT_FORM_OUTPUTS } from '../../contracts/index.ts';
import { SETTINGS_VIEW_OUTPUTS } from '../../contracts/index.ts';
import { MODEL_VIEW_OUTPUTS } from '../../contracts/index.ts';
import { PANEL_VIEW_OUTPUTS } from '../../contracts/index.ts';
import { GroupTranscriptClient, GroupDraft } from '../../contracts/index.ts';
import { WORKSPACE_VIEW_OUTPUTS, TranscriptClientPage } from '../../contracts/index.ts';
import {
  MESSAGE_INTERACTION_INPUTS,
  MESSAGE_INTERACTION_OUTPUTS,
  MESSAGE_INTERACTION_ENVELOPES,
} from './message-interaction-routes.ts';
import { calls, devices } from '../../contracts/index.ts';
import { z } from 'zod';
import { SubmitMessage } from '../../contracts/index.ts';
import {
  ApprovalDecision,
  ApprovalRecheck,
  ApprovalView,
  ApprovalRecheckReceipt,
  DecisionReceipt,
  RunStop,
  ApprovalDecisionReceipt,
  RunStopReceipt,
} from '../../contracts/index.ts';
import {
  JsonValue,
  CapabilitiesEnvelope,
  StateEnvelope,
  OperationEnvelope,
  ErrorEnvelope,
  SearchEnvelope,
  SearchEventEnvelope,
  SearchEvent,
  BotFace,
  BotActivity,
  envelope,
} from '../../contracts/index.ts';
import { Invalidation } from '../../contracts/index.ts';
import {
  DeskOpen,
  DeskReceipt,
  TranscriptPage,
  AttachmentReceipt,
  ConversationRequestDismissed,
} from '../../contracts/index.ts';
import { RunDetails } from '../../contracts/index.ts';
import {
  AliasRelease,
  AliasReleased,
  BotCreate,
  BotDelete,
  BotDeleted,
  BotDetail,
  BotList,
  BotListItem,
  BotRename,
  BotRenamed,
  BotShare,
  BotShared,
  BotSuggest,
  BotSuggestion,
  ConversationClear,
  ConversationCleared,
  FaceInput,
  FaceReceipt,
  FaceSet,
  Mention,
  MentionsApplied,
  MentionsApply,
  Mentions,
} from '../../contracts/index.ts';

import {
  AttentionPresentInput,
  AttentionRead,
  AttentionReadThroughInput,
  AttentionReceiptInput,
  AttentionSaved,
  AttentionSeenInput,
  PushKeyRead,
  PushSubscribe,
  PushSubscribed,
  PushTest,
  PushTested,
  PushUnsubscribe,
  ReadThroughReceipt,
} from '../../contracts/index.ts';

import { PROVIDER_ENVELOPES, PROVIDER_INPUTS, PROVIDER_OUTPUTS } from './provider-routes.ts';
import { SETTINGS_ENVELOPES, SETTINGS_INPUTS, SETTINGS_OUTPUTS } from './settings-routes.ts';
import { SURFACE_ENVELOPES, SURFACE_INPUTS, SURFACE_OUTPUTS } from './surface-routes.ts';
import { MEMORY_OUTPUTS, MEMORY_INPUTS, MEMORY_ENVELOPES } from './openapi-memory.ts';
import { WORK_OUTPUTS, WORK_INPUTS, WORK_ENVELOPES } from './openapi-work.ts';
import { MEETING_OUTPUTS, MEETING_INPUTS, MEETING_ENVELOPES } from './meeting-routes.ts';
import { HEARTBEAT_OUTPUTS, HEARTBEAT_INPUTS, HEARTBEAT_ENVELOPES } from './heartbeat-routes.ts';
import {
  ROUTINE_SCRIPT_OUTPUTS,
  ROUTINE_SCRIPT_INPUTS,
  ROUTINE_SCRIPT_ENVELOPES,
} from './routine-script-routes.ts';
import { PEOPLE_OUTPUTS, PEOPLE_INPUTS, PEOPLE_ENVELOPES } from './people-routes.ts';
import {
  OUTBOUND_PHONE_OUTPUTS,
  OUTBOUND_PHONE_INPUTS,
  OUTBOUND_PHONE_ENVELOPES,
} from './outbound-phone-routes.ts';
import { WEBHOOK_OUTPUTS, WEBHOOK_INPUTS, WEBHOOK_ENVELOPES } from './webhook-routes.ts';
import { COMPUTER_OUTPUTS, COMPUTER_INPUTS, COMPUTER_ENVELOPES } from './openapi-computers.ts';
import { TRUST_OUTPUTS, TRUST_INPUTS, TRUST_ENVELOPES } from './openapi-trust.ts';
const DEVICE_OUTPUTS = {
  BotRosterUpdated,
  BotNotificationsUpdated: devices.BotNotificationsUpdated,
  DeviceList: devices.DeviceList,
  DeviceRegistered: devices.DeviceRegistered,
  DeviceRemoved: devices.DeviceRemoved,
  DeviceTested: devices.DeviceTested,
  LiveActivityRegistered: devices.LiveActivityRegistered,
  LiveActivityEnded: devices.LiveActivityEnded,
  CallRecord: calls.CallRecord,
  CallRead: calls.CallRead,
  CallActiveRead: calls.CallActiveRead,
  CallStarted: calls.CallStarted,
  CallAnswered: calls.CallAnswered,
  CallUpdated: calls.CallUpdated,
  AccountCallsUpdated: calls.AccountCallsUpdated,
  BotCallsUpdated: calls.BotCallsUpdated,
  BotCallsList: calls.BotCallsList,
  BotVoiceUpdated: calls.BotVoiceUpdated,
};
const DEVICE_ENVELOPES = Object.fromEntries(
  Object.entries(DEVICE_OUTPUTS).map(([name, schema]) => [`${name}Envelope`, envelope(schema)]),
);
const DeskEnvelope = envelope(DeskReceipt);
const TranscriptEnvelope = envelope(TranscriptPage);
const RunDetailsEnvelope = envelope(RunDetails);
const AttachmentEnvelope = envelope(AttachmentReceipt);
const ConversationRequestDismissedEnvelope = envelope(ConversationRequestDismissed);
const BotListEnvelope = envelope(BotList);
const BotDetailEnvelope = envelope(BotDetail);
const BotSuggestionEnvelope = envelope(BotSuggestion);
const BotRenamedEnvelope = envelope(BotRenamed);
const AliasReleasedEnvelope = envelope(AliasReleased);
const MentionsEnvelope = envelope(Mentions);
const MentionsAppliedEnvelope = envelope(MentionsApplied);
const FaceEnvelope = envelope(FaceReceipt);
const BotDeletedEnvelope = envelope(BotDeleted);
const BotSharedEnvelope = envelope(BotShared);
const ConversationClearedEnvelope = envelope(ConversationCleared);
const AttentionEnvelope = envelope(AttentionRead);
const AttentionSavedEnvelope = envelope(AttentionSaved);
const ReadThroughEnvelope = envelope(ReadThroughReceipt);
const PushKeyEnvelope = envelope(PushKeyRead);
const PushSubscribedEnvelope = envelope(PushSubscribed);
const PushTestedEnvelope = envelope(PushTested);
export function openApiSchemas() {
  describeNormalizedOutputs();
  const output = z.registry<{ id: string }>();
  for (const [id, value] of Object.entries({
    ...DEVICE_OUTPUTS,
    ...DEVICE_ENVELOPES,
    ...MESSAGE_INTERACTION_OUTPUTS,
    ...MESSAGE_INTERACTION_ENVELOPES,
    JsonValue,
    CapabilitiesEnvelope,
    StateEnvelope,
    OperationEnvelope,
    ErrorEnvelope,
    DecisionReceiptEnvelope: envelope(DecisionReceipt),
    ApprovalView,
    ApprovalViewEnvelope: envelope(ApprovalView),
    ApprovalRecheckReceipt,
    ApprovalRecheckEnvelope: envelope(ApprovalRecheckReceipt),
    ApprovalDecisionEnvelope: envelope(ApprovalDecisionReceipt),
    ApprovalDecisionReceipt,
    RunStopReceipt,
    SearchEnvelope,
    SearchEventEnvelope,
    BotFace,
    BotActivity,
    Invalidation,
    DeskEnvelope,
    TranscriptEnvelope,
    RunDetailsEnvelope,
    AttachmentEnvelope,
    ConversationRequestDismissedEnvelope,
    Mention,
    BotListItem,
    BotDetail,
    BotSuggestion,
    BotList,
    BotRenamed,
    AliasReleased,
    Mentions,
    MentionsApplied,
    FaceReceipt,
    BotDeleted,
    BotShared,
    ConversationCleared,
    ConversationClearedEnvelope,
    BotListEnvelope,
    BotDetailEnvelope,
    BotSuggestionEnvelope,
    BotRenamedEnvelope,
    AliasReleasedEnvelope,
    MentionsEnvelope,
    MentionsAppliedEnvelope,
    FaceEnvelope,
    BotDeletedEnvelope,
    BotSharedEnvelope,
    AttentionRead,
    AttentionSaved,
    ReadThroughReceipt,
    PushKeyRead,
    PushSubscribed,
    PushTested,
    AttentionEnvelope,
    AttentionSavedEnvelope,
    ReadThroughEnvelope,
    PushKeyEnvelope,
    PushSubscribedEnvelope,
    PushTestedEnvelope,
    ...MEMORY_OUTPUTS,
    ...MEMORY_ENVELOPES,
    ...WORK_OUTPUTS,
    ...WORK_ENVELOPES,
    ...MEETING_OUTPUTS,
    ...MEETING_ENVELOPES,
    ...PEOPLE_OUTPUTS,
    ...PEOPLE_ENVELOPES,
    ...HEARTBEAT_OUTPUTS,
    ...HEARTBEAT_ENVELOPES,
    ...ROUTINE_SCRIPT_OUTPUTS,
    ...ROUTINE_SCRIPT_ENVELOPES,
    ...OUTBOUND_PHONE_OUTPUTS,
    ...OUTBOUND_PHONE_ENVELOPES,
    ...WEBHOOK_OUTPUTS,
    ...WEBHOOK_ENVELOPES,
    ...PROVIDER_OUTPUTS,
    ...PROVIDER_ENVELOPES,
    ...SURFACE_OUTPUTS,
    ...SURFACE_ENVELOPES,
    ...WORKSPACE_VIEW_OUTPUTS,
    ...PANEL_VIEW_OUTPUTS,
    ...MODEL_VIEW_OUTPUTS,
    ...SETTINGS_VIEW_OUTPUTS,
    ...CLIENT_FORM_OUTPUTS,
    TranscriptClientPage,
    GroupTranscriptClient,
    GroupDraft,
    ...COMPUTER_OUTPUTS,
    ...COMPUTER_ENVELOPES,
    ...SETTINGS_OUTPUTS,
    ...SETTINGS_ENVELOPES,
    ...TRUST_OUTPUTS,
    ...TRUST_ENVELOPES,
  }))
    output.add(value, { id });
  const input = z.registry<{ id: string }>();
  for (const [id, value] of Object.entries({
    BotRosterUpdate,
    BotNotificationsUpdate: devices.BotNotificationsUpdate,
    DeviceRegister: devices.DeviceRegister,
    DeviceRemove: devices.DeviceRemove,
    DeviceTest: devices.DeviceTest,
    LiveActivityRegister: devices.LiveActivityRegister,
    LiveActivityEnd: devices.LiveActivityEnd,
    CallStart: calls.CallStart,
    CallDeviceInput: calls.CallDeviceInput,
    CallAnswer: calls.CallAnswer,
    CallEndInput: calls.CallEndInput,
    AccountCallsUpdate: calls.AccountCallsUpdate,
    BotCallsUpdate: calls.BotCallsUpdate,
    BotVoiceUpdate: calls.BotVoiceUpdate,
    SubmitMessage,
    ApprovalDecision,
    ApprovalRecheck,
    RunStop,
    SearchEvent,
    DeskOpen,
    FaceInput,
    BotCreate,
    BotSuggest,
    BotRename,
    AliasRelease,
    MentionsApply,
    FaceSet,
    BotDelete,
    ConversationClear,
    BotShare,
    AttentionReceiptInput,
    AttentionReadThroughInput,
    AttentionSeenInput,
    AttentionPresentInput,
    PushSubscribe,
    PushUnsubscribe,
    PushTest,
    ...MESSAGE_INTERACTION_INPUTS,
    ...MEMORY_INPUTS,
    ...WORK_INPUTS,
    ...MEETING_INPUTS,
    ...PEOPLE_INPUTS,
    ...HEARTBEAT_INPUTS,
    ...ROUTINE_SCRIPT_INPUTS,
    ...OUTBOUND_PHONE_INPUTS,
    ...WEBHOOK_INPUTS,
    ...PROVIDER_INPUTS,
    ...SURFACE_INPUTS,
    ...COMPUTER_INPUTS,
    ...SETTINGS_INPUTS,
    ...TRUST_INPUTS,
  }))
    input.add(value, { id });
  const uri = (id: string) => `#/components/schemas/${id}`;
  const generated = {
    ...z.toJSONSchema(output, { uri }).schemas,
    ...z.toJSONSchema(input, { uri, io: 'input' }).schemas,
  };
  const schemas = Object.fromEntries(
    Object.entries(generated).map(([name, { $id: _id, ...value }]) => [name, value]),
  );
  return schemas;
}
