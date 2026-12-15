export const DPA = Object.freeze({ published: 'published', onRequest: 'on_request', none: 'none' });

const defs = [
  {
    id: 'tavily',
    kind: 'index',
    label: 'Tavily',
    base: 'https://api.tavily.com',
    keyPattern: /^tvly-[A-Za-z0-9_-]{8,200}$/,
    microsPerQuery: 8_000,
    dpa: DPA.onRequest,
    storesResults: 'allowed',
    price: '1,000 free searches a month, then $8 per 1,000.',
    setup: {
      keysUrl: 'https://app.tavily.com',
      linkLabel: 'Open app.tavily.com',
      steps: [
        'Open app.tavily.com and sign up or sign in. No card is needed.',
        'Copy the API key on the overview page. It starts with tvly-.',
        'In Tavily’s settings, turn off “Allow use of query data”.',
        'Paste the key here.',
      ],
      cost: '1,000 free searches a month, then $8 per 1,000.',
    },
  },
];

const byId = new Map(
  defs.map((def) => [
    def.id,
    Object.freeze({
      ...def,
      setup: Object.freeze({ ...def.setup, steps: Object.freeze([...def.setup.steps]) }),
    }),
  ]),
);
export type SearchProvider = NonNullable<ReturnType<typeof byId.get>>;
export const searchProvider = (id: unknown) =>
  typeof id === 'string' ? (byId.get(id) ?? null) : null;
export const DEFAULT_SEARCH_PROVIDER = 'tavily';
