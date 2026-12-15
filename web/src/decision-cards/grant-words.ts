const DAY = 86_400_000;

export function lastsWords(
  input: { expiresAt: number | null; since: number; task?: boolean },
  locale?: string,
): string {
  if (input.task) return 'for this task';
  if (input.expiresAt === null) return 'until you revoke it';
  const days = Math.round((input.expiresAt - input.since) / DAY);
  if (days >= 1 && days <= 400 && Math.abs(input.expiresAt - input.since - days * DAY) < DAY)
    return days === 1 ? 'for 1 day' : `for ${days} days`;
  return `until ${new Date(input.expiresAt).toLocaleDateString(locale, { day: 'numeric', month: 'short' })}`;
}

export function grantSentence(
  input: { bot: string; crossing: string; expiresAt: number | null; since: number; task?: boolean },
  locale?: string,
): string {
  const what = input.crossing.charAt(0).toLowerCase() + input.crossing.slice(1);
  return `You gave ${input.bot} access to ${what} ${lastsWords(input, locale)}`;
}
