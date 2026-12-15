export type BotAttentionKind = 'reply' | 'input' | 'approval' | 'failure';
export const BOT_ATTENTION_LABELS = {
  reply: 'New reply',
  input: 'Needs your input',
  approval: 'Needs your approval',
  failure: 'Could not finish',
} satisfies Record<BotAttentionKind, string>;
