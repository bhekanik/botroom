export const GOAL_COPY = {
  eyebrow: (bot: string) => `${bot} has a plan for the next few days`,
  title: 'Keep working on this while you’re away?',
  says: (bot: string, intent: string) => `${bot} says: ${intent}`,
  doneWhen: (text: string) =>
    `Done when ${text.replace(/^./, (c) => c.toLowerCase()).replace(/\.?$/, '.')}`,
  needs: 'It needs these from you',
  until: 'Until',
  spend: 'Spend up to',
  change: 'Change',
  never: (bot: string) =>
    `Works on ${bot}’s own computer. It never pays, deletes your things, changes settings or emails anyone not listed. Anything else waits for you.`,
  footer: 'It all ends when the work is done, on the date above, or when you press Stop.',
  deny: 'Don’t go ahead',
  allow: 'Go ahead',
  declined: (bot: string) =>
    `You declined the plan. ${bot} will only work on this while you’re here.`,
  working: (bot: string, title: string, until: string, spend: string) =>
    `You let ${bot} work on ${title} until ${until}, spending up to ${spend}`,
  stopped: (bot: string, title: string) =>
    `You stopped ${bot}’s work on ${title}. Nothing it was allowed for this goal still stands.`,
  finished: (bot: string, title: string) => `${bot} finished ${title}.`,
  expired: (bot: string, title: string) =>
    `${bot}’s time on ${title} ran out. It carries on when you ask.`,
  limit: (bot: string, spend: string, title: string) =>
    `${bot} reached the ${spend} limit for ${title} and stopped.`,
  stop: 'Stop',
  more: 'Allow $5 more',
  failed: 'That didn’t go through. Try again.',
} as const;

export const goalDay = (at: number, zone?: string | null) =>
  new Date(at).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(zone ? { timeZone: zone } : {}),
  });

export function endedGoalWords(reason: string | null, name: string, title: string): string {
  if (reason === 'stopped') return GOAL_COPY.stopped(name, title);
  if (reason === 'expired') return GOAL_COPY.expired(name, title);
  return GOAL_COPY.finished(name, title);
}
