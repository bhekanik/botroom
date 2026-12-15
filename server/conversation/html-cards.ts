import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { sensitive } from '../trust/index.ts';
import type { PiEntry, PiMessage, PiPart } from './record/pi-entry.ts';

export type ShowHtmlArguments = { title?: unknown; html?: unknown; height?: number };
type Redactor = (text: string) => string;
type CardCall = PiPart & { arguments: { title: string; html: string } };
export type FoundCard<Entry extends PiEntry = PiEntry> = {
  title: string;
  html: string;
  entry: Entry;
};
type CardTheme = {
  bg: string;
  fg: string;
  muted: string;
  border: string;
  card: string;
  surface: string;
  primary: string;
  positive: string;
  warning: string;
  danger: string;
  info: string;
  chart: readonly [string, string, string, string, string, string];
};

export const HTML_CARD_MAX_BYTES = 200 * 1024;
export const HTML_CARD_TITLE_MAX = 120;
export const HTML_CARD_HEIGHT = Object.freeze({ min: 80, max: 2000 });

export const SHOW_HTML_DESCRIPTION = `Add a focused visual or interaction to a Markdown reply only when it makes the answer meaningfully easier to understand or use. Write recommendations, lists and simple tables in Markdown. For example, use this tool for an interactive calculator that lets the person change an assumption. It runs in a network-less sandbox (no external scripts, stylesheets, fonts, or images; inline everything, images as data: URIs; no forms, popups, navigation, or storage). Inline <style> and <script> work, and Chart.js v4 is bundled locally as global \`Chart\` whenever scripts are on (just reference \`Chart\` in your inline script—no external CDN). In a reply that read outside content (web, mail, files, calendars, sheets), cards render with scripts off to prevent network exfiltration: design those with static HTML, CSS, inline SVG, \`.br-bar\` CSS bars, and native \`<details>\`. Theme CSS variables match Botroom automatically in light and dark mode: --br-bg, --br-card, --br-surface, --br-fg, --br-muted, --br-border, --br-accent, --br-primary, --br-positive, --br-warning, --br-danger, --br-info, --br-chart-1..6, --br-font, --br-mono, --br-radius. Built-in zero-JS classes are available: .br-grid, .br-grid-2, .br-grid-3, .br-grid-4, .br-stack, .br-row, .br-between, .br-panel, .br-stat, .br-stat-label, .br-stat-value, .br-stat-delta, .br-badge (.br-badge-positive|warning|danger|info|accent), .br-bar/.br-bar-fill, .br-timeline/.br-timeline-item, .br-callout, .br-actions/.br-btn, .br-chart-wrap, .br-num, .br-muted, .br-mono. When scripts are on, any button with \`data-prompt="Follow-up question"\` (or \`window.botroom.prefill("...")\`) prefills the person's message box for review without auto-sending. At most ${HTML_CARD_MAX_BYTES / 1024} KB. Nothing in the card comes back to you automatically. Lead with the answer in Markdown before calling this tool. Give the visual a distinct purpose and avoid duplicating the reply.`;

export function showHtml(
  args: ShowHtmlArguments,
  { redact = null }: { redact?: Redactor | null } = {},
) {
  const title = typeof args?.title === 'string' ? args.title.trim() : '';
  const html = typeof args?.html === 'string' ? args.html : '';
  if (!title) throw new Error('Give the card a short title.');
  if (title.length > HTML_CARD_TITLE_MAX)
    throw new Error(`The card title is too long (${HTML_CARD_TITLE_MAX} characters at most).`);
  if (!html.trim()) throw new Error('The card has no HTML.');
  const bytes = Buffer.byteLength(html, 'utf8');
  if (bytes > HTML_CARD_MAX_BYTES)
    throw new Error(
      `The card is ${Math.ceil(bytes / 1024)} KB; ${HTML_CARD_MAX_BYTES / 1024} KB at most. Make it smaller.`,
    );
  if (
    args.height !== undefined &&
    (!Number.isInteger(args.height) ||
      args.height < HTML_CARD_HEIGHT.min ||
      args.height > HTML_CARD_HEIGHT.max)
  ) {
    throw new Error(
      `height is a whole number of pixels from ${HTML_CARD_HEIGHT.min} to ${HTML_CARD_HEIGHT.max}.`,
    );
  }
  if (
    sensitive(title) ||
    sensitive(html) ||
    (redact && (redact(title) !== title || redact(html) !== html))
  ) {
    throw new Error(
      'The card looks like it contains a password, key or saved secret, so it wasn’t shown. Leave secrets out of cards.',
    );
  }
  return {
    shown: true,
    title,
    bytes,
    notice:
      'The card is shown in your reply. The person can open it full screen, view its source or save it to the Library.',
  };
}

export const CARD_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; sandbox allow-scripts";
export const CARD_META_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";
const HEIGHT_REPORTER = `(() => {
  const root = document.documentElement;
  let previousHeight = 0;
  function measure() {
    const height = Math.ceil(root.scrollHeight > root.clientHeight
      ? root.scrollHeight
      : root.getBoundingClientRect().height);
    if (height <= 0 || height === previousHeight) return;
    previousHeight = height;
    window.parent.postMessage({ type: 'botroom-card-height', height }, '*');
  }
  const observer = new ResizeObserver(measure);
  observer.observe(root);
  document.addEventListener('DOMContentLoaded', () => {
    observer.observe(document.body);
    measure();
  });
  window.addEventListener('load', measure);
})();`;
const heightHash = createHash('sha256').update(HEIGHT_REPORTER).digest('base64');
export const CARD_META_CSP_SCRIPTLESS = CARD_META_CSP.replace(
  "script-src 'unsafe-inline'",
  `script-src 'sha256-${heightHash}'`,
);
export const CARD_CSP_SCRIPTLESS = `${CARD_META_CSP_SCRIPTLESS}; frame-ancestors 'self'; sandbox allow-scripts`;

export const CARD_THEMES = Object.freeze({
  light: {
    bg: '#FAFAFA',
    card: '#FFFFFF',
    surface: '#F3F3F3',
    fg: '#0F0F0F',
    muted: '#5D5D5D',
    border: '#E3E3E3',
    primary: '#161616',
    positive: '#2D6A4F',
    warning: '#9A6324',
    danger: '#B43C2E',
    info: '#504FD5',
    chart: ['#504FD5', '#2B7A78', '#C06C38', '#4A6FA5', '#8C4F7A', '#5E7C3A'],
  } as CardTheme,
  dark: {
    bg: '#0A0A0A',
    card: '#151515',
    surface: '#222222',
    fg: '#F2F2F2',
    muted: '#A1A1A1',
    border: '#282828',
    primary: '#BDBDBD',
    positive: '#6CC091',
    warning: '#E2A957',
    danger: '#E37466',
    info: '#939FF8',
    chart: ['#939FF8', '#5AB2AC', '#E08C5A', '#6DA4E8', '#C685B3', '#8CB865'],
  } as CardTheme,
});

const FONT = "'Geist Variable', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
const MONO = "'Geist Mono Variable', ui-monospace, SFMono-Regular, Menlo, monospace";

const BASE_STYLES = [
  '*,*::before,*::after{box-sizing:border-box}',
  'html{background:transparent;-webkit-font-smoothing:antialiased}',
  'body{margin:0;padding:16px 18px;font:14px/1.55 var(--br-font);color:var(--br-fg);background:transparent;overflow-wrap:anywhere}',
  'h1,h2,h3,h4{margin:0 0 8px;line-height:1.25;letter-spacing:-0.01em;font-weight:600;color:var(--br-fg)}',
  'h1{font-size:19px}h2{font-size:16px}h3{font-size:14px}h4{font-size:13px;color:var(--br-muted)}',
  'p{margin:0 0 10px}p:last-child{margin-bottom:0}',
  'ul,ol{margin:0 0 10px;padding-left:20px}li+li{margin-top:4px}',
  'hr{border:0;border-top:1px solid var(--br-border);margin:14px 0}',
  'svg{max-width:100%;height:auto;display:block}',
  'code{font-family:var(--br-mono);font-size:12.5px;background:var(--br-surface);padding:1px 5px;border-radius:4px}',
  'pre{margin:0 0 10px;padding:10px 12px;border-radius:8px;border:1px solid var(--br-border);background:var(--br-surface);overflow-x:auto;font:12.5px/1.5 var(--br-mono)}',
  'pre code{background:transparent;padding:0}',
  'table{width:100%;border-collapse:collapse;font-size:13.5px;font-variant-numeric:tabular-nums}',
  'th,td{padding:8px 10px;text-align:left;border-bottom:1px solid var(--br-border);vertical-align:top}',
  'th{font-size:12px;font-weight:600;color:var(--br-muted);letter-spacing:0.01em}',
  'tr:last-child td{border-bottom:0}',
  'details{border:1px solid var(--br-border);border-radius:var(--br-radius);background:var(--br-surface);padding:8px 12px}',
  'details+details{margin-top:8px}',
  'summary{cursor:pointer;font-weight:500;list-style:none}',
  'summary::-webkit-details-marker{display:none}',
  '.br-muted{color:var(--br-muted)}.br-mono{font-family:var(--br-mono)}.br-num{font-variant-numeric:tabular-nums}',
  '.br-stack{display:flex;flex-direction:column;gap:12px}',
  '.br-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}',
  '.br-between{display:flex;align-items:baseline;justify-content:space-between;gap:12px}',
  '.br-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px}',
  '.br-grid-2{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px}',
  '.br-grid-3{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}',
  '.br-grid-4{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}',
  '.br-panel{border:1px solid var(--br-border);border-radius:var(--br-radius);background:var(--br-surface);padding:12px 14px}',
  '.br-stat{border:1px solid var(--br-border);border-radius:var(--br-radius);background:var(--br-surface);padding:11px 13px;display:flex;flex-direction:column;gap:3px}',
  '.br-stat-label{font-size:12px;color:var(--br-muted);font-weight:500}',
  '.br-stat-value{font-size:21px;line-height:1.2;font-weight:600;font-variant-numeric:tabular-nums;color:var(--br-fg)}',
  '.br-stat-delta{font-size:12px;font-variant-numeric:tabular-nums;color:var(--br-muted)}',
  '.br-badge{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11.5px;font-weight:500;border:1px solid var(--br-border);background:var(--br-surface);color:var(--br-fg);white-space:nowrap}',
  '.br-badge-positive{color:var(--br-positive);border-color:color-mix(in srgb,var(--br-positive) 35%,transparent);background:color-mix(in srgb,var(--br-positive) 12%,transparent)}',
  '.br-badge-warning{color:var(--br-warning);border-color:color-mix(in srgb,var(--br-warning) 35%,transparent);background:color-mix(in srgb,var(--br-warning) 12%,transparent)}',
  '.br-badge-danger{color:var(--br-danger);border-color:color-mix(in srgb,var(--br-danger) 35%,transparent);background:color-mix(in srgb,var(--br-danger) 12%,transparent)}',
  '.br-badge-info{color:var(--br-info);border-color:color-mix(in srgb,var(--br-info) 35%,transparent);background:color-mix(in srgb,var(--br-info) 12%,transparent)}',
  '.br-badge-accent{color:var(--br-primary);border-color:color-mix(in srgb,var(--br-primary) 35%,transparent);background:color-mix(in srgb,var(--br-primary) 14%,transparent)}',
  '.br-bar{height:8px;width:100%;border-radius:999px;background:color-mix(in srgb,var(--br-border) 65%,transparent);overflow:hidden}',
  '.br-bar-fill{height:100%;border-radius:999px;background:var(--br-chart-1)}',
  '.br-timeline{display:flex;flex-direction:column;gap:12px;padding-left:16px;border-left:2px solid var(--br-border);margin-left:5px}',
  '.br-timeline-item{position:relative}',
  '.br-timeline-item::before{content:"";position:absolute;left:-22px;top:5px;width:10px;height:10px;border-radius:999px;background:var(--br-primary);border:2px solid var(--br-card)}',
  '.br-callout{border-left:3px solid var(--br-primary);border-radius:0 8px 8px 0;background:var(--br-surface);padding:10px 12px;font-size:13.5px}',
  '.br-chart-wrap{position:relative;width:100%;min-height:200px}',
  '.br-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}',
  '.br-btn,[data-prompt]{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border-radius:8px;border:1px solid var(--br-border);background:var(--br-surface);color:var(--br-fg);font:500 12.5px/1.3 var(--br-font);cursor:pointer;transition:background .12s,border-color .12s}',
  '.br-btn:hover,[data-prompt]:hover{border-color:var(--br-primary);background:color-mix(in srgb,var(--br-primary) 12%,var(--br-surface))}',
].join('');

const INTERACTION_REPORTER = `(function(){var p=window.parent;function prefill(text){if(typeof text!=='string')return;var s=text.trim();if(!s)return;p.postMessage({type:'botroom-card-prompt',prompt:s.slice(0,2000)},'*');}window.botroom={prefill:prefill};addEventListener('keydown',function(e){if(e.key==='Escape')p.postMessage({type:'botroom-card-escape'},'*');});document.addEventListener('click',function(e){var el=e.target&&e.target.closest?e.target.closest('[data-prompt]'):null;if(!el)return;var prompt=el.getAttribute('data-prompt');if(prompt){if(el.tagName==='A')e.preventDefault();prefill(prompt);}});})();`;

const CHART_DEFAULTS = `(function(){if(typeof Chart==='undefined')return;var cs=getComputedStyle(document.documentElement);var v=function(k){return cs.getPropertyValue(k).trim();};Chart.defaults.color=v('--br-muted')||Chart.defaults.color;Chart.defaults.borderColor=v('--br-border')||Chart.defaults.borderColor;Chart.defaults.font.family=v('--br-font')||Chart.defaults.font.family;Chart.defaults.font.size=12;if(Chart.defaults.plugins&&Chart.defaults.plugins.legend&&Chart.defaults.plugins.legend.labels){Chart.defaults.plugins.legend.labels.usePointStyle=true;Chart.defaults.plugins.legend.labels.boxWidth=8;}if(Chart.defaults.elements&&Chart.defaults.elements.bar){Chart.defaults.elements.bar.borderRadius=4;}})();`;

const require = createRequire(import.meta.url);
let cachedChartJs: string | null = null;

function loadChartJs(): string {
  if (cachedChartJs !== null) return cachedChartJs;
  const bundlePath = join(dirname(require.resolve('chart.js')), 'chart.umd.min.js');
  cachedChartJs = readFileSync(bundlePath, 'utf8').replace(/<\/script/gi, '<\\/script');
  return cachedChartJs;
}

export function usesChart(html: string): boolean {
  return /\bChart\b/.test(html);
}

export function cardDocument(
  html: string,
  {
    theme = 'dark',
    accent = null,
    scripts = true,
  }: { theme?: string; accent?: unknown; scripts?: boolean } = {},
): string {
  const t: CardTheme = CARD_THEMES[theme as keyof typeof CARD_THEMES] ?? CARD_THEMES.dark;
  const color = typeof accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : t.fg;
  const chartVars = t.chart.map((hex, i) => `--br-chart-${i + 1}:${hex}`).join(';');
  const tokens = `:root{color-scheme:${theme === 'light' ? 'light' : 'dark'};--br-bg:${t.bg};--br-card:${t.card};--br-surface:${t.surface};--br-fg:${t.fg};--br-muted:${t.muted};--br-border:${t.border};--br-accent:${color};--br-primary:${t.primary};--br-positive:${t.positive};--br-warning:${t.warning};--br-danger:${t.danger};--br-info:${t.info};${chartVars};--br-font:${FONT};--br-mono:${MONO};--br-radius:10px}`;
  const chartTag =
    scripts && usesChart(html)
      ? `<script>${loadChartJs()}</script><script>${CHART_DEFAULTS}</script>`
      : '';
  return `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${scripts ? CARD_META_CSP : CARD_META_CSP_SCRIPTLESS}"><meta http-equiv="x-dns-prefetch-control" content="off"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${tokens}${BASE_STYLES}</style><script>${HEIGHT_REPORTER}</script>${scripts ? `<script>${INTERACTION_REPORTER}</script>${chartTag}` : ''}</head><body>${html}</body></html>`;
}

const callIn = (message: PiMessage | null | undefined, callId: string) =>
  message?.role === 'assistant' &&
  Array.isArray(message.content) &&
  message.content.find((block) => block?.type === 'toolCall' && block.id === callId);

export function findCard<Entry extends PiEntry>(
  entries: readonly Entry[] | null | undefined,
  callId: unknown,
  { redact = null }: { redact?: Redactor | null } = {},
): FoundCard<Entry> | null {
  if (typeof callId !== 'string' || !callId) return null;
  const list: readonly Entry[] = Array.isArray(entries) ? entries : [];
  const entry = list.find(
    (item) => Array.isArray(item?.model) && item.model.some((message) => callIn(message, callId)),
  );
  const call =
    entry &&
    (entry.model!.map((message) => callIn(message, callId)).find(Boolean) as CardCall | undefined);
  if (!call || call.name !== 'show_html') return null;
  const result = list
    .flatMap((item) => (Array.isArray(item?.model) ? item.model : []))
    .find((m) => m?.role === 'toolResult' && m.toolCallId === callId);
  if (!result || result.isError) return null;
  try {
    showHtml(call.arguments, { redact });
  } catch {
    return null;
  }
  return { title: call.arguments.title.trim(), html: call.arguments.html, entry };
}

export function annotateScriptlessCards<Entry extends PiEntry>(
  entries: Entry[],
  trust: { marked(entry: Entry): unknown } | null | undefined,
): Entry[] {
  if (!trust) return entries;
  const calls = new Set<string | undefined>();
  for (const entry of entries) {
    const ids = (entry?.model ?? [])
      .flatMap((message) =>
        message?.role === 'assistant' && Array.isArray(message.content) ? message.content : [],
      )
      .filter(
        (block) =>
          block?.type === 'toolCall' && block.name === 'show_html' && typeof block.id === 'string',
      )
      .map((block) => block.id);
    if (ids.length && trust.marked(entry)) for (const id of ids) calls.add(id);
  }
  if (!calls.size) return entries;
  return entries.map((entry) =>
    Array.isArray(entry?.model) &&
    entry.model.some((m) => m?.role === 'toolResult' && calls.has(m.toolCallId))
      ? {
          ...entry,
          model: entry.model.map((m) =>
            m?.role === 'toolResult' && calls.has(m.toolCallId) ? { ...m, scriptless: true } : m,
          ),
        }
      : entry,
  );
}
