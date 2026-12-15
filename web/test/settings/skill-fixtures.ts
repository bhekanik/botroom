import type { Skills, UserSkillList } from '../../../contracts/generated/api-types.generated.ts';

export function skillSnapshot(overrides: Partial<Skills> = {}): Skills {
  return {
    scope: 'bot:bot',
    revision: 4,
    globalRevision: 2,
    skills: [
      {
        id: 'write-clearly',
        name: 'Fixture writing',
        description: 'Write fixture notes.',
        enabled: true,
        inherited: true,
        version: '1.0.0',
        global: { enabled: true, version: '1.0.0' },
        detail: {
          id: 'write-clearly',
          name: 'Fixture writing',
          description: 'Write fixture notes.',
          origin: 'bundled',
          version: '1.0.0',
          body: 'Keep fixture words.',
          sha256: 'fixture-hash',
          sources: [{ source: 'Fixture', license: 'Fixture' }],
          adaptation: 'Fixture guidance.',
        },
        versions: [{ version: '1.0.0', origin: 'bundled', sha256: 'fixture-hash' }],
      },
    ],
    audit: [],
    runs: [],
    appGuide: {
      tools: [],
      settings: {},
      controls: 'Fixture controls.',
      limitations: {
        cloud: 'Disabled',
        browserOnWorkers: 'Unavailable',
        protectedLogin: 'Unavailable',
        push: 'Unavailable',
        skillAuthority: 'Guidance only.',
      },
    },
    ...overrides,
  };
}

export const skillLimits: UserSkillList['limits'] = {
  name: 80,
  description: 1024,
  body: 81920,
  files: 8,
  file: 65536,
  total: 262144,
  skills: 100,
  versions: 100,
  path: 120,
  imports: 40,
  frontmatter: 8192,
};
