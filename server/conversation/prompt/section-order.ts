const STABLE_FIRST = [
  'botroom',
  'autonomy',
  'deferred_tools',
  'responsibility',
  'about_you',
  'constraints',
];
const CHANGING_LAST = [
  'recent_work',
  'browser_tabs_request',
  'late_task_results',
  'earlier_attempt',
  'about_you_proposals',
  'request_brief',
  'voice_call',
  'whatsapp_channel',
  'watches',
  'heartbeat',
  'open_work',
  'conversation_goals',
  'user_requests',
  'recalled_memory',
];

export function inPromptOrder<Value>(sections: Record<string, Value>): Record<string, Value> {
  const placed = new Set([...STABLE_FIRST, ...CHANGING_LAST]);
  const order = [
    ...STABLE_FIRST.filter((key) => key in sections),
    ...Object.keys(sections).filter((key) => !placed.has(key)),
    ...CHANGING_LAST.filter((key) => key in sections),
  ];
  return Object.fromEntries(order.map((key) => [key, sections[key]!]));
}
