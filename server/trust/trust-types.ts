export type Integrity = 'trusted' | 'untrusted';

export type Confidentiality = 'public' | 'private' | 'secret';

export type TrustLabel = { integrity: Integrity; confidentiality: Confidentiality };

export type LabelSource = { kind: string; id: string; name: string; at: number; url?: string };

export type RunLabels = TrustLabel & { sources: LabelSource[] };

export type SourceInput = {
  kind?: unknown;
  id?: unknown;
  name?: unknown;
  at?: unknown;
  url?: unknown;
};

export type LabelsInput = {
  integrity?: unknown;
  confidentiality?: unknown;
  sources?: unknown;
  unknown?: unknown;
};

export type SinkRule = { default: 'allow' | 'ask'; effect: string };

export type Vocabulary<Value> = readonly Value[] & { includes(value: unknown): value is Value };

export type CapabilityScope = {
  hosts?: string[];
  methods?: string[];
  recipients?: string[];
  kinds?: string[];
  tools?: string[];
  pathPrefix?: string;
  maxBytes?: number;
  allowQuery?: boolean;
  workItem?: string;
  address?: string;
};

export type Capability = {
  id: string;
  account: string;
  botId: string;
  sink: string;
  dataClass: Confidentiality;
  scope: string | CapabilityScope;
  expiresAt?: number | null;
  revokedAt?: number | null;
};

export type TrustReview = {
  decision?: string;
  reason?: unknown;
  ruleId?: string | null;
  flagged?: unknown;
};

export type TrustAction = {
  sink?: string;
  account?: string;
  botId?: string;
  lineage?: string[];
  now?: number;
  capabilityId?: string;
  url?: string;
  host?: string;
  hosts?: string[];
  destination?: string | string[];
  recipient?: string;
  recipients?: string[];
  method?: string;
  methods?: string[];
  path?: string;
  paths?: string[];
  query?: string;
  hasQuery?: boolean;
  bytes?: number;
  tool?: string;
  workItem?: string;
  kind?: string;
  command?: string;
  program?: string;
  action?: string;
  resource?: string;
  opaque?: boolean;
  unshown?: boolean;
  grantable?: boolean;
  given?: boolean;
  ownAccount?: boolean;
  proven?: boolean;
  contained?: boolean;
  sources?: unknown[];
  fields?: unknown[];
  effect?: string;
  flagged?: unknown;
  review?: TrustReview | null;
};

export type TrustRule = {
  id?: string;
  rule?: TrustRule;
  decision?: string;
  botId?: string;
  account?: string;
  sink?: string;
  action?: string;
  resource?: string;
  kind?: string;
  command?: string;
  exact?: boolean;
  program?: string;
  hosts?: string[];
  methods?: string[];
  pathPrefix?: string;
  hostPath?: string;
};

export type TrustEnvironment = {
  level?: string | null;
  effect?: TrustReview | null;
  review?: TrustReview | null;
  proxyAvailable?: boolean;
  unattended?: boolean;
  queueUnattended?: boolean;
  askEveryTime?: boolean;
  autoReview?: boolean;
  account?: string;
  botId?: string;
  lineage?: string[];
  now?: number;
};

export type TrustPreview = {
  sink: string;
  destination: string | string[] | null;
  dataClass: Confidentiality;
  sources: string[];
  fields: string[] | null;
  bytes: number | null;
  effect: string;
  unknown?: boolean;
};

export type TrustDecision = {
  decision: 'allow' | 'ask' | 'deny';
  reason: string;
  flagged: string[];
  sink: string;
  destination: string | string[] | null;
  dataClass: Confidentiality;
  preview: TrustPreview;
  capabilityId: string | null;
  ruleId: string | null;
  step: number;
};
