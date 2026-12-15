import { Marked } from 'marked';
import { fontFaceCss } from './pages-fonts.ts';

const SAFE_LINK = /^(https?:|mailto:|#)/i;
const SAFE_IMAGE = /^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i;
const escape = (value: unknown) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const FONT = "'Geist Variable', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
const MONO = "'Geist Mono Variable', ui-monospace, 'SF Mono', Menlo, Consolas, monospace";

const marked = new Marked({
  gfm: true,
  async: false,
  renderer: {
    html: () => '',
    link({ href, title, tokens }) {
      const text = this.parser.parseInline(tokens);
      if (!SAFE_LINK.test(String(href).trim())) return text;
      return `<a href="${escape(href)}"${title ? ` title="${escape(title)}"` : ''} rel="noreferrer noopener">${text}</a>`;
    },
    image({ href, title, text }) {
      if (!SAFE_IMAGE.test(String(href).trim())) return escape(text || '');
      return `<img src="${escape(href)}" alt="${escape(text)}"${title ? ` title="${escape(title)}"` : ''}>`;
    },
  },
});

const STYLE = `:root{color-scheme:light dark;--bg:#ffffff;--fg:#18181b;--muted:#66666e;--border:#e4e4e7;--card:#fafaf9;--accent:#18181b}
@media (prefers-color-scheme:dark){:root{--bg:#1b1b1f;--fg:#ededef;--muted:#9b9ba4;--border:#2e2e33;--card:#0f0f11;--accent:#ededef}}
html{background:var(--bg)}body{margin:0;color:var(--fg);font:16px/1.65 ${FONT};-webkit-text-size-adjust:100%}
main{max-width:44rem;margin:0 auto;padding:2.5rem 1.25rem 4rem;overflow-wrap:anywhere}
h1,h2,h3,h4{line-height:1.25;margin:2em 0 .6em;font-weight:600;letter-spacing:-.01em}h1{font-size:1.9rem;margin-top:0}h2{font-size:1.4rem}h3{font-size:1.15rem}
p,ul,ol,pre,blockquote,table{margin:0 0 1.1em}a{color:var(--accent);text-underline-offset:.15em}
code{font:.9em ${MONO};background:var(--card);border:1px solid var(--border);border-radius:5px;padding:.1em .35em}
pre{background:var(--card);border:1px solid var(--border);border-radius:8px;padding:.9em 1em;overflow:auto}pre code{background:none;border:0;padding:0}
blockquote{margin-left:0;padding-left:1em;border-left:3px solid var(--border);color:var(--muted)}
table{border-collapse:collapse;display:block;overflow-x:auto}th,td{border:1px solid var(--border);padding:.45em .7em;text-align:left}th{background:var(--card)}
img{max-width:100%;height:auto;border-radius:8px}hr{border:0;border-top:1px solid var(--border);margin:2em 0}`;

export function renderMarkdownPage({
  title,
  markdown,
  fonts = false,
}: {
  title: unknown;
  markdown: unknown;
  fonts?: boolean;
}): string {
  const body = marked.parse(String(markdown));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style>${fonts ? fontFaceCss() : ''}${STYLE}</style></head><body><main>${body}</main></body></html>`;
}
