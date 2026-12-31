export { BASES } from './speech-adapters.ts';
export type { RecordedAudio, SpeechAudio, Transcript } from './speech-adapters.ts';
export type { ServerHealth, SpeechFailureCode } from './speech-lifecycle.ts';
export type {
  FieldOption,
  ProviderConfig,
  ProviderField,
  ProviderSpec,
  SpeechKind,
  SpeechRate,
} from './speech-registry.ts';
export { LIMITS, VoiceError, Voice } from './voice.ts';
export { formatTextForCaramel, stripCaramelAnnotations } from './caramel-text.ts';
export {
  NARRATION_POLICY_VERSION,
  NARRATION_SYSTEM_PROMPT,
  NarrationCache,
  narrationSystemPrompt,
  parseNarrationResponse,
  prepareSpokenNarration,
} from './narration.ts';
export type {
  AccountNarrationResolver,
  NarrationAdapter,
  NarrationAdapterBlock,
  NarrationTarget,
  PreparedNarration,
  PreparedSegment,
} from './narration.ts';
export {
  cleanCodeSpan,
  extractNarrationBlocks,
  hasRawSyntaxLeak,
  narrateCodeDeterministic,
  narrateTableDeterministic,
  normalizeUnitsAndSymbols,
  sanitizeSpokenOutput,
} from './narration-markdown.ts';
export type { ExtractedBlock, NarrationBlockKind } from './narration-markdown.ts';
export { OutboundPhone, buildOutboundCallSummaryPrompt } from './outbound-phone.ts';
export type { OutboundPhoneClient, OutboundVapiClient } from './outbound-phone.ts';
export { vapiClient } from './outbound-phone-vapi.ts';
export type { VapiCallSnapshot } from './outbound-phone-vapi.ts';
export {
  DEFAULT_DISCLOSURE_PREFIX,
  buildOutboundSystemPrompt,
  capabilitiesForProvider,
  normalizeE164,
  refusalForOutboundNumber,
} from './outbound-phone-rules.ts';
export type { OutboundPhoneProviderName, ProviderCapabilities } from './outbound-phone-rules.ts';
export type {
  BrowserVoice,
  KeyStatusView,
  ProviderState,
  PrepareNarrationInput,
  SpeakInput,
  TranscribeInput,
  VoiceOptions,
  VoiceSettings,
} from './voice.ts';
export {
  BOTROOM_ACT_TOOL,
  CLIENT_INPUT_RATE,
  CLIENT_OUTPUT_RATE,
  cleanForSpeech,
  extractSpokenClause,
  parsePcmSampleRate,
  pcm16ToWav,
  resamplePcm16,
  rmsLevelPcm16,
  stripWavHeaderIfPresent,
} from './realtime/protocol.ts';
export type {
  RealtimeCallbacks,
  RealtimeDriver,
  RealtimePhase,
  RealtimeSessionConfig,
  RealtimeToolCall,
} from './realtime/protocol.ts';
export { createGeminiLiveDriver } from './realtime/gemini-live.ts';
export { createFishDuplexDriver, fishLanguage } from './realtime/fish-duplex.ts';
export { createOpenAiCompatibleRealtimeDriver } from './realtime/openai-realtime.ts';
export { createStreamingCascadeDriver } from './realtime/streaming-cascade.ts';
export type { CascadeTurnRunner, StreamingCascadeOptions } from './realtime/streaming-cascade.ts';
export { createStreamingTtsPlayer, pickStreamingTtsBackend } from './realtime/streaming-tts.ts';
export type { StreamingTtsBackend, StreamingTtsPlayer } from './realtime/streaming-tts.ts';
export { readSpeechCredential, resolveCallEngineChain } from './realtime/resolve-engine.ts';
export type { ConcreteCallEngine, ResolvedCallEngine } from './realtime/resolve-engine.ts';
export { RealtimeVoiceRelay } from './realtime/relay.ts';
export type { CreateRealtimeDriver, RealtimeVoiceRuntime } from './realtime/relay.ts';
export { extractReplyAfterRun, textFromModelContent } from './realtime/call-turns.ts';
export { buildPostCallWrapUpPrompt, formatCallTranscript } from './realtime/post-call.ts';
export { CALL_OMITTED_MARKER, keepCallEnds } from './realtime/call-transcript.ts';
export { isExplicitCallerHangup } from './realtime/caller-hangup.ts';
export type { CallTranscriptTurn, PostCallSummaryInput } from './realtime/post-call.ts';
export type { TranscriptEntryLike } from './realtime/call-turns.ts';
