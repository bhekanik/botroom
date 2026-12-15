import { parse, serialize, defaultTreeAdapter as tree } from 'parse5';
import type { DefaultTreeAdapterTypes, html } from 'parse5';

type Element = DefaultTreeAdapterTypes.Element;
type Holder = {
  content?: DefaultTreeAdapterTypes.DocumentFragment;
  childNodes?: DefaultTreeAdapterTypes.ChildNode[];
};

const TREE = 'https://tree.invalid/_c/t/';
const OPTIONS = Object.freeze({ scriptingEnabled: false });
const KEPT_LINK = new Set(['stylesheet', 'icon', 'shortcut']);
const EMBEDS = new Set(['iframe', 'frame', 'frameset', 'object', 'embed']);
const HTML_NS = 'http://www.w3.org/1999/xhtml' as html.NS.HTML;
const SVG_NS = 'http://www.w3.org/2000/svg' as html.NS.SVG;

export function staysInTree(value: unknown, file = 'index.html'): boolean {
  if (typeof value !== 'string') return false;
  let base: URL;
  try {
    base = new URL(file.split('/').map(encodeURIComponent).join('/'), TREE);
  } catch {
    return false;
  }
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return false;
  }
  return url.origin === 'https://tree.invalid' && url.pathname.startsWith('/_c/t/');
}

const attr = (node: Element, name: string) => node.attrs?.find((a) => a.name === name)?.value;
const setAttr = (node: Element, name: string, value: string) => {
  const found = node.attrs.find((a) => a.name === name);
  if (found) found.value = value;
  else node.attrs.push({ name, value });
};
const dropAttr = (node: Element, name: string) => {
  node.attrs = node.attrs.filter((a) => a.name !== name);
};
const hrefOf = (node: Element) => attr(node, 'href') ?? attr(node, 'xlink:href');

function children(node: Holder): Element[] {
  return (node.content ? tree.getChildNodes(node.content) : (node.childNodes ?? [])) as Element[];
}

function rewriteNode(node: Holder, file: string): number {
  let changes = 0;
  for (const child of [...children(node)]) {
    const name = tree.isElementNode(child) ? child.tagName : null;
    if (name) {
      const html = child.namespaceURI === HTML_NS,
        svg = child.namespaceURI === SVG_NS;
      if (html && (name === 'base' || EMBEDS.has(name))) {
        tree.detachNode(child);
        changes++;
        continue;
      }
      if (
        html &&
        name === 'meta' &&
        String(attr(child, 'http-equiv') ?? '')
          .trim()
          .toLowerCase() === 'refresh'
      ) {
        tree.detachNode(child);
        changes++;
        continue;
      }
      if (html && name === 'link') {
        const rel = String(attr(child, 'rel') ?? '')
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        const allowed =
          rel.length > 0 &&
          rel.every((token) => KEPT_LINK.has(token)) &&
          (rel.includes('stylesheet') || rel.includes('icon'));
        if (!allowed || !staysInTree(attr(child, 'href') ?? '', file)) {
          tree.detachNode(child);
          changes++;
          continue;
        }
        for (const extra of ['imagesrcset', 'imagesizes'])
          if (attr(child, extra) !== undefined) {
            dropAttr(child, extra);
            changes++;
          }
      }
      if (
        svg &&
        (name === 'animate' || name === 'set') &&
        /^(xlink:)?href$/i.test(String(attr(child, 'attributeName') ?? ''))
      ) {
        tree.detachNode(child);
        changes++;
        continue;
      }
      if (attr(child, 'ping') !== undefined) {
        dropAttr(child, 'ping');
        changes++;
      }
      if ((html && (name === 'a' || name === 'area')) || (svg && name === 'a')) {
        const href = hrefOf(child);
        if (href !== undefined && !staysInTree(href, file) && !/^\s*#/.test(href)) {
          changes += inert(child, href, svg);
          continue;
        }
        if (attr(child, 'target') !== undefined) {
          dropAttr(child, 'target');
          changes++;
        }
      }
    }
    changes += rewriteNode(child, file);
  }
  return changes;
}

function inert(node: Element, address: string, svg: boolean): number {
  const parent = tree.getParentNode(node);
  if (!parent) return 0;
  const shown = address
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .trim()
    .slice(0, 500);
  if (node.tagName === 'area') {
    tree.detachNode(node);
    return 1;
  }
  const replacement = tree.createElement(svg ? 'g' : 'span', svg ? SVG_NS : HTML_NS, [
    { name: 'class', value: 'botroom-inert-link' },
    { name: 'title', value: shown },
  ]);
  for (const child of [...tree.getChildNodes(node)]) {
    tree.detachNode(child);
    tree.appendChild(replacement, child);
  }
  if (!svg) tree.insertText(replacement, ` (${shown})`);
  tree.insertBefore(parent, replacement, node);
  tree.detachNode(node);
  return 1;
}

export function rewriteMarkedFile(
  source: string,
  { file = 'index.html' }: { file?: string } = {},
): string {
  let text = source;
  for (let pass = 0; pass < 4; pass++) {
    const document = parse(text, OPTIONS);
    const changes = rewriteNode(document, file);
    text = serialize(document, OPTIONS).replaceAll('&nbsp;', '&#160;');
    if (changes === 0) return text;
  }
  throw new Error('The page could not be made safe to publish after reading outside content.');
}

const REPORTER = String.raw`(function(){var port=null,m=/^(.*?\/_c\/[^\/]+\/)/.exec(location.href),root=m?m[1]:null,here=location.href.split('#')[0];
function post(x){if(port)port.postMessage(x);}
function send(){var h=Math.ceil(document.documentElement.getBoundingClientRect().height);if(h>0)post({type:'height',height:h});}
addEventListener('message',function(e){if(e.source===parent&&e.data&&e.data.type==='botroom-page-port'&&e.ports&&e.ports[0]&&!port){port=e.ports[0];send();}});
try{new ResizeObserver(send).observe(document.documentElement);}catch(x){}
addEventListener('keydown',function(e){if(e.key==='Escape')post({type:'escape'});});
document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(!a)return;var u;try{u=new URL(a.getAttribute('href'),document.baseURI);}catch(x){e.preventDefault();return;}
if(u.href.split('#')[0]===here||(root&&u.href.indexOf(root)===0))return;
e.preventDefault();post({type:'link',href:u.href});},true);})();`;

export function withReporter(source: string): string {
  const document = parse(source, { scriptingEnabled: true });
  const html = children(document).find(
    (node) => tree.isElementNode(node) && node.tagName === 'html',
  );
  const head =
    html && children(html).find((node) => tree.isElementNode(node) && node.tagName === 'head');
  if (!head) return source;
  const script = tree.createElement('script', HTML_NS, []);
  tree.insertText(script, REPORTER);
  const first = children(head)[0];
  if (first) tree.insertBefore(head, script, first);
  else tree.appendChild(head, script);
  return serialize(document, { scriptingEnabled: true });
}
