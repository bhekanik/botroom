import { fnv1a } from '../src/faces/face-spec';

type Export = { html: string; faces: Record<string, string> };

declare global {
  interface Window {
    __exportArtboard?: () => Export;
  }
}

const FONT = "'Geist', ui-sans-serif, system-ui, sans-serif";
const KEEP_TAGS = new Set([
  'button',
  'h1',
  'h2',
  'p',
  'nav',
  'aside',
  'main',
  'header',
  'figure',
  'figcaption',
]);

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const px = (n: number) => `${Math.round(n * 10) / 10}px`;

function hidden(el: Element, cs: CSSStyleDeclaration): boolean {
  if (cs.display === 'none' || cs.visibility === 'hidden') return true;
  if ((el as HTMLElement).hidden) return true;
  if (Number(cs.opacity) === 0) return true;
  if (el.classList.contains('sr-only')) return true;
  const r = el.getBoundingClientRect();
  return r.width === 0 && r.height === 0 && el.children.length === 0;
}

function boxStyle(el: Element, cs: CSSStyleDeclaration, rect: DOMRect, parent: DOMRect): string[] {
  const out = [
    'position: absolute',
    `left: ${px(rect.left - parent.left)}`,
    `top: ${px(rect.top - parent.top)}`,
    `width: ${px(rect.width)}`,
    `height: ${px(rect.height)}`,
    'margin: 0',
    'padding: 0',
    'box-sizing: border-box',
  ];
  const isButton = el.tagName.toLowerCase() === 'button';
  if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)')
    out.push(`background-color: ${cs.backgroundColor}`);
  else if (isButton) out.push('background-color: transparent', 'appearance: none');
  if (cs.backgroundImage && cs.backgroundImage !== 'none' && !cs.backgroundImage.includes('url('))
    out.push(`background-image: ${cs.backgroundImage}`);
  const radii = [
    cs.borderTopLeftRadius,
    cs.borderTopRightRadius,
    cs.borderBottomRightRadius,
    cs.borderBottomLeftRadius,
  ];
  if (radii.some((r) => r && r !== '0px')) out.push(`border-radius: ${radiusOf(radii)}`);
  for (const side of ['Top', 'Right', 'Bottom', 'Left'] as const) {
    const width = cs.getPropertyValue(`border-${side.toLowerCase()}-width`);
    const style = cs.getPropertyValue(`border-${side.toLowerCase()}-style`);
    if (width !== '0px' && style !== 'none')
      out.push(
        `border-${side.toLowerCase()}: ${width} ${style} ${cs.getPropertyValue(`border-${side.toLowerCase()}-color`)}`,
      );
    else out.push(`border-${side.toLowerCase()}: 0`);
  }
  if (cs.boxShadow && cs.boxShadow !== 'none') out.push(`box-shadow: ${cs.boxShadow}`);
  if (Number(cs.opacity) < 1) out.push(`opacity: ${cs.opacity}`);
  if (cs.overflow === 'hidden' || cs.overflowX === 'hidden' || cs.overflowX === 'clip')
    out.push('overflow: hidden');
  if (cs.zIndex !== 'auto' && el !== document.querySelector('[data-artboard]'))
    out.push(`z-index: ${cs.zIndex}`);
  if (cs.isolation === 'isolate') out.push('isolation: isolate');
  if (isButton) out.push('cursor: pointer', 'font: inherit', 'color: inherit', 'text-align: left');
  return out;
}

function radiusOf(corners: string[]): string {
  const h: string[] = [];
  const v: string[] = [];
  for (const corner of corners) {
    const [a, b] = corner.split(' ');
    h.push(a ?? '0px');
    v.push(b ?? a ?? '0px');
  }
  return h.join(' ') === v.join(' ') ? h.join(' ') : `${h.join(' ')} / ${v.join(' ')}`;
}

function textSpans(el: Element, cs: CSSStyleDeclaration, rect: DOMRect): string {
  let out = '';
  for (const node of el.childNodes) {
    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const r = range.getBoundingClientRect();
    if (!r.width) continue;
    const width = Math.min(r.width, rect.right - r.left);
    const truncated = width < r.width - 0.5;
    const style = [
      'position: absolute',
      `left: ${px(r.left - rect.left)}`,
      `top: ${px(r.top - rect.top)}`,
      `width: ${px(width + (truncated ? 0 : 1))}`,
      `height: ${px(r.height)}`,
      'margin: 0',
      'white-space: nowrap',
      `font-family: ${FONT}`,
      `font-size: ${cs.fontSize}`,
      `font-weight: ${cs.fontWeight}`,
      `line-height: ${px(r.height)}`,
      `letter-spacing: ${cs.letterSpacing === 'normal' ? 'normal' : cs.letterSpacing}`,
      `color: ${cs.color}`,
    ];
    if (truncated) style.push('overflow: hidden', 'text-overflow: ellipsis');
    out += `<span style="${style.join('; ')}">${esc(node.textContent.trim())}</span>`;
  }
  return out;
}

function cleanFace(svg: SVGSVGElement): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const originals = [svg, ...svg.querySelectorAll('*')];
  const copies = [clone, ...clone.querySelectorAll('*')];
  copies.forEach((node, i) => {
    const original = originals[i] as SVGElement;
    const opacity = original.style?.opacity;
    for (const attr of [...node.attributes]) {
      if (
        attr.name === 'style' ||
        attr.name === 'class' ||
        attr.name.startsWith('data-') ||
        attr.name.startsWith('aria-') ||
        attr.name === 'role'
      )
        node.removeAttribute(attr.name);
    }
    if (opacity && opacity !== '1') node.setAttribute('opacity', opacity);
  });
  for (const g of [...clone.querySelectorAll('g')])
    if (!g.childNodes.length && !g.attributes.length) g.remove();
  clone.removeAttribute('width');
  clone.removeAttribute('height');
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return clone.outerHTML;
}

function genericSvg(svg: SVGSVGElement, rect: DOMRect, parent: DOMRect): string {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const originals = [svg, ...svg.querySelectorAll('*')];
  const copies = [clone, ...clone.querySelectorAll('*')];
  copies.forEach((node, i) => {
    const cs = getComputedStyle(originals[i]!);
    for (const attr of [...node.attributes])
      if (attr.name === 'class' || attr.name === 'style' || attr.name.startsWith('data-'))
        node.removeAttribute(attr.name);
    if (i === 0) return;
    if (cs.fill && cs.fill !== 'none') node.setAttribute('fill', cs.fill);
    else node.setAttribute('fill', 'none');
    if (cs.stroke && cs.stroke !== 'none') {
      node.setAttribute('stroke', cs.stroke);
      node.setAttribute('stroke-width', cs.strokeWidth);
      node.setAttribute('stroke-linecap', cs.strokeLinecap);
      node.setAttribute('stroke-linejoin', cs.strokeLinejoin);
    }
  });
  clone.setAttribute('aria-hidden', 'true');
  clone.setAttribute('width', String(Math.round(rect.width * 10) / 10));
  clone.setAttribute('height', String(Math.round(rect.height * 10) / 10));
  clone.setAttribute(
    'style',
    `position: absolute; left: ${px(rect.left - parent.left)}; top: ${px(rect.top - parent.top)}; overflow: visible`,
  );
  return clone.outerHTML;
}

function exportArtboard(): Export {
  const root = document.querySelector<HTMLElement>('[data-artboard]');
  if (!root) throw new Error('No [data-artboard] on the page');
  const faces: Record<string, string> = {};
  const rootRect = root.getBoundingClientRect();

  const walk = (el: Element, parent: DOMRect): string => {
    const cs = getComputedStyle(el);
    if (hidden(el, cs)) return '';
    const rect = el.getBoundingClientRect();

    if (el instanceof SVGSVGElement) {
      const isFace = el.getAttribute('viewBox')?.startsWith('-15 -15');
      if (!isFace) return genericSvg(el, rect, parent);
      const markup = cleanFace(el);
      const owner = el.closest('[data-bot]')?.getAttribute('data-bot') ?? 'face';
      const key = `${owner}-${el.getAttribute('data-state') ?? 'idle'}-${fnv1a(markup).toString(36)}`;
      faces[key] = markup;
      const flipped = !!el.closest('.is-flipped');
      const style = [
        `position: absolute`,
        `left: ${px(rect.left - parent.left)}`,
        `top: ${px(rect.top - parent.top)}`,
        `width: ${px(rect.width)}`,
        `height: ${px(rect.height)}`,
        'overflow: visible',
      ];
      if (flipped) style.push('transform: scaleX(-1)');
      const dim = el.closest('.is-dim') ? '; opacity: 0.42' : '';
      return `<img src="./faces/${key}.svg" alt="" style="${style.join('; ')}${dim}">`;
    }

    const own = el.tagName.toLowerCase();
    const tag = KEEP_TAGS.has(own) ? own : 'div';
    const attrs: string[] = [];
    if (tag === 'button') attrs.push('type="button"');
    for (const name of ['aria-label', 'aria-current', 'aria-hidden']) {
      const value = el.getAttribute(name);
      if (value !== null) attrs.push(`${name}="${esc(value)}"`);
    }
    const name = el.getAttribute('data-part') ?? el.getAttribute('data-bot');
    if (name) attrs.push(`data-name="${esc(name)}"`);
    const style = boxStyle(el, cs, rect, el === root ? rect : parent);
    if (el === root) style.splice(1, 2, 'left: 0', 'top: 0');
    let inner = textSpans(el, cs, rect);
    for (const child of el.children) inner += walk(child, rect);
    return `<${tag} ${attrs.join(' ')} style="${style.join('; ')}">${inner}</${tag}>`;
  };

  return { html: walk(root, rootRect), faces };
}

export function installExporter() {
  window.__exportArtboard = exportArtboard;
}
