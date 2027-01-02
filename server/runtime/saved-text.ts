import { normalizeLabel } from '../trust/index.ts';

const SAVED_TEXT_TOOLS: ReadonlySet<string> = new Set([
  'code_mode',
  'remember',
  'remember_about_you',
  'run_outcome',
  'set_heartbeat',
  'work_close',
  'work_open',
  'work_update',
]);

export function savesSecretText(
  tool: string,
  labels: Parameters<typeof normalizeLabel>[0],
): boolean {
  return SAVED_TEXT_TOOLS.has(tool) && normalizeLabel(labels).confidentiality === 'secret';
}
