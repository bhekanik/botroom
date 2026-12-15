import { readFileSync } from 'node:fs';
import { openApiDocument } from '../../server/http/index.ts';

export const contract: unknown = openApiDocument();

export const guide = readFileSync(
  new URL('../../server/skills/botroom/SKILL.md', import.meta.url),
  'utf8',
);
