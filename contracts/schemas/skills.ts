import { z, JsonValue } from './schema.ts';
import { envelope } from './operations.ts';
import type {
  Skills as Catalog,
  SkillChanged as Changed,
  UserSkillList as OwnList,
  UserSkill as Own,
  SkillParsed as Parsed,
  SkillImportPreview as Imported,
  SkillDraft as Draft,
} from '../generated/api-types.generated.ts';

const ActionId = z.string().min(1).max(160);
export const SkillFile = z.strictObject({ path: z.string(), text: z.string() });
export const SkillsQuery = z.strictObject({
  bot: z.string().min(1).optional(),
  chat: z.string().min(1).optional(),
});
const Count = z.number().int().nonnegative();
const Metadata = z.record(z.string(), JsonValue);
const TextFile = z.looseObject({ path: z.string(), text: z.string() });
const BundleFile = z.looseObject({ path: z.string(), kind: z.string(), bytes: Count });
const Audience = z.looseObject({ all: z.boolean(), bots: z.record(z.string(), z.boolean()) });
const Provenance = z.looseObject({
  source: z.string(),
  license: z.string(),
  version: z.string().optional(),
  sha256: z.string().optional(),
  copyright: z.string().optional(),
  notice: z.string().optional(),
  licenseText: z.string().optional(),
  adaptation: z.string().optional(),
});
const Guidance = z.looseObject({
  id: z.string().min(1),
  version: z.string(),
  body: z.string(),
  sha256: z.string(),
  origin: z.string(),
  sources: z.array(Provenance),
  adaptation: z.string(),
  name: z.string().optional(),
  description: z.string().optional(),
  sourceScope: z.string().optional(),
});
const EffectiveSkill = z.looseObject({
  id: z.string().min(1),
  name: z.string(),
  description: z.string(),
  enabled: z.boolean(),
  version: z.string(),
  inherited: z.boolean(),
  global: z.looseObject({ enabled: z.boolean(), version: z.string() }),
});
export const CatalogSkill = EffectiveSkill.extend({
  detail: Guidance.nullable(),
  versions: z.array(z.looseObject({ version: z.string(), origin: z.string(), sha256: z.string() })),
});
const OwnSelection = z.looseObject({
  id: z.string().min(1),
  skillId: z.string().min(1),
  name: z.string(),
  description: z.string(),
  version: z.string(),
  enabled: z.boolean(),
  owner: z.literal('yours'),
});
const OwnGuidance = z.looseObject({
  id: z.string().min(1),
  name: z.string(),
  description: z.string(),
  version: z.string(),
  body: z.string(),
  sha256: z.string(),
  origin: z.string(),
  yours: z.boolean(),
  metadata: Metadata,
  files: z.array(BundleFile.extend({ inert: z.boolean() })),
  fileCounts: z.record(z.string(), Count),
  filesNotListed: Count.optional(),
});
const ScopeSnapshot = z.looseObject({
  scope: z.string(),
  revision: z.number().int(),
  globalRevision: z.number().int(),
  skills: z.array(CatalogSkill),
  audit: z.array(
    z.looseObject({
      id: z.number().int(),
      scope: z.string(),
      revision: z.number().int(),
      beforeValue: z.string(),
      afterValue: z.string(),
      created: z.number(),
    }),
  ),
  runs: z.array(
    z.looseObject({
      id: z.string(),
      status: z.string(),
      selection: z.array(z.union([EffectiveSkill, OwnSelection])),
      used: z.array(z.union([Guidance, OwnGuidance])),
    }),
  ),
});
const AppGuide = z.looseObject({
  tools: z.array(z.string()),
  settings: Metadata,
  controls: z.string(),
  limitations: z.looseObject({
    cloud: z.string(),
    browserOnWorkers: z.string(),
    protectedLogin: z.string(),
    push: z.string(),
    skillAuthority: z.string(),
  }),
});
export const Skills = ScopeSnapshot.extend({ appGuide: AppGuide });

export const SkillChange = z.strictObject({
  botId: z.string().min(1).nullable().optional(),
  id: z.string().min(1),
  expectedRevision: z.number().int().nonnegative(),
  expectedGlobalRevision: z.number().int().nonnegative(),
  enabled: z.boolean().optional(),
  version: z.string().optional(),
  text: z.string().optional(),
  reset: z.literal(true).optional(),
  revert: z.number().int().optional(),
});
export const SkillChanged = ScopeSnapshot;

const SkillScope = z.strictObject({ all: z.boolean(), bots: z.record(z.string(), z.boolean()) });
export const UserSkillSummary = z.looseObject({
  id: z.string().min(1),
  slug: z.string(),
  modelId: z.string(),
  name: z.string(),
  description: z.string(),
  state: z.string(),
  revision: z.number().int(),
  version: z.number().int(),
  scope: Audience,
  updated: z.number(),
  created: z.number(),
  bytes: Count,
  files: z.array(z.looseObject({ path: z.string(), bytes: Count, inert: z.boolean() })),
  bundle: z.looseObject({ files: Count, bytes: Count, kinds: z.record(z.string(), Count) }),
});
const Limits = z.looseObject({
  name: Count,
  description: Count,
  body: Count,
  files: Count,
  file: Count,
  total: Count,
  skills: Count,
  versions: Count,
  path: Count,
  imports: Count,
  frontmatter: Count,
});
export const UserSkillList = z.looseObject({ limits: Limits, skills: z.array(UserSkillSummary) });
export const UserSkill = UserSkillSummary.extend({
  body: z.string(),
  sha256: z.string(),
  source: z.string(),
  fileText: z.array(TextFile),
  bundleFiles: z.array(BundleFile),
  metadata: Metadata,
  versions: z.array(
    z.looseObject({
      n: z.number().int(),
      name: z.string(),
      source: z.string(),
      sha256: z.string(),
      bytes: Count,
      created: z.number(),
    }),
  ),
  audit: z.array(
    z.looseObject({
      id: z.number().int(),
      action: z.string(),
      revision: z.number().int(),
      detail: Metadata,
      created: z.number(),
    }),
  ),
});

export const UserSkillCreate = z.strictObject({
  actionId: ActionId,
  name: z.string().optional(),
  description: z.string().optional(),
  body: z.string().optional(),
  files: z.array(SkillFile).optional(),
  source: z.enum(['created', 'imported']).optional(),
  scope: SkillScope.optional(),
  importId: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});
export const UserSkillUpdate = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  actionId: ActionId,
  name: z.string().optional(),
  description: z.string().optional(),
  body: z.string().optional(),
  files: z.array(SkillFile).optional(),
  restoreVersion: z.number().int().positive().optional(),
  importId: z.string().optional(),
});
export const UserSkillState = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  actionId: ActionId,
  action: z.enum(['enable', 'disable', 'archive', 'restore']),
});
export const UserSkillScope = z.strictObject({
  expectedRevision: z.number().int().nonnegative(),
  actionId: ActionId,
  all: z.boolean().optional(),
  bots: z.record(z.string(), z.boolean().nullable()).optional(),
});
export const SkillParse = z.strictObject({ files: z.array(SkillFile) });
const ParsedContent = {
  name: z.string(),
  description: z.string(),
  body: z.string(),
  metadata: Metadata,
  skipped: z.array(z.looseObject({ path: z.string(), reason: z.string() })),
  warnings: z.array(z.string()),
};
export const SkillParsed = z.looseObject({ ...ParsedContent, files: z.array(TextFile) });
export const SkillImportPreview = z.looseObject({
  ...ParsedContent,
  importId: z.string().min(1),
  files: z.array(BundleFile.extend({ text: z.boolean() })),
});
const SkillImportResponse = envelope(SkillImportPreview);

export const SkillDraftApprove = z.strictObject({
  chatId: z.string().min(1),
  edit: z
    .strictObject({
      name: z.string().optional(),
      description: z.string().optional(),
      body: z.string().optional(),
      files: z.array(SkillFile).optional(),
      scope: SkillScope.optional(),
    })
    .optional(),
});
export const SkillDraftReject = z.strictObject({ chatId: z.string().min(1) });
const SkillBefore = z.looseObject({
  name: z.string(),
  description: z.string(),
  body: z.string(),
  files: z.array(TextFile),
  version: z.number(),
});
export const SkillDraft = z.looseObject({
  id: z.string().min(1),
  chatId: z.string(),
  botId: z.string(),
  account: z.string(),
  status: z.string(),
  name: z.string(),
  description: z.string(),
  body: z.string(),
  files: z.array(TextFile),
  scope: Audience,
  skillId: z.string().nullable(),
  created: z.number(),
  decided: z.number().nullable(),
  updates: SkillBefore.nullable().optional(),
  expiresAt: z.number().optional(),
});

export function parseSkills(input: unknown): Catalog {
  const result = Skills.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load these skills. Try again.');
  return result.data;
}
export function parseSkillChanged(input: unknown): Changed {
  const result = SkillChanged.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the skill change. Reload skills before trying again.');
  return result.data;
}
export function parseUserSkillList(input: unknown): OwnList {
  const result = UserSkillList.safeParse(input);
  if (!result.success) throw new Error('Couldn’t load your skills. Try again.');
  return result.data;
}
export function parseUserSkill(input: unknown): Own {
  const result = UserSkill.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the saved skill. Reload skills before trying again.');
  return result.data;
}
export function parseSkillParsed(input: unknown): Parsed {
  const result = SkillParsed.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read these skill files. Try again.');
  return result.data;
}
export function parseSkillImportPreview(input: unknown): Imported {
  const result = SkillImportPreview.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read this skill import. Try again.');
  return result.data;
}
export function parseSkillImportResponse(input: unknown): Imported {
  const result = SkillImportResponse.safeParse(input);
  if (!result.success) throw new Error('Couldn’t read this skill import. Try again.');
  return result.data.data;
}
export function parseSkillDraft(input: unknown): Draft {
  const result = SkillDraft.safeParse(input);
  if (!result.success)
    throw new Error('Couldn’t confirm the skill decision. Reload the chat before trying again.');
  return result.data;
}
