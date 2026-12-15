import type { Model } from '@/data/schema';

export type ModelRef =
  import('../../../contracts/generated/api-types.generated.ts').WorkspaceClientModelRef;
export const modelValue = (provider: string, id: string) => `${provider}/${id}`;
export const splitModelValue = (value: string): ModelRef => {
  const slash = value.indexOf('/');
  return { provider: value.slice(0, slash), model: value.slice(slash + 1) };
};

export const paid = (m: Pick<Model, 'provider' | 'payPerUse'> & { custom?: boolean | undefined }) =>
  m.payPerUse || m.provider === 'openrouter' || m.custom === true;
export {
  ElsewhereSchema,
  ModelSettingsSchema,
  BackgroundModelsSchema,
} from '../../../contracts/generated/client.generated.mjs';
import {
  parseWorkspaceBackground,
  parseWorkspaceModelSettings,
} from '../../../contracts/generated/client.generated.mjs';
export type {
  WorkspaceModelElsewhere as Elsewhere,
  WorkspaceModelSettings as ModelSettings,
  WorkspaceModelBackgroundModels as BackgroundModels,
  WorkspaceModelBackground as BackgroundEntry,
} from '../../../contracts/generated/api-types.generated.ts';
export type ModelJob = 'new_bot' | 'dream';
export type BackgroundJob = 'dream' | 'understanding';
export const backgroundModels = parseWorkspaceBackground;
export const modelSettings = parseWorkspaceModelSettings;
