export type View = 'default' | 'nerd';
export type Place = 'both' | 'nerd' | 'gone';

export type CardOutcome =
  | 'pending'
  | 'check_failed'
  | 'allowed'
  | 'granted'
  | 'remembered'
  | 'denied'
  | 'blocked'
  | 'expired'
  | 'cancelled'
  | 'invalidated'
  | 'answered';

export type RowKind =
  | 'day'
  | 'new-messages'
  | 'user'
  | 'bot'
  | 'failure'
  | 'stopped'
  | 'live'
  | 'queued-user'
  | 'html'
  | 'page'
  | 'file'
  | 'notification'
  | 'goal-notice'
  | 'stop-notice'
  | 'card'
  | 'sources'
  | 'steps'
  | 'cost'
  | 'goals'
  | 'recent-work'
  | 'compaction'
  | 'work'
  | 'bot-talk'
  | 'helper-asked'
  | 'search-setup';

export type RowFact = {
  kind: RowKind;
  outcome?: CardOutcome;
  waiting?: boolean;
  paused?: boolean;
};

const PLACE: Record<Exclude<RowKind, 'card'>, Place> = {
  day: 'both',
  'new-messages': 'both',
  user: 'both',
  bot: 'both',
  failure: 'both',
  stopped: 'both',
  live: 'both',
  'queued-user': 'both',
  html: 'both',
  page: 'both',
  file: 'both',
  notification: 'both',
  'goal-notice': 'both',
  'stop-notice': 'both',
  'bot-talk': 'both',
  'helper-asked': 'nerd',
  'search-setup': 'both',
  work: 'nerd',
  steps: 'nerd',
  cost: 'nerd',
  sources: 'nerd',
  goals: 'nerd',
  'recent-work': 'nerd',
  compaction: 'gone',
};

const CARD_PLACE: Record<CardOutcome, Place> = {
  pending: 'both',
  check_failed: 'both',
  allowed: 'nerd',
  granted: 'both',
  remembered: 'both',
  denied: 'both',
  blocked: 'both',
  expired: 'nerd',
  cancelled: 'nerd',
  invalidated: 'nerd',
  answered: 'both',
};

function placeOf(fact: RowFact): Place {
  if (fact.kind !== 'card') return PLACE[fact.kind];
  if (fact.paused) return 'gone';
  const outcome = fact.outcome ?? 'pending';
  if (outcome === 'expired' && fact.waiting) return 'both';
  return CARD_PLACE[outcome];
}

export function visibleIn(view: View, fact: RowFact): boolean {
  const place = placeOf(fact);
  return place === 'both' || (place === 'nerd' && view === 'nerd');
}

export function cardOutcome(input: {
  status: string;
  checkFailed?: boolean;
  granted?: boolean;
  remembered?: boolean;
  blocked?: boolean;
  answered?: boolean;
}): CardOutcome {
  const { status } = input;
  if (input.checkFailed) return 'check_failed';
  if (input.blocked) return 'blocked';
  if (status === 'pending') return 'pending';
  if (status === 'denied') return 'denied';
  if (status === 'expired') return 'expired';
  if (status === 'cancelled') return 'cancelled';
  if (status === 'invalidated') return 'invalidated';
  if (input.answered || status === 'answered') return 'answered';
  if (input.granted) return 'granted';
  if (input.remembered) return 'remembered';
  return 'allowed';
}
