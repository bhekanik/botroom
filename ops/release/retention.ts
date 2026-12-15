const GB = 1024 ** 3;
export const DISK = { warnBytes: 10 * GB, refuseBytes: 3 * GB };

const PIPELINE_BACKUP = /^pre-[0-9a-f]{12}-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

export const BACKUPS = { keepNewest: 10, keepDays: 14 };

export function backupsToRemove(
  names: string[],
  nowMs: number,
  { keepNewest, keepDays }: { keepNewest: number; keepDays: number } = BACKUPS,
): string[] {
  const ours = names
    .flatMap((name) => {
      const match = PIPELINE_BACKUP.exec(name);
      if (!match) return [];
      const [, year, month, day, hour, minute, second] = match.map(Number) as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      return [
        {
          name,
          at: Date.UTC(year, month - 1, day, hour, minute, second),
          day: name.slice(-16, -8),
        },
      ];
    })
    .sort((a, b) => b.at - a.at);
  const keep = new Set(ours.slice(0, keepNewest).map((backup) => backup.name));
  const since = nowMs - keepDays * 24 * 3600_000;
  const days = new Set<string>();
  for (const backup of ours)
    if (backup.at >= since && !days.has(backup.day)) {
      days.add(backup.day);
      keep.add(backup.name);
    }
  return ours.filter((backup) => !keep.has(backup.name)).map((backup) => backup.name);
}

export function judgeDisk(
  freeBytes: number,
  { warnBytes, refuseBytes }: { warnBytes: number; refuseBytes: number } = DISK,
): 'refuse' | 'warn' | 'ok' {
  if (!Number.isFinite(freeBytes)) return 'refuse';
  if (freeBytes < refuseBytes) return 'refuse';
  return freeBytes < warnBytes ? 'warn' : 'ok';
}

export const gb = (bytes: number) => (bytes / GB).toFixed(1);
