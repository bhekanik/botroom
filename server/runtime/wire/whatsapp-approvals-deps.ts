import type { Privacy } from '../../access/index.ts';
import type { WhatsAppService } from '../../connectors/index.ts';
import type { AttentionItem } from '../../notifications/index.ts';
import type { Store } from '../../store/index.ts';

export type AskContinued = {
  account: string;
  chatId: string;
  botId: string;
  botName: string;
  priorRunId: string | null;
};

export type WhatsAppApprovalsDeps = {
  whatsapp: WhatsAppService;
  store: {
    bots(): ReadonlyArray<{ id: string; name: string }>;
    chat?: (chatId: string) => { id: string; botId: string };
    latestRun?: (
      chatId: string,
    ) => { id: string; rootRunId: string; status: string } | null | undefined;
    log: Store['log'];
    db: Store['db'];
    readLabels?: (rootRunId: string) => { confidentiality?: string } | null;
  };
  privacy: Pick<Privacy, 'canSeeBot' | 'ownsBot'>;
  attention?: { pending: () => AttentionItem[] };
  policy?: {
    card: (id: string) => { id: string; fingerprint: string; status: string } | null;
    decideCard: (
      input: { id: string; fingerprint: string; decision: 'allow' | 'deny' },
      account?: string,
    ) => unknown;
  };
  execution?: {
    approval: (id: string) => { id: string; fingerprint: string; status: string } | null;
    decideApproval: (input: {
      id: string;
      fingerprint: string;
      decision: 'approve' | 'deny';
    }) => unknown;
  };
  interactions?: {
    question: (id: string) => {
      id: string;
      chatId: string;
      status: string;
      fingerprint: string;
      revision: number;
      step: number;
      questions: Array<{
        question: string;
        options?: Array<string | { label?: string }>;
      }>;
    } | null;
    updateQuestion: (input: {
      id: string;
      chatId: string;
      fingerprint: string;
      expectedRevision: number;
      action: 'answer' | 'cancel';
      answer?: string;
    }) => unknown;
  };
  automation?: {
    decide: (id: string, approved: boolean, account: string) => unknown;
    decideChanges: (input: { id: string; approved: boolean; account: string }) => unknown;
  };
  wakeContinuations?: () => void;
  now?: () => number;
  botUrl: (botId: string) => string | null;
};
