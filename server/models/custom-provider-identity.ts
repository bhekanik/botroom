export const NEW_SHOWN_LIMIT = 8;

export const NOT_AVAILABLE =
  'This chat uses a model from an OpenAI-compatible provider your account can’t use. Add it in Settings → Models, or choose another model. Nothing was sent.';

export const notOffered = (provider: string, model: string) =>
  `${provider} isn’t allowed to offer ${model} (it doesn’t match this provider’s model filter, or it isn’t in its list). Choose another model. Nothing was sent.`;
