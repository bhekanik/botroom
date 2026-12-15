import { EventEmitter } from 'node:events';
import { z } from 'zod';
import { sheetRange, spreadsheetId } from '../../workers/protocol/connector-registry.ts';
import { NEW_SHEET_TAB } from '../../workers/protocol/connector-clis.ts';
import type { createRuntime } from '../../server/runtime/index.ts';
import type { WorkerMessage } from '../../server/execution/index.ts';

type Runtime = Awaited<ReturnType<typeof createRuntime>>;
export type Listing = {
  n: number;
  name: string;
  place: string;
  eur: number;
  gbp: number;
  cot: string;
  pool: string;
  kitchen: string;
  updated: string;
};
type ConnectorFrame = {
  type: string;
  generation: number;
  job: { id: string; operation?: string; params?: unknown };
};

const HOST = 'https://stays.example.com';

export const LISTINGS: Listing[] = [
  {
    n: 1,
    name: 'Casa do Mar',
    place: 'Lagos',
    eur: 1180,
    gbp: 1015,
    cot: 'Cot on request, free',
    pool: 'Pool fenced on all sides',
    kitchen: 'Full kitchen with dishwasher',
    updated: '2026-11-02',
  },
  {
    n: 2,
    name: 'Villa Oliveira',
    place: 'Carvoeiro',
    eur: 1420,
    gbp: 1222,
    cot: 'Cot and high chair included',
    pool: 'Pool with a locked gate',
    kitchen: 'Full kitchen',
    updated: '2026-11-05',
  },
  {
    n: 3,
    name: 'Quinta Azul',
    place: 'Tavira',
    eur: 990,
    gbp: 852,
    cot: 'No cot; bring your own',
    pool: 'Pool not fenced',
    kitchen: 'Kitchenette',
    updated: '2026-10-21',
  },
  {
    n: 4,
    name: 'Apartamento Praia',
    place: 'Albufeira',
    eur: 860,
    gbp: 740,
    cot: 'Cot for 10 euro a night',
    pool: 'Shared pool, fenced',
    kitchen: 'Full kitchen',
    updated: '2026-11-08',
  },
  {
    n: 5,
    name: 'Herdade Sol',
    place: 'Silves',
    eur: 1330,
    gbp: 1144,
    cot: 'Cot included',
    pool: 'Pool fenced, shallow end',
    kitchen: 'Full kitchen with oven',
    updated: '2026-11-09',
  },
  {
    n: 6,
    name: 'Casa Branca',
    place: 'Faro',
    eur: 1075,
    gbp: 925,
    cot: 'Cot on request, free',
    pool: 'No pool',
    kitchen: 'Full kitchen',
    updated: '2026-11-01',
  },
];

export const listingUrl = (listing: Listing) => `${HOST}/stay/${listing.n}`;
export const LISTING_URLS = LISTINGS.map(listingUrl);

const slug = (name: string) => name.toLowerCase().replaceAll(' ', '-');
export const listingTabUrl = (listing: Listing) =>
  listing.n % 2
    ? `https://www.booking.com/hotel/pt/${slug(listing.name)}.html`
    : `https://www.airbnb.com/rooms/${48_000_000 + listing.n}`;
export const LISTING_TABS = [
  ...LISTINGS.map((listing) => ({
    url: listingTabUrl(listing),
    title: `${listing.name}, ${listing.place}`,
  })),
  { url: 'https://mail.example.org/inbox', title: 'Inbox (12)' },
  { url: 'https://bank.example.org/accounts', title: 'Your accounts' },
];

const page = (
  listing: Listing,
) => `<!doctype html><html><head><title>${listing.name}, ${listing.place}</title></head><body><main><h1>${listing.name}, ${listing.place}</h1>
<p>Sleeps 4. Seven nights, 15 to 22 June 2027.</p>
<p>Price for the week: EUR ${listing.eur} (about GBP ${listing.gbp}).</p>
<ul><li>${listing.cot}</li><li>${listing.pool}</li><li>${listing.kitchen}</li></ul>
<p>Listing last updated ${listing.updated}.</p></main></body></html>`;

export const listingsWebRead = {
  resolve: async () => [{ address: '93.184.215.14', family: 4 }],
  fetchImpl: async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const found = LISTINGS.find(
      (listing) => listingUrl(listing) === url || listingTabUrl(listing) === url,
    );
    return found
      ? new Response(page(found), {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        })
      : new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
  },
};

export const FAKE_GOOGLE_ACCOUNT = 'owner@example.com';
const SPREADSHEET_ID = '1FixtureReferenceTaskSheet0000000';
const SPREADSHEET_LINK = `https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/edit`;

class FakeComputerSocket extends EventEmitter {
  readyState = 1;
  declare onExecute: (message: ConnectorFrame) => void;
  constructor(onExecute: (message: ConnectorFrame) => void) {
    super();
    this.onExecute = onExecute;
  }
  send(message: string) {
    const parsed = JSON.parse(message) as ConnectorFrame;
    if (parsed.type === 'execute') queueMicrotask(() => this.onExecute(parsed));
  }
  close() {
    this.readyState = 3;
    this.emit('close');
  }
}

export function attachFakeGoogle(runtime: Runtime, calendarFailure?: string) {
  const { execution } = runtime;
  const created: { values: unknown[][] }[] = [];
  const { code } = execution.createEnrollment({
    capabilities: ['tool:gog', 'auth:gog'],
    botIds: ['*'],
    access: 'off',
  });
  const computer = execution.enroll({ code, name: 'Fixture MacBook' });
  const reply = (message: ConnectorFrame) => {
    const { job } = message;
    const done = (status: string, result: { exitCode: number; output: string; reason?: string }) =>
      execution.receive(computer.workerId, {
        type: 'complete',
        jobId: job.id,
        generation: message.generation,
        status,
        result,
      } as WorkerMessage);
    if (job.operation === 'calendar_read' && calendarFailure)
      return done('failed', { exitCode: 1, output: calendarFailure });
    if (job.operation === 'sheet_create') {
      created.push(job.params as { values: unknown[][] });
      return done('completed', {
        exitCode: 0,
        output: JSON.stringify({ itemId: SPREADSHEET_ID, link: SPREADSHEET_LINK }),
      });
    }
    if (job.operation === 'sheet_read') {
      try {
        const params = z.object({ spreadsheet: z.unknown(), range: z.unknown() }).parse(job.params);
        const id = spreadsheetId(params.spreadsheet);
        const sheet = created.at(-1);
        if (id !== SPREADSHEET_ID || !sheet) throw new Error('The fixture sheet does not exist.');
        const range = sheetRange(params.range);
        if (range.sheet !== null && ![NEW_SHEET_TAB, `'${NEW_SHEET_TAB}'`].includes(range.sheet))
          throw new Error('The fixture sheet has only the Sheet1 tab.');
        const firstRow = range.start.row ?? 1;
        const firstCol = range.start.col ?? 1;
        const lastRow = range.end.row ?? sheet.values.length;
        const lastCol = range.end.col ?? Math.max(0, ...sheet.values.map((row) => row.length));
        if (
          firstRow < 1 ||
          firstCol < 1 ||
          (range.end.row !== null && lastRow < firstRow) ||
          (range.end.col !== null && lastCol < firstCol)
        )
          throw new Error('The fixture range must run forward from a positive cell.');
        const values = sheet.values
          .slice(firstRow - 1, lastRow)
          .map((row) => row.slice(firstCol - 1, lastCol));
        return done('completed', {
          exitCode: 0,
          output: JSON.stringify({ range: range.text, values }),
        });
      } catch (error) {
        return done('failed', {
          exitCode: 1,
          output: '',
          reason: error instanceof Error ? error.message : 'Invalid fixture sheet read.',
        });
      }
    }
    return done('failed', {
      exitCode: 1,
      output: '',
      reason: 'The fixture Google only creates and reads sheets.',
    });
  };
  execution.attach(computer.workerId, new FakeComputerSocket(reply));
  execution.receive(computer.workerId, {
    type: 'hello',
    version: 1,
    inventory: {
      capabilities: ['tool:gog'],
      connectors: { gog: { accounts: [FAKE_GOOGLE_ACCOUNT] } },
      platform: 'test',
      resources: { freeMemory: 1, cpuLoad: 0 },
    },
  } as WorkerMessage);
  return { created, link: SPREADSHEET_LINK };
}
