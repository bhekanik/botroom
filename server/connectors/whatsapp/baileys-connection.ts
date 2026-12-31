import { DisconnectReason, fetchLatestBaileysVersion, fetchLatestWaWebVersion } from 'baileys';
import type { AuthenticationState, WAMessage, WAVersion } from 'baileys';
import type { MinimalLogger } from './baileys-message.ts';
import { jidToPhone } from './phone.ts';
import type { WhatsAppDisconnectKind } from './types.ts';

const MAX_FORWARDED_LOGS = 40;

export function logText(item: unknown): string {
  if (typeof item === 'string') return item;
  if (item instanceof Error) return item.message;
  if (!item || typeof item !== 'object') return '';
  const err =
    (item as { err?: unknown; error?: unknown }).err ?? (item as { error?: unknown }).error;
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(item);
  } catch {
    return '';
  }
}

export function createSilentLogger(
  onDecryptError: () => void,
  onLog?: (text: string) => void,
): MinimalLogger {
  let forwarded = 0;
  const inspect = (level: string, args: unknown[]) => {
    const texts = args.map(logText).filter(Boolean);
    if (texts.some((text) => /Bad MAC|No session record/i.test(text))) {
      onDecryptError();
      return;
    }
    if (!onLog || forwarded >= MAX_FORWARDED_LOGS || !texts.length) return;
    forwarded += 1;
    onLog(`baileys ${level}: ${texts.join(' ').slice(0, 500)}`);
  };
  const logger: MinimalLogger = {
    level: 'silent',
    child: () => logger,
    trace: () => {},
    debug: () => {},
    info: () => {},
    warn: (...args) => inspect('warn', args),
    error: (...args) => inspect('error', args),
    fatal: (...args) => inspect('fatal', args),
  };
  return logger;
}

export function parsePinnedVersion(raw: string | undefined): WAVersion | null {
  if (!raw?.trim()) return null;
  const parts = raw
    .trim()
    .split(/[.,]/)
    .map((part) => Number(part.trim()));
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  return [parts[0]!, parts[1]!, parts[2]!];
}

export async function resolveWhatsAppVersion(): Promise<WAVersion | undefined> {
  const pinned = parsePinnedVersion(process.env.BOTROOM_WHATSAPP_WEB_VERSION);
  if (pinned) return pinned;
  try {
    const live = await fetchLatestWaWebVersion({
      signal: AbortSignal.timeout(10_000),
    });
    if (live?.version?.length === 3 && !live.error) return live.version;
  } catch {}
  try {
    const fallback = await fetchLatestBaileysVersion();
    if (fallback?.version?.length === 3 && !fallback.error) return fallback.version;
  } catch {}
  return undefined;
}

export function classifyDisconnect(statusCode: number | null): WhatsAppDisconnectKind {
  if (statusCode === DisconnectReason.loggedOut || statusCode === 401) return 'logged_out';
  if (statusCode === DisconnectReason.restartRequired || statusCode === 515)
    return 'restart_required';
  if (statusCode === 405) return 'version_outdated';
  if (statusCode === DisconnectReason.connectionReplaced || statusCode === 440)
    return 'connection_replaced';
  return 'transient';
}

export function disconnectStatusCode(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const output = (error as { output?: { statusCode?: unknown } }).output;
  if (typeof output?.statusCode === 'number') return output.statusCode;
  const code = (error as { statusCode?: unknown }).statusCode;
  return typeof code === 'number' ? code : null;
}

export function disconnectReason(error: unknown, statusCode: number | null): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (statusCode !== null) return `WhatsApp connection closed (${statusCode}).`;
  return 'WhatsApp connection closed.';
}

export type LidMappingReader = {
  getPNForLID?: (lid: string) => Promise<string | null | undefined>;
  getLIDForPN?: (pn: string) => Promise<string | null | undefined>;
};

export async function resolveSenderPhone(
  msg: Pick<WAMessage, 'key'>,
  auth: AuthenticationState,
  lidMapping?: LidMappingReader,
): Promise<string | null> {
  const direct = jidToPhone(msg.key.remoteJid) ?? jidToPhone(msg.key.remoteJidAlt);
  if (direct) return direct;
  const remote = msg.key.remoteJid;
  if (typeof remote === 'string' && (remote.endsWith('@lid') || remote.endsWith('@hosted.lid'))) {
    try {
      const pnJid = await lidMapping?.getPNForLID?.(remote);
      const fromRepo = jidToPhone(pnJid);
      if (fromRepo) return fromRepo;
    } catch {}
    const lidUser = remote.split('@')[0]?.split(':')[0] ?? '';
    if (lidUser) {
      try {
        const mapped = await auth.keys.get('lid-mapping', [`${lidUser}_reverse`, lidUser]);
        const value = mapped[`${lidUser}_reverse`] ?? mapped[lidUser];
        if (typeof value === 'string') {
          const digits = value.replace(/\D/g, '');
          if (/^[1-9]\d{6,14}$/.test(digits)) return `+${digits}`;
        }
      } catch {}
    }
  }
  return null;
}

export function isLinkedCreds(creds: AuthenticationState['creds']): boolean {
  return Boolean(creds.registered || creds.me?.id);
}
