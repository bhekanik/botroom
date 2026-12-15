export const OPENROUTER = 'openrouter';

export const errorText = (error: unknown) =>
  error instanceof Error && error.message ? error.message : 'Couldn’t load OpenRouter models.';
