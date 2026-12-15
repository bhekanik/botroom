import { HOUSEHOLD_OWNER } from '../access/index.ts';
import { OverallLimitError, UNKNOWN_SPEND, budgetState } from '../spend/index.ts';
import type { CostEventInput, SpendHoldHandle } from '../spend/index.ts';
import { VoiceError } from './speech-errors.ts';
import type { Prepared } from './provider-calls.ts';
import type { Voice } from './voice.ts';

export type UsageTarget = { botId?: string | null; chatId?: string | null };
export type SpeechCostEvent = Omit<CostEventInput, 'source' | 'pricing'>;

export function capState(voice: Voice, account: string) {
  const capMicros = voice.budgets?.cap(account, 'speech') ?? null;
  const from = voice.periodStart(),
    to = voice.now() + 1;
  const spentMicros = voice.costs
    ? voice.costs.summary({ account, from, to, source: 'speech' }).amountMicros +
      (account === voice.credentials.owner
        ? voice.costs.viaOwnerTotal({ from, to, source: 'speech' })
        : 0)
    : 0;
  return { capMicros, spentMicros, state: budgetState(spentMicros, capMicros) };
}

export function reserve(
  voice: Voice,
  account: string,
  estimateMicros: number,
  { holder = account, resource = 'speech' }: { holder?: string; resource?: string } = {},
): SpendHoldHandle {
  for (const who of new Set([account, holder])) {
    const { capMicros, spentMicros } = voice.capState(who);
    const held = voice.reserved.get(who) ?? 0;
    if (capMicros !== null && spentMicros + held >= capMicros) {
      const uncertainty = voice.holds.unknown(who).length ? ` ${UNKNOWN_SPEND}` : '';
      throw new VoiceError(
        `Your monthly speech limit is reached (${(capMicros / 1e6).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}). Dictation and paid voices stop until next month or a higher limit in Settings → Usage & limits. The browser voice and your own servers still work.${uncertainty}`,
        { status: 402, code: 'cap_reached' },
      );
    }
    try {
      voice.budgets?.assertOverall(who, estimateMicros);
    } catch (error) {
      if (error instanceof OverallLimitError)
        throw new VoiceError(error.message, { status: 402, code: 'cap_reached' });
      throw error;
    }
  }
  return voice.holds.reserve({ account, holder, amountMicros: estimateMicros, resource });
}

export function reserveFor(
  voice: Voice,
  account: string,
  via: Prepared['via'],
  estimateMicros: number,
  resource: string,
): SpendHoldHandle {
  const holder = via === HOUSEHOLD_OWNER ? voice.credentials.owner : account;
  try {
    return voice.reserve(account, estimateMicros, { holder, resource });
  } catch (error) {
    if (holder !== account && error instanceof VoiceError && error.code === 'cap_reached') {
      const unknown = [account, holder].some(
        (who) => voice.holds.unknown(who).length || voice.budgets?.unknownHolds(who).length,
      );
      throw new VoiceError(
        `The shared speech key has reached a monthly limit. Check your limit in Settings → Usage & limits, or ask the owner to check theirs. The browser voice still works.${unknown ? ` ${UNKNOWN_SPEND}` : ''}`,
        { status: 402, code: 'cap_reached' },
      );
    }
    throw error;
  }
}

export function record(voice: Voice, event: SpeechCostEvent) {
  try {
    if (!voice.costs) return false;
    voice.costs.record({ source: 'speech', pricing: 'metered', currency: 'USD', ...event });
    return true;
  } catch {
    voice.report('A speech usage record could not be saved.');
  }
}
