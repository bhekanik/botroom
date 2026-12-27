export const COMPACT_TEXT = 4500;
export const COMPACT_CONTROLS = 60;

export const SIGN_IN_CODE =
  "const signIn = await page.evaluate(() => [...document.querySelectorAll('input[type=password]')].some((el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')).catch(() => false);\n";

const FIRST_VISIBLE_FN = `const pickVisible = async (loc) => {
  if (!loc) return null;
  const countable = typeof loc.count === 'function' ? loc : (typeof loc.first === 'function' ? loc.first() : loc);
  const n = typeof countable.count === 'function' ? await countable.count().catch(() => 0) : 1;
  if (n === 0) return null;
  if (typeof loc.nth === 'function') {
    for (let i = 0; i < Math.min(n, 8); i++) {
      const item = loc.nth(i);
      if (typeof item.isVisible !== 'function' || (await item.isVisible().catch(() => false))) return item;
    }
    return null;
  }
  const first = typeof loc.first === 'function' ? loc.first() : loc;
  if (typeof first.isVisible === 'function') {
    return (await first.isVisible().catch(() => false)) ? first : null;
  }
  return first;
};`;

const DISPLAYED_DATE = `const displayedDate = async target => {
  if (!/^\\d{1,4}[-/. ](?:\\d{1,2}|[a-z]{3,9})[-/. ]\\d{1,4}$/i.test(target)) return null;
  const fields = page.locator('input:is(:not([type]),[type=text],[type=date]):visible');
  const indices = await fields.evaluateAll((items, date) => items.flatMap((item, index) => item.value === date ? [index] : []), target);
  if (indices.length > 1) throw new Error('More than one date field shows this date. Use its label or CSS selector.');
  return indices.length ? fields.nth(indices[0]) : null;
};`;

const RESOLVE_CLICK_BODY = `const resolveClick = async (target) => {
  const date = await displayedDate(target);
  if (date) return date;
  const isText = target.startsWith('text=');
  const clean = target.startsWith('label=') ? target.slice(6) : isText ? target.slice(5) : target;
  const rawInitial = target.startsWith('css=') ? page.locator(target.slice(4)) : target.startsWith('label=') ? page.getByLabel(clean, { exact: true }) : page.getByText(clean, { exact: true });
  const initial = typeof rawInitial.first === 'function' ? rawInitial.first() : rawInitial;
  if (target.startsWith('css=')) return (await pickVisible(rawInitial)) || initial;
  const hitInitial = await pickVisible(rawInitial);
  if (hitInitial) return hitInitial;
  const fallbacks = [
    typeof page.getByRole === 'function' ? page.getByRole('button', { name: clean }) : null,
    typeof page.getByRole === 'function' ? page.getByRole('link', { name: clean }) : null,
    typeof page.getByRole === 'function' ? page.getByRole('radio', { name: clean }) : null,
    typeof page.getByRole === 'function' ? page.getByRole('checkbox', { name: clean }) : null,
    typeof page.getByText === 'function' ? page.getByText(clean) : null,
    typeof page.getByLabel === 'function' ? page.getByLabel(clean) : null,
  ].filter(Boolean);
  for (const candidate of fallbacks) {
    const hit = await pickVisible(candidate);
    if (hit) return hit;
  }
  if (typeof initial.count === 'function' && (await initial.count().catch(() => 0)) > 0) return initial;
  for (const candidate of fallbacks) {
    const first = typeof candidate.first === 'function' ? candidate.first() : candidate;
    if (typeof first.count === 'function' && (await first.count().catch(() => 0)) > 0) return first;
  }
  return initial;
};`;

const RESOLVE_FILL_BODY = `const resolveFill = async (target) => {
  const date = await displayedDate(target);
  if (date) return date;
  const isName = target.startsWith('name=');
  const clean = target.startsWith('label=') ? target.slice(6) : target.startsWith('css=') ? target.slice(4) : isName ? target.slice(5) : target;
  const safeAttr = clean.replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"');
  const rawInitial = target.startsWith('label=') ? page.getByLabel(clean, { exact: true }) : isName ? page.locator('[name="' + safeAttr + '"]') : page.locator(clean);
  const initial = typeof rawInitial.first === 'function' ? rawInitial.first() : rawInitial;
  const hitInitial = await pickVisible(rawInitial);
  if (hitInitial) return hitInitial;
  const fallbacks = [
    !target.startsWith('css=') && !isName && typeof page.locator === 'function' ? page.locator('[name="' + safeAttr + '"]') : null,
    !target.startsWith('css=') && /^[A-Za-z_][A-Za-z0-9_:-]*$/.test(clean) && typeof page.locator === 'function' ? page.locator('#' + clean) : null,
    typeof page.getByLabel === 'function' ? page.getByLabel(clean) : null,
    typeof page.getByPlaceholder === 'function' ? page.getByPlaceholder(clean) : null,
  ].filter(Boolean);
  for (const candidate of fallbacks) {
    const hit = await pickVisible(candidate);
    if (hit) return hit;
  }
  if (typeof initial.count === 'function' && (await initial.count().catch(() => 0)) > 0) return initial;
  for (const candidate of fallbacks) {
    const first = typeof candidate.first === 'function' ? candidate.first() : candidate;
    if (typeof first.count === 'function' && (await first.count().catch(() => 0)) > 0) return first;
  }
  return initial;
};`;

export const RESOLVE_CLICK = `${FIRST_VISIBLE_FN}\n${DISPLAYED_DATE}\n${RESOLVE_CLICK_BODY}`;
export const RESOLVE_FILL = `${FIRST_VISIBLE_FN}\n${DISPLAYED_DATE}\n${RESOLVE_FILL_BODY}`;
export const RESOLVE_BOTH = `${FIRST_VISIBLE_FN}\n${DISPLAYED_DATE}\n${RESOLVE_FILL_BODY}\n${RESOLVE_CLICK_BODY}`;

export const DISMISS_COOKIES = `if (typeof page.evaluate === 'function') {
  const clickedCookie = await page.evaluate(() => {
    if (!document || !document.querySelector) return false;
    const vis = el => el && el.getClientRects && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const byId = ['#onetrust-accept-btn-handler', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll', 'button[id*="accept"][id*="cookie" i]'];
    for (const sel of byId) {
      const btn = document.querySelector(sel);
      if (vis(btn) && typeof btn.click === 'function') { btn.click(); return true; }
    }
    const re = /^(accept all cookies|accept cookies|accept all|agree and proceed|allow all cookies|i accept)$/i;
    for (const btn of document.querySelectorAll('button,[role=button]')) {
      const txt = String(btn.innerText || btn.textContent || '').replace(/\\s+/g, ' ').trim();
      if (re.test(txt) && vis(btn) && typeof btn.click === 'function') { btn.click(); return true; }
    }
    return false;
  }).catch(() => false);
  if (clickedCookie && typeof page.waitForTimeout === 'function') await page.waitForTimeout(250);
}`;

export const CONTROL_LABEL = `  const labelFor = el => {
    const lbl = el.labels && el.labels[0] ? el.labels[0].innerText : '';
    const type = (el.getAttribute('type') || '').toLowerCase();
    const caption = ['submit', 'button', 'reset'].includes(type) ? el.value : '';
    const raw = lbl || el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || caption || '';
    const base = String(raw).replace(/\\s+/g, ' ').trim().slice(0, 100);
    if (el.tagName.toLowerCase() === 'select') {
      const opts = [...el.options].map(o => String(o.text || o.value || '').trim()).filter(Boolean).slice(0, 12);
      return (base ? base + ' ' : '') + '[select: ' + opts.join(' | ') + ']';
    }
    if (el.tagName.toLowerCase() === 'input' && (type === 'checkbox' || type === 'radio')) {
      return (base || el.value || type) + (el.checked ? ' [checked]' : ' [unchecked]');
    }
    if (el.tagName.toLowerCase() === 'input' && (type === 'date' || (['', 'text', 'number', 'tel'].includes(type) && /\\b(?:date|day|month|year)\\b/i.test(base)))) {
      const current = el.value.trim();
      if (!current) return base + ' [empty]';
      if (current !== base && /^[0-9. /-]{1,12}$/.test(current)) return base + ' [' + current + ']';
    }
    return base;
  };`;

export const COMPACT_SNAPSHOT = `const snap = typeof page.evaluate === 'function' ? await page.evaluate(() => {
  if (!document || !document.body || typeof document.body.innerText !== 'string') return null;
  const vis = el => el.getClientRects && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
${CONTROL_LABEL}
  const formEls = [...document.querySelectorAll('input:not([type=hidden]),select,textarea,button,[role=button],[role=combobox],[role=radio],[role=checkbox],[role=textbox]')].filter(vis);
  const linkEls = [...document.querySelectorAll('a[href],[role=link]')].filter(vis);
  const seen = new Set();
  const ordered = [...formEls, ...linkEls].filter(el => { if (seen.has(el)) return false; seen.add(el); return true; });
  const controls = ordered.slice(0, ${COMPACT_CONTROLS}).map(el => ({
    tag: el.tagName.toLowerCase(),
    role: el.getAttribute('role') || el.getAttribute('type') || null,
    text: labelFor(el).slice(0, 240),
    name: (el.getAttribute('name') || el.id || null) ? String(el.getAttribute('name') || el.id).slice(0, 60) : null,
  })).filter(item => item.text || item.name);
  return { text: document.body.innerText.slice(0, ${COMPACT_TEXT}), controls };
}).catch(() => null) : null;
const snapFields = snap && typeof snap === 'object' && typeof snap.text === 'string' && Array.isArray(snap.controls) ? { text: snap.text, controls: snap.controls } : {};`;

export const fillOneSnippet = (stepTimeout: number) => `const fillOne = async (locator, value) => {
  const info = typeof locator.evaluate === 'function' ? await locator.evaluate(el => ({ tag: el.tagName.toLowerCase(), type: (el.getAttribute('type') || '').toLowerCase(), readOnly: Boolean(el.readOnly), options: el.tagName.toLowerCase() === 'select' ? [...el.options].map(o => ({ value: o.value, label: String(o.text || '').trim() })) : [] }), null, { timeout: Math.min(${stepTimeout}, 2000) }).catch(() => null) : null;
  if (info && info.tag === 'select') {
    const lower = value.toLowerCase();
    const fuzzy = info.options.find(o => o.label.toLowerCase() === lower || o.value.toLowerCase() === lower) || info.options.find(o => o.label.toLowerCase().includes(lower));
    await locator.selectOption(fuzzy ? fuzzy.value : { label: value }, { timeout: ${stepTimeout} }).catch(() => locator.selectOption(value, { timeout: ${stepTimeout} }));
  } else if (info && info.tag === 'input' && (info.type === 'checkbox' || info.type === 'radio')) {
    const off = ['false', 'off', 'no', '0', 'unchecked'].includes(value.toLowerCase());
    if (off && info.type === 'checkbox') await locator.uncheck({ force: true, timeout: ${stepTimeout} });
    else await locator.check({ force: true, timeout: ${stepTimeout} }).catch(() => locator.click({ force: true, timeout: ${stepTimeout} }));
  } else if (info && (info.tag === 'button' || info.tag === 'label')) {
    await locator.click({ force: true, timeout: ${stepTimeout} });
  } else if (info && info.tag === 'input' && info.readOnly && typeof locator.evaluate === 'function') {
    await locator.evaluate((el, val) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(el, val);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new Event('blur', { bubbles: true }));
    }, value, { timeout: ${stepTimeout} });
    if (typeof locator.inputValue === 'function' && await locator.inputValue({ timeout: ${stepTimeout} }) !== value) throw new Error('The form rejected this date. Click the field and choose the date in the calendar.');
  } else {
    await locator.fill(value, { timeout: ${stepTimeout} });
  }
};`;
