export type EntryId = number | string;

export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {}
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.className = 'sr-only';
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

export type Segment =
  | { kind: 'html'; html: string }
  | { kind: 'code'; html: string; code: string; language: string | null };

export function splitSegments(html: string): Segment[] {
  if (!html.includes('<pre')) return [{ kind: 'html', html }];
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  const out: Segment[] = [];
  let pending = '';
  const flush = () => {
    if (pending.trim()) out.push({ kind: 'html', html: pending });
    pending = '';
  };
  for (const node of Array.from(body.childNodes)) {
    if (node instanceof HTMLElement && node.tagName === 'PRE') {
      flush();
      const code = node.querySelector('code');
      const language =
        /(?:^|\s)language-([A-Za-z0-9_+#.-]{1,24})(?:\s|$)/.exec(code?.className ?? '')?.[1] ??
        null;
      out.push({
        kind: 'code',
        html: node.outerHTML,
        code: (code ?? node).textContent?.replace(/\n$/, '') ?? '',
        language,
      });
    } else pending += node instanceof HTMLElement ? node.outerHTML : (node.textContent ?? '');
  }
  flush();
  return out;
}

const EXTENSIONS: Record<string, string> = {
  js: 'js',
  javascript: 'js',
  mjs: 'mjs',
  jsx: 'jsx',
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  json: 'json',
  py: 'py',
  python: 'py',
  rb: 'rb',
  ruby: 'rb',
  go: 'go',
  rust: 'rs',
  rs: 'rs',
  java: 'java',
  kotlin: 'kt',
  swift: 'swift',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cs: 'cs',
  csharp: 'cs',
  php: 'php',
  sh: 'sh',
  bash: 'sh',
  zsh: 'sh',
  shell: 'sh',
  sql: 'sql',
  html: 'html',
  css: 'css',
  scss: 'scss',
  yaml: 'yaml',
  yml: 'yml',
  toml: 'toml',
  xml: 'xml',
  md: 'md',
  markdown: 'md',
  diff: 'diff',
  csv: 'csv',
  txt: 'txt',
  text: 'txt',
  dockerfile: 'dockerfile',
  mermaid: 'mmd',
  mmd: 'mmd',
};
const extensionOf = (language: string | null): string =>
  language !== null && Object.hasOwn(EXTENSIONS, language.toLowerCase())
    ? EXTENSIONS[language.toLowerCase()]!
    : 'txt';

export function libraryFileName(
  part: { kind: 'message'; text: string } | { kind: 'code'; language: string | null },
): string {
  if (part.kind === 'code') return `snippet.${extensionOf(part.language)}`;
  const title = memoryTitle(part.text)
    .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return title.length >= 3 ? `${title}.md` : 'reply.md';
}

export function memoryTitle(markdown: string): string {
  const line =
    markdown
      .split('\n')
      .map((l) =>
        l
          .replace(/^[\s>#*\-+\d.)]+/, '')
          .replace(/[*_`~[\]]/g, '')
          .trim(),
      )
      .find(Boolean) ?? '';
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}
export const MEMORY_BODY_MAX = 8000;
export const MEMORY_TITLE_MAX = 120;

export function messageLink(
  origin: string,
  botId: string,
  chatId: string,
  receivedId: number | null,
): string {
  const path = `/b/${encodeURIComponent(botId)}/c/${encodeURIComponent(chatId)}`;
  return `${origin}${path}${receivedId === null ? '' : `?card=received-${receivedId}`}`;
}
