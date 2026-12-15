#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, mkdtempSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireCoordinatorLock } from '../../server/store/index.ts';
import { sensitive } from '../../server/trust/index.ts';
import type { CoordinatorLock } from '../../server/store/index.ts';
import type { createRuntime } from '../../server/runtime/index.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
type ScheduleSpec =
  | { type: 'interval'; minutes: number }
  | { type: 'daily'; time: string; timezone: string };
type Mapped =
  | { spec: ScheduleSpec; unsupported?: undefined }
  | { unsupported: string; spec?: undefined };
type ReviewedSpec = { type?: string; time?: string; minutes: number };
type Reviewed = { skip?: string; spec?: ReviewedSpec; guard?: string } | null;
type Routine = {
  name: string;
  schedule?: string;
  enabled?: boolean;
  prompt?: string;
  botroom?: Reviewed | Reviewed[];
};
type LibraryItem = {
  name: string;
  kind?: string;
  age?: string;
  localPath?: string;
  textPath?: string;
  originalName?: string;
};
type InventoryBot = {
  name: string;
  slug: string;
  memoryPath?: string;
  transcriptPath?: string;
  shareCandidates?: string[];
  routines?: Routine[];
  library?: LibraryItem[];
  instructions?: string;
  shape?: string;
  colour?: string;
  connectedApps?: unknown[];
};
type Inventory = { version: number; timezone?: string; bots: InventoryBot[] };
type PlannedNote = {
  key: string;
  id: string;
  title: string;
  body: string;
  withheld: number;
  note: { title: string; body: string; type: string; tags: string[] };
};
type Skipped = { key: string; title: string; reason: string };
type PlannedSchedule = {
  key: string;
  name: string;
  grokSchedule: string | undefined;
  grokEnabled: boolean;
  prompt: string;
  spec: ScheduleSpec;
  guard: string | null;
};
type LibraryFile = {
  name: string;
  kind: string | null;
  age: string | null;
  bytes: number | null;
  sha256: string | null;
  text: boolean;
  captured: boolean;
};
type ImportRow = {
  name: string;
  bot: 'created' | 'unchanged' | null;
  chat: 'created' | 'unchanged' | null;
  notes: { created: number; unchanged: number; conflicts: string[] };
  schedules: { created: number; unchanged: number };
  skipped: Skipped[];
  conflicts: string[];
};

export const IMPORT_DATE = '2026-11-04';
const NOTE_LIMIT = 7000;
const TITLE_LIMIT = 120;

export const SHAPES = Object.freeze({
  blob: 'blob',
  cloud: 'cloud',
  square: 'squircle',
  sparkle: 'star',
  clover: 'clover',
  heart: 'heart',
  flower: 'clover',
  teardrop: 'drop',
  tablet: 'capsule',
  wedge: 'shield',
  house: 'shield',
  star: 'star',
  hex: 'hexagon',
  pumpkin: 'pebble',
});
export const COLOURS = Object.freeze({
  black: 'ivory',
  brown: 'tangerine',
  red: 'red',
  orange: 'tangerine',
  yellow: 'amber',
  green: 'green',
  cyan: 'teal',
  blue: 'sky',
  violet: 'violet',
  magenta: 'magenta',
  gray: 'graphite',
  grey: 'graphite',
});

const uuidFrom = (key: string) => {
  const h = createHash('sha256').update(`grok-import/v1/${key}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
};
const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const clip = (value: string, max: number) =>
  value.length <= max ? value : `${value.slice(0, max - 1).trimEnd()}…`;

function mapFace(shape: string | undefined, colour: string | undefined) {
  const body = (SHAPES as Readonly<Record<string, string>>)[
    String(shape ?? '')
      .trim()
      .toLowerCase()
  ];
  const color = (COLOURS as Readonly<Record<string, string>>)[
    String(colour ?? '')
      .trim()
      .toLowerCase()
  ];
  return body && color ? { v: 1, body, color, eyes: 'pill', eyeScale: 1 } : null;
}

function mapSchedule(text: string | undefined, timezone: string | null): Mapped {
  const value = String(text ?? '').trim();
  const clock = /(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i;
  const toTime = (match: RegExpExecArray) => {
    let hour = Number(match[1]);
    const minute = Number(match[2] ?? 0);
    const half = match[3]?.toLowerCase();
    if (half === 'pm' && hour < 12) hour += 12;
    if (half === 'am' && hour === 12) hour = 0;
    if (hour > 23 || minute > 59) return null;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  };
  const interval = /^every\s+(\d+)\s*(minute|min|hour|hr)s?$/i.exec(value);
  if (interval) {
    const minutes = Number(interval[1]) * (/^h/i.test(interval[2]!) ? 60 : 1);
    return minutes >= 5
      ? { spec: { type: 'interval', minutes } }
      : { unsupported: 'Botroom intervals are at least 5 minutes.' };
  }
  if (/^every\s+hour$|^hourly$/i.test(value)) return { spec: { type: 'interval', minutes: 60 } };
  const daily = /^(?:every\s*day|daily|each\s+day)\b(.*)$/i.exec(value);
  if (daily) {
    const match = clock.exec(daily[1]!);
    const time = match && toTime(match);
    if (!time) return { unsupported: 'Daily schedule without a readable time.' };
    if (!timezone)
      return { unsupported: 'Daily schedules need the workspace timezone, which is not set.' };
    return { spec: { type: 'daily', time, timezone } };
  }
  return {
    unsupported:
      'Botroom schedules run once, at an interval or daily; this cadence has no exact equivalent.',
  };
}

function mapReviewed(spec: ReviewedSpec, timezone: string | null): Mapped {
  if (spec.type === 'daily') {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(spec.time ?? ''))
      return { unsupported: 'Reviewed daily mapping needs an HH:MM time.' };
    return timezone
      ? { spec: { type: 'daily', time: spec.time!, timezone } }
      : { unsupported: 'Daily schedules need the workspace timezone, which is not set.' };
  }
  if (spec.type === 'interval')
    return Number.isSafeInteger(spec.minutes) && spec.minutes >= 5
      ? { spec: { type: 'interval', minutes: spec.minutes } }
      : { unsupported: 'Reviewed interval mapping needs at least 5 minutes.' };
  return { unsupported: 'Reviewed mappings are daily or interval.' };
}

function withhold(text: string) {
  let withheld = 0;
  const lines = text.split('\n').map((line) => {
    if (sensitive(line)) {
      withheld++;
      return '[line withheld on import: it matched a credential pattern]';
    }
    return line;
  });
  return { text: lines.join('\n'), withheld };
}

export function chunk(text: string, max = NOTE_LIMIT) {
  const out: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    const cut =
      [/\n(?=#{1,6} )/g, /\n\n/g, /\n/g, / /g]
        .map((re) => {
          let last = -1,
            m: RegExpExecArray | null;
          while ((m = re.exec(window))) if (m.index > max * 0.3) last = m.index;
          return last;
        })
        .find((i) => i > 0) ?? max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

export function sections(markdown: string) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  type Section = { heading: string | null; lines: string[] };
  const out: Section[] = [];
  let current: Section = { heading: null, lines: [] };
  let fence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) fence = !fence;
    const heading = !fence && /^(#{1,2})\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      if (current.lines.join('').trim() || current.heading) out.push(current);
      current = { heading: heading[2]!.replace(/[*_`]/g, '').trim(), lines: [] };
      continue;
    }
    current.lines.push(line);
  }
  if (current.lines.join('').trim() || current.heading) out.push(current);
  return out
    .map((s) => ({ heading: s.heading, body: s.lines.join('\n').trim() }))
    .filter((s) => s.body);
}

function within(root: string, path: string) {
  const full = resolve(root, path);
  const rel = relative(root, full);
  if (!path || isAbsolute(path) || rel.startsWith('..') || isAbsolute(rel))
    throw new Error(`Export path escapes the export folder: ${path}`);
  return full;
}

function validateInventory(inventory: Inventory | null) {
  if (
    !inventory ||
    inventory.version !== 1 ||
    !Array.isArray(inventory.bots) ||
    !inventory.bots.length
  )
    throw new Error('inventory.json must be { version: 1, bots: [...] }.');
  const names = new Set<string>();
  for (const bot of inventory.bots) {
    if (typeof bot.name !== 'string' || !bot.name.trim() || bot.name.length > 80)
      throw new Error('Every bot needs a name of 1-80 characters.');
    if (names.has(bot.name.toLowerCase()))
      throw new Error(`Duplicate bot name in inventory: ${bot.name}`);
    names.add(bot.name.toLowerCase());
    if (typeof bot.slug !== 'string' || !/^[a-z0-9-]+$/.test(bot.slug))
      throw new Error(`Bot ${bot.name} needs a lowercase slug.`);
    for (const key of ['routines', 'library'] as const)
      if (bot[key] !== undefined && !Array.isArray(bot[key]))
        throw new Error(`Bot ${bot.name}: ${key} must be a list.`);
  }
  return inventory;
}

export function plan(exportDir: string, { timezone = null }: { timezone?: string | null } = {}) {
  const inventory = validateInventory(
    JSON.parse(readFileSync(join(exportDir, 'inventory.json'), 'utf8')) as Inventory | null,
  );
  const zone = timezone || inventory.timezone || null;
  return inventory.bots.map((bot) => {
    const notes: PlannedNote[] = [],
      skipped: Skipped[] = [],
      schedules: PlannedSchedule[] = [];
    const titles = new Set<string>();
    const note = (
      key: string,
      title: string,
      body: string,
      extra: { kind: string; type: string; provenance: string; share?: boolean },
    ) => {
      let unique = clip(title, TITLE_LIMIT),
        n = 2;
      while (titles.has(unique.toLowerCase())) unique = clip(`${title} (${n++})`, TITLE_LIMIT);
      titles.add(unique.toLowerCase());
      const cleaned = withhold(body);
      const full = `_Imported from Grok Bot, ${IMPORT_DATE}. ${extra.provenance}_\n\n${cleaned.text}`;
      if (sensitive(full) || sensitive(JSON.stringify({ title: unique, body: full }))) {
        skipped.push({
          key,
          title: unique,
          reason: 'Matched a credential pattern after line withholding.',
        });
        return;
      }
      notes.push({
        key,
        id: uuidFrom(`${bot.slug}/${key}`),
        title: unique,
        body: full,
        withheld: cleaned.withheld,
        note: {
          title: unique,
          body: full,
          type: extra.type,
          tags: [
            'imported/grok-bot',
            `imported/grok-bot/${extra.kind}`,
            ...(extra.share ? ['imported/grok-bot/share-candidate'] : []),
          ],
        },
      });
    };
    const shareHeadings = (bot.shareCandidates || []).map((h) => h.toLowerCase());

    if (bot.memoryPath) {
      const markdown = readFileSync(within(exportDir, bot.memoryPath), 'utf8');
      const parts = sections(markdown);
      parts.forEach((section, i) => {
        const pieces = chunk(section.body);
        pieces.forEach((piece, j) => {
          const heading = section.heading || 'Overview';
          const suffix = pieces.length > 1 ? ` (part ${j + 1} of ${pieces.length})` : '';
          note(`memory/${String(i + 1).padStart(2, '0')}/${j + 1}`, `${heading}${suffix}`, piece, {
            kind: 'memory',
            type: 'synthesis',
            provenance: `From ${bot.name}'s own account of what it knows, section “${heading}”.`,
            share: shareHeadings.includes(heading.toLowerCase()),
          });
        });
      });
    }
    for (const routine of bot.routines || []) {
      const base =
        routine.prompt?.trim() ||
        `Run the "${routine.name}" routine you had in Grok Bot (schedule there: ${routine.schedule}). Check your imported Grok Bot notes for what it involves.`;
      const reviewed = routine.botroom === undefined ? [null] : [routine.botroom].flat();
      reviewed.forEach((entry: Reviewed | undefined, i) => {
        const key = `routine/${routine.name}${reviewed.length > 1 ? `/${i + 1}` : ''}`;
        const mapped = entry?.skip
          ? { unsupported: entry.skip }
          : entry?.spec
            ? mapReviewed(entry.spec, zone)
            : mapSchedule(routine.schedule, zone);
        const prompt = entry?.guard
          ? `${base}\n\nGrok Bot ran this only ${entry.guard}. If now is outside that in the workspace timezone, reply only "Not scheduled now." and stop.`
          : base;
        if (mapped.spec)
          schedules.push({
            key,
            name: routine.name,
            grokSchedule: routine.schedule,
            grokEnabled: routine.enabled !== false,
            prompt,
            spec: mapped.spec,
            guard: entry?.guard ?? null,
          });
        else
          skipped.push({
            key,
            title: routine.name,
            reason: `Schedule “${routine.schedule}”: ${mapped.unsupported} Recorded in the Routines note instead.`,
          });
      });
    }
    if (bot.routines?.length) {
      const lines = bot.routines.map(
        (r) =>
          `- **${r.name}**: ${r.schedule} (${r.enabled === false ? 'paused' : 'on'} in Grok Bot)${r.prompt ? `\n  Prompt: ${r.prompt}` : ''}`,
      );
      note(
        'routines',
        'Routines from Grok Bot',
        `${bot.name} ran these routines in Grok Bot. Matching Botroom schedules were imported paused; cadences Botroom cannot express were not scheduled.\n\n${lines.join('\n')}`,
        {
          kind: 'routines',
          type: 'project',
          provenance: `From ${bot.name}'s routine list in Grok Bot.`,
        },
      );
    }
    const files: LibraryFile[] = [];
    for (const item of bot.library || []) {
      const local = item.localPath ? within(join(exportDir, bot.slug), item.localPath) : null;
      const bytes = local && existsSync(local) ? readFileSync(local) : null;
      const textPath = item.textPath
        ? within(join(exportDir, bot.slug), item.textPath)
        : local && ['.md', '.txt', '.markdown'].includes(extname(local).toLowerCase())
          ? local
          : null;
      files.push({
        name: item.name,
        kind: item.kind ?? null,
        age: item.age ?? null,
        bytes: bytes?.length ?? null,
        sha256: bytes ? sha256(bytes) : null,
        text: !!textPath,
        captured: !!bytes,
      });
      if (textPath && existsSync(textPath)) {
        const pieces = chunk(readFileSync(textPath, 'utf8'));
        pieces.forEach((piece, j) =>
          note(
            `library/${item.name}/${j + 1}`,
            `Library: ${item.name}${pieces.length > 1 ? ` (part ${j + 1} of ${pieces.length})` : ''}`,
            piece,
            {
              kind: 'library',
              type: 'fact',
              provenance: item.textPath
                ? `Text extracted from the original file “${item.originalName || item.name}” in ${bot.name}'s Grok Bot library; the original is in the owner's private Grok Bot export.`
                : `Text of “${item.name}” from ${bot.name}'s Grok Bot library.`,
            },
          ),
        );
      }
    }
    if (files.length) {
      const rows = files.map(
        (f) =>
          `- ${f.name}${f.kind ? ` (${f.kind})` : ''}${f.age ? `, ${f.age} in Grok Bot` : ''}: ${f.captured ? `${f.bytes} bytes, sha256 ${f.sha256!.slice(0, 16)}…` : f.text ? "original in the owner's private Grok Bot export" : 'not captured'}${f.text ? '; text imported as a Library note' : ''}`,
      );
      note(
        'library/index',
        'Library files from Grok Bot',
        `${bot.name}'s Grok Bot library held these files. Pages, text files and any extracted PDF text are separate “Library:” notes. Botroom has no durable home for imported binary files: originals that were captured are in the owner's private Grok Bot export, and files marked “not captured” are still only in Grok Bot.\n\n${rows.join('\n')}`,
        {
          kind: 'library',
          type: 'fact',
          provenance: `From ${bot.name}'s Library tab in Grok Bot.`,
        },
      );
    }
    if (bot.transcriptPath) {
      const pieces = chunk(readFileSync(within(exportDir, bot.transcriptPath), 'utf8'));
      pieces.forEach((piece, j) =>
        note(
          `transcript/${j + 1}`,
          `Conversation history with ${bot.name} in Grok Bot (part ${j + 1} of ${pieces.length})`,
          piece,
          {
            kind: 'transcript',
            type: 'fact',
            provenance: `Visible conversation text from Grok Bot, oldest first; part ${j + 1} of ${pieces.length}.`,
          },
        ),
      );
    }
    const face = mapFace(bot.shape, bot.colour);
    return {
      name: bot.name.trim(),
      slug: bot.slug,
      instructions: bot.instructions?.trim() || '',
      face,
      grokFace: { shape: bot.shape ?? null, colour: bot.colour ?? null },
      notes,
      schedules,
      skipped,
      files,
      connectedApps: bot.connectedApps || [],
    };
  });
}

export async function apply(runtime: Runtime, bots: ReturnType<typeof plan>) {
  const { store, knowledge, automation, interactions } = runtime;
  const report: ImportRow[] = [];
  for (const spec of bots) {
    const row: ImportRow = {
      name: spec.name,
      bot: null,
      chat: null,
      notes: { created: 0, unchanged: 0, conflicts: [] },
      schedules: { created: 0, unchanged: 0 },
      skipped: spec.skipped,
      conflicts: [],
    };
    report.push(row);
    let bot = store.bots().find((b) => b.name.toLowerCase() === spec.name.toLowerCase());
    if (bot) {
      row.bot = 'unchanged';
      if (spec.instructions && bot.instructions !== spec.instructions)
        row.conflicts.push('Existing bot has different instructions; left as they are.');
      const stored = store.face(bot.id);
      if (spec.face && stored !== JSON.stringify(spec.face))
        row.conflicts.push('Existing bot has a different face; left as it is.');
    } else {
      bot = runtime.createBot({
        name: spec.name,
        instructions: spec.instructions,
        face: spec.face,
      });
      row.bot = 'created';
    }
    const hadConversation = !!runtime.desks.current(bot.id, 'owner');
    const chat = await runtime.desks.ensure(bot.id, 'owner');
    if (hadConversation) row.chat = 'unchanged';
    else {
      row.chat = 'created';
      const setup = interactions.setup(bot.id);
      if (row.bot === 'created' && setup?.status === 'active')
        interactions.updateSetup({
          botId: bot.id,
          chatId: chat.id,
          expectedRevision: setup.revision,
          action: 'pause',
        });
    }
    const order = ['transcript', 'library', 'routines', 'memory'];
    const kind = (n: PlannedNote) =>
      order.findIndex((k) => n.note.tags.includes(`imported/grok-bot/${k}`));
    for (const n of [...spec.notes].sort((x, y) => kind(x) - kind(y))) {
      const existing = knowledge.records().find((r) => r.id === n.id);
      if (existing) {
        const same =
          existing.botId === bot.id &&
          existing.status === 'active' &&
          existing.title === n.note.title &&
          existing.body === n.note.body;
        if (same) row.notes.unchanged++;
        else
          row.notes.conflicts.push(
            `${n.title}: an existing note with this import identity differs; left as it is.`,
          );
        continue;
      }
      try {
        knowledge.save(bot.id, { note: n.note }, [], n.id);
        row.notes.created++;
      } catch (error) {
        row.notes.conflicts.push(`${n.title}: ${(error as Error).message}`);
      }
    }
    for (const s of spec.schedules) {
      const same = automation
        .list()
        .find(
          (x) =>
            x.chatId === chat.id &&
            x.prompt === s.prompt &&
            JSON.stringify(x.spec) === JSON.stringify(s.spec),
        );
      if (same) {
        row.schedules.unchanged++;
        continue;
      }
      store.db.exec('BEGIN IMMEDIATE');
      try {
        const created = automation.create(
          { chatId: chat.id, prompt: s.prompt, spec: s.spec },
          { reviewed: true },
        );
        automation.setEnabled(created.id, false);
        store.db.exec('COMMIT');
        row.schedules.created++;
      } catch (error) {
        store.db.exec('ROLLBACK');
        row.conflicts.push(`Schedule ${s.name}: ${(error as Error).message}`);
      }
    }
    store.log(
      chat.id,
      'import',
      `Grok Bot import: bot ${row.bot}, ${row.notes.created} notes and ${row.schedules.created} paused schedules created.`,
    );
  }
  return report;
}

async function lock(directory: string) {
  let held: CoordinatorLock;
  try {
    held = await acquireCoordinatorLock(join(directory, 'coordinator.lock'));
  } catch (error) {
    throw new Error(
      `${(error as Error).message} Stop botroom.service and confirm no coordinator owns ${directory} first.`,
    );
  }
  return () => held.release();
}

async function refusingModels(provider: string, model: string) {
  const { createModels } = await import('@earendil-works/pi-ai/models');
  const { openaiProvider } = await import('@earendil-works/pi-ai/providers/openai');
  const models = createModels();
  models.setProvider(openaiProvider());
  models.streamSimple = () => {
    throw new Error('Dry run: model calls are disabled.');
  };
  return { models, modelChoices: [{ provider, id: model, name: `${model} (dry run)` }] };
}

function copyDataDir(source: string) {
  const target = mkdtempSync(join(tmpdir(), 'botroom-import-dry-run-'));
  for (const name of ['app.sqlite', 'pi.sqlite', 'access.sqlite']) {
    if (!existsSync(join(source, name))) continue;
    const db = new DatabaseSync(join(source, name), { readOnly: true });
    try {
      db.exec(`VACUUM INTO '${join(target, name).replaceAll("'", "''")}'`);
    } finally {
      db.close();
    }
  }
  for (const dir of ['knowledge', 'attachments'])
    if (existsSync(join(source, dir)))
      cpSync(join(source, dir), join(target, dir), { recursive: true });
  return target;
}

export async function run({
  dataDir,
  exportDir,
  dryRun,
  model,
}: {
  dataDir: string;
  exportDir: string;
  dryRun: boolean;
  model?: string;
}) {
  const source = resolve(dataDir),
    exported = resolve(exportDir);
  if (!existsSync(join(exported, 'inventory.json')))
    throw new Error(`No inventory.json in ${exported}.`);
  const timezone = existsSync(join(source, 'app.sqlite'))
    ? (() => {
        const db = new DatabaseSync(join(source, 'app.sqlite'), { readOnly: true });
        try {
          return (
            (
              db.prepare('SELECT timezone FROM workspace_settings WHERE id=1').get() as
                | { timezone: string | null }
                | undefined
            )?.timezone ?? null
          );
        } catch {
          return null;
        } finally {
          db.close();
        }
      })()
    : null;
  const bots = plan(exported, { timezone });
  const { createRuntime } = await import('../../server/runtime/index.ts');
  if (dryRun) {
    const copy = copyDataDir(source);
    const [provider, id] = (model || 'openai/gpt-6-luna').split('/') as [string, string];
    try {
      const runtime = await createRuntime(copy, { ...(await refusingModels(provider, id)) });
      try {
        return {
          dryRun: true,
          timezone,
          bots,
          report: await apply(runtime, bots),
          second: await apply(runtime, bots),
        };
      } finally {
        await runtime.close();
      }
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  }
  const release = await lock(source);
  try {
    const options = model
      ? { ...(await refusingModels(...(model.split('/') as [string, string]))) }
      : {};
    const runtime = await createRuntime(source, options);
    try {
      return { dryRun: false, timezone, bots, report: await apply(runtime, bots) };
    } finally {
      await runtime.close();
    }
  } finally {
    await release();
  }
}

export function runsPerDay(spec: ScheduleSpec) {
  return spec.type === 'interval' ? 1440 / spec.minutes : spec.type === 'daily' ? 1 : 0;
}

function format(result: Awaited<ReturnType<typeof run>>) {
  const created = result.report.reduce(
    (n, r) =>
      n +
      ((r.bot === 'created') as unknown as number) +
      ((r.chat === 'created') as unknown as number) +
      r.notes.created +
      r.schedules.created,
    0,
  );
  const out = [
    result.dryRun
      ? 'DRY RUN against a throwaway copy; the data directory was not changed.'
      : `IMPORTED. New records this run: ${created}.`,
    `Workspace timezone: ${result.timezone ?? 'not set'}`,
    '',
  ];
  for (const [i, bot] of result.bots.entries()) {
    const r = result.report[i]!;
    out.push(`## ${bot.name}`);
    out.push(
      `bot ${r.bot}; face ${bot.face ? `${bot.face.body}/${bot.face.color}` : 'seeded (no mapping)'} from Grok ${bot.grokFace.shape ?? '?'}/${bot.grokFace.colour ?? '?'}; instructions ${bot.instructions ? `${bot.instructions.length} chars` : 'none (Botroom default)'}; conversation ${r.chat}`,
    );
    out.push(
      `notes: ${bot.notes.length} planned (${['memory', 'transcript', 'library', 'routines'].map((k) => `${k} ${bot.notes.filter((n) => n.note.tags.includes(`imported/grok-bot/${k}`)).length}`).join(', ')}); created ${r.notes.created}, unchanged ${r.notes.unchanged}, conflicts ${r.notes.conflicts.length}`,
    );
    const withheld = bot.notes.reduce((n, x) => n + x.withheld, 0);
    if (withheld) out.push(`lines withheld as credential-like: ${withheld}`);
    const share = bot.notes.filter((n) =>
      n.note.tags.includes('imported/grok-bot/share-candidate'),
    );
    if (share.length)
      out.push(
        `share candidates (owner review in Memory): ${share.map((n) => n.title).join('; ')}`,
      );
    for (const s of bot.schedules.filter((s) => runsPerDay(s.spec) > 4))
      out.push(
        `HIGH FREQUENCY: “${s.name}” runs about ${Math.round(runsPerDay(s.spec))} times a day once enabled${s.guard ? ' (the guard makes runs outside its window reply only "Not scheduled now.", but each is still a model run)' : ''}.`,
      );
    out.push(
      `schedules: ${bot.schedules.length} planned, created paused ${r.schedules.created}, unchanged ${r.schedules.unchanged}${bot.schedules.map((s) => `\n  - ${s.name}: ${JSON.stringify(s.spec)}${s.guard ? ` guarded to ${s.guard}` : ''} (Grok: ${s.grokSchedule})`).join('')}`,
    );
    out.push(
      `library files: ${bot.files.length} (${bot.files.filter((f) => f.captured).length} captured, ${bot.files.filter((f) => f.text).length} with importable text)`,
    );
    for (const s of r.skipped) out.push(`skipped: ${s.title}: ${s.reason}`);
    for (const c of [...r.notes.conflicts, ...r.conflicts]) out.push(`conflict: ${c}`);
    out.push('');
  }
  if (result.second) {
    const created = result.second.reduce(
      (n, r) =>
        n +
        ((r.bot === 'created') as unknown as number) +
        ((r.chat === 'created') as unknown as number) +
        r.notes.created +
        r.schedules.created,
      0,
    );
    out.push(`Second pass on the same copy: ${created} new records (expected 0).`);
  }
  return out.join('\n');
}

export async function main(argv: string[]) {
  const args: {
    dryRun: boolean;
    yes: boolean;
    dataDir?: string;
    exportDir?: string;
    model?: string;
  } = { dryRun: false, yes: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') args.dryRun = true;
    else if (argv[i] === '--yes') args.yes = true;
    else if (argv[i] === '--data-dir') args.dataDir = argv[++i];
    else if (argv[i] === '--export') args.exportDir = argv[++i];
    else if (argv[i] === '--model') args.model = argv[++i];
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (!args.dataDir || !args.exportDir) throw new Error('Pass --data-dir and --export explicitly.');
  if (!args.dryRun && !args.yes) throw new Error('Run with --dry-run first, then --yes.');
  if (args.model !== undefined && !/^[a-z0-9-]+\/[A-Za-z0-9._-]+$/.test(args.model))
    throw new Error('--model must be provider/model, such as openai/gpt-6-luna.');
  console.log(format(await run(args as typeof args & { dataDir: string; exportDir: string })));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    () => process.exit(process.exitCode ?? 0),
    (error) => {
      console.error(`import-grok-setup: ${error.message}`);
      process.exit(1);
    },
  );
}
