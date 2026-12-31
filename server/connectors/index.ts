export { AppleHealth } from './apple-health/service.ts';
export type { AppleHealthOptions, AppleHealthSettingsView } from './apple-health/service.ts';
export { WhatsAppService, WhatsAppError } from './whatsapp/service.ts';
export {
  WHATSAPP_MAX_IMAGE_BYTES,
  WHATSAPP_MAX_MEDIA_BYTES,
  classifyWhatsAppMediaKind,
  detectWhatsAppMediaMime,
} from './whatsapp/media-mime.ts';
export type {
  ResolveWhatsAppMedia,
  ResolvedWhatsAppOutboundMedia,
  SynthesizeWhatsAppVoiceNote,
} from './whatsapp/tools.ts';
export { createWhatsAppVoiceNoteSynthesizer, transcodeToOggOpus } from './whatsapp/voice-note.ts';
export {
  markdownToWhatsApp,
  normalizeWhatsAppPhone,
  resolveBotAddressing,
  toWhatsAppJid,
} from './whatsapp/phone.ts';
export type { BotAddressCandidate } from './whatsapp/phone.ts';
export { acknowledgementMark, BOT_POLL, runOfMark, toolMark } from './whatsapp/run-marks.ts';
export type { WhatsAppTurnRow } from './whatsapp/turn-store.ts';
export type {
  WhatsAppConnectionStatus,
  WhatsAppInboundMedia,
  WhatsAppInboundMessage,
  WhatsAppOptions,
  WhatsAppOutboundMediaKind,
  WhatsAppOutboundMediaPayload,
  WhatsAppOwnerAction,
  WhatsAppOwnerInboundEvent,
  WhatsAppPairingMode,
  WhatsAppQuote,
  WhatsAppSendInput,
  WhatsAppSendMediaInput,
  WhatsAppSendMediaResult,
  WhatsAppSendPriority,
  WhatsAppSendResult,
  WhatsAppSettingsView,
  WhatsAppTransport,
  WhatsAppTransportConnectOptions,
  WhatsAppVoiceReplies,
  WhatsAppTransportHandlers,
  WhatsAppTransportSession,
} from './whatsapp/types.ts';
export { ConnectorChecks } from './connector-checks.ts';
export {
  Connectors,
  clearsSignInFailure,
  connectorRefusal,
  createPrivateConnectionCheck,
} from './connectors.ts';
export { SYSTEM_BOT, SYSTEM_CHAT } from './system-lane.ts';
export { connectorTools } from './tools.ts';
export { APP_WRITE_EDGES, AppConnections, CONNECTION_EDGES } from './managed/app-connections.ts';
export { COMPOSIO_HOST, CONNECTION_READS, WRITE_TOOLS, writeTool } from './managed/catalog.ts';
export { ComposioClient } from './managed/composio.ts';
export { ReconnectRequests } from './managed/reconnect-requests.ts';
export {
  COMPOSIO_TRIGGER_CATALOG,
  availableComposioTriggers,
  findComposioTemplate,
} from './managed/composio-triggers.ts';
export type {
  AvailableComposioTrigger,
  ComposioTriggerConfigField,
  ComposioTriggerTemplate,
} from './managed/composio-triggers.ts';
export { McpServerManager } from './mcp/mcp-servers.ts';
export type { McpServersOptions } from './mcp/mcp-servers.ts';
export { Mail } from './managed/mail.ts';
export { renderEditorialBriefHtml } from './managed/brief-email.ts';
export { GmailId } from './managed/mail-schemas.ts';
export { MailQuery } from './managed/mxr-read.ts';
export {
  isValidMxrStageDir,
  mxrComposeCommand,
  mxrComposePlan,
  mxrReadCommand,
  parseMxrComposeOutput,
} from './managed/mxr-fallback.ts';
export {
  renderSafeSvgToPng,
  resolveGmailInlineImages,
  rewriteCidImages,
  type ResolvedInlineImage,
} from './managed/gmail-inline-images.ts';
export type { MailFallbackAccount, MailSendFallback } from './managed/app-connection-state.ts';
export type {
  CheckObservation,
  CheckProblem,
  CheckedService,
  ConnectorCheckEvent,
  ConnectorCheckRow,
  ConnectorChecksOptions,
  RecheckAnswer,
} from './connector-checks.ts';
export type {
  CalendarResult,
  CellValue,
  ConnectorCli,
  ConnectorProblem,
  ConnectorProblemCode,
  ConnectorProvider,
  CreatedItem,
  DriveResult,
  ProblemPlace,
  SheetRead,
  SheetRow,
  WriteParams,
  WritePreview,
} from './connector-registry.ts';
export type {
  ConnectorArgs,
  ConnectorExecution,
  ConnectorJob,
  ConnectorJobInput,
  ConnectorNotice,
  ConnectorParams,
  ConnectorPrivacy,
  ConnectorRefusal,
  ConnectorRoute,
  ConnectorRunResult,
  ConnectorWorker,
  ConnectorsOptions,
  CreateOperation,
  JobPreview,
  RequestTrust,
  ResolvedCall,
  RouteRequest,
  RouteResolution,
  WriteJob,
} from './connector-types.ts';
export type { ConnectorToolDeps } from './tools.ts';
