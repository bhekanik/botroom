import type {
  ManagedConnections,
  ManagedConnectionChange,
} from '../../../contracts/generated/api-types.generated.ts';

export type App = ManagedConnections['apps'][number];
export type Connection = App['connections'][number];
export type Send = (command: ManagedConnectionChange, openGoogle?: boolean) => Promise<boolean>;
