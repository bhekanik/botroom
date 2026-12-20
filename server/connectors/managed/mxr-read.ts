import { z } from 'zod';
import { connectorsServing, type ConnectorCli } from '../../../workers/protocol/connector-clis.ts';
import { ApplicationFailure } from '../../access/index.ts';

const sender = z
  .string()
  .trim()
  .min(1)
  .max(254)
  .regex(
    /^[^"\\\x00-\x1f]+$/,
    'Sender filter cannot contain quotes, backslashes or control characters.',
  )
  .transform((value) => (value.includes('@') && !/\s/.test(value) ? value.toLowerCase() : value));
const text = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(
    /^[^"\\\x00-\x1f]+$/,
    'Search text cannot contain quotes, backslashes or control characters.',
  );
const words = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(/^[^\\\x00-\x1f]+$/, 'Search text cannot contain backslashes or control characters.')
  .refine(
    (value) => (value.match(/"/g) ?? []).length % 2 === 0,
    'Close every quoted phrase in the search text.',
  );
const blankToUndefined = (value: unknown) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;
const isoDateOnly = z.preprocess((value) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const isoMatch =
    /^(\d{4}-\d{2}-\d{2})(?:[T\s]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      trimmed,
    );
  return isoMatch ? isoMatch[1] : trimmed;
}, z.iso.date().optional());
export const MailQuery = z
  .strictObject({
    text: z.preprocess(blankToUndefined, words.optional()),
    from: z.preprocess(blankToUndefined, sender.optional()),
    subject: z.preprocess(blankToUndefined, text.optional()),
    after: isoDateOnly,
    before: isoDateOnly,
  })
  .refine((value) => Object.values(value).some(Boolean), 'Give at least one mail search filter.')
  .refine(
    (value) => !value.after || !value.before || value.after < value.before,
    'after must precede before.',
  );

const literal = (value: string) => `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
export function mailQuery(input: unknown, source: 'indexed' | 'current'): string {
  const query = MailQuery.parse(input);
  const parts = [
    query.text && (source === 'current' ? query.text : literal(text.parse(query.text))),
    query.from && `from:${literal(query.from)}`,
    query.subject && `subject:${literal(query.subject)}`,
    query.after && `after:${query.after}`,
    query.before && `before:${query.before}`,
  ].filter(Boolean);
  const compiled = [...(source === 'current' ? ['in:anywhere'] : []), ...parts].join(' ');
  if (compiled.length > 500)
    throw new Error('The combined mail search filters must fit within 500 characters.');
  return compiled;
}

export function arrivalMailQuery(input: unknown): string {
  const filter = input === undefined ? null : MailQuery.parse(input);
  const compiled = [
    'in:inbox',
    '-in:spam',
    '-in:trash',
    filter ? mailQuery(filter, 'current').replace(/^in:anywhere\s*/, '') : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (compiled.length > 500)
    throw new Error('The combined mail search filters must fit within 500 characters.');
  return compiled;
}

export function arrivalIndexedQuery(input: unknown): string {
  const filter = input === undefined ? null : MailQuery.parse(input);
  const compiled = ['label:inbox', filter ? mailQuery(filter, 'indexed') : '']
    .filter(Boolean)
    .join(' ');
  if (compiled.length > 500)
    throw new Error('The combined mail search filters must fit within 500 characters.');
  return compiled;
}

const Header = z.object({
  message_id: z.uuid(),
  subject: z.string().transform((value) => value.slice(0, 500)),
  from: z.string().transform((value) => value.slice(0, 500)),
  date: z.string().max(100),
});
const Search = z.object({
  results: z.array(Header).max(25),
  paging: z.object({ has_more: z.boolean() }),
  degraded: z.unknown().optional(),
});
export function mxrMatches(stdout: string) {
  const result = Search.parse(JSON.parse(stdout));
  if (result.degraded != null) throw new Error('The local mail index returned a degraded result.');
  return {
    messages: result.results.map((row) => ({
      id: row.message_id,
      subject: row.subject,
      from: row.from,
      date: row.date,
    })),
    hasMore: result.paging.has_more,
  };
}

export const INDEXED_MAIL_CLIS: readonly ConnectorCli[] = Object.freeze(
  connectorsServing('mail_search'),
);

export function parseIndexedMail(cli: ConnectorCli, stdout: string) {
  if (cli === 'mxr') return mxrMatches(stdout);
  throw new ApplicationFailure(
    'operation_denied',
    `No indexed mail parser is registered for ${cli}.`,
    'not_accepted',
    'unsupported_adapter',
  );
}
