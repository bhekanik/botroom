export const TASK_COPY = {
  eyebrow: (bot: string) => `${bot} has a plan`,
  title: (count: number) => `This task needs ${count} ${count === 1 ? 'thing' : 'things'} from you`,
  says: (bot: string, intent: string) => `${bot} says: ${intent}`,
  late: (bot: string) =>
    `${bot} has already read outside content. Check each line: some of them did not come from you.`,
  footer: 'Each one ends with this task. Anything not listed still asks.',
  deny: 'Don’t go ahead',
  allow: 'Go ahead',
  undo: 'Undo',
  letThem: (bot: string, clause: string) => `You let ${bot} ${clause} for this task`,
  tookBack: (bot: string, clause: string) =>
    `You took back what ${bot} could do for this task: ${clause}`,
  declined: 'You declined the plan',
  exactAddress: 'Reads exactly this address, query included',
} as const;
