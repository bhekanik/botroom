type EntryMessage = {
  role?: string;
  content?: string | Array<{ type?: string; text?: string }> | null;
  timestamp?: number;
};
export type ExportEntry = { model?: EntryMessage[] | null };
export type ExportMessage = { role: 'user' | 'assistant'; at: number | null; text: string };
export type ExportNote = { title: string; body: string };
export type BotExport = {
  name: string;
  responsibility: string;
  messages: ExportMessage[];
  notes: ExportNote[];
};

export function messagesOfEntries(entries: ExportEntry[] | null | undefined): ExportMessage[] {
  const messages: ExportMessage[] = [];
  for (const entry of entries ?? []) {
    for (const message of entry.model ?? []) {
      if (message.role !== 'user' && message.role !== 'assistant') continue;
      const text =
        typeof message.content === 'string'
          ? message.content
          : (message.content ?? [])
              .filter((part) => part.type === 'text')
              .map((part) => part.text)
              .join('\n');
      if (text.trim())
        messages.push({
          role: message.role,
          at: Number.isFinite(message.timestamp) ? message.timestamp! : null,
          text: text.trim(),
        });
    }
  }
  return messages;
}

const when = (at: number | null) =>
  at === null ? '' : ` (${new Date(at).toISOString().replace('T', ' ').slice(0, 16)} UTC)`;

export function botExportMarkdown({ name, responsibility, messages, notes }: BotExport): string {
  const out = [`# ${name}`, '', '## Responsibility', '', responsibility.trim(), ''];
  out.push('## Conversation', '');
  if (!messages.length) out.push('No messages.', '');
  for (const message of messages)
    out.push(
      `**${message.role === 'user' ? 'You' : name}**${when(message.at)}`,
      '',
      message.text,
      '',
    );
  out.push('## Knowledge', '');
  if (!notes.length) out.push('No notes.', '');
  for (const note of notes) out.push(`### ${note.title}`, '', note.body.trim(), '');
  return out.join('\n');
}

export function exportFilename(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[^\w .-]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return `${slug || 'bot'}.md`;
}
