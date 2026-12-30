import { decideDreamEffect } from './dream-effects.ts';
import { neverStored, promote, saveForPerson } from './dream-promotion.ts';
import type { DreamEffectStatus } from './dream-effects.ts';
import type { DreamEffect, DreamJob, DreamReport } from './dream-records.ts';
import type { Dream } from './dream.ts';
import type { NoteSource } from './knowledge.ts';

function alreadyApplied(dream: Dream, job: DreamJob, effect: DreamEffect): boolean {
  const row = dream.db
    .prepare('SELECT status FROM dream_effects WHERE id=? AND jobId=?')
    .get(effect.id, job.id) as { status: DreamEffectStatus } | undefined;
  return decideDreamEffect({ kind: effect.kind, rowStatus: row?.status ?? null }) === 'skip';
}

export function applyForPerson(
  dream: Dream,
  job: DreamJob,
  effect: DreamEffect,
  report: DreamReport,
): void {
  dream.check(job);
  if (effect.kind === 'constraint') {
    if (!dream.constraints) throw new Error('Constraints are unavailable.');
    if (alreadyApplied(dream, job, effect)) return;
    const added = dream.constraints.addFromDream(
      job.botId,
      dream.accountOf(job.botId),
      effect.input,
      effect.id,
    );
    dream.moveEffect(job.id, effect.id, 'record', { constraintId: added.constraint.id });
    report.constraints = [
      ...(report.constraints || []),
      {
        id: added.constraint.id,
        text: added.constraint.text,
        kind: added.constraint.kind,
        effectId: effect.id,
        status: added.added ? 'proposed' : 'reconciled',
      },
    ];
    return;
  }
  if (effect.kind === 'profile') {
    if (!dream.profile) throw new Error('About you proposals are unavailable.');
    if (alreadyApplied(dream, job, effect)) return;
    const [source] = effect.sources;
    if (!source) throw new Error('A proposed fact needs its source.');
    if (effect.input.said) {
      const account = dream.accountOf(job.botId);
      const saved = !dream.profile.aboutYou.applies(job.chatId, account).used
        ? { status: 'off' }
        : neverStored(`${effect.input.text}\n${effect.input.quote}`)
          ? { status: 'refused' }
          : saveForPerson(() =>
              dream.profile!.aboutYou.remember(account, {
                text: effect.input.text,
                category: effect.input.category,
                origin: 'stated',
                botId: job.botId,
                chatId: source.chatId,
                entryId: source.entryId,
                quote: effect.input.quote,
              }),
            );
      dream.moveEffect(job.id, effect.id, 'record', saved.id ? { aboutYouId: saved.id } : null);
      report.facts = [...(report.facts || []), { effectId: effect.id, ...saved }];
      return;
    }
    const added = dream.profile.proposals.addFromDream(job.botId, dream.accountOf(job.botId), {
      ...effect.input,
      source,
    });
    dream.moveEffect(job.id, effect.id, 'record', added.added ? { proposalId: added.id } : null);
    report.facts = [
      ...(report.facts || []),
      {
        effectId: effect.id,
        status: added.added ? 'proposed' : added.reason,
        ...(added.added ? { id: added.id } : {}),
      },
    ];
    return;
  }
  if (effect.kind === 'promotion') {
    if (!dream.profile) throw new Error('About you is unavailable.');
    if (alreadyApplied(dream, job, effect)) return;
    const saved = promote(dream, job, effect);
    dream.moveEffect(
      job.id,
      effect.id,
      'record',
      !saved.id
        ? null
        : saved.status === 'proposed'
          ? { proposalId: saved.id }
          : { aboutYouId: saved.id },
    );
    report.promotions = [
      ...(report.promotions || []),
      { effectId: effect.id, noteId: effect.note.id, ...saved },
    ];
    return;
  }
  throw new Error('A note effect publishes only through the staged copy.');
}

export function proposalSource(dream: Dream, source: string): NoteSource | null {
  if (!source.startsWith('dream:')) return null;
  const effectId = source.slice('dream:'.length);
  const at = effectId.lastIndexOf(':constraint:');
  if (at < 1) return null;
  const row = dream.db
    .prepare('SELECT proposal FROM dream_jobs WHERE id=?')
    .get(effectId.slice(0, at)) as { proposal: string | null } | undefined;
  let effects: unknown;
  try {
    effects = row?.proposal ? JSON.parse(row.proposal) : null;
  } catch {
    return null;
  }
  if (!Array.isArray(effects)) return null;
  const effect = (effects as DreamEffect[]).find((one) => one?.id === effectId);
  const [first] = effect?.kind === 'constraint' ? effect.sources : [];
  return first && typeof first.chatId === 'string' ? first : null;
}
