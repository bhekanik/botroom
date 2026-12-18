const CARAMEL_PAUSE_ANY = /<p:(\d+)>/gi;
const ADJACENT_CARAMEL_PAUSES = /<p:(\d+)>(?:\s*<p:(\d+)>)+/gi;

const UNIT_WORDS: Record<string, string> = {
  ms: 'milliseconds',
  s: 'seconds',
  khz: 'kilohertz',
  hz: 'hertz',
  gib: 'gigabytes',
  gb: 'gigabytes',
  mib: 'megabytes',
  mb: 'megabytes',
  kib: 'kilobytes',
  kb: 'kilobytes',
  '%': 'percent',
};

function snapPauseMs(ms: number): 200 | 500 | 900 {
  if (ms <= 350) return 200;
  if (ms <= 700) return 500;
  return 900;
}

function collapseAdjacentPauses(text: string): string {
  return text.replace(ADJACENT_CARAMEL_PAUSES, (match) => {
    let longest = 200;
    for (const part of match.matchAll(CARAMEL_PAUSE_ANY)) {
      const value = Number(part[1]);
      if (Number.isFinite(value) && value > longest) longest = value;
    }
    return `<p:${snapPauseMs(longest)}>`;
  });
}

function expandNumbersAndUnitsForCaramel(text: string): string {
  let out = text;
  out = out.replace(/\bv(\d+(?:\.\d+)+)\b/gi, (_m, version: string) => {
    return `version ${version.split('.').join(' point ')}`;
  });
  out = out.replace(/\b(\d+)\.(\d+)\.(\d+)\b/g, '$1 point $2 point $3');
  out = out.replace(
    /(?<![-\d])(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)(?![-\d])(?:\s*(ms|kHz|Hz|GiB|MiB|KiB|GB|MB|KB|%)\b|\s*(%))?/gi,
    (_m, start: string, end: string, unitA?: string, unitB?: string) => {
      const unitKey = (unitA ?? unitB ?? '').toLowerCase();
      const spokenUnit = unitKey ? ` ${UNIT_WORDS[unitKey] ?? unitKey}` : '';
      return `${start} to ${end}${spokenUnit}`;
    },
  );
  out = out.replace(/\b(\d+(?:\.\d+)?)\s*%/g, '$1 percent');
  out = out.replace(
    /\b(\d+(?:\.\d+)?)\s*(ms|kHz|Hz|GiB|MiB|KiB|GB|MB|KB)\b/g,
    (_m, amount: string, unit: string) => {
      const spokenUnit = UNIT_WORDS[unit.toLowerCase()] ?? unit;
      return `${amount} ${spokenUnit}`;
    },
  );
  out = out.replace(/\b24\/7\b/g, '24 7');
  return out;
}

export function stripCaramelAnnotations(text: string): string {
  return text
    .replace(CARAMEL_PAUSE_ANY, ' ')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .trim();
}

export function formatTextForCaramel(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return '';
  let out = normalized.replace(CARAMEL_PAUSE_ANY, (_m, ms: string) => {
    const parsed = Number(ms);
    return Number.isFinite(parsed) ? `<p:${snapPauseMs(parsed)}>` : '';
  });
  out = expandNumbersAndUnitsForCaramel(out);
  out = out.replace(/\n[ \t]*\n+/g, ' <p:500> ');
  out = out.replace(/\n+/g, ' <p:200> ');
  out = collapseAdjacentPauses(out);
  out = out.replace(/^(?:\s*<p:\d+>\s*)+/i, '').replace(/(?:\s*<p:\d+>\s*)+$/i, '');
  out = out.replace(/[ \t]{2,}/g, ' ').trim();
  return out;
}
