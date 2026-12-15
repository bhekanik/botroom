import { useEffect, useState } from 'react';
import type { HighlighterCore, LanguageRegistration } from 'shiki/core';

export type CodeToken = { content: string; className?: string };

const THEME_NAME = 'github-dark-default';

const COLOR_CLASS: Record<string, string> = {
  '#8b949e': 'tok-comment',
  '#ff7b72': 'tok-kw',
  '#79c0ff': 'tok-const',
  '#ffa657': 'tok-var',
  '#d2a8ff': 'tok-fn',
  '#7ee787': 'tok-tag',
  '#a5d6ff': 'tok-str',
  '#ffa198': 'tok-del',
};

const LANG_ALIASES: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  typescript: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  javascript: 'javascript',
  jsx: 'jsx',
  py: 'python',
  python: 'python',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  shell: 'bash',
  shellscript: 'bash',
  json: 'json',
  jsonc: 'jsonc',
  html: 'html',
  htm: 'html',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  rs: 'rust',
  rust: 'rust',
  go: 'go',
  golang: 'go',
  java: 'java',
  kt: 'kotlin',
  kotlin: 'kotlin',
  swift: 'swift',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  cs: 'csharp',
  csharp: 'csharp',
  rb: 'ruby',
  ruby: 'ruby',
  php: 'php',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  md: 'markdown',
  markdown: 'markdown',
  diff: 'diff',
  patch: 'diff',
  dockerfile: 'docker',
  docker: 'docker',
  xml: 'xml',
  svg: 'xml',
  graphql: 'graphql',
  gql: 'graphql',
  svelte: 'svelte',
  vue: 'vue',
  latex: 'latex',
  tex: 'latex',
  nginx: 'nginx',
  ini: 'ini',
};

type LangLoader = () => Promise<{ default: LanguageRegistration[] }>;

const LANG_LOADERS: Record<string, LangLoader> = {
  typescript: () => import('@shikijs/langs/typescript'),
  tsx: () => import('@shikijs/langs/tsx'),
  javascript: () => import('@shikijs/langs/javascript'),
  jsx: () => import('@shikijs/langs/jsx'),
  python: () => import('@shikijs/langs/python'),
  bash: () => import('@shikijs/langs/bash'),
  json: () => import('@shikijs/langs/json'),
  jsonc: () => import('@shikijs/langs/jsonc'),
  html: () => import('@shikijs/langs/html'),
  css: () => import('@shikijs/langs/css'),
  scss: () => import('@shikijs/langs/scss'),
  sql: () => import('@shikijs/langs/sql'),
  rust: () => import('@shikijs/langs/rust'),
  go: () => import('@shikijs/langs/go'),
  java: () => import('@shikijs/langs/java'),
  kotlin: () => import('@shikijs/langs/kotlin'),
  swift: () => import('@shikijs/langs/swift'),
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  csharp: () => import('@shikijs/langs/csharp'),
  ruby: () => import('@shikijs/langs/ruby'),
  php: () => import('@shikijs/langs/php'),
  yaml: () => import('@shikijs/langs/yaml'),
  toml: () => import('@shikijs/langs/toml'),
  markdown: () => import('@shikijs/langs/markdown'),
  diff: () => import('@shikijs/langs/diff'),
  docker: () => import('@shikijs/langs/docker'),
  xml: () => import('@shikijs/langs/xml'),
  graphql: () => import('@shikijs/langs/graphql'),
  svelte: () => import('@shikijs/langs/svelte'),
  vue: () => import('@shikijs/langs/vue'),
  latex: () => import('@shikijs/langs/latex'),
  nginx: () => import('@shikijs/langs/nginx'),
  ini: () => import('@shikijs/langs/ini'),
};

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loadedLangs = new Set<string>();
const pendingLangs = new Map<string, Promise<boolean>>();
const tokenCache = new Map<string, CodeToken[][]>();
const MAX_CACHE_ENTRIES = 200;

export function resolveHighlightLanguage(language: string | null): string | null {
  if (!language) return null;
  const normalized = language.trim().toLowerCase();
  return Object.hasOwn(LANG_ALIASES, normalized) ? LANG_ALIASES[normalized]! : null;
}

function getHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    highlighterPromise = Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
      import('@shikijs/themes/github-dark-default'),
    ]).then(([core, engine, theme]) =>
      core.createHighlighterCore({
        themes: [theme.default],
        langs: [],
        engine: engine.createJavaScriptRegexEngine({ forgiving: true }),
      }),
    );
  }
  return highlighterPromise;
}

async function ensureLanguage(lang: string): Promise<HighlighterCore | null> {
  const loader = Object.hasOwn(LANG_LOADERS, lang) ? LANG_LOADERS[lang]! : null;
  if (!loader) return null;
  const highlighter = await getHighlighter();
  if (loadedLangs.has(lang)) return highlighter;
  let pending = pendingLangs.get(lang);
  if (!pending) {
    pending = loader()
      .then(async (mod) => {
        await highlighter.loadLanguage(mod.default);
        loadedLangs.add(lang);
        return true;
      })
      .catch(() => false)
      .finally(() => {
        pendingLangs.delete(lang);
      });
    pendingLangs.set(lang, pending);
  }
  const ok = await pending;
  return ok ? highlighter : null;
}

function tokenClassName(
  color: string | undefined,
  fontStyle: number | undefined,
): string | undefined {
  const classes: string[] = [];
  if (color) {
    const mapped = COLOR_CLASS[color.toLowerCase()];
    if (mapped) classes.push(mapped);
  }
  if (fontStyle) {
    if (fontStyle & 1) classes.push('tok-italic');
    if (fontStyle & 2) classes.push('tok-bold');
    if (fontStyle & 4) classes.push('tok-underline');
  }
  return classes.length ? classes.join(' ') : undefined;
}

function cacheKey(lang: string, code: string): string {
  return `${lang}\0${code}`;
}

export async function highlightCode(
  code: string,
  language: string | null,
): Promise<CodeToken[][] | null> {
  const lang = resolveHighlightLanguage(language);
  if (!lang || !code) return null;
  const key = cacheKey(lang, code);
  const cached = tokenCache.get(key);
  if (cached) return cached;
  const highlighter = await ensureLanguage(lang);
  if (!highlighter) return null;
  try {
    const rawLines = highlighter.codeToTokensBase(code, { lang, theme: THEME_NAME });
    const lines: CodeToken[][] = rawLines.map((line) =>
      line.map((token) => {
        const className = tokenClassName(token.color, token.fontStyle);
        return className ? { content: token.content, className } : { content: token.content };
      }),
    );
    if (tokenCache.size >= MAX_CACHE_ENTRIES) {
      const oldest = tokenCache.keys().next().value;
      if (oldest !== undefined) tokenCache.delete(oldest);
    }
    tokenCache.set(key, lines);
    return lines;
  } catch {
    return null;
  }
}

export function useHighlightedCode(code: string, language: string | null): CodeToken[][] | null {
  const lang = resolveHighlightLanguage(language);
  const initial = lang && code ? (tokenCache.get(cacheKey(lang, code)) ?? null) : null;
  const [lines, setLines] = useState<CodeToken[][] | null>(initial);

  useEffect(() => {
    if (!lang || !code) {
      setLines(null);
      return;
    }
    const cached = tokenCache.get(cacheKey(lang, code));
    if (cached) {
      setLines(cached);
      return;
    }
    let cancelled = false;
    void highlightCode(code, lang).then((result) => {
      if (!cancelled) setLines(result);
    });
    return () => {
      cancelled = true;
    };
  }, [code, lang]);

  return lines;
}
