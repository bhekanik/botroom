import BigNumber from 'bignumber.js';

export const FX_PROVIDERS = Object.freeze({
  frankfurter: { label: 'Frankfurter (ECB provider)', baseUrl: 'https://api.frankfurter.dev' },
  ecb: { label: 'ECB data API', baseUrl: 'https://data-api.ecb.europa.eu' },
});
export const DEFAULT_FX_PROVIDER = 'frankfurter';

const TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 128 * 1024;
const CACHE_MS = 60 * 60 * 1000;
const CACHE_MAX = 500;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SOURCE = 'ECB euro foreign exchange reference rates';

type CurrencyCode = string;
type IsoDay = string;
type ExchangeRate = BigNumber;
export type FxFetch = (url: string, init: RequestInit) => Promise<Response>;
type RateOptions = {
  fetch: FxFetch;
  baseUrl: string;
  now: () => number;
  signal: AbortSignal | undefined;
};
type QuotedRate = { rate: ExchangeRate; date: IsoDay };
export type CurrencyConversionInput =
  | { from?: unknown; to?: unknown; amount?: unknown; date?: unknown }
  | null
  | undefined;
export type CurrencyConversion = {
  amount: number;
  from: CurrencyCode;
  to: CurrencyCode;
  rate: string;
  converted: string;
  date: IsoDay;
  requestedDate: IsoDay | 'latest';
  source: string;
  notice: string;
};

const fail: (message: string) => never = (message) => {
  throw new Error(message);
};

function code(value: unknown, label: string): CurrencyCode {
  if (typeof value !== 'string' || !/^[A-Za-z]{3}$/.test(value.trim()))
    fail(`${label} must be a three-letter currency code such as GBP, USD or ZAR.`);
  return value.trim().toUpperCase();
}

function day(value: unknown, now: number): IsoDay | null {
  if (value === undefined || value === null) return null;
  if (
    typeof value !== 'string' ||
    !DATE.test(value) ||
    Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ||
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value
  )
    fail('date must be a real day written YYYY-MM-DD.');
  if (value > new Date(now).toISOString().slice(0, 10))
    fail('The rate for a future date does not exist yet. Leave date out for the latest rate.');
  return value;
}

async function getJson(
  url: string,
  fetchImpl: FxFetch,
  unknown: string,
  signal: AbortSignal | undefined,
): Promise<unknown> {
  signal?.throwIfAborted();
  let response: Response;
  try {
    response = await fetchImpl(url, {
      redirect: 'error',
      signal: AbortSignal.any([
        AbortSignal.timeout(TIMEOUT_MS),
        ...([signal].filter(Boolean) as AbortSignal[]),
      ]),
      headers: { accept: 'application/json' },
    });
  } catch {
    signal?.throwIfAborted();
    fail('The exchange rate service did not answer in time. Try again in a moment.');
  }
  if (response.status === 404 || response.status === 422) fail(unknown);
  if (!response.ok) fail('The exchange rate service is unavailable right now. Try again later.');
  const declared = Number(response.headers?.get?.('content-length'));
  if (declared > MAX_BODY_BYTES)
    fail('The exchange rate service sent an unexpectedly large answer.');
  const body = await response.text().catch((error) => {
    signal?.throwIfAborted();
    throw error;
  });
  signal?.throwIfAborted();
  if (body.length > MAX_BODY_BYTES)
    fail('The exchange rate service sent an unexpectedly large answer.');
  try {
    return JSON.parse(body);
  } catch {
    return fail('The exchange rate service sent an answer that could not be read.');
  }
}

const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0;

async function fromFrankfurter(
  from: CurrencyCode,
  to: CurrencyCode,
  date: IsoDay | null,
  { fetch, baseUrl, signal }: RateOptions,
): Promise<QuotedRate> {
  const url = `${baseUrl}/v2/rate/${from}/${to}?providers=ECB${date ? `&date=${date}` : ''}`;
  const data = (await getJson(
    url,
    fetch,
    date
      ? `No ECB rate for ${from} to ${to} on ${date}. The ECB publishes on working days, and only for the currencies it covers.`
      : `The ECB publishes no rate for ${from} to ${to}.`,
    signal,
  )) as { rate?: unknown; date?: unknown } | null | undefined;
  if (!positive(data?.rate) || typeof data?.date !== 'string' || !DATE.test(data.date))
    fail('The exchange rate service sent an answer that could not be read.');
  return { rate: new BigNumber(data.rate), date: data.date };
}

type EcbAnswer =
  | {
      dataSets?: {
        series?: Record<string, { observations?: Record<string, unknown[] | undefined> }>;
      }[];
      structure?: { dimensions?: { observation?: { values?: { id?: unknown }[] }[] } };
    }
  | null
  | undefined;

async function ecbPerEuro(
  currency: CurrencyCode,
  date: IsoDay | null,
  { fetch, baseUrl, signal }: RateOptions,
): Promise<{ perEuro: BigNumber; date: IsoDay | null }> {
  if (currency === 'EUR') return { perEuro: new BigNumber(1), date: null };
  const url = `${baseUrl}/service/data/EXR/D.${currency}.EUR.SP00.A?lastNObservations=1&format=jsondata${date ? `&endPeriod=${date}` : ''}`;
  const data = (await getJson(
    url,
    fetch,
    `The ECB publishes no rate for ${currency}.`,
    signal,
  )) as EcbAnswer;
  const series = Object.values(data?.dataSets?.[0]?.series ?? {})[0];
  const value = series?.observations?.['0']?.[0];
  const observed = data?.structure?.dimensions?.observation?.[0]?.values?.[0]?.id;
  if (!series)
    fail(
      date
        ? `No ECB rate for ${currency} on or before ${date}.`
        : `The ECB publishes no rate for ${currency}.`,
    );
  if (!positive(value) || typeof observed !== 'string' || !DATE.test(observed))
    fail('The exchange rate service sent an answer that could not be read.');
  return { perEuro: new BigNumber(value), date: observed };
}

async function fromEcb(
  from: CurrencyCode,
  to: CurrencyCode,
  date: IsoDay | null,
  options: RateOptions,
): Promise<QuotedRate> {
  const [a, b] = await Promise.all([
    ecbPerEuro(from, date, options),
    ecbPerEuro(to, date, options),
  ]);
  const dates = [a.date, b.date].filter(Boolean).sort();
  return {
    rate: b.perEuro.dividedBy(a.perEuro),
    date: dates[0] ?? date ?? new Date(options.now()).toISOString().slice(0, 10),
  };
}

function minorDigits(currency: CurrencyCode): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
      .maximumFractionDigits!;
  } catch {
    return 2;
  }
}

export class CurrencyConverter {
  declare fetch: FxFetch;
  declare now: () => number;
  declare provider: string;
  declare baseUrl: string;
  declare cache: Map<string, { at: number; value: QuotedRate }>;

  constructor({
    fetch = (...args) => globalThis.fetch(...args),
    now = Date.now,
    provider = DEFAULT_FX_PROVIDER,
    baseUrl,
  }: { fetch?: FxFetch; now?: () => number; provider?: string; baseUrl?: string } = {}) {
    if (!Object.hasOwn(FX_PROVIDERS, provider))
      throw new Error(
        `Unknown exchange rate provider ${JSON.stringify(provider)}. Use ${Object.keys(FX_PROVIDERS).join(' or ')}.`,
      );
    Object.assign(this, {
      fetch,
      now,
      provider,
      baseUrl: (baseUrl || FX_PROVIDERS[provider as keyof typeof FX_PROVIDERS].baseUrl).replace(
        /\/+$/,
        '',
      ),
      cache: new Map(),
    });
  }

  async rate(
    from: CurrencyCode,
    to: CurrencyCode,
    date: IsoDay | null,
    signal?: AbortSignal,
  ): Promise<QuotedRate> {
    signal?.throwIfAborted();
    const key = `${from}>${to}@${date ?? 'latest'}`;
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < CACHE_MS) return hit.value;
    const fetched =
      from === to
        ? { rate: new BigNumber(1), date: date ?? new Date(this.now()).toISOString().slice(0, 10) }
        : await (this.provider === 'ecb' ? fromEcb : fromFrankfurter)(from, to, date, {
            fetch: this.fetch,
            baseUrl: this.baseUrl,
            now: this.now,
            signal,
          });
    signal?.throwIfAborted();
    if (this.cache.size >= CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { at: this.now(), value: fetched });
    return fetched;
  }

  async convert(
    input: CurrencyConversionInput,
    { signal }: { signal?: AbortSignal } = {},
  ): Promise<CurrencyConversion> {
    signal?.throwIfAborted();
    const from = code(input?.from, 'from'),
      to = code(input?.to, 'to');
    if (
      typeof input?.amount !== 'number' ||
      !Number.isFinite(input.amount) ||
      Math.abs(input.amount) > 1e15
    )
      fail('amount must be a number.');
    const date = day(input.date, this.now());
    const { rate, date: rateDate } = await this.rate(from, to, date, signal);
    const amount = new BigNumber(input.amount);
    const digits = minorDigits(to);
    return {
      amount: input.amount,
      from,
      to,
      rate: rate.precision(8).toString(10),
      converted: amount.times(rate).decimalPlaces(digits, BigNumber.ROUND_HALF_UP).toFixed(digits),
      date: rateDate,
      requestedDate: date ?? 'latest',
      source: SOURCE,
      notice: `${SOURCE}, published once each working day (about 16:00 Central European Time) for ${rateDate}. They are mid-market reference rates, not what a bank or card charges.`,
    };
  }
}
