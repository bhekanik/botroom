export const STANDING_WORDS: Readonly<Record<string, string>> = {
  mail_archive: 'Archive the mail',
  mail_mark_read: 'Mark the mail read',
  mail_label: 'Put one of your labels on the mail',
  calendar_hold: 'Add a hold to your calendar, with no guests',
};

const MAIL_TOOLS = ['mail_archive', 'mail_mark_read', 'mail_label', 'calendar_hold'];
const CALENDAR_TOOLS = ['calendar_hold'];

export function standingChoices(sourceTool: string | null | undefined): string[] {
  if (sourceTool === 'ms_todo') return [];
  return sourceTool === 'calendar_read' ? CALENDAR_TOOLS : MAIL_TOOLS;
}

export function standingOf(spec: Record<string, unknown>): string[] {
  const list = spec.standing;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (tool): tool is string => typeof tool === 'string' && Object.hasOwn(STANDING_WORDS, tool),
  );
}

const lower = (tool: string) => {
  const words = STANDING_WORDS[tool] ?? tool;
  return `${words.charAt(0).toLowerCase()}${words.slice(1)}`;
};

export function standingList(tools: readonly string[]): string {
  return tools.map(lower).join(', ');
}

export function standingSentence(tools: readonly string[]): string | null {
  if (!tools.length) return null;
  return `It will also do these on its own: ${standingList(tools)}. Each is recorded and you can undo it. It will ask before anything else.`;
}
