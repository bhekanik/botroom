import { createHash } from 'node:crypto';
import { oneLine } from './about-you.ts';
import { CONSTRAINT_LIMITS } from './constraints.ts';
import { CONSTRAINT_DIRECTIVE } from './dream-proposal.ts';
import type { DreamEffect, DreamIntent, DreamProposal, DreamSourceText } from './dream-records.ts';
import type { Dream } from './dream.ts';

export function planEffects(
  dream: Dream,
  id: string,
  botId: string,
  proposal: DreamProposal,
  sources: DreamSourceText[],
  facts: boolean,
): DreamEffect[] {
  const effects: DreamEffect[] = proposal.notes.map((n, index) => {
    const prior = n.id ? dream.knowledge.owner(botId, n.id) : null;
    const metadata = prior
      ? Object.fromEntries(
          (
            [
              'type',
              'tags',
              'links',
              'claim',
              'eventTime',
              'validFrom',
              'validUntil',
              'confidence',
              'sensitivity',
            ] as const
          ).map((k) => [k, prior[k]]),
        )
      : { type: 'synthesis', claim: 'inference' };
    return {
      kind: 'note',
      id: `${id}:${index}`,
      input: {
        ...(n.id ? { id: n.id, expectedRevision: n.expectedRevision } : {}),
        note: { ...metadata, title: n.title, body: n.body },
      },
      derived: n.sources.flatMap((i) =>
        [...(sources[i] as DreamSourceText).body.matchAll(/knowledge:([a-f0-9-]{36})@(\d+)/g)].map(
          (m) => ({ id: m[1]!, revision: Number(m[2]) }),
        ),
      ),
      sources: n.sources.map((i) => {
        const { body, said, record, ...source } = sources[i] as DreamSourceText;
        return source;
      }),
    };
  });
  for (const [index, r] of (proposal.retire || []).entries())
    effects.push({
      kind: 'note',
      id: `${id}:retire:${index}`,
      input: {
        id: r.id,
        expectedRevision: r.expectedRevision,
        note: { title: dream.knowledge.owner(botId, r.id).title, body: '' },
      },
      sources: r.sources.map((i) => {
        const { body, said, record, ...source } = sources[i] as DreamSourceText;
        return source;
      }),
      retire: {
        replacement:
          r.replacedBy === undefined
            ? null
            : dream.knowledge.legacyId(botId, `dream:${id}:${r.replacedBy}`),
      },
    });
  for (const [index, c] of (proposal.constraints || []).entries()) {
    const primary =
      c.sources
        .map((i) => sources[i] as DreamSourceText)
        .find((source) => CONSTRAINT_DIRECTIVE.test(source.said || source.body)) ??
      (sources[c.sources[0]!] as DreamSourceText | undefined);
    const derived = primary
      ? oneLine(primary.said || primary.body).slice(0, CONSTRAINT_LIMITS.quote)
      : '';
    const quote = c.quote ? oneLine(c.quote) : derived;
    effects.push({
      id: `${id}:constraint:${index}`,
      kind: 'constraint',
      input: {
        text: c.text.trim(),
        kind: c.kind ?? 'do_not',
        ...(quote ? { quote } : {}),
      },
      sources: c.sources.map((i) => {
        const { body, said, record, ...source } = sources[i] as DreamSourceText;
        return source;
      }),
    });
  }
  for (const [index, f] of (facts ? proposal.facts || [] : []).entries())
    effects.push({
      id: `${id}:profile:${index}`,
      kind: 'profile',
      input: {
        text: oneLine(f.text),
        category: f.category,
        quote: oneLine(f.quote),
        ...(f.said ? { said: true } : {}),
      },
      sources: f.sources.map((i) => {
        const { body, said, record, ...source } = sources[i] as DreamSourceText;
        return source;
      }),
    });
  return effects;
}

export function intentOf(all: DreamSourceText[]): DreamIntent {
  const sources = all.filter((s) => !s.record);
  return {
    acknowledgements: sources
      .filter((s) =>
        /^(?:thanks[,!]?\s*)?(?:done|finished|that worked|all done|this task is complete)[.!]?$/i.test(
          s.body.trim(),
        ),
      )
      .map((s) => ({
        chatId: s.chatId,
        entryId: s.entryId,
        inputHash: createHash('sha256').update(s.body).digest('hex'),
      })),
    questions: [
      ...new Set(
        sources
          .filter(
            (s, i) =>
              s.body.includes('?') &&
              !sources.slice(i + 1).some((later) => later.chatId === s.chatId),
          )
          .map((s) => s.chatId),
      ),
    ],
  };
}
