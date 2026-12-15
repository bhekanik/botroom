export function webServingEnabled(value: string | undefined): boolean {
  if (value === undefined || value === '1') return true;
  if (value === '0') return false;
  throw new Error('BOTROOM_SERVE_WEB must be 0 or 1.');
}
