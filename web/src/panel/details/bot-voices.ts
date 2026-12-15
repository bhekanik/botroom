export const VOICE_OPTIONS = [
  { id: '', label: 'Account default', help: 'Uses the read-aloud voice from Settings → Voice' },
  { id: 'aura-2-thalia-en', label: 'Thalia', help: 'Clear and warm' },
  { id: 'aura-2-andromeda-en', label: 'Andromeda', help: 'Calm and expressive' },
  { id: 'aura-2-apollo-en', label: 'Apollo', help: 'Confident and steady' },
  { id: 'aura-2-orion-en', label: 'Orion', help: 'Deep and measured' },
  { id: 'aura-asteria-en', label: 'Asteria (classic)', help: 'Original Aura voice' },
] as const;

export function voiceLabel(voice: string | null | undefined): string {
  const id = voice ?? '';
  return VOICE_OPTIONS.find((option) => option.id === id)?.label ?? id;
}
