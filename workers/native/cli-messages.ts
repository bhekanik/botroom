export type CodexTokenUsage =
  | { total?: { totalTokens?: unknown } | null; last?: unknown }
  | null
  | undefined;
export type CodexTurn = { id?: unknown; status?: unknown; error?: { message?: unknown } | null };
type CodexItem = {
  status?: unknown;
  id?: unknown;
  type?: unknown;
  changes?: unknown;
  command?: unknown;
  cwd?: unknown;
};
export type CodexParams = {
  threadId?: unknown;
  turnId?: unknown;
  delta?: unknown;
  tokenUsage?: CodexTokenUsage;
  method?: unknown;
  item?: CodexItem | null;
  turn?: CodexTurn | null;
  itemId?: unknown;
  reason?: unknown;
  command?: unknown;
  cwd?: unknown;
  kind?: unknown;
  networkApprovalContext?: unknown;
  environmentId?: unknown;
  additionalPermissions?: unknown;
  availableDecisions?: unknown;
  grantRoot?: unknown;
};
type CodexModel = { model?: unknown; id?: unknown };
export type CodexResult = {
  account?: { type?: unknown; planType?: string | null } | null;
  requiresOpenaiAuth?: unknown;
  data?: CodexModel[] | null;
  thread?: { id?: unknown } | null;
  model?: unknown;
  turn?: CodexTurn | null;
};
export type CodexRpcMessage = {
  id?: unknown;
  method?: unknown;
  params?: CodexParams | null;
  result: CodexResult;
  error?: { message?: unknown; code?: unknown } | null;
};
export type ClaudeAuthStatus =
  | { loggedIn?: unknown; authMethod?: unknown; subscriptionType?: string | null }
  | null
  | undefined;
type ClaudeToolRequest = {
  subtype?: unknown;
  input?: unknown;
  tool_name?: unknown;
  tool_use_id?: unknown;
  decision_reason?: unknown;
  session_id?: unknown;
};
export type ClaudeMessage = {
  type?: unknown;
  subtype?: unknown;
  session_id?: unknown;
  request_id?: unknown;
  request: ClaudeToolRequest;
  response?: { request_id?: unknown; subtype?: unknown; response?: unknown } | null;
  apiKeySource?: unknown;
  permissionMode?: unknown;
  model?: unknown;
  event?: { delta?: { type?: unknown; text?: unknown } | null } | null;
  message?: { content?: { type?: unknown; name?: unknown }[] | null } | null;
  is_error?: unknown;
  result?: unknown;
  permission_denials?: unknown;
  usage?: unknown;
};
