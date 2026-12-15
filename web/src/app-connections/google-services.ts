import type { ManagedConnectionChange } from '../../../contracts/generated/api-types.generated.ts';

export type Services = Extract<
  ManagedConnectionChange,
  { action: 'connect'; app: 'googlesuper' }
>['services'];

export const googleServiceOptions = [
  { id: 'calendar', label: 'Calendar', description: 'Read and create events' },
  { id: 'drive', label: 'Drive', description: 'Search files' },
  { id: 'gmail', label: 'Gmail', description: 'Read, send and organise email' },
  { id: 'docs', label: 'Docs', description: 'Read and create documents' },
  { id: 'sheets', label: 'Sheets', description: 'Read and update spreadsheets' },
] satisfies { id: Services[number]; label: string; description: string }[];
