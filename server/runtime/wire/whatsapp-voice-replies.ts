import { marked } from 'marked';
import { LIMITS, VoiceError, extractNarrationBlocks } from '../../voice/index.ts';

const VOICE_NOTE_REQUEST_PREFIX = 'wa-vn-';

export function whatsAppRequestId(waMessageId: string, voiceNote: boolean): string {
  return `${voiceNote ? VOICE_NOTE_REQUEST_PREFIX : 'wa-'}${waMessageId}`;
}

export function isVoiceNoteRequest(requestId: string | null | undefined): boolean {
  return Boolean(requestId?.startsWith(VOICE_NOTE_REQUEST_PREFIX));
}

export function speechFailure(error: unknown): string {
  if (error instanceof VoiceError && error.failures.length) return error.failures.join(' ');
  return error instanceof Error ? error.message : String(error);
}

function replyLinks(reply: string): string[] {
  const links = new Map<string, string>();
  void marked.walkTokens(marked.lexer(reply), (token) => {
    if (token.type !== 'link' || !/^https?:\/\//i.test(token.href) || links.has(token.href)) return;
    const label = token.text.trim();
    const bare = !label || /^(https?:\/\/|www\.)/i.test(label);
    links.set(token.href, bare ? token.href : `${label}: ${token.href}`);
  });
  return [...links.values()];
}

export function prepareVoiceReply(reply: string): { spoken: string; links: string | null } | null {
  const blocks = extractNarrationBlocks(reply);
  if (!blocks.length || blocks.some((block) => block.special)) return null;
  const spoken = blocks
    .map((block) => block.deterministicText)
    .map((text) => (/[.!?:;,…]$/.test(text) ? text : `${text}.`))
    .join(' ');
  if (spoken.length > LIMITS.maxSpeakChars) return null;
  return { spoken, links: replyLinks(reply).join('\n') || null };
}
