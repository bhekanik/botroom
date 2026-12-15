import { z } from 'zod';

const field = z.object({ target: z.string().optional(), text: z.string().optional() });
const input = field.extend({
  type: z.enum(['type', 'browse']),
  op: z.string().optional(),
  fields: z.array(field).optional(),
});

type ContactAction = { type?: string };

export function entersContactDetails<Action extends ContactAction>(action: Action) {
  const result = input.safeParse(action);
  if (!result.success) return false;
  const step = result.data;
  if (step.type === 'browse' && step.op !== 'fill') return false;
  return (step.fields ?? [step]).some(({ target, text }) => {
    if (!text || text.toLowerCase() === 'click') return false;
    return (
      text.includes('@') ||
      /^\+?\d{9,15}$/.test(text.replace(/[ ()-]/g, '')) ||
      /e-?mail|phone|mobile|postcode|postal.code|address|first.?name|last.?name|surname|full.?name/i.test(
        target ?? '',
      )
    );
  });
}
export function asksForQuoteContact(question: string) {
  return (
    /\b(?:e-?mail|phone|mobile|contact details)\b/i.test(question) &&
    /\b(?:quotes?|forms?|enter|fill|submit|provide|use)\b/i.test(question)
  );
}

export function comparingQuotes(request: string | null) {
  return (
    !!request &&
    /\b(?:quotes?|quotations?)\b/i.test(request) &&
    /\b(?:compar\w*|several|multiple|different providers|best (?:deal|buy|price)|shop around|at least (?:two|[2-9]))\b/i.test(
      request,
    )
  );
}

const contactQuestion = z.object({
  kind: z.literal('missing_fact'),
  questions: z.array(z.object({ question: z.string() })).length(1),
});

export function needsQuoteCheck(name: string, args: { action?: ContactAction }) {
  if (name === 'cloud_action') return !!args.action && entersContactDetails(args.action);
  if (name !== 'ask_user') return false;
  const question = contactQuestion.safeParse(args);
  return question.success && asksForQuoteContact(question.data.questions[0]!.question);
}
