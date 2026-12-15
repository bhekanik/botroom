export type MessageAddress = { name?: string; address: string };
export type MessageAttachment = { name: string; type: string; size: number };
export type OutgoingMessage = {
  from: { account: string; app?: string };
  to: MessageAddress[];
  cc?: MessageAddress[];
  bcc?: MessageAddress[];
  replyTo?: MessageAddress[];
  subject: string;
  plain?: string;
  html?: string;
  attachments?: MessageAttachment[];
};

export type MarkGroup = 'direction' | 'zero-width' | 'control';
export type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'mark'; code: string; short: string; name: string; group: MarkGroup }
  | { kind: 'host'; text: string; ascii: string };

type Known = { short: string; name: string; group: MarkGroup };
const KNOWN = new Map<number, Known>([
  [0x200e, { short: 'LRM', name: 'left-to-right mark', group: 'direction' }],
  [0x200f, { short: 'RLM', name: 'right-to-left mark', group: 'direction' }],
  [0x061c, { short: 'ALM', name: 'Arabic letter mark', group: 'direction' }],
  [0x202a, { short: 'LRE', name: 'left-to-right embedding', group: 'direction' }],
  [0x202b, { short: 'RLE', name: 'right-to-left embedding', group: 'direction' }],
  [0x202c, { short: 'PDF', name: 'end of direction change', group: 'direction' }],
  [0x202d, { short: 'LRO', name: 'left-to-right override', group: 'direction' }],
  [0x202e, { short: 'RLO', name: 'right-to-left override', group: 'direction' }],
  [0x2066, { short: 'LRI', name: 'left-to-right isolate', group: 'direction' }],
  [0x2067, { short: 'RLI', name: 'right-to-left isolate', group: 'direction' }],
  [0x2068, { short: 'FSI', name: 'first-strong isolate', group: 'direction' }],
  [0x2069, { short: 'PDI', name: 'end of isolate', group: 'direction' }],
  [0x200b, { short: 'ZWSP', name: 'zero-width space', group: 'zero-width' }],
  [0x200c, { short: 'ZWNJ', name: 'zero-width non-joiner', group: 'zero-width' }],
  [0x200d, { short: 'ZWJ', name: 'zero-width joiner', group: 'zero-width' }],
  [0x2060, { short: 'WJ', name: 'word joiner', group: 'zero-width' }],
  [0xfeff, { short: 'BOM', name: 'zero-width no-break space', group: 'zero-width' }],
  [0x180e, { short: 'MVS', name: 'Mongolian vowel separator', group: 'zero-width' }],
  [0x00ad, { short: 'SHY', name: 'soft hyphen', group: 'zero-width' }],
  [0x034f, { short: 'CGJ', name: 'combining grapheme joiner', group: 'zero-width' }],
  [0x3164, { short: 'HF', name: 'Hangul filler', group: 'zero-width' }],
  [0xffa0, { short: 'HF', name: 'Hangul filler', group: 'zero-width' }],
]);
for (let code = 0x2061; code <= 0x2064; code++)
  KNOWN.set(code, { short: 'INV', name: 'invisible operator', group: 'zero-width' });

const hex = (code: number) => code.toString(16).toUpperCase().padStart(4, '0');
const PICTOGRAPH = /\p{Extended_Pictographic}/u;

function known(code: number): Known | null {
  const hit = KNOWN.get(code);
  if (hit) return hit;
  if (code >= 0xe0000 && code <= 0xe007f)
    return { short: 'TAG', name: 'invisible tag character', group: 'zero-width' };
  if (
    (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
    code === 0x7f ||
    (code >= 0x80 && code <= 0x9f)
  )
    return { short: 'CTRL', name: 'control character', group: 'control' };
  return null;
}

export function asciiForm(domain: string): string | null {
  // eslint-disable-next-line no-control-regex
  if (!/[^\x00-\x7f]/.test(domain)) return null;
  try {
    const host = new URL(`http://${domain}`).hostname;
    return host !== domain.toLowerCase() ? host : null;
  } catch {
    return null;
  }
}

const TOKEN =
  /^(?<pre>(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^\s/@?#]*@)?)(?<host>[^\s/@?#:<>]+?)(?<post>[.,;:!?)\]>]*(?:[:/?#].*)?)$/isu;
function hostsIn(text: string): Segment[] {
  const out: Segment[] = [];
  let rest = '';
  const flush = () => {
    if (rest) out.push({ kind: 'text', text: rest });
    rest = '';
  };
  for (const part of text.split(/(\s+)/u)) {
    const match = part && !/^\s+$/u.test(part) ? TOKEN.exec(part) : null;
    const host = match?.groups?.host;
    const ascii = host && host.includes('.') ? asciiForm(host) : null;
    if (!match || !host || !ascii) {
      rest += part;
      continue;
    }
    rest += match.groups!.pre!;
    flush();
    out.push({ kind: 'host', text: host, ascii });
    rest += match.groups!.post ?? '';
  }
  flush();
  return out;
}

export function segments(text: string): Segment[] {
  const out: Segment[] = [];
  let run = '';
  const flush = () => {
    if (run) {
      out.push(...hostsIn(run));
      run = '';
    }
  };
  const chars = [...text];
  chars.forEach((char, index) => {
    const code = char.codePointAt(0)!;
    const mark = known(code);
    if (
      mark &&
      code === 0x200d &&
      PICTOGRAPH.test(chars[index - 1] ?? '') &&
      PICTOGRAPH.test(chars[index + 1] ?? '')
    ) {
      run += char;
      return;
    }
    if (!mark) {
      run += char;
      return;
    }
    flush();
    out.push({ kind: 'mark', code: hex(code), ...mark });
  });
  flush();
  return out;
}

export type Analysis = {
  marks: { name: string; short: string; count: number; group: MarkGroup }[];
  hosts: number;
};
export function analyse(message: OutgoingMessage): Analysis {
  const texts = [
    message.from.account,
    message.subject,
    message.plain ?? '',
    message.html ? htmlAsText(message.html) : '',
    ...[message.to, message.cc, message.bcc, message.replyTo].flatMap((list) =>
      (list ?? []).flatMap((item) => [item.name ?? '', item.address]),
    ),
    ...(message.attachments ?? []).map((file) => file.name),
  ];
  return analyseTexts(texts);
}

export function analyseTexts(texts: readonly string[]): Analysis {
  const marks = new Map<string, Analysis['marks'][number]>();
  let hosts = 0;
  for (const text of texts)
    for (const part of segments(text)) {
      if (part.kind === 'host') hosts++;
      if (part.kind === 'mark') {
        const row = marks.get(part.name) ?? {
          name: part.name,
          short: part.short,
          count: 0,
          group: part.group,
        };
        row.count++;
        marks.set(part.name, row);
      }
    }
  return { marks: [...marks.values()], hosts };
}

export function legend(analysis: Analysis): string[] {
  const lines: string[] = [];
  const total = analysis.marks.reduce((sum, row) => sum + row.count, 0);
  if (total)
    lines.push(
      `${total === 1 ? '1 hidden character is' : `${total} hidden characters are`} marked: ${analysis.marks.map((row) => `${row.count} ${row.name}${row.count === 1 ? '' : 's'}`).join(', ')}.`,
    );
  if (analysis.hosts)
    lines.push(
      analysis.hosts === 1
        ? '1 domain uses letters outside A to Z. Its xn\u2060-\u2060- form, which mail servers use, is beside it.'
        : `${analysis.hosts} domains use letters outside A to Z. Their xn\u2060-\u2060- forms, which mail servers use, are beside them.`,
    );
  return lines;
}

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  rsquo: '’',
  lsquo: '‘',
  rdquo: '”',
  ldquo: '“',
  copy: '©',
};
function entities(text: string): string {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi,
    (whole, dec: string | undefined, hexa: string | undefined, name: string | undefined) => {
      if (name) return NAMED[name.toLowerCase()] ?? whole;
      const code = dec ? Number(dec) : parseInt(hexa!, 16);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    },
  );
}
const attribute = (attrs: string, name: string) => {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(
    attrs,
  );
  return match ? entities(match[1] ?? match[2] ?? match[3] ?? '') : '';
};

export function htmlAsText(html: string): string {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<img\b([^>]*)>/gi, (_whole, attrs: string) => {
      const alt = attribute(attrs, 'alt'),
        src = attribute(attrs, 'src');
      return `[image${alt ? ` “${alt}”` : ''}${src ? `: ${src}` : ''}]`;
    });
  const linked = stripped.replace(
    /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi,
    (_whole, attrs: string, inner: string) => {
      const href = attribute(attrs, 'href');
      const words = inner.replace(/<[^>]*>/g, '').trim();
      return href && entities(words) !== href ? `${inner} (${href})` : inner;
    },
  );
  return entities(
    linked
      .replace(/<\s*br\s*\/?>/gi, '\n')
      .replace(/<\s*li\b[^>]*>/gi, '\n• ')
      .replace(/<\/\s*(p|div|li|tr|h[1-6]|ul|ol|table|blockquote)\s*>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
export type Parts = {
  plain: string | null;
  html: string | null;
  kind: 'plain' | 'html' | 'same' | 'differs';
};
export function messageParts(message: Pick<OutgoingMessage, 'plain' | 'html'>): Parts {
  const plain = message.plain ?? null;
  const html = message.html !== undefined ? htmlAsText(message.html) : null;
  if (plain === null && html === null) return { plain: '', html: null, kind: 'plain' };
  if (html === null) return { plain, html: null, kind: 'plain' };
  if (plain === null) return { plain: null, html, kind: 'html' };
  return { plain, html, kind: squash(plain) === squash(html) ? 'same' : 'differs' };
}

export const words = (text: string) => (squash(text) ? squash(text).split(' ').length : 0);

export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

const nameText = (name: string) => (/[,;<>"]/u.test(name) ? `"${name.replaceAll('"', '')}"` : name);
export const formatAddress = (item: MessageAddress) =>
  item.name ? `${nameText(item.name)} <${item.address}>` : item.address;
export const formatAddresses = (list: readonly MessageAddress[] | undefined) =>
  (list ?? []).map(formatAddress).join(', ');

function splitEntries(text: string): string[] {
  const out: string[] = [];
  let current = '',
    quoted = false,
    angled = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === '<') angled = true;
    else if (!quoted && char === '>') angled = false;
    if (!quoted && !angled && /[,;\n]/u.test(char)) {
      out.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  out.push(current);
  return out.map((part) => part.trim()).filter(Boolean);
}

const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/u;
export function parseAddresses(text: string): { list: MessageAddress[]; bad: string[] } {
  const list: MessageAddress[] = [],
    bad: string[] = [];
  for (const entry of splitEntries(text)) {
    const named = /^(?:"?(?<name>[^"<]*?)"?\s*)?<(?<address>[^<>\s]+)>$/u.exec(entry);
    const address = named?.groups?.address ?? entry;
    if (!ADDRESS.test(address)) {
      bad.push(entry);
      continue;
    }
    const name = named?.groups?.name?.trim();
    list.push(name ? { name, address } : { address });
  }
  return { list, bad };
}

export type Draft = {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  plain: string;
  removed: number[];
};
export const startingText = (message: Pick<OutgoingMessage, 'plain' | 'html'>) =>
  message.plain ?? (message.html !== undefined ? htmlAsText(message.html) : '');
export function draftOf(message: OutgoingMessage): Draft {
  return {
    to: formatAddresses(message.to),
    cc: formatAddresses(message.cc),
    bcc: formatAddresses(message.bcc),
    subject: message.subject,
    plain: startingText(message),
    removed: [],
  };
}

export type DraftCheck = {
  message: OutgoingMessage;
  errors: Partial<Record<'to' | 'cc' | 'bcc', string>>;
  changed: boolean;
  htmlDropped: boolean;
};
export function checkDraft(base: OutgoingMessage, draft: Draft): DraftCheck {
  const errors: DraftCheck['errors'] = {};
  const people = (field: 'to' | 'cc' | 'bcc', required: boolean) => {
    const { list, bad } = parseAddresses(draft[field]);
    if (bad.length)
      errors[field] =
        `${bad.length === 1 ? 'This is not an email address' : 'These are not email addresses'}: ${bad.join(', ')}`;
    else if (required && !list.length) errors[field] = 'Add at least one address.';
    return list;
  };
  const to = people('to', true),
    cc = people('cc', false),
    bcc = people('bcc', false);
  const textChanged = draft.plain !== startingText(base);
  const htmlDropped = textChanged && base.html !== undefined;
  const removed = new Set(draft.removed);
  const attachments = (base.attachments ?? []).filter((_, index) => !removed.has(index));
  const message: OutgoingMessage = {
    from: base.from,
    to,
    subject: draft.subject,
    ...(cc.length ? { cc } : {}),
    ...(bcc.length ? { bcc } : {}),
    ...(base.replyTo ? { replyTo: base.replyTo } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(textChanged || base.plain !== undefined ? { plain: draft.plain } : {}),
    ...(base.html !== undefined && !htmlDropped ? { html: base.html } : {}),
  };
  const changed =
    textChanged ||
    draft.removed.length > 0 ||
    draft.subject !== base.subject ||
    draft.to !== formatAddresses(base.to) ||
    draft.cc !== formatAddresses(base.cc) ||
    draft.bcc !== formatAddresses(base.bcc);
  return { message, errors, changed, htmlDropped };
}
