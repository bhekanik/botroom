import type {
  DeclaredUseInput,
  DeclaredUse,
  SecretField,
  SecretRef,
  SecretRow,
} from './vault-types.ts';

export const NAME = /^[a-z][a-z0-9_]{0,47}$/;

export const FIELD = /^[a-z][a-z0-9_]{0,31}$/;

export const MIN_SECRET = 4;

export const MAX_VALUE = 8192;

export const REF = /\{\{secret:([a-z][a-z0-9_]{0,47})(?:\.([a-z][a-z0-9_]{0,31}))?\}\}/y;

export const HOST = /^(\*\.)?[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/;

export const PROGRAM = /^[A-Za-z0-9._+-]{1,64}$/;

export const ALL_BOTS = '*';

export const aad = (account: string, secretId: string, name: string, field: string) =>
  Buffer.from(`${account}\0${secretId}\0${name}\0${field}`, 'utf8');

export const unreadable = () =>
  new Error('A saved secret can’t be read. Replace it in Settings → Safety → Keys and passwords.');

export const missing = (name: string, deleted: number | null = null) =>
  new Error(
    deleted === null
      ? `No secret named “${name}” is available to this bot.`
      : `No secret named “${name}” is available to this bot: the person deleted it from their vault at ${new Date(deleted).toISOString()}. Tell them it was deleted, and ask for it again only if you still need it.`,
  );

export function validateUse(use: DeclaredUseInput | null | undefined): DeclaredUse {
  if (use == null) return { hosts: [], commands: [] };
  if (
    typeof use !== 'object' ||
    Array.isArray(use) ||
    Object.getPrototypeOf(use) !== Object.prototype ||
    Object.keys(use).some((k) => !['hosts', 'commands'].includes(k))
  )
    throw new Error('A declared use is {hosts, commands}.');
  const hosts = (() => {
    if (use.hosts == null) return [];
    if (
      !Array.isArray(use.hosts) ||
      use.hosts.length > 8 ||
      use.hosts.some((v) => typeof v !== 'string')
    )
      throw new Error('Declared hosts are at most 8 host names.');
    const out = [
      ...new Set(use.hosts.map((v: string) => v.trim().toLowerCase().replace(/\.$/, ''))),
    ];
    if (out.some((v) => !HOST.test(v) || v.length > 253))
      throw new Error('Declared hosts contain an invalid host name.');
    return out;
  })();
  const commands = (() => {
    if (use.commands == null) return [];
    if (
      !Array.isArray(use.commands) ||
      use.commands.length > 8 ||
      use.commands.some((v) => typeof v !== 'string' || !PROGRAM.test(v))
    )
      throw new Error('Declared commands are at most 8 program names.');
    return [...new Set<string>(use.commands)];
  })();
  return { hosts, commands };
}

export function validateFields(fields: unknown, label?: string): SecretField[] {
  if (fields == null) return [{ name: 'value', label: label || 'Secret', secret: true }];
  if (!Array.isArray(fields) || fields.length < 1 || fields.length > 4)
    throw new Error('A credential has one to four fields.');
  const seen = new Set<string>();
  return fields.map((f: { name?: unknown; label?: unknown; secret?: unknown } | null) => {
    if (
      !f ||
      typeof f !== 'object' ||
      Array.isArray(f) ||
      Object.getPrototypeOf(f) !== Object.prototype ||
      Object.keys(f).some((k) => !['name', 'label', 'secret'].includes(k))
    )
      throw new Error('A field is {name, label, secret}.');
    if (typeof f.name !== 'string' || !FIELD.test(f.name) || seen.has(f.name))
      throw new Error('Field names are lowercase letters, digits and underscores, and unique.');
    seen.add(f.name);
    if (typeof f.label !== 'string' || !f.label.trim() || f.label.length > 80)
      throw new Error('Every field needs a short label.');
    if (f.secret !== undefined && typeof f.secret !== 'boolean')
      throw new Error('A field’s secret flag is true or false.');
    return { name: f.name, label: f.label.trim(), secret: f.secret !== false };
  });
}

export function secretRefs(command: string): SecretRef[] {
  const out: SecretRef[] = [];
  const marker = '{{secret:';
  for (let i = command.indexOf(marker); i >= 0; i = command.indexOf(marker, i + 1)) {
    REF.lastIndex = i;
    const m = REF.exec(command);
    if (!m)
      throw new Error(
        'A secret reference looks like {{secret:name}} or {{secret:name.field}}, with a lowercase name.',
      );
    out.push({ index: i, length: m[0].length, name: m[1]!, field: m[2] ?? null });
  }
  return out;
}

export function substitute(command: string, valueOf: (ref: SecretRef) => string): string {
  const refs = secretRefs(command);
  if (!refs.length) return command;
  if (refs.some((r) => command[r.index - 1] === '\\'))
    throw new Error('Write a secret reference without a backslash in front of it.');
  let out = '',
    state = 'none',
    r = 0;
  for (let i = 0; i < command.length;) {
    if (r < refs.length && refs[r]!.index === i) {
      const value = valueOf(refs[r]!);
      out +=
        state === 'double'
          ? value.replace(/[\\"$`]/g, '\\$&')
          : state === 'single'
            ? value.replaceAll("'", "'\\''")
            : `'${value.replaceAll("'", "'\\''")}'`;
      i += refs[r]!.length;
      r++;
      continue;
    }
    const c = command[i];
    if (state === 'none') {
      if (c === '\\') {
        out += command.slice(i, i + 2);
        i += 2;
        continue;
      }
      if (c === "'") state = 'single';
      else if (c === '"') state = 'double';
    } else if (state === 'single') {
      if (c === "'") state = 'none';
    } else if (c === '\\') {
      out += command.slice(i, i + 2);
      i += 2;
      continue;
    } else if (c === '"') state = 'none';
    out += c;
    i++;
  }
  return out;
}

export function scopeOf(row: Pick<SecretRow, 'bots'>) {
  const bots = JSON.parse(row.bots) as string[];
  return { botIds: bots.filter((id) => id !== ALL_BOTS), allBots: bots.includes(ALL_BOTS) };
}

export function redactDeep(
  value: unknown,
  redact: ((text: string) => string) | null | undefined,
): unknown {
  if (!redact) return value;
  if (typeof value === 'string') return redact(value);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, redact));
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [redact(k), redactDeep(v, redact)]),
    );
  return value;
}
