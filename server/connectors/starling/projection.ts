const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const MAX_TRANSACTIONS = 500;

export type Action = 'accounts' | 'balance' | 'settled_transactions';

export function uuid(value: unknown): value is string {
  return typeof value === 'string' && value.length === 36 && UUID.test(value);
}

export function timestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !TIMESTAMP.test(value) || !value.endsWith('Z')) return false;
  const time = new Date(value);
  const canonical = value.length === 20 ? value.replace('Z', '.000Z') : value;
  return Number.isFinite(time.getTime()) && time.toISOString() === canonical;
}

function responseTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 35) return false;
  const parts = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.exec(
    value,
  );
  return (
    !!parts && parts[0] === value && timestamp(`${parts[1]}Z`) && Number.isFinite(Date.parse(value))
  );
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype)
    throw new Error();
  return value as Record<string, unknown>;
}

function currency(value: unknown) {
  if (typeof value !== 'string' || value.length !== 3 || !/^[A-Z]{3}$/.test(value))
    throw new Error();
  return value;
}

function amount(value: unknown) {
  const { currency: code, minorUnits } = object(value);
  if (typeof minorUnits !== 'number' || !Number.isSafeInteger(minorUnits)) throw new Error();
  return { currency: currency(code), minorUnits };
}

function array(value: unknown) {
  if (!Array.isArray(value)) throw new Error();
  return value as unknown[];
}

export function project(action: Action, body: unknown) {
  const data = object(body);
  switch (action) {
    case 'accounts': {
      const accounts = array(data.accounts);
      if (accounts.length > 100) throw new Error();
      return {
        accounts: accounts.map((value) => {
          const { accountUid, currency: code } = object(value);
          if (!uuid(accountUid)) throw new Error();
          return { accountUid, currency: currency(code) };
        }),
      };
    }
    case 'balance':
      return {
        clearedBalance: amount(data.clearedBalance),
        effectiveBalance: amount(data.effectiveBalance),
      };
    case 'settled_transactions': {
      const items = array(data.feedItems);
      return {
        truncated: items.length > MAX_TRANSACTIONS,
        transactions: items.slice(0, MAX_TRANSACTIONS).map((value) => {
          const item = object(value);
          const { feedItemUid, direction, transactionTime, settlementTime } = item;
          if (
            !uuid(feedItemUid) ||
            (direction !== 'IN' && direction !== 'OUT') ||
            !responseTimestamp(transactionTime) ||
            !responseTimestamp(settlementTime)
          )
            throw new Error();
          return {
            feedItemUid,
            direction,
            transactionTime,
            settlementTime,
            amount: amount(item.amount),
          };
        }),
      };
    }
  }
}
