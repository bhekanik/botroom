import { toolName } from '../../contracts/index.ts';
import { safeExcerpt } from '../models/index.ts';
import { sensitive } from '../trust/index.ts';

const SECRET_FILE_RE =
  /(?:^|[\s._-])(?:env|secret|secrets|token|tokens|key|keys|passwd|password|cred|creds|credentials|auth|id_rsa|id_ed25519|pem|p12|pfx)(?:$|[\s._-])/i;
const EXTRA_SECRET_RE =
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b|[a-z][a-z0-9+.-]*:\/\/[^/\s@]+@/i;
const HOST_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const SKILL_RE = /^(?:user:)?[A-Za-z0-9][A-Za-z0-9._-]{0,47}$/;

export type TextRedactor = (text: string) => string;

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, Math.max(1, maxLen - 1)).trimEnd();
  const space = slice.lastIndexOf(' ');
  const cut = space > maxLen * 0.55 ? slice.slice(0, space) : slice;
  return `${cut}…`;
}

function failsSecretCheck(value: string, redact?: TextRedactor | null): boolean {
  if (safeExcerpt(value) === null || sensitive(value) || EXTRA_SECRET_RE.test(value)) return true;
  if (redact && redact(value) !== value) return true;
  return false;
}

export function sanitizeStatusText(
  raw: unknown,
  maxLen = 72,
  redact?: TextRedactor | null,
): string | null {
  if (typeof raw !== 'string') return null;
  if (failsSecretCheck(raw, redact)) return null;
  const stripped = raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\*\*|__|[*`~#]+/g, '')
    .replace(/^[\s\-•>]+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[:.!?]+$/, '')
    .trim();
  if (stripped.length < 2) return null;
  if (failsSecretCheck(stripped, redact)) return null;
  return truncate(stripped, maxLen);
}

function safeHost(raw: unknown, redact?: TextRedactor | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const rawHost = parsed.hostname.toLowerCase();
    if (failsSecretCheck(rawHost, redact) || failsSecretCheck(trimmed, redact)) return null;
    const host = rawHost.replace(/^www\./, '');
    if (!host || IPV4_RE.test(host) || !HOST_RE.test(host) || host.length > 48) return null;
    if (failsSecretCheck(host, redact)) return null;
    return host;
  } catch {
    return null;
  }
}

function safeBasename(raw: unknown, redact?: TextRedactor | null): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.trim().replaceAll('\\', '/').replace(/\/+$/, '');
  if (!normalized) return null;
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  if (!base || base === '.' || base === '..' || base.startsWith('.')) return null;
  if (SECRET_FILE_RE.test(base)) return null;
  return sanitizeStatusText(base, 36, redact);
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function formatToolStatus(
  tool: string,
  args?: unknown,
  redact?: TextRedactor | null,
): string {
  const fallback = toolName(tool) ?? 'Running a tool';
  const input = recordOf(args);
  switch (tool) {
    case 'message_bot':
      return 'Talking to a teammate';
    case 'web_read': {
      const host = safeHost(input.url, redact);
      return host ? `Reading ${host}` : fallback;
    }
    case 'web_search': {
      const query = sanitizeStatusText(input.query, 38, redact);
      return query ? `Searching for “${query}”` : fallback;
    }
    case 'public_research': {
      const topic = sanitizeStatusText(
        input.brief ?? input.topic ?? input.query ?? input.question,
        38,
        redact,
      );
      return topic ? `Researching “${topic}”` : fallback;
    }
    case 'cloud_action': {
      const rawAction = input.action;
      const actionObj = recordOf(rawAction);
      const type = stringOf(
        typeof rawAction === 'string' ? rawAction : (actionObj.type ?? input.kind),
      ).toLowerCase();
      const op = stringOf(actionObj.op).toLowerCase();
      const host = safeHost(actionObj.url ?? input.url, redact);
      if (type === 'browse') {
        if (op === 'secret_fill') return 'Signing in on its computer';
        if (op === 'read') return host ? `Reading ${host}` : 'Reading a page on its computer';
        if (op === 'click' || op === 'fill') return 'Working in its browser';
        return host ? `Browsing ${host}` : 'Browsing on its computer';
      }
      if (['open', 'navigate', 'goto'].includes(type))
        return host ? `Browsing ${host}` : 'Browsing on its computer';
      if (['read', 'snapshot', 'extract'].includes(type))
        return host ? `Reading ${host}` : 'Reading a page on its computer';
      if (['fill', 'click', 'type', 'press', 'scroll', 'select'].includes(type))
        return 'Working in its browser';
      if (['shell', 'exec', 'bash', 'command', 'run'].includes(type))
        return 'Running a command on its computer';
      if (type === 'screenshot') return 'Checking its computer screen';
      return fallback;
    }
    case 'workspace_file': {
      const base = safeBasename(input.path ?? input.file ?? input.target, redact);
      if (!base) return fallback;
      const op = stringOf(input.action ?? input.op ?? input.mode).toLowerCase();
      if (['read', 'view', 'get', 'cat'].includes(op)) return `Reading ${base}`;
      if (['write', 'edit', 'patch', 'replace', 'append', 'create'].includes(op))
        return `Editing ${base}`;
      if (['list', 'search', 'find', 'stat'].includes(op)) return `Checking ${base}`;
      return `Working on ${base}`;
    }
    case 'weather': {
      const place = sanitizeStatusText(input.location ?? input.city ?? input.place, 32, redact);
      return place ? `Checking weather in ${place}` : fallback;
    }
    case 'skill_load':
    case 'skill_file': {
      const raw = stringOf(input.id ?? input.skill ?? input.name).trim();
      if (raw && SKILL_RE.test(raw) && !failsSecretCheck(raw, redact)) {
        const display = raw.replace(/^user:/, '');
        if (display && !failsSecretCheck(display, redact)) {
          return tool === 'skill_load' ? `Loading ${display} skill` : `Reading ${display} guide`;
        }
      }
      return fallback;
    }
    case 'native_agent': {
      if (input.engine === 'codex') return 'Working in Codex';
      if (input.engine === 'claude') return 'Working in Claude Code';
      return fallback;
    }
    case 'code_mode': {
      const action = stringOf(input.action).toLowerCase();
      const script = sanitizeStatusText(input.name, 36, redact);
      if (action === 'save')
        return script ? `Saving routine script “${script}”` : 'Saving a routine script';
      if (action === 'get')
        return script ? `Reading routine script “${script}”` : 'Reading a routine script';
      if (action === 'delete')
        return script ? `Removing routine script “${script}”` : 'Removing a routine script';
      if (action === 'signal')
        return script ? `Answering routine script “${script}”` : 'Answering a routine script';
      if (action === 'list') return 'Checking saved routine scripts';
      if (action === 'tools') return 'Checking code-mode tools';
      return script ? `Running routine script “${script}”` : 'Running a code-mode script';
    }
    default:
      return fallback;
  }
}

export type RunningToolEntry = { tool: string; label?: string };

const BATCH_LABELS: Readonly<Record<string, (count: number) => string>> = Object.freeze({
  web_read: (n) => `Reading ${n} webpages`,
  web_search: (n) => `Running ${n} web searches`,
  workspace_file: (n) => `Working on ${n} files`,
  cloud_action: (n) => `Running ${n} computer actions`,
});

export function formatRunningTools(
  items: readonly RunningToolEntry[],
): { tool: string; label: string } | null {
  if (!items.length) return null;
  const latest = items.at(-1)!;
  if (items.length === 1) {
    return {
      tool: latest.tool,
      label: latest.label || toolName(latest.tool) || 'Running a tool',
    };
  }
  const sameTool = items.every((item) => item.tool === latest.tool);
  if (sameTool) {
    const plural = Object.hasOwn(BATCH_LABELS, latest.tool) ? BATCH_LABELS[latest.tool] : undefined;
    const base = toolName(latest.tool) ?? 'Running tools';
    return {
      tool: latest.tool,
      label: plural ? plural(items.length) : `${base} (${items.length})`,
    };
  }
  const primary = latest.label || toolName(latest.tool) || 'Running a tool';
  const suffix = ` · +${items.length - 1} more`;
  const trimmed = truncate(primary, Math.max(16, 72 - suffix.length));
  return { tool: latest.tool, label: `${trimmed}${suffix}` };
}

export function extractThinkingHeading(
  content: unknown,
  redact?: TextRedactor | null,
): string | null {
  if (!Array.isArray(content)) return null;
  let lastHeading: string | null = null;
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const block = part as { type?: unknown; thinking?: unknown };
    if (block.type !== 'thinking' || typeof block.thinking !== 'string') continue;
    let inFence = false;
    for (const line of block.thinking.split(/\r?\n/)) {
      if (/^[ \t]*(?:`{3,}|~{3,})/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const match = /^[ \t]*\*\*([^*\r\n]{3,96})\*\*[ \t]*$/.exec(line);
      if (!match) continue;
      const candidate = sanitizeStatusText(match[1], 64, redact);
      if (candidate && candidate.length >= 3) lastHeading = candidate;
    }
  }
  return lastHeading;
}
