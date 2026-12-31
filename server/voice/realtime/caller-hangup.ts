const HANGUP_NEGATION =
  /\b(don'?t|do not|never|before you|wait|hold on|not yet)\b.{0,24}\b(hang up|end the call|disconnect|cut the call|go)\b/i;

const EXPLICIT_HANGUP =
  /^(?:(?:no(?:pe)?|ok(?:ay)?|alright|great|thanks|thank you|cool|perfect|sounds good|cheers|please|all good|that'?s (?:all|everything|it)(?: for (?:now|today))?|nothing else|i'?m good)[,.!\s]*)*(?:you can (?:hang up|end (?:the )?call|go)|hang up(?: now| please)?|end (?:the )?call(?: now| please)?|bye(?:[- ]bye| for now| now)?|goodbye|good bye|talk (?:to you )?later|catch you later|see you(?: later)?|speak (?:to you )?(?:soon|later))[.!?\s]*$/i;

export function isExplicitCallerHangup(text: string): boolean {
  const clean = text.trim();
  if (!clean || clean.length > 140) return false;
  if (HANGUP_NEGATION.test(clean)) return false;
  return EXPLICIT_HANGUP.test(clean);
}
