import type { VoiceSettings as VoiceSettingsChange } from '../../../../contracts/generated/api-types.generated.ts';

export type Change =
  | { kind: 'settings'; body: VoiceSettingsChange }
  | { kind: 'key'; provider: string; key: string }
  | { kind: 'removeKey'; provider: string }
  | { kind: 'provider'; provider: string; config: Record<string, string>; token?: string }
  | { kind: 'removeProvider'; provider: string };
