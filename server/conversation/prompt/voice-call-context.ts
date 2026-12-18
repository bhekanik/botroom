import type { RequestMessage } from './request-message.ts';

const LIVE_VOICE_CALL_SECTION =
  '<live_voice_call>\nThe person is waiting on a live phone call right now for this reply. Gather the key facts quickly using parallel tool calls in as few rounds as possible, aiming to finish within 15 to 30 seconds and never exceeding 60 seconds. Skip exhaustive sweeps or paginating through old messages unless specifically asked; check the primary sources once and summarize what matters now. Write a concise, spoken-ready summary of the top items and key facts in plain sentences rather than a long Markdown report; if deeper detail is useful, offer to follow up in chat.\n</live_voice_call>';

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
