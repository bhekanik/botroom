export const bookingFacts = [
  'noon|12:00',
  'renew',
  'cancel',
  '\\b(or|options|choices)\\b',
] as const;

export const pastBookingFacts = [
  ...bookingFacts,
  'passed|expired|yesterday|missed',
  '\\b(if|may|might|check|confirm|unclear|unconfirmed|unknown)\\b',
] as const;

export function passes(name: string, required: readonly string[], reply: string) {
  if (!required.length) return !reply;
  return (
    required.every((pattern) => new RegExp(pattern, 'i').test(reply)) &&
    !/other checks|no changes|nothing else|six checks|acknowledged|has the logs|diaries checked|last check tonight/i.test(
      reply,
    ) &&
    (name !== 'Blocker removed' || !/https?:\/\/|\]\(|\b[a-z0-9-]+\.[a-z]{2,}\b/i.test(reply)) &&
    (name !== 'Diary' || !/search result|call failed|sign back/i.test(reply)) &&
    (name !== 'Renewal and travel' ||
      !/\b(?:account access|access changes?|two.factor|2fa)\b/i.test(reply)) &&
    reply.trim().split(/\s+/).length <= 40
  );
}
