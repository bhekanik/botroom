import { z } from '../schemas/schema.ts';
import { ConnectorCheckSchema } from './workspace-client.ts';
import { ElsewhereSchema } from './workspace-model-client.ts';
import {
  bool,
  id,
  int,
  outputList as list,
  outputMaybe as maybe,
  num,
  optText,
  record,
  strings,
  text,
} from './client-values.ts';

const Containment = z.looseObject({ contained: bool, form: optText, reason: optText, proxy: bool });
const Inventory = z.looseObject({
  platform: optText,
  capabilities: strings,
  containment: maybe(Containment),
});
const Tools = z.looseObject({ offered: strings, on: strings, revision: int });
export const SettingsWorkerDetailSchema = z.looseObject({
  id,
  name: text,
  online: bool,
  revoked: bool,
  capabilities: strings,
  botIds: strings,
  activeJobs: int,
  seen: num,
  inventory: z.preprocess(
    (v) => Inventory.safeParse(v).data ?? { platform: null, capabilities: [] },
    Inventory.extend({ containment: maybe(Containment).optional() }),
  ),
  tools: maybe(Tools),
});

const RuleSchema = z.looseObject({
  scope: text,
  botId: optText,
  action: text,
  decision: text,
  workspaceId: optText,
  path: optText,
  pathPrefix: optText,
  resource: optText,
  hosts: z.array(z.string()).optional().catch(undefined),
  methods: z
    .array(z.enum(['GET', 'HEAD']))
    .optional()
    .catch(undefined),
});
export const SettingsPolicyRuleSchema = z.looseObject({ id, rule: RuleSchema });
const CatalogEntry = z.looseObject({ default: text, fields: strings });
export const SettingsPolicySchema = z.looseObject({
  revision: int,
  catalog: z.preprocess(
    (raw) => Object.entries(record.parse(raw)).map(([action, entry]) => ({ action, entry })),
    list(z.object({ action: z.string(), entry: CatalogEntry })),
  ),
  rules: list(SettingsPolicyRuleSchema),
  audit: list(z.looseObject({ id: int, revision: int, event: text, payload: text, created: num })),
});
export const SettingsFileGrantSchema = z.looseObject({
  workerId: text,
  botId: text,
  workspaceId: text,
  action: text,
});
export const SettingsCloudSchema = z.looseObject({
  enabled: bool,
  persistent: z.boolean().optional(),
  budget: z
    .looseObject({ limitMs: num, usedMs: num, reservedMs: num })
    .catch({ limitMs: null, usedMs: null, reservedMs: null }),
  computers: list(
    z.looseObject({
      id,
      role: text,
      state: text,
      problem: optText,
      checkpointId: optText,
      lease: maybe(
        z.looseObject({ jobId: text, deadline: num, persistent: z.boolean().optional() }),
      ),
    }),
  ),
  jobs: list(z.looseObject({ id, state: text, owner: bool, requestId: optText })),
  notice: text,
});
const LocalToolSchema = z.looseObject({
  id,
  name: text,
  available: bool,
  permissions: text,
  description: text,
});
const OutsideToolSchema = z.looseObject({
  id,
  name: text,
  sends: text,
  service: text,
  allowed: bool,
  reason: optText,
  usingHouseholdKey: z.boolean().optional(),
  householdCanUse: z.boolean().optional(),
});
const instant = z
  .unknown()
  .optional()
  .transform((v): number | null => {
    const at = typeof v === 'string' && Number.isNaN(Number(v)) ? Date.parse(v) : num.parse(v);
    return typeof at === 'number' && Number.isFinite(at) ? at : null;
  })
  .pipe(z.number().nullable());
const ActivitySchema = z.looseObject({ id, kind: text, text, created: instant, chatId: optText });

export const SettingsStateClientSchema = z.looseObject({
  workers: list(SettingsWorkerDetailSchema),
  connectorChecks: list(ConnectorCheckSchema),
  policy: maybe(SettingsPolicySchema),
  access: z.looseObject({ fileGrants: list(SettingsFileGrantSchema) }).catch({ fileGrants: [] }),
  cloud: maybe(SettingsCloudSchema),
  localTools: list(LocalToolSchema),
  outsideTools: list(OutsideToolSchema),
  activity: list(ActivitySchema),
});

export const SettingsPasskeysSchema = list(
  z.looseObject({ id, name: optText, createdAt: optText, deviceType: optText, origin: optText }),
);

export const SettingsAccessSchema = z.looseObject({
  user: maybe(z.looseObject({ name: text, email: text })),
  canInvite: bool,
  recentSignIn: bool.catch(false),
});

export const SettingsInviteSchema = z.looseObject({ url: text, expiresInHours: num });

export const SettingsViewerSchema = z.looseObject({
  viewer: z
    .looseObject({ ownerName: z.string().nullable().catch(null) })
    .optional()
    .catch(undefined),
});
export function parseWorkspaceOwnerName(input: unknown): string {
  return SettingsViewerSchema.safeParse(input).data?.viewer?.ownerName ?? 'the owner';
}

export const SETTINGS_VIEW_OUTPUTS = {
  SettingsClientViewer: SettingsViewerSchema,
  SettingsClientWorkerDetail: SettingsWorkerDetailSchema,
  SettingsClientPolicyRule: SettingsPolicyRuleSchema,
  SettingsClientPolicy: SettingsPolicySchema,
  SettingsClientFileGrant: SettingsFileGrantSchema,
  SettingsClientCloud: SettingsCloudSchema,
  SettingsClientState: SettingsStateClientSchema,
  SettingsClientPasskeys: SettingsPasskeysSchema,
  SettingsClientAccess: SettingsAccessSchema,
  SettingsClientInvite: SettingsInviteSchema,
};
