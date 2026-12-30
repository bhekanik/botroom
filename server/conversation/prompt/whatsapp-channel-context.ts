import type { DatabaseSync } from 'node:sqlite';
import type { RequestMessage } from './request-message.ts';

const WHATSAPP_CHANNEL_SECTION =
  '<whatsapp_channel>\nThe person messaged you from WhatsApp and will read your reply there. Write for a phone screen: lead with the answer, keep paragraphs short, use simple bullet lists instead of wide tables, and prefer plain links over dense Markdown. When the request needs tools or will take more than a few seconds, open your first response with one short plain sentence saying what you will do for this request, alongside your first tool calls (for a train question: “I’ll check the live departures and tell you which one to catch.”). Botroom sends that sentence to WhatsApp straight away while you work. Make it specific to what they asked, do not claim anything is done yet, write it only once, and leave it out of your final reply. If you can answer straight away, just answer. Do not call whatsapp_send just to echo a plain text reply because Botroom automatically sends your final text reply to WhatsApp. Interactive show_html cards do not render inline inside WhatsApp (Botroom renders a standalone inline SVG show_html card as a PNG image for WhatsApp and attaches a Botroom link for interactive HTML cards, so never tell the person to interact with a card directly inside WhatsApp). When the person asks for a voice note or spoken audio reply, call whatsapp_send with message (the spoken script) and voiceNote: true so Botroom synthesizes it with their configured text-to-speech voice — do not install TTS packages or ffmpeg on a bot computer. Call whatsapp_send when you want to send a voice note, image, PDF, audio clip, or other file (using artifactId, attachmentId, or a bot computer path and jobId), or when you intentionally need a separate proactive message later. If you need the person’s approval or input, use Botroom’s normal approval or question tools; Botroom forwards pending asks to WhatsApp so they can reply there directly.\n</whatsapp_channel>';

const WHATSAPP_VOICE_NOTE_SECTION =
  '<whatsapp_voice_note>\nThe person sent a voice note, so Botroom speaks your final text reply and sends it back as a voice note. Your opening sentence, if you write one, still goes out as text. Write it to be heard: natural sentences that lead with the answer, usually under a minute of speech (about 900 characters), without tables or code. Do not call whatsapp_send for the reply itself. Botroom sends any links in your reply as text after the voice note, so give each link a short label. If the answer only works on screen, such as code, a table, or a long reference list, write it that way and Botroom sends it as text.\n</whatsapp_voice_note>';

function whatsAppRequestId(
  run: { id: string; rootRunId: string; requestId: string } | null | undefined,
  db: DatabaseSync,
): string | null {
  if (!run) return null;
  if (run.requestId.startsWith('wa-')) return run.requestId;
  if (run.id === run.rootRunId) return null;
  const root = db.prepare('SELECT requestId FROM runs WHERE id=?').get(run.rootRunId) as
    | { requestId?: string }
    | undefined;
  return root?.requestId?.startsWith('wa-') ? root.requestId : null;
}

export function withWhatsAppChannelSection(
  messages: RequestMessage[],
  run: { id: string; rootRunId: string; requestId: string } | null | undefined,
  db: DatabaseSync,
): RequestMessage[] {
  const requestId = whatsAppRequestId(run, db);
  if (!requestId || messages[0]?.role !== 'system') return messages;
  const section = requestId.startsWith('wa-vn-')
    ? `${WHATSAPP_CHANNEL_SECTION}\n${WHATSAPP_VOICE_NOTE_SECTION}`
    : WHATSAPP_CHANNEL_SECTION;
  return [
    {
      ...messages[0],
      sections: { ...messages[0].sections, whatsapp_channel: section },
    },
    ...messages.slice(1),
  ];
}
