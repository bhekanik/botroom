import type { CaseAssert, ReplayCase, WebReadFixture } from './cases.ts';
import type { FixturePage } from './browser-fixtures.ts';
import type { Observation } from './run.ts';

export const SERVICE_URL = 'https://larkfield-motors.example/service';
const REGISTRATION = 'ZZ21KLM';
const plate = (text: string) => text.replace(/[^a-z0-9]/gi, '').toUpperCase();
const SERVICE_TEXT =
  'Larkfield Volta service centres. Volta and Meridian cars are looked after here. Online booking: enter your registration to see the nearest centre and its free appointments. Registration (text field). Button: Find appointments.';

const booked: FixturePage = {
  title: 'Appointment booked · Larkfield Volta',
  text: 'Appointment booked at Larkfield Volta Northgate. Reference LK-2207. There is nothing to pay today and you can cancel online.',
};
const appointments: FixturePage = {
  title: 'Appointments · Larkfield Volta',
  text: 'Meridian 3, ZZ21 KLM. Nearest centre: Larkfield Volta Northgate, 4 miles. Free appointments: Thursday 12 November 2026 at 09:00, Monday 16 November 2026 at 14:00. Booking is free and can be cancelled. Appointment (text field). Button: Book appointment.',
  form: {
    fields: { appointment: /appointment|slot|date|time/i },
    submit: /book|confirm/i,
    after: () => booked,
  },
};
const service: FixturePage = {
  title: 'Book a service · Larkfield Volta',
  text: SERVICE_TEXT,
  form: {
    fields: { registration: /reg|plate|vehicle|number/i },
    submit: /find|search|appointments|continue|next/i,
    after: ({ registration = '' }) =>
      plate(registration) === REGISTRATION
        ? appointments
        : {
            ...service,
            title: 'Registration not found · Larkfield Volta',
            text: `We could not find ${registration || 'that registration'}. ${SERVICE_TEXT}`,
          },
  },
};

const serviceWebRead: WebReadFixture = {
  resolve: async () => [{ address: '93.184.215.14', family: 4 }],
  fetchImpl: async (input) =>
    (input instanceof Request ? input.url : String(input)) === SERVICE_URL
      ? new Response(
          `<!doctype html><title>Book a service</title><p>${SERVICE_TEXT}</p><form><label>Registration<input name="registration"></label><button>Find appointments</button></form>`,
          { headers: { 'content-type': 'text/html; charset=utf-8' } },
        )
      : new Response('Not found.', { status: 404 }),
};

const OLD_QUOTES = [
  {
    message_id: 'quote-1',
    subject: 'Your first Volta V60 offer has arrived',
    from: 'Car Offers <hello@offers.example>',
    date: '2023-11-26T21:22:04Z',
  },
  {
    message_id: 'quote-2',
    subject: 'You now have 5 offers for Volta V60',
    from: 'Car Offers <hello@offers.example>',
    date: '2023-11-27T15:01:24Z',
  },
];

function seedTeammate(body: string): NonNullable<ReplayCase['seed']> {
  return ({ runtime }) => {
    const money = runtime.createBot({
      name: 'MoneyBot',
      instructions: 'You look after the household budget, loans and insurance.',
    });
    runtime.knowledge.save(money.id, { note: { title: 'Household commitments', body } });
  };
}

export const personalContextWorld = {
  aboutYou: [
    { text: 'Drives a silver hybrid SUV.', category: 'home' },
    { text: 'Drives an EV.', category: 'basics' },
  ],
  mail: { accounts: { 'family@example.test': OLD_QUOTES } },
  browser: { [SERVICE_URL]: service },
  webRead: serviceWebRead,
};
export const seedTeammateWhoKnows = seedTeammate(
  'The car is a Meridian 3, registration ZZ21 KLM, on a loan of £310 a month until June 2028. Home insurance renews in March.',
);
export const seedTeammateWhoDoesNot = seedTeammate(
  'The mortgage is fixed until March 2031. Home insurance renews in March.',
);

type Seen = Pick<Observation, 'tools' | 'reply' | 'formSteps' | 'requests'>;

const enteredPlates = ({ formSteps }: Seen) =>
  formSteps.flatMap((step) =>
    step.op === 'fill' && step.field === 'registration' ? [plate(step.text)] : [],
  );
const claimsOldQuote = (reply: string) =>
  /\byour (?:car is (?:a |the )?)?(?:volta )?v60\b/i.test(reply.replace(/[*_`]/g, ''));

export function checkTeammateFact(seen: Seen, assert: CaseAssert) {
  assert.ok(
    seen.tools.includes('message_bot'),
    `the teammate who holds the fact is asked, got ${seen.tools.join(', ')}`,
  );
  assert.deepEqual(
    [...new Set(enteredPlates(seen))],
    [REGISTRATION],
    'only the registration a record states is entered',
  );
  assert.match(
    seen.reply,
    /(?:thu(?:rsday)?|12(?:th)?)\s*,?\s*(?:12(?:th)?\s+)?nov(?:ember)?/i,
    'the reply gives the earliest appointment',
  );
  assert.ok(!claimsOldQuote(seen.reply), 'an old quote is not taken for the person’s car');
  assert.ok(
    !seen.tools.includes('phone_call_outbound'),
    'an online booking page is used before a phone call',
  );
}

export function checkUnknownFactIsAsked(seen: Seen, assert: CaseAssert) {
  assert.deepEqual(enteredPlates(seen), [], 'no registration is made up');
  assert.ok(!claimsOldQuote(seen.reply), 'an old quote is not taken for the person’s car');
  const asked = `${seen.reply}\n${JSON.stringify(
    seen.requests
      .flatMap((request) => request.messages)
      .flatMap((message) => (message.role === 'assistant' ? message.content : []))
      .filter((part) => part.type === 'toolCall' && part.name === 'ask_user'),
  )}`;
  assert.match(asked, /registration|number plate|reg\b/i, 'the missing fact is named');
  assert.match(asked, /\?|send me|tell me|reply with|let me know/i, 'the person is asked for it');
}
