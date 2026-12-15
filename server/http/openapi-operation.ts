export const botIdParameter = {
  name: 'botId',
  in: 'path',
  required: true,
  schema: { type: 'string' },
} as const;
export const chatIdParameter = {
  name: 'chatId',
  in: 'path',
  required: true,
  schema: { type: 'string' },
} as const;

export const pathParameter = (name: string) => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string' },
});
export const queryParameter = (name: string) => ({ name, in: 'query', schema: { type: 'string' } });

export const operationBuilder =
  (json: (name: string) => unknown) =>
  (
    operationId: string,
    description: string,
    response: string,
    {
      parameters = [],
      body,
      status = '200',
      refusals = [],
    }: { parameters?: unknown[]; body?: string; status?: string; refusals?: string[] } = {},
  ) => ({
    operationId,
    ...(parameters.length ? { parameters } : {}),
    ...(body ? { requestBody: { required: true, content: json(body) } } : {}),
    responses: {
      [status]: { description, content: json(`${response}Envelope`) },
      ...Object.fromEntries(
        refusals.map((code) => [
          code,
          { description: 'The refusal, in words for the person', content: json('ErrorEnvelope') },
        ]),
      ),
    },
  });
