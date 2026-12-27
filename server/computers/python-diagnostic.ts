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

const PYTHON_DISALLOWED_PROBE_MODULES = new Set([
  'aiohttp',
  'asyncio',
  'builtins',
  'code',
  'ctypes',
  'ftplib',
  'http',
  'httpx',
  'imaplib',
  'importlib',
  'multiprocessing',
  'os',
  'paramiko',
  'pip',
  'pipx',
  'poplib',
  'pty',
  'requests',
  'runpy',
  'shutil',
  'smtplib',
  'socket',
  'socketserver',
  'ssl',
  'subprocess',
  'urllib',
  'urllib3',
  'venv',
  'webbrowser',
  'xmlrpc',
]);
const SAFE_PRINT_ARG =
  /^(?:"[^"\\\r\n]*"|'[^'\\\r\n]*'|[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)$/;

export function isLocalPythonProbe(program: string | undefined, args: string[]): boolean {
  if (!program || !/^python(?:3(?:\.\d+)?)?$/.test(program)) return false;
  if (args.length !== 2 || args[0] !== '-c') return false;
  const code = args[1] ?? '';
  if (!code.trim() || code.length > 300 || /[\\\r\n]/.test(code)) return false;
  const statements = code
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!statements.length || statements.length > 4) return false;
  let hasImportOrPrint = false;
  for (const stmt of statements) {
    const imp =
      /^import\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)*)$/.exec(
        stmt,
      );
    if (imp) {
      const roots = imp[1]!.split(',').map((name) => name.trim().split('.')[0]!.toLowerCase());
      if (roots.some((root) => PYTHON_DISALLOWED_PROBE_MODULES.has(root))) return false;
      hasImportOrPrint = true;
      continue;
    }
    const fromImp =
      /^from\s+([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s+import\s+([A-Za-z_][A-Za-z0-9_]*(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]*)*)$/.exec(
        stmt,
      );
    if (fromImp) {
      const root = fromImp[1]!.split('.')[0]!.toLowerCase();
      if (PYTHON_DISALLOWED_PROBE_MODULES.has(root)) return false;
      hasImportOrPrint = true;
      continue;
    }
    const printed = /^print\s*\(([^()]*)\)$/.exec(stmt);
    if (printed) {
      const inner = printed[1]!.trim();
      if (inner) {
        const items = inner.split(',').map((item) => item.trim());
        if (items.some((item) => !SAFE_PRINT_ARG.test(item))) return false;
      }
      hasImportOrPrint = true;
      continue;
    }
    return false;
  }
  return hasImportOrPrint;
}

export const SYSTEM_BIN_PATH =
  /^\/(?:bin|usr\/bin|usr\/local\/bin|opt\/homebrew\/bin)\/[A-Za-z0-9][A-Za-z0-9._+-]*$/;
export const XMLNS_URI =
  /\bxmlns(?::[A-Za-z0-9_-]+)?\s*=\s*(?:"https?:\/\/www\.w3\.org\/[^"\s]*"|'https?:\/\/www\.w3\.org\/[^'\s]*')/gi;
