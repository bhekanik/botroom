export type PreviewedBot = { botId: string; previewId: string };

export type DreamAllScope = {
  bots?: (account?: string) => { id: string }[];
  chatFor?: (botId: string, account?: string) => { id: string } | null | undefined;
};

export type DreamAllOptions = {
  now?: () => number;
  publish?: (type: 'dream.changed', data: { botId?: string; runId: string }) => void;
  touch?: () => void;
  retryMs?: number;
  retryLimit?: number;
  scope?: DreamAllScope;
};
