export function appleMinimumBuild(value: string | undefined): number | undefined {
  if (value === undefined || value === '') return undefined;
  const parts = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value)?.slice(1).map(Number);
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0] = parts ?? [];
  const time = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const real =
    parts !== undefined &&
    year >= 2025 &&
    year <= 2100 &&
    hour <= 23 &&
    minute <= 59 &&
    time.getUTCFullYear() === year &&
    time.getUTCMonth() === month - 1 &&
    time.getUTCDate() === day;
  if (!real)
    throw new Error(
      'BOTROOM_APPLE_MINIMUM_BUILD must be a real UTC build time in the form yyyyMMddHHmm, from 2025 to 2100.',
    );
  return Number(value);
}
