import { marked, type Token, type Tokens } from 'marked';

const DENSE_CODE_SYNTAX =
  /[{}\[\]]|=>|::|!==|===|\|\||&&|\bfn\s*\(|\b(?:const|let|var|function|return|import|export|SELECT|INSERT|UPDATE|DELETE)\b.*[(;=]|--[a-z0-9-]+=/i;

const LANGUAGE_LABELS: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript React',
  typescript: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript React',
  javascript: 'JavaScript',
  py: 'Python',
  python: 'Python',
  rs: 'Rust',
  rust: 'Rust',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  shell: 'shell',
  sql: 'SQL',
  json: 'JSON',
  yaml: 'YAML',
  yml: 'YAML',
  html: 'HTML',
  css: 'CSS',
  swift: 'Swift',
  go: 'Go',
  diff: 'diff',
};

const UNIT_MAP: readonly [RegExp, string][] = [
  [/\b(\d+(?:\.\d+)?)\s*ms\b/g, '$1 milliseconds'],
  [/\b(\d+(?:\.\d+)?)\s*MiB\b/g, '$1 megabytes'],
  [/\b(\d+(?:\.\d+)?)\s*GiB\b/g, '$1 gigabytes'],
  [/\b(\d+(?:\.\d+)?)\s*KiB\b/g, '$1 kilobytes'],
  [/\b(\d+(?:\.\d+)?)\s*MB\b/g, '$1 megabytes'],
  [/\b(\d+(?:\.\d+)?)\s*GB\b/g, '$1 gigabytes'],
  [/\b(\d+(?:\.\d+)?)\s*KB\b/g, '$1 kilobytes'],
  [/\b(\d+(?:\.\d+)?)\s*s\b(?=\s|[.,;!?)]|$)/g, '$1 seconds'],
];

function urlToSpoken(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl.startsWith('www.') ? `https://${rawUrl}` : rawUrl);
    const host = parsed.hostname.replace(/^www\./, '');
    return host ? `link to ${host}` : 'link';
  } catch {
    return 'link';
  }
}

function identifierToWords(identifier: string): string {
  return identifier
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUnitsAndSymbols(text: string): string {
  let out = text.replace(/https?:\/\/[^\s)>,]+/gi, (match) => urlToSpoken(match));
  for (const [pattern, replacement] of UNIT_MAP) {
    out = out.replace(pattern, replacement);
  }
  return out
    .replace(/!==|!=/g, ' is not equal to ')
    .replace(/===|==/g, ' equals ')
    .replace(/>=/g, ' greater than or equal to ')
    .replace(/<=/g, ' less than or equal to ')
    .replace(/=>/g, ' maps to ')
    .replace(/->/g, ' to ')
    .replace(/&&/g, ' and ')
    .replace(/\|\|/g, ' or ')
    .replace(/\?\?/g, ' or if missing ')
    .replace(/\?\./g, ' dot ')
    .replace(/::/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanCodeSpan(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^(https?:\/\/|www\.)/i.test(trimmed)) return urlToSpoken(trimmed);
  if (!DENSE_CODE_SYNTAX.test(trimmed)) return trimmed.replace(/[`]/g, '');
  const fnMatch = trimmed.match(
    /^(?:pub\s+)?(?:async\s+)?(?:fn|function)\s*([a-zA-Z0-9_]*)\s*\(([^)]*)\)/,
  );
  if (fnMatch) {
    const name = fnMatch[1] ? ` ${identifierToWords(fnMatch[1])}` : '';
    const params = fnMatch[2]
      ?.split(',')
      .map((part) => identifierToWords(part.split(':')[0]?.trim() ?? ''))
      .filter(Boolean);
    const paramPhrase = params && params.length ? ` taking ${params.join(' and ')}` : '';
    const returnsDefault = trimmed.includes('?? 0') ? ' with a default of zero' : '';
    return `a function${name}${paramPhrase}${returnsDefault}`;
  }
  return (
    normalizeUnitsAndSymbols(trimmed)
      .replace(/[{}[\]()<>`]/g, ' ')
      .replace(/[;:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'code expression'
  );
}

function isBlankCell(value: string): boolean {
  const trimmed = value.trim();
  return (
    trimmed === '' ||
    trimmed === '-' ||
    trimmed === '—' ||
    trimmed === '–' ||
    /^n\/a$/i.test(trimmed)
  );
}

function narrateTable(headers: string[], rows: string[][]): string {
  const cleanHeaders = headers.map((h, i) => (h.trim() ? h.trim() : `Column ${i + 1}`));
  const colCount = cleanHeaders.length;
  const headerList =
    colCount === 1
      ? cleanHeaders[0]!
      : colCount === 2
        ? `${cleanHeaders[0]} and ${cleanHeaders[1]}`
        : `${cleanHeaders.slice(0, -1).join(', ')}, and ${cleanHeaders.at(-1)}`;
  const intro = `Here is a ${colCount}-column table with columns ${headerList}.`;
  if (!rows.length) return `${intro} It has no data rows.`;
  const spokenRows = rows.map((row, rowIndex) => {
    const pairs = cleanHeaders.map((header, colIndex) => {
      const rawCell = (row[colIndex] ?? '').trim();
      const spokenValue = isBlankCell(rawCell)
        ? 'not specified'
        : normalizeUnitsAndSymbols(rawCell);
      return `${header} is ${spokenValue}`;
    });
    return `Row ${rowIndex + 1}: ${pairs.join(', ')}.`;
  });
  return [intro, ...spokenRows].join(' ');
}

function describeShellCommand(code: string): string {
  const lines = code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
  if (!lines.length) return 'Here is a shell command.';
  const joined = lines.join(' ');
  const parts: string[] = [];
  if (/\bcurl\b/i.test(joined)) {
    const urlMatch = joined.match(/https?:\/\/[^\s'"]+/i);
    const endpoint = urlMatch
      ? urlMatch[0]!.replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '')
      : 'an endpoint';
    const pathMatch = urlMatch?.[0]?.match(/https?:\/\/[^/\s]+(\/[^\s'"]*)/i);
    const pathWords = pathMatch?.[1]
      ? pathMatch[1].split('/').filter(Boolean).map(identifierToWords).join(' ')
      : '';
    parts.push(
      `calls ${endpoint}${pathWords ? ` at ${pathWords}` : ''}${/\bAuthorization\b|\bBearer\b/i.test(joined) ? ' with bearer authorization' : ''}`,
    );
  }
  if (/\bjq\b/i.test(joined)) {
    const jqPart = joined.split(/\bjq\b/i)[1] ?? '';
    const check = jqPart.match(/\.([a-zA-Z0-9_]+)/);
    const field = check?.[1] ? identifierToWords(check[1]) : 'the JSON output';
    parts.push(`filters the JSON response to check ${field}`);
  }
  if (parts.length) return `Here is a shell command that ${parts.join(' and ')}.`;
  const firstCmd = identifierToWords(lines[0]!.split(/\s+/)[0] ?? 'a tool');
  return `Here is a ${lines.length}-line shell command running ${firstCmd}.`;
}

function narrateCode(rawCode: string, lang: string | null | undefined): string {
  const key = (lang ?? '').trim().toLowerCase();
  const languageLabel = LANGUAGE_LABELS[key] ?? (key || 'code');
  const trimmed = rawCode.trim();
  if (!trimmed) return `Here is an empty ${languageLabel} snippet.`;
  if (key === 'sh' || key === 'bash' || key === 'zsh' || key === 'shell') {
    return describeShellCommand(trimmed);
  }
  if (key === 'json') {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const keys = Object.keys(parsed as Record<string, unknown>)
          .slice(0, 6)
          .map(identifierToWords);
        return keys.length
          ? `Here is a JSON object with fields ${keys.join(', ')}.`
          : 'Here is an empty JSON object.';
      }
      if (Array.isArray(parsed)) return `Here is a JSON list with ${parsed.length} items.`;
    } catch {}
    return 'Here is a JSON snippet.';
  }
  const seenSymbols = new Set<string>();
  const symbols: string[] = [];
  for (const match of trimmed.matchAll(
    /\b(?:export\s+)?(?:pub\s+)?(?:async\s+)?(?:fn|function|def|func|class|interface|type|struct|enum)\s+([a-zA-Z0-9_]+)/g,
  )) {
    const name = identifierToWords(match[1]!);
    if (name && !seenSymbols.has(name)) {
      seenSymbols.add(name);
      symbols.push(name);
    }
  }
  const paramMatches = trimmed.match(/\b(?:fn|function|def|func)\s+[a-zA-Z0-9_]+\s*\(([^)]*)\)/);
  const params = paramMatches?.[1]
    ? paramMatches[1]
        .split(',')
        .map((part) => identifierToWords(part.split(/[:=]/)[0]?.replace(/^.*\s+/, '') ?? ''))
        .filter((p) => p && p !== 'self')
        .slice(0, 4)
    : [];
  const details: string[] = [];
  if (/\breduce\b/.test(trimmed)) details.push('aggregates items into a single total');
  if (/\bfilter\b/.test(trimmed)) details.push('filters matching items');
  if (/\bmap\b/.test(trimmed)) details.push('transforms each item');
  if (/\btax/i.test(trimmed)) details.push('applies tax where applicable');
  if (/\bmin\s*\(|Math\.min/.test(trimmed)) details.push('caps the value at an upper bound');
  if (/<<|\*\s*2/.test(trimmed)) details.push('doubles the value exponentially');
  if (/\bif\s*\(|\bmatch\b|\bswitch\b/.test(trimmed)) details.push('branches conditionally');
  if (/\breturn\b/.test(trimmed) || key === 'rust') details.push('returns the computed result');
  const lines = trimmed.split('\n').filter((l) => l.trim()).length;
  const lead = symbols.length
    ? `Here is a ${languageLabel} snippet defining ${symbols.slice(0, 3).join(', ')}`
    : `Here is a ${lines}-line ${languageLabel} snippet`;
  const paramPart = params.length ? ` taking ${params.join(' and ')}` : '';
  const bodyPart = details.length ? `. It ${details.slice(0, 3).join(', and ')}.` : '.';
  return `${lead}${paramPart}${bodyPart}`.replace(/\.\./g, '.');
}

function inline(tokens: Token[] | undefined): string {
  const joined = (tokens ?? [])
    .map((token) => {
      switch (token.type) {
        case 'link': {
          const link = token as Tokens.Link;
          const text = inline(link.tokens).trim();
          return !text || text === link.href || /^(https?:\/\/|www\.)/i.test(text)
            ? urlToSpoken(link.href)
            : text;
        }
        case 'image':
          return (token as Tokens.Image).text || '';
        case 'codespan':
          return cleanCodeSpan((token as Tokens.Codespan).text);
        case 'br':
          return ' ';
        case 'escape':
          return (token as Tokens.Escape).text;
        case 'html':
          return '';
        case 'em':
        case 'strong':
        case 'del':
          return inline((token as Tokens.Em).tokens);
        default:
          return 'tokens' in token && Array.isArray(token.tokens)
            ? inline(token.tokens as Token[])
            : 'text' in token && typeof token.text === 'string'
              ? token.text
              : '';
      }
    })
    .join('');
  return normalizeUnitsAndSymbols(joined);
}

function blocks(tokens: Token[], out: string[]) {
  for (const token of tokens) {
    switch (token.type) {
      case 'code': {
        const code = token as Tokens.Code;
        out.push(narrateCode(code.text, code.lang));
        break;
      }
      case 'hr':
      case 'space':
      case 'html':
      case 'def':
        break;
      case 'list':
        for (const item of (token as Tokens.List).items) blocks(item.tokens, out);
        break;
      case 'blockquote':
        blocks((token as Tokens.Blockquote).tokens, out);
        break;
      case 'table': {
        const table = token as Tokens.Table;
        const headers = table.header.map((cell) => inline(cell.tokens).trim());
        const rows = table.rows.map((row) => row.map((cell) => inline(cell.tokens).trim()));
        out.push(narrateTable(headers, rows));
        break;
      }
      case 'heading':
      case 'paragraph':
      case 'text': {
        const text = inline(
          (token as Tokens.Paragraph).tokens ?? [
            { type: 'text', raw: '', text: (token as Tokens.Text).text } as Token,
          ],
        )
          .replace(/\s+/g, ' ')
          .trim();
        if (text) out.push(token.type === 'heading' && !/[.!?:]$/.test(text) ? `${text}.` : text);
        break;
      }
      default:
        break;
    }
  }
}

export function needsServerPreparation(markdown: string): boolean {
  if (/```/.test(markdown)) return true;
  if (/^\s*\|.+\|\s*$/m.test(markdown) && /^\s*\|?\s*[-:]+\s*\|/m.test(markdown)) return true;
  if (/\$\$[\s\S]+\$\$/.test(markdown)) return true;
  for (const match of markdown.matchAll(/`([^`\n]+)`/g)) {
    if (DENSE_CODE_SYNTAX.test(match[1]!)) return true;
  }
  return DENSE_CODE_SYNTAX.test(markdown);
}

export function speakableText(markdown: string): string {
  try {
    const out: string[] = [];
    blocks(marked.lexer(markdown), out);
    return out.join('\n\n').trim();
  } catch {
    return normalizeUnitsAndSymbols(
      markdown
        .replace(/```[\s\S]*?```/g, 'Code snippet.')
        .replace(/[*_`#>{}[\]]/g, ' ')
        .trim(),
    );
  }
}

function splitLong(sentence: string, max: number): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(' ', max);
    if (cut < max / 2) cut = max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

export function stripCaramelAnnotations(text: string): string {
  return text
    .replace(/<p:\d+>/gi, ' ')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .trim();
}

export function chunkSpeech(
  text: string,
  { max = 240, first = max }: { max?: number; first?: number } = {},
): string[] {
  const sentences = text
    .split(/\n{2,}/)
    .flatMap((paragraph) => paragraph.trim().split(/(?<=[.!?…])\s+/))
    .map((s) => s.trim())
    .filter(Boolean);
  const chunks: string[] = [];
  let current = '';
  for (const piece of sentences.flatMap((s) =>
    s.length > Math.min(max, first)
      ? splitLong(s, chunks.length === 0 && !current ? first : max)
      : [s],
  )) {
    const limit = chunks.length === 0 ? first : max;
    if (current && current.length + 1 + piece.length > limit) {
      chunks.push(current);
      current = piece;
    } else current = current ? `${current} ${piece}` : piece;
  }
  if (current) chunks.push(current);
  return chunks;
}
