const OPERATORS = new Set(['and', 'or', 'not', 'near']);
const words = (text: string) => text.match(/[\p{L}\p{N}_]+/gu) ?? [];

export function searchTerms(query: string): string[] {
  const text = query.toLowerCase();
  const found = new Set<string>();
  const rest = text.replace(/"([^"]*)"/g, (_, phrase: string) => {
    const kept = words(phrase).filter((word) => word.length >= 2);
    if (kept.length) found.add(kept.join(' '));
    return ' ';
  });
  for (const word of words(rest)) if (word.length >= 2 && !OPERATORS.has(word)) found.add(word);
  return [...found];
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const patternOf = (terms: readonly string[]) =>
  terms.length
    ? new RegExp(
        terms
          .map(escapeRegExp)
          .sort((a, b) => b.length - a.length)
          .join('|'),
        'giu',
      )
    : null;

export function plainText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s?)/gm, '')
    .replace(/(\*\*|__|\*|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const sentencesOf = (text: string) =>
  text
    .match(/[^.!?…]+(?:[.!?…]+(?:\s+|$)|$)/g)
    ?.map((sentence) => sentence.trim())
    .filter(Boolean) ?? [text];

export function matchedSentence(snippet: string, terms: readonly string[]): string {
  const pattern = patternOf(terms);
  const sentences = sentencesOf(plainText(snippet));
  if (!sentences.length) return '';
  const score = (sentence: string) =>
    pattern ? new Set([...sentence.matchAll(pattern)].map((hit) => hit[0].toLowerCase())).size : 0;
  let best = 0;
  sentences.forEach((sentence, index) => {
    if (score(sentence) > score(sentences[best]!)) best = index;
  });
  const picked = sentences[best]!.replace(/^[-*+]\s+/, '');
  return picked.length < 90 && sentences[best + 1] ? `${picked} ${sentences[best + 1]}` : picked;
}

export type Part = { text: string; match: boolean };
export function partsOf(sentence: string, terms: readonly string[]): Part[] {
  const pattern = patternOf(terms);
  if (!pattern) return [{ text: sentence, match: false }];
  const parts: Part[] = [];
  let at = 0;
  for (const hit of sentence.matchAll(pattern)) {
    const start = hit.index ?? 0;
    if (start > at) parts.push({ text: sentence.slice(at, start), match: false });
    parts.push({ text: hit[0], match: true });
    at = start + hit[0].length;
  }
  if (at < sentence.length) parts.push({ text: sentence.slice(at), match: false });
  return parts;
}
