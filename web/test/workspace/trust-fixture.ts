import type { Capability, TrustRead } from '../../../contracts/generated/api-types.generated.ts';

type Audit = TrustRead['audit'][number];
type Status = TrustRead['status'][number];
type Reach = Status['egress'][number];
type PageAudit = TrustRead['pageAudit'][number];
export type TrustFixture = {
  capabilities?: (Pick<Capability, 'id' | 'botId' | 'scope' | 'expiresAt'> & {
    sink: string;
    dataClass: string;
  } & Partial<
      Pick<Capability, 'account' | 'createdAt' | 'revokedAt' | 'createdBy' | 'lastUsedAt' | 'words'>
    >)[];
  audit?: (Pick<Audit, 'id'> & { kind: string } & Partial<
      Pick<
        Audit,
        | 'createdAt'
        | 'botId'
        | 'botName'
        | 'text'
        | 'destination'
        | 'dataClass'
        | 'decision'
        | 'capabilityId'
        | 'jobId'
        | 'command'
        | 'sources'
      >
    >)[];
  status?: (Pick<Status, 'botId' | 'botName'> &
    Partial<Pick<Status, 'privateData' | 'untrustedContent'>> & {
      egress?: (Pick<Reach, 'id' | 'sink' | 'destination'> &
        Partial<Pick<Reach, 'accountWide' | 'expiresAt' | 'words'>>)[];
    })[];
  metrics?: Partial<TrustRead['metrics']> | null;
  pageAudit?: Pick<
    PageAudit,
    'id' | 'createdAt' | 'botId' | 'pageId' | 'version' | 'event' | 'detail' | 'actor'
  >[];
  [key: string]: unknown;
};

export function trustFixture({
  capabilities = [],
  audit = [],
  status = [],
  metrics,
  pageAudit = [],
  ...extra
}: TrustFixture = {}) {
  return {
    ...extra,
    capabilities: capabilities.map((row) => ({
      account: 'owner',
      createdAt: 1,
      revokedAt: null,
      createdBy: 'owner',
      lastUsedAt: null,
      ...row,
    })),
    audit: audit.map((row) => ({
      createdAt: 1,
      botId: 'bot',
      botName: 'Researcher',
      text: '',
      destination: null,
      dataClass: null,
      decision: 'allowed',
      capabilityId: null,
      jobId: null,
      command: null,
      sources: [],
      ...row,
    })),
    status: status.map(({ egress = [], ...row }) => ({
      privateData: { reads: 0, lastAt: null },
      untrustedContent: { reads: 0, lastAt: null },
      ...row,
      egress: egress.map((reach) => ({ accountWide: false, expiresAt: null, ...reach })),
    })),
    metrics: {
      shown: 0,
      allowed: 0,
      denied: 0,
      granted: 0,
      expired: 0,
      approvalRate: null,
      medianDecisionMs: null,
      window: { since: 0, until: 0, days: 30 },
      cardsPerMarkedReply: { cards: 0, markedReplies: 0, rate: null, target: 0.2, untied: 0 },
      approval: [],
      falsePositives: {
        count: 0,
        reversedDenials: 0,
        revokedGrants: 0,
        decided: 0,
        rate: null,
        target: 0.1,
      },
      dwell: {
        measured: 0,
        medianMs: null,
        underFloor: 0,
        shareUnderFloor: null,
        floorMs: 1500,
        withoutDwell: 0,
      },
      repeatAsks: { count: 0, shown: 0, cardIds: [] },
      notes: [],
      ...metrics,
    },
    pageAudit: pageAudit.map((row) => ({ kind: 'page', ...row })),
  };
}
