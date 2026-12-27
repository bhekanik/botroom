import { posix } from 'node:path';
import { INTERPRETERS, RUNNERS } from './review-reasons.ts';

const executable =
  /^(?:~\/\.local\/bin\/|\/(?:usr\/(?:local\/)?bin|opt\/homebrew\/bin)\/)?[a-zA-Z][\w.-]*$/;
const outputToken =
  /(?:\s+|"[^"\\]*"|'[^'\\]*'|[(),:{}[\]=]|(?:print|list|dict|type|isinstance|str|int|bool|if|else|for|in|and|or|d|k|v|json\.loads|r\.(?:stdout|returncode)|\.(?:strip|items|replace|lower|__name__))\b)/y;

function outputOnly(statement: string) {
  if (!/^(?:print\s*\(|d\s*=\s*json\.loads\()/.test(statement)) return false;
  outputToken.lastIndex = 0;
  while (outputToken.lastIndex < statement.length) if (!outputToken.test(statement)) return false;
  return true;
}

export function pythonDiagnostic(code: string) {
  if (/[\\\r\n]/.test(code)) return;
  const lines = code.split(';').map((line) => line.trim());
  if (!/^import (?:json,\s*)?(?:os,\s*)?subprocess$/.test(lines.shift() ?? '')) return;
  const path = /^p\s*=\s*os\.path\.expanduser\((["'])(~\/\.local\/bin\/[\w.-]+)\1\)$/.exec(
    lines[0] ?? '',
  );
  if (path) {
    lines.shift();
    if (/^assert os\.access\(p,\s*os\.X_OK\)(?:,\s*(["'])[\w .-]+\1)?$/.test(lines[0] ?? ''))
      lines.shift();
  }
  const call =
    /^(?:r\s*=\s*)?subprocess\.run\(\[([^\]]+)\]((?:,\s*(?:(?:capture_output|text|check)=True|timeout=\d+))*)\)$/.exec(
      lines.shift() ?? '',
    );
  if (!call || !lines.every(outputOnly)) return;
  const [first, ...rest] = call[1]!.split(',').map((arg) => arg.trim());
  const binary = first === 'p' ? path?.[2] : /^(["'])([^"']+)\1$/.exec(first ?? '')?.[2];
  if (!binary || !executable.test(binary) || (binary.startsWith('~') && first !== 'p')) return;
  const name = posix.basename(binary);
  if (INTERPRETERS.has(name) || RUNNERS.has(name) || /^python[0-9.]+$/.test(name)) return;
  const args = rest.map((arg) => /^(["'])([\w-]+)\1$/.exec(arg)?.[2]);
  if (args.some((arg) => !arg)) return;
  const flags = args.join(' ');
  if (!/^(?:--version|doctor(?: -f json| --json)?)$/.test(flags)) return;
  return binary + ' ' + flags;
}
