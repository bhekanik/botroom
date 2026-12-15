import { useSyncExternalStore } from 'react';
import type { TokenizerAndRendererExtension, Tokens } from 'marked';

export type Katex = typeof import('katex').default;

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let katex: Katex | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function loadMath(): Promise<void> {
  loading ??= import('katex').then(
    (module) => {
      katex = module.default;
      for (const listener of listeners) listener();
    },
    () => {
      loading = null;
      if ('addEventListener' in globalThis)
        addEventListener('online', () => void loadMath(), { once: true });
    },
  );
  return loading;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useKatex(): Katex | null {
  return useSyncExternalStore(subscribe, () => katex);
}

export function renderMathHtml(
  tex: string,
  displayMode: boolean,
  engine: Katex | null,
): string | null {
  const source = tex.trim();
  if (!source) return null;
  if (!engine) {
    void loadMath();
    return null;
  }
  try {
    const html = engine.renderToString(source, {
      output: 'mathml',
      displayMode,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
    });
    return displayMode
      ? `<div class="math-block">${html}</div>\n`
      : `<span class="math-inline">${html}</span>`;
  } catch {
    return null;
  }
}

function findInlineDollarClose(src: string): number {
  for (let i = 1; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '\n') return -1;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '$') return i;
  }
  return -1;
}

function looksLikeCurrency(tex: string): boolean {
  if (!/^\d/.test(tex)) return false;
  if (/[\\^_=<>{}()]/.test(tex)) return false;
  if (
    /\d\s*[a-zA-Z]/.test(tex) &&
    !/^\d+(?:[.,]\d+)?\s*(?:k|m|b|bn|mn|usd|aud|cad|nz|sgd|hkd|zar)?$/i.test(tex)
  )
    return false;
  return true;
}

function previousChar(tokens: Tokens.Generic[] | undefined): string {
  if (!tokens?.length) return '';
  const last = tokens[tokens.length - 1];
  const raw = typeof last?.raw === 'string' ? last.raw : '';
  return raw.slice(-1);
}

const blockMathExtension = (engine: Katex | null): TokenizerAndRendererExtension => ({
  name: 'blockMath',
  level: 'block',
  start(src) {
    const dollar = src.indexOf('$$');
    const bracket = src.indexOf('\\[');
    if (dollar === -1) return bracket;
    if (bracket === -1) return dollar;
    return Math.min(dollar, bracket);
  },
  tokenizer(src) {
    const multilineDollar = /^\$\$[ \t]*\n([\s\S]+?)\n[ \t]*\$\$(?:[ \t]*(?:\n|$))/.exec(src);
    if (multilineDollar) {
      return { type: 'blockMath', raw: multilineDollar[0], text: multilineDollar[1] ?? '' };
    }
    const singlelineDollar = /^\$\$([^\n]+?)\$\$(?:[ \t]*(?:\n|$))/.exec(src);
    if (singlelineDollar) {
      return { type: 'blockMath', raw: singlelineDollar[0], text: singlelineDollar[1] ?? '' };
    }
    const bracket = /^\\\[[ \t]*\n?([\s\S]+?)\n?[ \t]*\\\](?:[ \t]*(?:\n|$))/.exec(src);
    if (bracket) {
      return { type: 'blockMath', raw: bracket[0], text: bracket[1] ?? '' };
    }
    return undefined;
  },
  renderer(token) {
    const text = typeof token.text === 'string' ? token.text : '';
    return renderMathHtml(text, true, engine) ?? `<p>${escapeHtml(token.raw)}</p>\n`;
  },
});

const inlineMathExtension = (engine: Katex | null): TokenizerAndRendererExtension => ({
  name: 'inlineMath',
  level: 'inline',
  start(src) {
    const paren = src.indexOf('\\(');
    const dollar = src.indexOf('$');
    if (paren === -1) return dollar;
    if (dollar === -1) return paren;
    return Math.min(paren, dollar);
  },
  tokenizer(src, tokens) {
    if (src.startsWith('\\(')) {
      const paren = /^\\\(([\s\S]+?)\\\)/.exec(src);
      if (!paren) return undefined;
      const body = paren[1] ?? '';
      if (!body.trim() || body.includes('\n\n')) return undefined;
      return { type: 'inlineMath', raw: paren[0], text: body };
    }
    if (src.startsWith('$$')) {
      const doubleDollar = /^\$\$([^\n]+?)\$\$/.exec(src);
      if (!doubleDollar) return undefined;
      const body = doubleDollar[1] ?? '';
      if (!body.trim()) return undefined;
      return { type: 'inlineMath', raw: doubleDollar[0], text: body };
    }
    if (src.startsWith('$')) {
      const prev = previousChar(tokens);
      if (prev === '\\' || /[A-Za-z0-9]/.test(prev)) return undefined;
      if (src.length < 3 || /\s/.test(src[1]!)) return undefined;
      const close = findInlineDollarClose(src);
      if (close < 2) return undefined;
      const body = src.slice(1, close);
      if (/\s$/.test(body) || !body.trim()) return undefined;
      const after = src[close + 1] ?? '';
      if (/[0-9$]/.test(after)) return undefined;
      if (looksLikeCurrency(body)) return undefined;
      return { type: 'inlineMath', raw: src.slice(0, close + 1), text: body };
    }
    return undefined;
  },
  renderer(token) {
    const text = typeof token.text === 'string' ? token.text : '';
    return renderMathHtml(text, false, engine) ?? escapeHtml(token.raw);
  },
});

export const mathExtensions = (engine: Katex | null): TokenizerAndRendererExtension[] => [
  blockMathExtension(engine),
  inlineMathExtension(engine),
];
