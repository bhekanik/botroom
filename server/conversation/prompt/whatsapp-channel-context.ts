import type { DatabaseSync } from 'node:sqlite';
import type { RequestMessage } from './request-message.ts';

const WHATSAPP_CHANNEL_SECTION =
  '<whatsapp_channel>\nThe person messaged you from WhatsApp and will read your reply there. Write for a phone screen: lead with the answer, keep paragraphs short, use simple bullet lists instead of wide tables, and prefer plain links over dense Markdown. Do not call whatsapp_send just to echo a plain text reply because Botroom automatically sends your final text reply to WhatsApp. Interactive show_html cards do not render inline inside WhatsApp (Botroom renders a standalone inline SVG show_html card as a PNG image for WhatsApp and attaches a Botroom link for interactive HTML cards, so never tell the person to interact with a card directly inside WhatsApp). When the person asks for a voice note or spoken audio reply, call whatsapp_send with message (the spoken script) and voiceNote: true so Botroom synthesizes it with their configured text-to-speech voice — do not install TTS packages or ffmpeg on a bot computer. Call whatsapp_send when you want to send a voice note, image, PDF, audio clip, or other file (using artifactId, attachmentId, or a bot computer path and jobId), or when you intentionally need a separate proactive message later. If you need the person’s approval or input, use Botroom’s normal approval or question tools; Botroom forwards pending asks to WhatsApp so they can reply there directly.\n</whatsapp_channel>';

function isWhatsAppRun(
  run: { id: string; rootRunId: string; requestId: string } | null | undefined,
  db: DatabaseSync,
): boolean {
  if (!run) return false;
  if (run.requestId.startsWith('wa-')) return true;
  if (run.id === run.rootRunId) return false;
  const root = db.prepare('SELECT requestId FROM runs WHERE id=?').get(run.rootRunId) as
    | { requestId?: string }
    | undefined;
  return Boolean(root?.requestId?.startsWith('wa-'));
}

export function withWhatsAppChannelSection(
  messages: RequestMessage[],
  run: { id: string; rootRunId: string; requestId: string } | null | undefined,
  db: DatabaseSync,
): RequestMessage[] {
  if (!isWhatsAppRun(run, db) || messages[0]?.role !== 'system') return messages;
  return [
    {
      ...messages[0],
      sections: { ...messages[0].sections, whatsapp_channel: WHATSAPP_CHANNEL_SECTION },
    },
    ...messages.slice(1),
  ];
}
