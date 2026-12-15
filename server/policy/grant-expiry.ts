type GrantExpiryRule = { readonly options: readonly string[]; readonly default: string };
export const DAY_MS = 24 * 60 * 60 * 1000;
export const GRANT_EXPIRIES = Object.freeze({
  'net.read': Object.freeze({
    public: Object.freeze({ options: Object.freeze(['30d', '90d', 'none']), default: '90d' }),
    private: Object.freeze({ options: Object.freeze(['30d', '90d', 'none']), default: '90d' }),
  }),
  'net.send': Object.freeze({
    private: Object.freeze({ options: Object.freeze(['30d', '90d', 'none']), default: '30d' }),
  }),
});
const EXPIRY_DAYS = { '30d': 30, '90d': 90 };
export const expiriesFor = (sink: string | undefined, dataClass: string): GrantExpiryRule | null =>
  (GRANT_EXPIRIES as Readonly<Record<string, Readonly<Record<string, GrantExpiryRule>>>>)[
    sink as string
  ]?.[dataClass] ?? null;
export function grantExpiry(
  sink: string,
  dataClass: string,
  choice: string,
  now = Date.now(),
): number | null {
  const allowed = expiriesFor(sink, dataClass);
  if (!allowed || !allowed.options.includes(choice))
    throw new Error('Choose an expiry this grant allows.');
  return choice === 'none' ? null : now + EXPIRY_DAYS[choice as keyof typeof EXPIRY_DAYS] * DAY_MS;
}
