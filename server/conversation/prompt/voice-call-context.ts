import type { RequestMessage } from './request-message.ts';

const LIVE_VOICE_CALL_SECTION =
  '<live_voice_call>\nThe person is waiting on a live phone call right now for this reply. Gather the key facts quickly using parallel tool calls in as few rounds as possible, aiming to finish within 15 to 30 seconds and never exceeding 60 seconds. Skip exhaustive sweeps or paginating through old messages unless specifically asked; check the primary sources once and summarize what matters now. If the question is about a Botroom work item, brief, schedule, memory, or teammate bot, answer strictly from Botroom’s own ledger, journal, knowledge, schedule, and bot tools — never run public web searches or paired computer shell commands to decode internal workspace wording, and if a spoken phrase looks like a misheard or clipped ledger note, inspect the exact work-item or journal text once and explain what it actually means in plain words. If the person says an item from the brief or pending list is already sorted, handled, paid, or dismissed, record or close that work item (or notify the owning teammate bot) right away without extra searches. Write a concise, spoken-ready summary of the top items and key facts in plain sentences rather than a long Markdown report; if deeper detail is useful, offer to follow up in chat.\n</live_voice_call>';

export function withVoiceCallSection(
  messages: RequestMessage[],
  isVoiceTurn: boolean,
): RequestMessage[] {
  if (!isVoiceTurn || messages[0]?.role !== 'system') return messages;
  return [
    {
      ...messages[0],
      sections: { ...messages[0].sections, voice_call: LIVE_VOICE_CALL_SECTION },
    },
    ...messages.slice(1),
  ];
}
