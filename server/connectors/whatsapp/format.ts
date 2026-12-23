export const WHATSAPP_CHUNK_LIMIT = 4000;

function formatTableLines(tableLines: string[]): string[] {
  const parseCells = (line: string) =>
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());
  const headers = parseCells(tableLines[0]!);
  const rows = tableLines.slice(2).map(parseCells);
  const out: string[] = [];
  for (const row of rows) {
    if (row.every((cell) => !cell)) continue;
    const parts = row
      .map((cell, index) => {
        if (!cell) return '';
        const header = headers[index];
        return header ? `*${header}:* ${cell}` : cell;
      })
      .filter(Boolean);
    if (parts.length) out.push(`- ${parts.join(' · ')}`);
  }
  return out;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  const cells = trimmed
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function transformInline(line: string): string {
  const codeSpans: string[] = [];
  let text = line.replace(/`([^`\n]+)`/g, (match) => {
    const token = `\u0000CODE${codeSpans.length}\u0000`;
    codeSpans.push(match);
    return token;
  });

  text = text.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (_m, alt: string, url: string) =>
    alt.trim() ? `${alt.trim()} (${url})` : url,
  );
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, label: string, url: string) => {
    const clean = label.trim();
    if (!clean || clean === url) return url;
    return `${clean} (${url})`;
  });

  const boldTokens: string[] = [];
  text = text.replace(/\*\*([^*\n]+?)\*\*/g, (_m, inner: string) => {
    const token = `\u0000BOLD${boldTokens.length}\u0000`;
    boldTokens.push(`*${inner}*`);
    return token;
  });
  text = text.replace(/__([^_\n]+?)__/g, (_m, inner: string) => {
    const token = `\u0000BOLD${boldTokens.length}\u0000`;
    boldTokens.push(`*${inner}*`);
    return token;
  });
  text = text.replace(/~~([^~\n]+?)~~/g, '~$1~');

  text = text.replace(/\u0000BOLD(\d+)\u0000/g, (_m, index: string) => boldTokens[Number(index)]!);
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_m, index: string) => codeSpans[Number(index)]!);
  return text;
}

function transformProseBlock(block: string): string {
  const lines = block.split('\n');
  const result: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (i + 1 < lines.length && line.includes('|') && isTableSeparator(lines[i + 1]!)) {
      const tableLines = [line, lines[i + 1]!];
      i += 2;
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim().length > 0) {
        tableLines.push(lines[i]!);
        i += 1;
      }
      for (const formatted of formatTableLines(tableLines)) {
        result.push(transformInline(formatted));
      }
      continue;
    }

    const heading = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      const inner = transformInline(heading[1]!)
        .replace(/^\*+|\*+$/g, '')
        .trim();
      result.push(inner ? `*${inner}*` : '');
      i += 1;
      continue;
    }

    if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
      result.push('');
      i += 1;
      continue;
    }

    const bullet = /^(\s*)\*\s+(.*)$/.exec(line);
    if (bullet) {
      result.push(`${bullet[1]}- ${transformInline(bullet[2]!)}`);
      i += 1;
      continue;
    }

    result.push(transformInline(line));
    i += 1;
  }
  return result.join('\n').replace(/\n{3,}/g, '\n\n');
}

export function markdownToWhatsApp(input: string): string {
  const normalized = input.replace(/\r\n/g, '\n').trim();
  if (!normalized) return '';
  const parts: string[] = [];
  const fenceRegex = /```[a-zA-Z0-9_+-]*[ \t]*\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(normalized)) !== null) {
    if (match.index > lastIndex) {
      parts.push(transformProseBlock(normalized.slice(lastIndex, match.index)));
    }
    const codeBody = match[1]!.replace(/\n$/, '');
    parts.push(`\`\`\`\n${codeBody}\n\`\`\``);
    lastIndex = fenceRegex.lastIndex;
  }
  if (lastIndex < normalized.length) {
    parts.push(transformProseBlock(normalized.slice(lastIndex)));
  }
  return parts
    .join('')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function hasOpenCodeFence(text: string): boolean {
  let open = false;
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) open = !open;
  }
  return open;
}

export function chunkWhatsAppText(text: string, limit = WHATSAPP_CHUNK_LIMIT): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length <= limit) return [trimmed];

  const effectiveLimit = Math.max(40, limit - 20);
  const rawChunks: string[] = [];
  let rest = trimmed;
  while (rest.length > effectiveLimit) {
    let split = rest.lastIndexOf('\n\n', effectiveLimit);
    if (split < Math.floor(effectiveLimit * 0.4)) split = rest.lastIndexOf('\n', effectiveLimit);
    if (split < Math.floor(effectiveLimit * 0.4)) split = rest.lastIndexOf(' ', effectiveLimit);
    if (split < Math.floor(effectiveLimit * 0.2)) split = effectiveLimit;
    let piece = rest.slice(0, split).trimEnd();
    let nextRest = rest.slice(split).trimStart();
    if (hasOpenCodeFence(piece)) {
      piece = `${piece}\n\`\`\``;
      nextRest = `\`\`\`\n${nextRest}`;
    }
    rawChunks.push(piece);
    rest = nextRest;
  }
  if (rest) rawChunks.push(rest);
  if (rawChunks.length <= 1) return rawChunks;
  return rawChunks.map((chunk, index) => `${chunk}\n\n(${index + 1}/${rawChunks.length})`);
}
