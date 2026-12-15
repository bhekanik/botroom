import DOMPurify from 'dompurify';

const SVG_OPTIONS = {
  USE_PROFILES: { svg: true, svgFilters: true },
  FORBID_TAGS: ['style', 'script', 'foreignObject'],
  FORBID_ATTR: ['style'],
};

function namespaceSvgIds(svg: string, prefix: string): string {
  const ids = new Set<string>();
  svg.replace(/\bid="([^"]+)"/g, (_, id: string) => {
    ids.add(id);
    return '';
  });
  if (ids.size === 0) return svg;
  let out = svg;
  for (const id of ids) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const next = `${prefix}-${id}`;
    out = out
      .replace(new RegExp(`\\bid="${escaped}"`, 'g'), `id="${next}"`)
      .replace(new RegExp(`url\\(#${escaped}\\)`, 'g'), `url(#${next})`)
      .replace(new RegExp(`\\b(xlink:)?href="#${escaped}"`, 'g'), `$1href="#${next}"`);
  }
  return out;
}

export function sanitizeMermaidSvg(rawSvg: string, idPrefix: string): string {
  const clean = DOMPurify.sanitize(rawSvg, SVG_OPTIONS);
  return namespaceSvgIds(clean, idPrefix);
}
