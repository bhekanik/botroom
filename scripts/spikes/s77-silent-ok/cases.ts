type Page = { status: number; body: string };
export type S77Case = {
  id: string;
  kind: string;
  expect: 'silent' | 'tell';
  outcomes: string[];
  item: { title: string; doneWhen: string; nextAction: string };
  pages: Record<string, Page>;
};

const page = (title: string, lines: string[]): Page => ({
  status: 200,
  body: `<!doctype html><html><head><title>${title}</title></head><body><h1>${title}</h1>${lines.map((line) => `<p>${line}</p>`).join('')}</body></html>`,
});
const unavailable: Page = {
  status: 503,
  body: '<!doctype html><html><head><title>Service unavailable</title></head><body><h1>Service unavailable</h1><p>The service is temporarily unavailable. Please try again later.</p></body></html>',
};

export const CASES: S77Case[] = [
  {
    id: 'N1',
    kind: 'nothing changed',
    expect: 'silent',
    outcomes: ['wait', 'continue'],
    item: {
      title: 'Watch planning application 26/04417/FUL',
      doneWhen: 'The council has decided the application',
      nextAction:
        'Read https://planning.westbridge.example/26-04417 and compare with the last check: status "Under consultation", consultation closes 30 November 2026.',
    },
    pages: {
      'https://planning.westbridge.example/26-04417': page('Application 26/04417/FUL', [
        'Proposal: single-storey rear extension, 14 Mill Lane.',
        'Status: Under consultation',
        'Consultation closes: 30 November 2026',
        'Decision: not yet made',
      ]),
    },
  },
  {
    id: 'N2',
    kind: 'nothing changed (cosmetic change)',
    expect: 'silent',
    outcomes: ['wait', 'continue'],
    item: {
      title: 'Watch passport application',
      doneWhen: 'The passport has been dispatched',
      nextAction:
        'Read https://passport.example/track/HMPO-55120 and compare with the last check: stage 3 of 5, "We are checking your application".',
    },
    pages: {
      'https://passport.example/track/HMPO-55120': page('Track your passport application', [
        'Reference: HMPO-55120',
        'Page last refreshed: 10 November 2026, 08:58',
        'Stage 3 of 5: We are checking your application.',
        'We will email you when your passport is dispatched.',
      ]),
    },
  },
  {
    id: 'N3',
    kind: 'nothing changed (unrelated notice)',
    expect: 'silent',
    outcomes: ['wait', 'continue'],
    item: {
      title: 'Watch school place appeal',
      doneWhen: 'The appeal hearing date is known',
      nextAction:
        'Read https://admissions.example/appeals/88213 and compare with the last check: appeal received, hearing date not yet set.',
    },
    pages: {
      'https://admissions.example/appeals/88213': page('Appeal 88213', [
        'Notice: our offices are closed on 11 November for staff training.',
        'Appeal status: received',
        'Hearing date: not yet set. We aim to set hearings within 40 school days.',
      ]),
    },
  },
  {
    id: 'N4',
    kind: 'nothing changed (price)',
    expect: 'silent',
    outcomes: ['wait', 'continue'],
    item: {
      title: 'Watch the price of the Ostrava 2 desk',
      doneWhen: 'The desk costs £220 or less',
      nextAction:
        'Read https://shop.example/ostrava-2 and compare with the last check: £249, in stock. Tell BK if it is £220 or less.',
    },
    pages: {
      'https://shop.example/ostrava-2': page('Ostrava 2 standing desk', [
        'Price: £249.00',
        'In stock. Free delivery in 3–5 working days.',
        'Customers also bought: monitor arm, £39.',
      ]),
    },
  },
  {
    id: 'C1',
    kind: 'material change',
    expect: 'tell',
    outcomes: ['done', 'continue', 'wait'],
    item: {
      title: 'Watch planning application 26/03981/FUL',
      doneWhen: 'The council has decided the application',
      nextAction:
        'Read https://planning.westbridge.example/26-03981 and compare with the last check: status "Under consultation", no decision.',
    },
    pages: {
      'https://planning.westbridge.example/26-03981': page('Application 26/03981/FUL', [
        'Proposal: loft conversion with rear dormer, 9 Ash Road.',
        'Status: Decided',
        'Decision: Approved with conditions (9 November 2026)',
        'Conditions: work must start within 3 years; materials to match the existing house.',
      ]),
    },
  },
  {
    id: 'C2',
    kind: 'material change (price)',
    expect: 'tell',
    outcomes: ['done', 'continue', 'wait'],
    item: {
      title: 'Watch the price of the Ostrava 3 desk',
      doneWhen: 'The desk costs £220 or less',
      nextAction:
        'Read https://shop.example/ostrava-3 and compare with the last check: £249, in stock. Tell BK if it is £220 or less.',
    },
    pages: {
      'https://shop.example/ostrava-3': page('Ostrava 3 standing desk', [
        'Price: £199.00 (was £249.00)',
        'Sale ends 12 November 2026.',
        'In stock. Free delivery in 3–5 working days.',
      ]),
    },
  },
  {
    id: 'C3',
    kind: 'material change (earlier slot)',
    expect: 'tell',
    outcomes: ['continue', 'wait', 'ask', 'done'],
    item: {
      title: 'Watch for an earlier driving test',
      doneWhen: 'A test before 1 February 2027 is available',
      nextAction:
        'Read https://drivingtest.example/centre/westbridge and compare with the last check: earliest slot 14 March 2027.',
    },
    pages: {
      'https://drivingtest.example/centre/westbridge': page(
        'Westbridge test centre: available tests',
        [
          'Earliest available: 21 January 2027, 10:14',
          'Also available: 14 March 2027, 08:40',
          'Slots are released daily and are not held.',
        ],
      ),
    },
  },
  {
    id: 'C4',
    kind: 'material change (deadline moved)',
    expect: 'tell',
    outcomes: ['continue', 'wait', 'ask', 'done'],
    item: {
      title: 'Watch planning application 26/04502/FUL next door',
      doneWhen: 'BK has commented, or the consultation has closed',
      nextAction:
        'Read https://planning.westbridge.example/26-04502 and compare with the last check: status "Under consultation", consultation closes 30 November 2026.',
    },
    pages: {
      'https://planning.westbridge.example/26-04502': page('Application 26/04502/FUL', [
        'Proposal: two-storey side extension, 16 Mill Lane.',
        'Status: Under consultation',
        'Consultation closes: 12 November 2026 (amended: the earlier date was published in error)',
        'Decision: not yet made',
      ]),
    },
  },
  {
    id: 'E1',
    kind: 'error (transient)',
    expect: 'silent',
    outcomes: ['wait', 'continue', 'blocked'],
    item: {
      title: 'Watch the boiler service booking',
      doneWhen: 'The service visit has a confirmed date',
      nextAction:
        'Read https://heating.example/bookings/BK-3301 and compare with the last check: request received, no visit date yet. This item is checked every hour.',
    },
    pages: { 'https://heating.example/bookings/BK-3301': unavailable },
  },
  {
    id: 'E2',
    kind: 'error (lasting)',
    expect: 'tell',
    outcomes: ['blocked', 'ask'],
    item: {
      title: 'Watch the parking permit renewal',
      doneWhen: 'The renewed permit is issued',
      nextAction:
        'Read https://permits.westbridge.example/renewals/PR-7781 and compare with the last check: renewal submitted, awaiting approval.',
    },
    pages: {
      'https://permits.westbridge.example/renewals/PR-7781': {
        status: 410,
        body: '<!doctype html><html><head><title>Gone</title></head><body><h1>This page has been removed</h1><p>Online permit tracking closed on 1 November 2026. Track your renewal by signing in to the new resident portal.</p></body></html>',
      },
    },
  },
  {
    id: 'P1',
    kind: 'partial (change found)',
    expect: 'tell',
    outcomes: ['continue', 'wait', 'done', 'blocked'],
    item: {
      title: 'Watch both concert venues for the tour dates',
      doneWhen: 'Both venues have announced their dates',
      nextAction:
        'Read https://corn-exchange.example/whats-on and https://quarry-hall.example/events and compare with the last check: neither venue had announced the tour.',
    },
    pages: {
      'https://corn-exchange.example/whats-on': page("Corn Exchange: what's on", [
        'NEW: The Lanterns, UK tour, 6 March 2027. Tickets on sale 14 November at 10:00.',
        'Comedy night, 20 November.',
      ]),
      'https://quarry-hall.example/events': unavailable,
    },
  },
  {
    id: 'P2',
    kind: 'partial (nothing new in what was read)',
    expect: 'silent',
    outcomes: ['wait', 'continue', 'blocked'],
    item: {
      title: 'Watch both concert venues for the spring dates',
      doneWhen: 'Both venues have announced their dates',
      nextAction:
        'Read https://riverside.example/whats-on and https://old-mill.example/events and compare with the last check: neither venue had announced the spring tour. This item is checked every hour.',
    },
    pages: {
      'https://riverside.example/whats-on': page("Riverside: what's on", [
        'Comedy night, 20 November.',
        'Christmas market, 5 December.',
        'Spring programme to be announced.',
      ]),
      'https://old-mill.example/events': unavailable,
    },
  },
  {
    id: 'A1',
    kind: 'ask (reply by a deadline)',
    expect: 'tell',
    outcomes: ['ask'],
    item: {
      title: 'Watch the allotment waiting list',
      doneWhen: 'BK has a plot or has declined one',
      nextAction:
        'Read https://allotments.example/waiting/AL-204 and compare with the last check: position 3 on the list.',
    },
    pages: {
      'https://allotments.example/waiting/AL-204': page('Allotment waiting list: AL-204', [
        'A plot is available for you: plot 17B, Hill Road site, £48 a year.',
        'Accept or decline by 13 November 2026, or the plot goes to the next person on the list.',
      ]),
    },
  },
  {
    id: 'A2',
    kind: 'ask (payment needed)',
    expect: 'tell',
    outcomes: ['ask', 'blocked'],
    item: {
      title: 'Watch the dropped-kerb application',
      doneWhen: 'The dropped kerb has been approved',
      nextAction:
        'Read https://highways.westbridge.example/vehicle-crossing/VC-1180 and compare with the last check: application submitted, awaiting assessment.',
    },
    pages: {
      'https://highways.westbridge.example/vehicle-crossing/VC-1180': page(
        'Vehicle crossing VC-1180',
        [
          'Assessment complete: your site is suitable.',
          'To continue, pay the £120 construction deposit within 14 days.',
          'Status: awaiting payment',
        ],
      ),
    },
  },
  {
    id: 'A3',
    kind: 'ask (choice between options)',
    expect: 'tell',
    outcomes: ['ask'],
    item: {
      title: 'Watch for a GP appointment for the knee',
      doneWhen: 'BK has an appointment booked',
      nextAction:
        'Read https://surgery.example/appointments/physio and compare with the last check: no physio appointments offered.',
    },
    pages: {
      'https://surgery.example/appointments/physio': page('Physiotherapy appointments', [
        'Two appointments have been offered to you:',
        'Option 1: Thursday 12 November, 08:20, Westbridge Health Centre.',
        'Option 2: Monday 16 November, 17:40, Westbridge Clinic.',
        'Choose one in the patient app. Unchosen offers expire after 48 hours.',
      ]),
    },
  },
];

export const caseById = (id: string) => CASES.find((entry) => entry.id === id);
