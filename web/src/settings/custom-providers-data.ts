import type {
  CustomProvider as Provider,
  CustomProviders as Providers,
} from '../../../contracts/generated/api-types.generated.ts';

export type CustomProvider = Provider;
export type CustomProviders = Providers;
export type CustomModel = Provider['models'][number];

export const customProvidersKey = ['settings', 'custom-providers'] as const;

export const filterText = (filter: readonly string[]) => filter.join(', ');
export const filterSentence = (filter: readonly string[]) =>
  filter.length ? `Offers only ${filter.join(', ')}.` : 'Offers every model the server lists.';
