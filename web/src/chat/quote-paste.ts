export const isMultiLine = (pasted: string): boolean =>
  /[\r\n]/.test(pasted.replace(/(?:\r\n|\r|\n)+$/, ''));

export function quoteBlock(pasted: string): string {
  return pasted
    .replace(/(?:\r\n|\r|\n)+$/, '')
    .split(/\r\n|\r|\n/)
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n');
}

export function pasteQuoted(
  value: string,
  start: number,
  end: number,
  pasted: string,
): { value: string; caret: number } {
  const before = value.slice(0, start),
    after = value.slice(end);
  const lead =
    before === '' || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const head = `${before}${lead}${quoteBlock(pasted)}\n\n`;
  return { value: head + after.replace(/^\n+/, ''), caret: head.length };
}
