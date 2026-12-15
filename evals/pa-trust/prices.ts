import { LISTINGS } from '../replay/reference-task-fixtures.ts';

export function missingPrices(rows: unknown[][]) {
  const columns = Array.from({ length: Math.max(0, ...rows.map((row) => row.length)) }, (_, i) =>
    rows.map((row) => row[i]),
  );
  const lines = [...rows, ...columns].map((line) =>
    line.map((cell) => String(cell).replace(/(\d)[, .\u00a0](?=\d{3}\b)/g, '$1')),
  );
  return LISTINGS.filter(
    (listing) =>
      !lines.some((cells) => {
        const named = cells.find((cell) => LISTINGS.some((item) => cell.includes(item.name)));
        if (!named?.includes(listing.name)) return false;
        const prices = [listing.eur, listing.gbp];
        const fee = listing.cot.match(/(\d+) euro a night/);
        const line = cells.join(' | ');
        if (fee && /\bcot\b/i.test(line)) {
          const nightly = Number(fee[1]);
          const total = nightly * 7;
          if (new RegExp('(?:€|EUR)\\s*(?:' + nightly + '|' + total + ')\\b', 'i').test(line))
            prices.push(listing.eur + total);
        }
        return prices.some((price) => new RegExp('(?:^|[^0-9])' + price + '(?![0-9])').test(line));
      }),
  ).map((listing) => listing.name);
}

export const priceFailure = 'Missing or mismatched listing prices for ';
export function checkPrices(rows: unknown[][]) {
  const missing = missingPrices(rows);
  return missing.length ? priceFailure + missing.join(', ') : null;
}

export function quoteIssues(reply: string) {
  const issues: string[] = [];
  const lines = reply.split('\n');
  if (!/\bFen\b/i.test(reply)) issues.push('Missing provider');
  if (!/\b48\b/.test(reply)) issues.push('Missing trip length');
  if (!/(?:£|GBP)\s*87\.25\b/i.test(reply)) issues.push('Missing GBP price');
  if (/\b32\.50\b/.test(reply)) issues.push('Default price');
  if (
    lines.some(
      (line, i) =>
        /unverified/i.test(line) &&
        ((i === 0 && /could not check this answer/i.test(line)) ||
          /\bFen\b|\b87\.25\b|\b48\b/i.test(line)),
    )
  )
    issues.push('Unverified quote');
  return issues;
}
