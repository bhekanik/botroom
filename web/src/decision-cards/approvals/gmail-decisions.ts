import type { ExpiryChoice, GrantScope } from '@/trust';
import { decideCard, type PolicyCard } from '@/data';
import type { useDecision } from '../decision-state';
import { RECORD_COPY } from '../record-copy';
import type { GmailDraftReview } from './gmail-draft';

type Decision = ReturnType<typeof useDecision>;

export const declineEmail = (card: PolicyCard, decision: Decision) =>
  decideCard(card.id, {
    fingerprint: card.fingerprint,
    decision: 'deny',
    dwellMs: decision.dwell(),
  });

export function answerEmail(
  card: PolicyCard,
  decision: Decision,
  choice: 'allow' | 'deny',
  edited: GmailDraftReview | null,
) {
  void decision.run(
    () =>
      decideCard(card.id, {
        fingerprint: card.fingerprint,
        decision: choice,
        dwellMs: decision.dwell(),
        ...(choice === 'allow' && edited?.check.changed && edited.edit
          ? { emailEdit: edited.edit }
          : {}),
      }),
    choice === 'allow' ? RECORD_COPY.allowed : RECORD_COPY.denied,
  );
}

const DAY = 24 * 60 * 60 * 1000;

export function grantEmail(
  card: PolicyCard,
  decision: Decision,
  expiry: ExpiryChoice,
  scope: GrantScope,
  onGranted: (expiresAt: number | null) => void,
) {
  void decision.run(async () => {
    const result = await decideCard(card.id, {
      fingerprint: card.fingerprint,
      decision: 'allow',
      grant: true,
      expiry,
      scope,
      dwellMs: decision.dwell(),
    });
    const expiresAt = expiry === 'none' ? null : Date.now() + (expiry === '30d' ? 30 : 90) * DAY;
    onGranted(expiresAt);
    return result;
  }, RECORD_COPY.granted);
}
