import { required } from '../access/index.ts';

export type QuestionMetadata = {
  kind?: 'decision' | 'consent' | 'credential' | 'missing_fact';
  tried?: string[];
};

export function questionMetadata(input: { kind?: unknown; tried?: unknown }): QuestionMetadata {
  const result: QuestionMetadata = {};
  if (input.kind !== undefined) {
    const kind = (['decision', 'consent', 'credential', 'missing_fact'] as const).find(
      (value) => value === input.kind,
    );
    if (!kind) throw new Error('Choose decision, consent, credential or missing_fact.');
    result.kind = kind;
  }
  if (input.tried !== undefined) {
    if (!Array.isArray(input.tried) || input.tried.length > 10)
      throw new Error('Describe at most ten steps tried.');
    result.tried = input.tried.map((step) => required(step, 'Step tried', 500));
  }
  if ((result.kind === 'missing_fact' || result.kind === 'decision') && !result.tried?.length)
    throw new Error(
      'List what you tried in tried before you ask for a missing fact or a decision. If only the person can know it, say that as the step.',
    );
  return result;
}
