export function fenceSafe(value: unknown, max: number): string {
  const clean = String(value ?? '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ')
    .replace(/<(?=[\s/]*web_content)/gi, '&lt;')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}
