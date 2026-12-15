import { sensitive } from '../trust/index.ts';
import { safeExcerpt } from '../models/index.ts';
import { ABOUT_YOU_CATEGORIES, ABOUT_YOU_LIMITS, oneLine } from './about-you.ts';
import { CONSTRAINT_LIMITS } from './constraints.ts';
import { DreamFailure } from './dream-failures.ts';
import type { DreamProposal, DreamSourceText } from './dream-records.ts';
import type { Dream } from './dream.ts';
import type { KnowledgeNote, NoteSource } from './knowledge.ts';

const reject: (message: string) => never = (message) => {
  throw new Error(message);
};
function object(value: unknown, keys: string[], what = 'Dream proposal') {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    reject(`${what} is not an object.`);
  if (Object.keys(value).some((k) => !keys.includes(k)))
    reject(`${what} has an unsupported field.`);
}
export const typographic = (text: string) =>
  oneLine(text).toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
export const CONSTRAINT_DIRECTIVE =
  /\b(?:stop|don['’]?t|do not|never|always|no longer|from now on)\b/i;
const CONSTRAINT_FILLERS = new Set([
  'please',
  'do',
  "don't",
  'dont',
  'not',
  'never',
  'stop',
  'always',
  'avoid',
  'no',
  'longer',
  'from',
  'now',
  'on',
  'just',
  'only',
  'really',
  'ever',
  'again',
  'anymore',
  'any',
  'more',
  'be',
  'to',
  'for',
  'of',
  'in',
  'at',
  'by',
  'with',
  'about',
  'into',
  'onto',
  'as',
  'a',
  'an',
  'the',
  'and',
  'or',
  'but',
  'so',
  'if',
  'when',
  'while',
  'before',
  'after',
  'like',
  'anyone',
  'anybody',
  'someone',
  'somebody',
  'everyone',
  'everybody',
  'nobody',
]);
const CONSTRAINT_VAGUE_REFERENTS = new Set([
  'it',
  'its',
  'this',
  'that',
  'these',
  'those',
  'mine',
  'yours',
  'his',
  'hers',
  'ours',
  'theirs',
  'them',
  'him',
  'her',
  'one',
  'ones',
  'something',
  'anything',
  'nothing',
  'everything',
  'stuff',
  'things',
  'thing',
  'there',
  'here',
  'such',
]);
export function hasConcreteConstraintObject(value: string): boolean {
  const words = typographic(value).match(/[a-z0-9]+(?:'[a-z0-9]+)?/g) ?? [];
  const content = words.filter(
    (word) => !CONSTRAINT_FILLERS.has(word) && !CONSTRAINT_VAGUE_REFERENTS.has(word),
  );
  if (!content.length) return false;
  const hasVague = words.some((word) => CONSTRAINT_VAGUE_REFERENTS.has(word));
  return !hasVague || content.length > 1;
}
const chars = (label: string, value: string, limit: number) => {
  if (value.length > limit)
    reject(`${label} is ${value.length} characters; the limit is ${limit}.`);
};

export function suppressed(
  dream: Dream,
  botId: string,
  source: Pick<NoteSource, 'chatId' | 'entryId'>,
  body: string,
): boolean {
  const notes = dream.knowledge.records();
  if (
    notes.some(
      (n) =>
        n.botId === botId &&
        n.blockedSources.some((s) => s.chatId === source.chatId && s.entryId === source.entryId),
    )
  )
    return true;
  for (const m of body.matchAll(/knowledge:([a-f0-9-]{36})@(\d+)/g)) {
    const n = notes.find((n) => n.id === m[1]);
    if (!n || n.botId !== botId || n.status !== 'active' || n.revision !== Number(m[2]))
      return true;
  }
  return false;
}
export function validate(
  dream: Dream,
  raw: unknown,
  sources: DreamSourceText[],
  botId: string,
  chatId?: string,
): DreamProposal {
  const inScope = (note: KnowledgeNote) =>
    typeof dream.knowledge.permits !== 'function' ||
    chatId === undefined ||
    dream.knowledge.permits(note, { chatId });
  if (typeof raw !== 'string') reject('Dream response is not text.');
  chars('Dream proposal', raw, 16000);
  let p: DreamProposal;
  try {
    p = JSON.parse(raw) as DreamProposal;
  } catch {
    throw new DreamFailure('parse', 'invalid_json');
  }
  object(p, ['notes', 'reason', 'constraints', 'facts', 'retire', 'promote']);
  if (!Array.isArray(p.notes)) reject('Dream proposal has no notes list.');
  if (p.notes.length > 4) reject(`Dream proposal has ${p.notes.length} notes; the limit is 4.`);
  if (typeof p.reason !== 'string') reject('Dream proposal has no reason.');
  if (p.reason.length > 240) p.reason = `${p.reason.slice(0, 239)}…`;
  if (sensitive(raw)) reject('Dream proposal contains what looks like a secret value.');
  if (safeExcerpt(raw) === null)
    reject(
      'Dream proposal contains a credential pattern, such as a password field or a bearer token.',
    );
  const seen = new Set<string>();
  const usedSources = new Set<number>();
  const canonical = dream.knowledge.records().filter((n) => n.botId === botId && inScope(n));
  const cited = (which: string, list: number[]) => {
    if (!Array.isArray(list) || !list.length) reject(`${which} cites no sources.`);
    if (list.length > 16) reject(`${which} cites ${list.length} sources; the limit is 16.`);
    if (list.some((i) => !Number.isSafeInteger(i) || !sources[i]))
      reject(`${which} cites a source index that was not supplied.`);
  };
  for (const [index, n] of p.notes.entries()) {
    const which = `Dream note ${index + 1}`;
    object(n, ['id', 'expectedRevision', 'title', 'body', 'sources'], which);
    if (typeof n.title !== 'string' || !n.title.trim()) reject(`${which} has no title.`);
    chars(`${which} title`, n.title, 120);
    if (typeof n.body !== 'string' || !n.body.trim()) reject(`${which} has no body.`);
    chars(`${which} body`, n.body, 2000);
    cited(which, n.sources);
    if (n.id !== undefined) {
      const current = dream.knowledge.owner(botId, n.id);
      if (
        current.scope !== 'private' ||
        current.status !== 'active' ||
        current.revision !== n.expectedRevision ||
        !inScope(current)
      )
        throw new Error('Dream note revision/scope changed.');
    } else if (n.expectedRevision !== undefined) throw new Error('Unexpected initial revision.');
    const key = n.id || n.title.toLowerCase();
    if (seen.has(key)) throw new Error('Duplicate dream effect.');
    seen.add(key);
    for (const i of n.sources) {
      if (usedSources.has(i))
        throw new Error('Overlapping dream effects need one consolidated note.');
      usedSources.add(i);
    }
    if (
      canonical.some(
        (old) =>
          old.id !== n.id &&
          old.status === 'active' &&
          (old.title.toLowerCase() === n.title.toLowerCase() ||
            n.sources.some((i) =>
              old.sources.some(
                (s) =>
                  s.chatId === (sources[i] as DreamSourceText).chatId &&
                  s.entryId === (sources[i] as DreamSourceText).entryId,
              ),
            )),
      )
    )
      throw new Error('Search and extend the current note instead of duplicating it.');
  }
  if (p.retire !== undefined) {
    if (!Array.isArray(p.retire)) reject('Dream retirements are not a list.');
    if (p.retire.length > 2)
      reject(`Dream proposal has ${p.retire.length} retirements; the limit is 2.`);
    const retiring = new Set<string>();
    for (const [index, r] of p.retire.entries()) {
      const which = `Dream retirement ${index + 1}`;
      object(r, ['id', 'expectedRevision', 'replacedBy', 'sources'], which);
      if (typeof r.id !== 'string') reject(`${which} has no note ID.`);
      const current = dream.knowledge.owner(botId, r.id);
      if (
        current.scope !== 'private' ||
        current.status !== 'active' ||
        current.revision !== r.expectedRevision ||
        !inScope(current)
      )
        throw new Error('Dream note revision/scope changed.');
      if (retiring.has(r.id) || seen.has(r.id)) throw new Error('Duplicate dream effect.');
      retiring.add(r.id);
      cited(which, r.sources);
      if (
        !r.sources.some((i) => {
          const source = sources[i] as DreamSourceText;
          return Boolean(source.said) || source.record === 'outcome' || source.record === 'file';
        })
      )
        reject(`${which} needs the person’s own words or a finished work outcome as its source.`);
      if (r.replacedBy !== undefined) {
        const target = Number.isSafeInteger(r.replacedBy) ? p.notes[r.replacedBy] : undefined;
        if (!target || target.id !== undefined)
          reject(`${which} replacedBy must name a new note in this proposal.`);
      }
    }
  }
  const seenConstraints = new Set<string>();
  if (p.constraints !== undefined) {
    if (!Array.isArray(p.constraints)) reject('Dream constraints are not a list.');
    if (p.constraints.length > 2)
      reject(`Dream proposal has ${p.constraints.length} constraints; the limit is 2.`);
    for (const [index, c] of p.constraints.entries()) {
      const which = `Dream constraint ${index + 1}`;
      object(c, ['text', 'kind', 'quote', 'sources'], which);
      if (typeof c.text !== 'string' || !c.text.trim()) reject(`${which} has no text.`);
      chars(`${which} text`, c.text, CONSTRAINT_LIMITS.text);
      if (!hasConcreteConstraintObject(c.text))
        reject(`${which} must name a concrete object or action the bot can follow.`);
      if (c.kind !== undefined && !['do_not', 'always'].includes(c.kind))
        reject(`${which} kind is not "do_not" or "always".`);
      cited(which, c.sources);
      if (c.quote !== undefined) {
        if (typeof c.quote !== 'string' || !oneLine(c.quote)) reject(`${which} has no quote.`);
        chars(`${which} quote`, oneLine(c.quote), CONSTRAINT_LIMITS.quote);
        const wanted = typographic(c.quote);
        if (
          !c.sources.some((i) => typographic(sources[i]!.said || sources[i]!.body).includes(wanted))
        )
          reject(`${which} quote is not the person’s own words in a cited source.`);
      }
      const key = c.text.trim().toLowerCase();
      if (seenConstraints.has(key)) throw new Error('Duplicate dream constraint.');
      seenConstraints.add(key);
      if (
        !c.sources.some((i) =>
          CONSTRAINT_DIRECTIVE.test(sources[i]!.said || (sources[i] as DreamSourceText).body),
        )
      )
        throw new Error('Dream constraint needs an explicit stop or always instruction.');
    }
  }
  if (p.facts !== undefined) {
    if (!Array.isArray(p.facts)) reject('Dream facts are not a list.');
    if (p.facts.length > 2) reject(`Dream proposal has ${p.facts.length} facts; the limit is 2.`);
    const seenFacts = new Set<string>();
    for (const [index, f] of p.facts.entries()) {
      const which = `Dream fact ${index + 1}`;
      object(f, ['text', 'category', 'quote', 'said', 'sources'], which);
      if (f.said !== undefined && typeof f.said !== 'boolean')
        reject(`${which} said is not true or false.`);
      if (typeof f.text !== 'string' || !oneLine(f.text)) reject(`${which} has no text.`);
      chars(`${which} text`, oneLine(f.text), ABOUT_YOU_LIMITS.text);
      if (!ABOUT_YOU_CATEGORIES.includes(f.category)) reject(`${which} category is not known.`);
      if (typeof f.quote !== 'string' || !oneLine(f.quote)) reject(`${which} has no quote.`);
      chars(`${which} quote`, oneLine(f.quote), ABOUT_YOU_LIMITS.quote);
      cited(which, f.sources);
      const key = oneLine(f.text).toLowerCase();
      if (seenFacts.has(key)) throw new Error('Duplicate dream fact.');
      seenFacts.add(key);
      const wanted = typographic(f.quote);
      if (!f.sources.some((i) => typographic(sources[i]!.said ?? '').includes(wanted)))
        reject(`${which} quote is not the person’s own words in a cited source.`);
    }
  }
  return p;
}
