import { z } from '@/lib/zod-config';
import { bool, int, list, num, optText, text } from '@/data';
import { FaceSchema } from '@/faces';
import { VISIBILITIES, type Visibility } from '@/bot-pages';

export const ShellDataSchema = z.looseObject({
  prefix: text,
  title: text,
  botName: text,
  botFace: FaceSchema.optional().catch(undefined),
  version: int,
  pinned: bool,
  scriptsOff: bool,
  marked: bool,
  keep: bool,
  expiresAt: num,
  expiresText: optText,
  visibility: z
    .unknown()
    .optional()
    .transform((v): Visibility =>
      (VISIBILITIES as readonly unknown[]).includes(v) ? (v as Visibility) : 'owner',
    ),
  canManage: bool,
  manageUrl: optText,
  versions: list(z.looseObject({ version: int, current: bool, created: num })),
  networkAllowed: z
    .unknown()
    .optional()
    .transform((v) => v !== false),
  frame: text,
});
export type ShellData = z.output<typeof ShellDataSchema>;

export function readShellData(doc: Document = document): ShellData | null {
  try {
    const raw = doc.getElementById('d')?.textContent;
    const parsed = raw ? ShellDataSchema.safeParse(JSON.parse(raw)) : null;
    return parsed?.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const navigation = {
  reload: () => location.reload(),
  go: (url: string) => {
    location.href = url;
  },
};

export class ShellError extends Error {}
const OFFLINE = 'Cannot reach Botroom. Check your connection and try again.';

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(path, {
      credentials: 'same-origin',
      referrerPolicy: 'no-referrer',
      ...init,
    });
  } catch {
    throw new ShellError(OFFLINE);
  }
}

async function words(response: Response): Promise<string> {
  const data: unknown = await response.json().catch(() => undefined);
  const error = data && typeof data === 'object' ? (data as { error?: unknown }).error : undefined;
  return typeof error === 'string' && error ? error : 'That didn’t work. Try again.';
}

type Actions = {
  visibility: { visibility: Visibility };
  keep: { keep: boolean };
  scripts: { version: number; on: true };
  delete: Record<string, never>;
};
export async function shellAction<K extends keyof Actions>(
  prefix: string,
  name: K,
  body: Actions[K],
): Promise<void> {
  const response = await call(`${prefix}/_a/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new ShellError(await words(response));
}

export type Pulse = { reload: boolean; version: number | null };
export async function pulse(prefix: string): Promise<Pulse> {
  const response = await call(`${prefix}/_v`);
  if (!response.ok) return { reload: true, version: null };
  const data: unknown = await response.json().catch(() => undefined);
  const parsed = z
    .looseObject({
      removed: bool,
      version: z.number().int().positive().optional().catch(undefined),
    })
    .safeParse(data);
  if (!parsed.success) return { reload: false, version: null };
  return { reload: parsed.data.removed, version: parsed.data.version ?? null };
}

export async function fetchSource(prefix: string, version: number): Promise<string> {
  const response = await call(`${prefix}/_a/source?v=${version}`);
  if (!response.ok) throw new ShellError(await words(response));
  return (await response.text()).slice(0, 200 * 1024);
}

const FrameMessage = z.discriminatedUnion('type', [
  z.object({ type: z.literal('link'), href: z.string().max(2048) }),
  z.object({ type: z.literal('escape') }),
]);
export type FrameMessage = { kind: 'link'; href: string } | { kind: 'escape' };

export function frameMessage(data: unknown): FrameMessage | null {
  const parsed = FrameMessage.safeParse(data);
  if (!parsed.success) return null;
  if (parsed.data.type === 'escape') return { kind: 'escape' };
  try {
    const url = new URL(parsed.data.href);
    return url.protocol === 'https:' || url.protocol === 'http:'
      ? { kind: 'link', href: url.href }
      : null;
  } catch {
    return null;
  }
}
