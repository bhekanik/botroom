import type {
  Skills as SkillsResult,
  SettingsClientWorkerDetail,
  SettingsClientPolicyRule,
  SettingsClientPolicy,
  SettingsClientFileGrant,
  SettingsClientCloud,
  SettingsClientState,
  SettingsClientPasskeys,
  SettingsClientAccess,
} from '../../../contracts/generated/api-types.generated.ts';
import { SettingsStateClientSchema } from '../../../contracts/generated/client.generated.mjs';
import type { WorkspaceState } from '@/data/schema';
export {
  SettingsWorkerDetailSchema as WorkerDetailSchema,
  SettingsPolicyRuleSchema as PolicyRuleSchema,
  SettingsPasskeysSchema as PasskeysSchema,
  SettingsAccessSchema as AccessSchema,
  SettingsInviteSchema as InviteSchema,
} from '../../../contracts/generated/client.generated.mjs';

export type WorkerDetail = SettingsClientWorkerDetail;
export type PolicyRule = SettingsClientPolicyRule;
export type FileGrant = SettingsClientFileGrant;
export type Cloud = SettingsClientCloud;
export type Passkey = SettingsClientPasskeys[number];
export type Access = SettingsClientAccess;

type NamedFields<T> = {
  [Key in keyof T as string extends Key ? never : number extends Key ? never : Key]: T[Key];
};
export type Policy = Omit<NamedFields<SettingsClientPolicy>, 'catalog'> & {
  catalog: Map<string, SettingsClientPolicy['catalog'][number]['entry']>;
} & Record<string, unknown>;
export type SettingsState = {
  [Key in keyof NamedFields<SettingsClientState>]: Key extends 'policy'
    ? Policy | null
    : SettingsClientState[Key];
} & Record<string, unknown>;
export function settingsState(state: WorkspaceState): SettingsState {
  const value = SettingsStateClientSchema.parse(state);
  return {
    ...value,
    policy: value.policy
      ? {
          ...value.policy,
          catalog: new Map(value.policy.catalog.map((row) => [row.action, row.entry])),
        }
      : null,
  };
}

export {
  SkillsSchema,
  CatalogSkillSchema as SkillSchema,
} from '../../../contracts/generated/client.generated.mjs';
export type Skills = SkillsResult;
export type Skill = SkillsResult['skills'][number];

export function skillsDiagnostics(data: {
  appGuide?: unknown;
  runs?: unknown;
  audit?: unknown;
}): string {
  return JSON.stringify(
    { appGuide: data.appGuide ?? null, recentRuns: data.runs ?? [], audit: data.audit ?? [] },
    null,
    2,
  );
}
