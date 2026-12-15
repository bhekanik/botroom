import { decideCard, type PolicyCard } from '@/data';
import type { ExpiryChoice, GrantScope } from '@/trust';
import type { useDecision } from '../decision-state';
import { RECORD_COPY } from '../record-copy';

const DAY = 24 * 60 * 60 * 1000;
const localExpiry = (choice: ExpiryChoice) =>
  choice === 'none' ? null : Date.now() + (choice === '30d' ? 30 : 90) * DAY;

type Decision = ReturnType<typeof useDecision>;

export function decidePolicyCard(
  card: PolicyCard,
  decision: Decision,
  choice: 'allow' | 'deny',
  remember = false,
) {
  void decision.run(
    () =>
      decideCard(card.id, {
        fingerprint: card.fingerprint,
        decision: choice,
        remember,
        dwellMs: decision.dwell(),
      }),
    choice === 'allow'
      ? remember
        ? RECORD_COPY.remembered
        : RECORD_COPY.allowed
      : RECORD_COPY.denied,
  );
}

export function grantPolicyCard(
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
      remember: false,
      grant: true,
      expiry,
      scope,
      dwellMs: decision.dwell(),
    });
    onGranted(localExpiry(expiry));
    return result;
  }, RECORD_COPY.granted);
}
