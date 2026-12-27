import { ComputerError } from './computer-actions.ts';
import type { BrowseAction, BrowseOp, PageExpectation } from './computer-actions.ts';
import {
  COMPACT_CONTROLS,
  CONTROL_LABEL,
  COMPACT_SNAPSHOT,
  COMPACT_TEXT,
  DISMISS_COOKIES,
  RESOLVE_BOTH,
  RESOLVE_CLICK,
  RESOLVE_FILL,
  SIGN_IN_CODE,
  fillOneSnippet,
} from './computer-browse-snippets.ts';

export type BrowseOptions = { exact?: boolean; defaultDeny?: boolean };
export type BrowseDestination = { url: string; host: string };
export type BrowseStep = BrowseAction & { frameMs?: number };
export type Frame = { mimeType: 'image/jpeg'; data: string };
export type BrowseFailure = { ok: false; op: BrowseOp; error: string; url?: string };
export type BrowseControl = {
  tag: string;
  role: string | null;
  text: string;
  name: string | null;
};
type PageReached<Op extends BrowseOp> = {
  ok: true;
  op: Op;
  url: string | null;
  title: string | null;
  frame?: Frame;
  signIn?: true;
  text?: string;
  controls?: BrowseControl[];
  filled?: number;
  failed?: string[];
};
export type BrowseSuccess =
  | PageReached<'open' | 'click' | 'fill' | 'back'>
  | (PageReached<'read'> & {
      text: string;
      truncated: boolean;
      nextOffset?: number | null;
      links: string[];
      controls?: BrowseControl[];
    })
  | (PageReached<'locate'> & { control: string | null; fields: string[] | null })
  | { ok: true; op: 'secret_fill'; filled: true };
export type BrowseOutcome = BrowseSuccess | BrowseFailure;
type PageDraft = PageReached<Exclude<BrowseOp, 'secret_fill'>> & {
  control?: string | null;
  fields?: string[] | null;
  text?: string;
  truncated?: boolean;
  nextOffset?: number | null;
  links?: string[];
  controls?: BrowseControl[];
  signIn?: true;
  filled?: number;
  failed?: string[];
};
type BrowseEnvelope = {
  ok?: unknown;
  diagnostic?: unknown;
  text?: unknown;
  error?: { message?: unknown } | null;
  value?: unknown;
} | null;
type BrowseValue = {
  url?: unknown;
  title?: unknown;
  frame?: unknown;
  control?: unknown;
  fields?: unknown;
  text?: unknown;
  nextOffset?: unknown;
  links?: unknown;
  controls?: unknown;
  signIn?: unknown;
  filled?: unknown;
  failed?: unknown;
};

const MAX_TEXT = 10000;
const MAX_LINKS = 120;
const MAX_CONTROLS = 80;
const MAX_LINK_CHARS = 200;
const MAX_ERROR = 2000;
const MAX_URL = 2048;
export const BROWSE_LABELS_CAPABILITY = 'computer:browse-labels';
export const FRAME_STEPS = ['open', 'read', 'click', 'fill', 'back'];
export const MAX_FRAME_CHARS = 150_000;
const FRAME_QUALITY = 50;
export const FRAME_WAIT_MS = 2000;
const MIN_FRAME_WAIT_MS = 300;
const BROWSE_TEXT_LIMIT = 100_000;

const ipv4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const privateV4 = [
  /^0\./,
  /^10\./,
  /^127\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^2(2[4-9]|3\d|4\d|5[0-5])\./,
];
const privateV6 = /^(::1?|f[cd][0-9a-f]{0,2}:|fe[89ab][0-9a-f]:)/i;

export const privateHost: (host: string) => boolean = (host) => {
  const name = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name.endsWith('.local') ||
    name.endsWith('.internal')
  )
    return true;
  if (ipv4.test(name)) return privateV4.some((range) => range.test(name));
  if (name.includes(':')) return privateV6.test(name);
  return !name.includes('.');
};
export const exactHttpsHost: (host: unknown) => boolean = (host) =>
  typeof host === 'string' &&
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
    host,
  );

export function browseDestination(
  value: unknown,
  origins: readonly unknown[] = [],
  { exact = false, defaultDeny = false }: BrowseOptions = {},
): BrowseDestination {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_URL)
    throw new ComputerError('invalid_browse_url');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ComputerError('invalid_browse_url');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:')
    throw new ComputerError('browse_scheme_denied');
  if (url.username || url.password) throw new ComputerError('browse_credentials_denied');
  const host = url.hostname.toLowerCase();
  if (!host) throw new ComputerError('invalid_browse_url');
  if (privateHost(host)) throw new ComputerError('browse_private_host_denied');
  if (defaultDeny && !origins.length) throw new ComputerError('browse_origin_denied');
  if (origins.length) {
    const allowed = origins.some((entry) => {
      const origin = String(entry).trim().toLowerCase();
      if (exact)
        return origin.startsWith('*.')
          ? host !== origin.slice(2) && host.endsWith(`.${origin.slice(2)}`)
          : host === origin;
      const suffix = origin.replace(/^\*?\./, '.');
      return suffix.startsWith('.')
        ? host.endsWith(suffix)
        : host === suffix || host.endsWith(`.${suffix}`);
    });
    if (!allowed) throw new ComputerError('browse_origin_denied');
  }
  return { url: url.toString(), host };
}

const literal: (value: unknown) => string = (value) => JSON.stringify(value);
const MAX_CONTROL = 1000;
const MAX_FIELDS = 200;
const MAX_FIELD_NAME = 100;

const stateOf: (timeout: number) => string = (
  timeout,
) => `const stateOf = locator => locator.evaluate(el => {
  const path = [];
  for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
    let index = 1;
    for (let sibling = node.previousElementSibling; sibling; sibling = sibling.previousElementSibling) if (sibling.tagName === node.tagName) index++;
    path.unshift(node.tagName.toLowerCase() + ':nth-of-type(' + index + ')');
  }
  const form = el.form || el.closest('form');
  const fields = form ? Array.from(form.elements, field => String(field.getAttribute('name') || field.id || field.getAttribute('type') || field.tagName.toLowerCase()).slice(0, ${MAX_FIELD_NAME})).slice(0, ${MAX_FIELDS}) : null;
  return { control: path.join(' > ').slice(0, ${MAX_CONTROL}), fields };
}, null, { timeout: ${timeout} });`;

const checkExpected = (action: { expect?: PageExpectation }, timeout: number) =>
  !action.expect
    ? ''
    : `${stateOf(timeout)}
const expected = ${literal(action.expect)};
if (page.url() !== expected.url) throw new Error('browse_page_changed');
let state = { control: null, fields: null };
try { state = await stateOf(locator); } catch { state = { control: null, fields: null }; }
if (state.control !== expected.control || JSON.stringify(state.fields) !== JSON.stringify(expected.fields)) throw new Error('browse_page_changed');
`;

const frameCode: (ms: number) => string = (ms) =>
  ms < MIN_FRAME_WAIT_MS
    ? 'const withFrame = value => JSON.stringify(value);\n'
    : `const frame = await (async () => (await page.screenshot({ type: 'jpeg', quality: ${FRAME_QUALITY}, timeout: ${ms} })).toString('base64'))().catch(() => null);\n` +
      `const withFrame = value => { const both = frame && frame.length <= ${MAX_FRAME_CHARS} ? JSON.stringify({ ...value, frame }) : null; return both && both.length <= ${BROWSE_TEXT_LIMIT} ? both : JSON.stringify(value); };\n`;

export function browseScript(action: BrowseStep): string {
  const timeout = action.timeoutMs ?? 15_000;
  const navTimeout = Math.max(1500, Math.min(timeout - 5000, 8_000));
  const stepTimeout = Math.max(1500, Math.min(timeout - 5000, 4_500));
  const checkTimeout = Math.min(stepTimeout, 3000);
  switch (action.op) {
    case 'open':
      return `await page.goto(${literal(action.url)}, { waitUntil: 'domcontentloaded', timeout: ${navTimeout} });\nif (typeof page.waitForLoadState === 'function') await page.waitForLoadState('networkidle', { timeout: Math.min(${navTimeout}, 2000) }).catch(() => {});\n${DISMISS_COOKIES}\n${SIGN_IN_CODE}${COMPACT_SNAPSHOT}\n${frameCode(action.frameMs ?? FRAME_WAIT_MS)}return withFrame({ url: page.url(), title: await page.title(), signIn, ...snapFields });`;
    case 'read': {
      const offset = typeof action.offset === 'number' && action.offset > 0 ? action.offset : 0;
      return `${SIGN_IN_CODE}const page_ = await page.evaluate(() => {
  const vis = el => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
${CONTROL_LABEL}
  const formEls = [...document.querySelectorAll('input:not([type=hidden]),select,textarea,button,[role=button],[role=combobox],[role=radio],[role=checkbox],[role=textbox]')].filter(vis);
  const linkEls = [...document.querySelectorAll('a[href],[role=link]')].filter(vis);
  const seen = new Set();
  const ordered = [...formEls, ...linkEls].filter(el => { if (seen.has(el)) return false; seen.add(el); return true; });
  const controls = ordered
    .slice(0, ${MAX_CONTROLS})
    .map(el => ({
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || el.getAttribute('type') || null,
      text: labelFor(el).slice(0, 240),
      name: (el.getAttribute('name') || el.id || null) ? String(el.getAttribute('name') || el.id).slice(0, 60) : null,
    }))
    .filter(item => item.text || item.name);
  return {
    text: document.body ? document.body.innerText : '',
    links: [...document.querySelectorAll('a[href],area[href]')].map(el => el.href).filter(href => typeof href === 'string' && href.length <= ${MAX_LINK_CHARS}).slice(0, ${MAX_LINKS}),
    controls,
  };
});
const slice_ = page_.text.slice(${offset}, ${offset + MAX_TEXT + 1});
const nextOffset = page_.text.length > ${offset + MAX_TEXT} ? ${offset + MAX_TEXT} : null;
${frameCode(action.frameMs ?? FRAME_WAIT_MS)}return withFrame({ url: page.url(), title: await page.title(), signIn, text: slice_, nextOffset, links: page_.links, controls: page_.controls });`;
    }
    case 'locate': {
      const wait = Math.min(timeout, 3000);
      const resolve = action.step === 'fill' ? RESOLVE_FILL : RESOLVE_CLICK;
      const call = action.step === 'fill' ? 'resolveFill(target)' : 'resolveClick(target)';
      return `const target = ${literal(action.target)};\n${resolve}\nconst locator = await ${call};\n${stateOf(wait)}\nlet state = { control: null, fields: null };\ntry { state = await stateOf(locator); } catch { state = { control: null, fields: null }; }\nreturn JSON.stringify({ url: page.url(), title: await page.title(), control: state.control, fields: state.fields });`;
    }
    case 'click':
      return `const target = ${literal(action.target)};\n${RESOLVE_CLICK}\nconst locator = await resolveClick(target);\n${checkExpected(action, checkTimeout)}const before = page.context().pages().length;\ntry {\n  await locator.click({ timeout: ${stepTimeout} });\n} catch (clickErr) {\n  const hiddenInput = typeof locator.evaluate === 'function' ? await locator.evaluate(el => el.tagName === 'INPUT' && (el.type === 'radio' || el.type === 'checkbox'), null, { timeout: 1000 }).catch(() => false) : false;\n  if (!hiddenInput) throw clickErr;\n  await locator.click({ force: true, timeout: Math.min(${stepTimeout}, 2000) });\n}\nawait page.waitForTimeout(250);\nif (typeof page.waitForLoadState === 'function') await page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});\nconst pages = page.context().pages();\nconst popup = pages.length > before ? pages[pages.length - 1] : null;\nif (popup) {\n  await popup.waitForLoadState('domcontentloaded', { timeout: ${navTimeout} }).catch(() => {});\n  const opened = popup.url();\n  await popup.close().catch(() => {});\n  if (opened && !opened.startsWith('about:')) await page.goto(opened, { waitUntil: 'domcontentloaded', timeout: ${navTimeout} });\n}\n${COMPACT_SNAPSHOT}\n${frameCode(action.frameMs ?? FRAME_WAIT_MS)}return withFrame({ url: page.url(), title: await page.title(), ...snapFields });`;
    case 'fill':
      if (Array.isArray(action.fields) && action.fields.length) {
        const perFieldTimeout = Math.min(stepTimeout, 3000);
        return `const entries = ${literal(action.fields)};\n${RESOLVE_BOTH}\n${fillOneSnippet(perFieldTimeout)}\nlet filled = 0;\nconst failed = [];\nfor (const entry of entries) {\n  try {\n    if (entry.text.toLowerCase() === 'click') {\n      const clickLoc = await resolveClick(entry.target);\n      await clickLoc.click({ timeout: ${perFieldTimeout} }).catch(() => clickLoc.click({ force: true, timeout: 1500 }));\n      await page.waitForTimeout(250);\n    } else {\n      const locator = await resolveFill(entry.target);\n      await fillOne(locator, entry.text);\n    }\n    filled++;\n  } catch (err) {\n    failed.push(entry.target + ': ' + (err && err.message ? String(err.message).slice(0, 120) : 'failed'));\n  }\n}\nawait page.waitForTimeout(200);\nif (typeof page.waitForLoadState === 'function') await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});\n${COMPACT_SNAPSHOT}\n${frameCode(action.frameMs ?? FRAME_WAIT_MS)}return withFrame({ url: page.url(), title: await page.title(), filled, ...(failed.length ? { failed } : {}), ...snapFields });`;
      }
      return `const target = ${literal(action.target ?? '')};\nconst value = ${literal(action.text ?? '')};\n${RESOLVE_FILL}\nconst locator = await resolveFill(target);\n${checkExpected(action, checkTimeout)}${fillOneSnippet(stepTimeout)}\nawait fillOne(locator, value);\n${COMPACT_SNAPSHOT}\n${frameCode(action.frameMs ?? FRAME_WAIT_MS)}return withFrame({ url: page.url(), title: await page.title(), ...snapFields });`;
    case 'secret_fill':
      return `const target = ${literal(action.target)};\n${action.host ? `if (new URL(page.url()).hostname.toLowerCase().replace(/\\.$/, '') !== ${literal(action.host)}) throw new Error('secret_fill_host_changed');\n` : ''}const locator = target.startsWith('label=') ? page.getByLabel(target.slice(6), { exact: true }).first() : page.locator(target.startsWith('css=') ? target.slice(4) : target).first();\nawait locator.fill(${literal(action.secret)}, { timeout: ${timeout} });\nreturn JSON.stringify({ filled: true });`;
    case 'back':
      return `await page.goBack({ waitUntil: 'domcontentloaded', timeout: ${navTimeout} });\n${COMPACT_SNAPSHOT}\n${frameCode(action.frameMs ?? FRAME_WAIT_MS)}return withFrame({ url: page.url(), title: await page.title(), ...snapFields });`;
    default:
      throw new ComputerError('invalid_browse');
  }
}

export const frameOf: (data: unknown) => Frame | null = (data) =>
  typeof data === 'string' &&
  data.length >= 8 &&
  data.length <= MAX_FRAME_CHARS &&
  data.startsWith('/9j/') &&
  /^[A-Za-z0-9+/]+={0,2}$/.test(data)
    ? { mimeType: 'image/jpeg', data }
    : null;

const bounded = (value: unknown, limit: number) =>
  typeof value === 'string' ? value.slice(0, limit) : undefined;

export function browseControls(raw: unknown, limit = MAX_CONTROLS): BrowseControl[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, limit).flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const entry = item as Record<string, unknown>;
    const tag = bounded(entry.tag, 20) ?? '';
    const label = bounded(entry.text, 240) ?? '';
    const name = bounded(entry.name, 60) ?? null;
    if (!tag || (!label && !name)) return [];
    return [{ tag, role: bounded(entry.role, 30) ?? null, text: label, name }];
  });
}

export function compactFields(
  op: BrowseOp,
  value: { text?: unknown; controls?: unknown; filled?: unknown; failed?: unknown },
): Pick<PageDraft, 'text' | 'controls' | 'filled' | 'failed'> {
  if (op !== 'open' && op !== 'click' && op !== 'fill' && op !== 'back') return {};
  const text = bounded(value.text, COMPACT_TEXT);
  const controls = browseControls(value.controls, COMPACT_CONTROLS);
  const filled =
    op === 'fill' && Number.isInteger(value.filled) && (value.filled as number) >= 0
      ? (value.filled as number)
      : undefined;
  const failed =
    op === 'fill' && Array.isArray(value.failed)
      ? value.failed.slice(0, 15).map((entry) => String(entry).slice(0, 200))
      : [];
  return {
    ...(text ? { text } : {}),
    ...(controls.length ? { controls } : {}),
    ...(filled === undefined ? {} : { filled }),
    ...(failed.length ? { failed } : {}),
  };
}

export function browseUnavailable(message = ''): boolean {
  return /relay_unavailable|not connected|no browser|extension|ECONNREFUSED|ENOENT|command not found/i.test(
    message,
  );
}

function stepResult(envelope: NonNullable<BrowseEnvelope>): BrowseValue | null {
  if (envelope.value && typeof envelope.value === 'object' && !Array.isArray(envelope.value))
    return envelope.value as BrowseValue;
  const returned = typeof envelope.value === 'string' ? envelope.value : envelope.text;
  if (typeof returned !== 'string') return null;
  try {
    const value: unknown = JSON.parse(returned);
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as BrowseValue)
      : null;
  } catch {
    return null;
  }
}

export function browseOutcome(
  action: { op: BrowseOp },
  stdout: string,
  origins: readonly unknown[] = [],
  options: BrowseOptions = {},
): BrowseOutcome {
  let envelope: BrowseEnvelope;
  try {
    envelope = JSON.parse(stdout);
  } catch {
    return { ok: false, op: action.op, error: 'browse_protocol_error' };
  }
  if (!envelope || typeof envelope.ok !== 'boolean')
    return { ok: false, op: action.op, error: 'browse_protocol_error' };
  if (!envelope.ok) {
    if (envelope.diagnostic === 'execute-timeout')
      return { ok: false, op: action.op, error: 'browse_timeout' };
    const message = bounded(envelope.text ?? envelope.error?.message ?? '', MAX_ERROR) ?? '';
    if (/\bbrowse_page_changed\b/.test(message))
      return { ok: false, op: action.op, error: 'browse_page_changed' };
    return {
      ok: false,
      op: action.op,
      error: browseUnavailable(message) ? 'browse_unavailable' : message || 'browse_failed',
    };
  }
  const value = stepResult(envelope);
  if (!value) return { ok: false, op: action.op, error: 'browse_protocol_error' };
  const reached = typeof value.url === 'string' ? value.url.slice(0, MAX_URL) : '';
  const url = reached && !/^about:blank$/i.test(reached) ? reached : null;
  if (url) {
    try {
      browseDestination(url, origins, options);
    } catch {
      return { ok: false, op: action.op, error: 'browse_origin_denied', url };
    }
  }
  if (action.op === 'secret_fill') return { ok: true, op: 'secret_fill', filled: true };
  const result: PageDraft = {
    ok: true,
    op: action.op,
    url,
    title: bounded(value.title, 300) ?? null,
  };
  const frame = FRAME_STEPS.includes(action.op) ? frameOf(value.frame) : null;
  if (frame) result.frame = frame;
  if ((action.op === 'open' || action.op === 'read') && value.signIn === true) result.signIn = true;
  if (action.op === 'locate') {
    result.control = bounded(value.control, MAX_CONTROL) || null;
    result.fields = Array.isArray(value.fields)
      ? value.fields.slice(0, MAX_FIELDS).map((name) => String(name).slice(0, MAX_FIELD_NAME))
      : null;
  }
  if (action.op === 'read') {
    const text = bounded(value.text, MAX_TEXT) ?? '';
    result.text = text;
    result.truncated = (typeof value.text === 'string' ? value.text.length : 0) > MAX_TEXT;
    if (
      typeof value.nextOffset === 'number' &&
      Number.isInteger(value.nextOffset) &&
      value.nextOffset > 0
    )
      result.nextOffset = value.nextOffset;
    else if (result.truncated) result.nextOffset = MAX_TEXT;
    result.links = Array.isArray(value.links)
      ? value.links
          .filter((link) => typeof link === 'string' && link.length <= MAX_LINK_CHARS)
          .slice(0, MAX_LINKS)
      : [];
    const controls = browseControls(value.controls, MAX_CONTROLS);
    if (controls.length) result.controls = controls;
  } else Object.assign(result, compactFields(action.op, value));
  return result as BrowseSuccess;
}
