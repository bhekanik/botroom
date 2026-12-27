import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from 'node:util';
import { validateAction } from '../../server/computers/manager.ts';
import {
  browseDestination,
  browseOutcome,
  browseScript,
} from '../../workers/protocol/computer-browse.ts';
import { fake } from '../support/fake.ts';
import type { BrowseStep, Frame } from '../../workers/protocol/computer-browse.ts';
import type { DeepPartial } from '../support/fake.ts';

type Seen = {
  ok: boolean;
  url?: string | null;
  title?: string | null;
  text?: string;
  truncated?: boolean;
  links?: string[];
  frame?: Frame;
  error?: string;
};
type StepFunction = new (parameter: string, body: string) => (page: unknown) => Promise<unknown>;

const envelope = (value: unknown) =>
  JSON.stringify({
    ok: true,
    isError: false,
    text: '',
    value,
    logs: [],
    warnings: [],
    session: {},
  });

const pinnedEnvelope = (returned: unknown) => {
  const json = JSON.stringify(returned);
  const fits = json !== undefined && Buffer.byteLength(json, 'utf8') <= 32_768;
  const full =
    typeof returned === 'string'
      ? returned
      : inspect(returned, { depth: 3, colors: false, maxArrayLength: 50, maxStringLength: 4000 });
  const size = Math.max(
    full.length,
    fits ? (typeof returned === 'string' ? returned.length : json.length) : 0,
  );
  const text =
    full.length > 100_000
      ? `${full.slice(0, 100_000)}\n… [truncated ${full.length - 100_000} characters]`
      : full;
  const hasValue = fits && size <= 100_000;
  return JSON.stringify({
    ok: true,
    isError: false,
    text,
    value: hasValue ? returned : null,
    valueUnavailable: !hasValue,
    logs: [],
    warnings: fits
      ? []
      : ['Execute result could not be represented as JSON value: JSON value exceeds 32768 bytes'],
    session: {},
  });
};

const still = (bytes: number) =>
  Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(Math.max(0, bytes - 4), 7)]);
const fakePage = ({
  url,
  title,
  text = '',
  links = [],
  shot = 0,
}: {
  url: string;
  title: string;
  text?: string;
  links?: string[];
  shot?: number;
}) => ({
  url: () => url,
  title: async () => title,
  goto: async () => {},
  goBack: async () => {},
  evaluate: async (fn: unknown) =>
    String(fn).includes('input[type=password]') ? false : { text, links },
  screenshot: async () => still(shot),
});
const AsyncFunction: StepFunction = Object.getPrototypeOf(async () => {}).constructor;
const runStep = async (action: DeepPartial<BrowseStep>, page: unknown) =>
  pinnedEnvelope(await new AsyncFunction('page', browseScript(fake<BrowseStep>(action)))(page));

test("open and read return the page through the image's browse with or without the still, however large the page, and a result browse did not print whole is a protocol error", async () => {
  const links = Array.from(
    { length: 120 },
    (_, i) => `https://example.com/${String(i).padStart(3, '0')}/${'x'.repeat(170)}`,
  );
  const pages = {
    small: { url: 'https://example.com/', title: 'Example Domain', text: 'Example', links: [] },
    largest: {
      url: 'https://example.com/largest',
      title: '長い頁',
      text: '頁'.repeat(12000),
      links,
    },
  };
  for (const [name, page] of Object.entries(pages)) {
    for (const shot of [30_000, 200_000]) {
      for (const op of ['open', 'read'] satisfies ('open' | 'read')[]) {
        const action = {
          op,
          ...(op === 'open' ? { url: page.url } : {}),
          timeoutMs: 5000,
          frameMs: 2000,
        };
        const label = `${name} ${op} with a ${shot}-byte still`;
        const result: Seen = browseOutcome(
          action,
          await runStep(action, fakePage({ ...page, shot })),
        );
        assert.equal(result.ok, true, label);
        assert.equal(result.url, page.url, label);
        assert.equal(result.title, page.title, label);
        if (op === 'read') {
          assert.equal(result.text, page.text.slice(0, 10000), label);
          assert.equal(result.truncated, page.text.length > 10000, label);
          assert.deepEqual(result.links, page.links, label);
        }
        if (shot === 30_000)
          assert.deepEqual(
            result.frame,
            { mimeType: 'image/jpeg', data: still(shot).toString('base64') },
            label,
          );
        else assert.equal(result.frame, undefined, label);
      }
    }
  }
  const cut = JSON.stringify({
    ok: true,
    isError: false,
    text: `${JSON.stringify({ url: 'https://example.com/' }).slice(0, 10)}\n… [truncated 9 characters]`,
    value: null,
    valueUnavailable: true,
  });
  assert.deepEqual(browseOutcome({ op: 'read' }, cut), {
    ok: false,
    op: 'read',
    error: 'browse_protocol_error',
  });
});

test('a browse step is a closed set: one operation, its own fields, no script', () => {
  assert.deepEqual(validateAction({ type: 'browse', op: 'open', url: 'https://example.com/' }), {
    type: 'browse',
    op: 'open',
    url: 'https://example.com/',
    timeoutMs: 15000,
  });
  for (const action of [
    { type: 'browse', op: 'evaluate', text: 'x' },
    { type: 'browse', op: 'read', url: 'https://example.com/' },
    { type: 'browse', op: 'click', target: 'x', text: 'y' },
    { type: 'browse', op: 'read', script: 'return 1' },
  ])
    assert.throws(
      () => validateAction(action),
      /invalid_(action|browse|browse_url|target|text)/,
      JSON.stringify(action),
    );
});

test('only public HTTP(S) destinations reach the computer', () => {
  assert.equal(browseDestination('https://example.com/').host, 'example.com');
  for (const [url, reason] of [
    ['file:///etc/passwd', 'browse_scheme_denied'],
    ['javascript:alert(1)', 'browse_scheme_denied'],
    ['https://user:pass@example.com/', 'browse_credentials_denied'],
    ['http://127.0.0.1/', 'browse_private_host_denied'],
    ['http://169.254.169.254/', 'browse_private_host_denied'],
    ['http://intranet/', 'browse_private_host_denied'],
  ] satisfies [string, string][])
    assert.throws(() => browseDestination(url), new RegExp(reason), url);
  assert.throws(
    () => browseDestination('https://other.test/', ['example.com']),
    /browse_origin_denied/,
  );
  assert.equal(
    browseDestination('https://api.example.com/', ['example.com']).host,
    'api.example.com',
  );
});

test('bot input and a stored credential reach the page as the exact value, never as code', async () => {
  const ran = globalThis as { hostileRan?: boolean };
  for (const quote of ["'", '"', '`']) {
    const hostile = `x${quote}); globalThis.hostileRan = true; (${quote}\n\\\u2028\${globalThis.hostileRan = true}`;
    const steps: [DeepPartial<BrowseStep>, [string, ...string[]][]][] = [
      [{ op: 'open', url: hostile }, [['goto', hostile]]],
      [{ op: 'click', target: hostile }, [['text', hostile], ['click']]],
      [{ op: 'click', target: `css=${hostile}` }, [['css', hostile], ['click']]],
      [
        { op: 'fill', target: `label=${hostile}`, text: hostile },
        [
          ['label', hostile],
          ['fill', hostile],
        ],
      ],
      [
        { op: 'secret_fill', target: `css=${hostile}`, credential: 'x', secret: hostile },
        [
          ['css', hostile],
          ['fill', hostile],
        ],
      ],
    ];
    for (const [step, expected] of steps) {
      const calls: [string, ...string[]][] = [];
      const locate = (by: string) => (value: string) => {
        calls.push([by, value]);
        return {
          first: () => ({
            click: async () => calls.push(['click']),
            fill: async (text: string) => calls.push(['fill', text]),
          }),
        };
      };
      const page = {
        ...(step.op === 'secret_fill' ? {} : { url: () => 'https://example.com/' }),
        title: async () => 'Example',
        evaluate: async () => false,
        waitForTimeout: async () => {},
        context: () => ({ pages: () => [page] }),
        goto: async (url: string) => calls.push(['goto', url]),
        getByText: locate('text'),
        getByLabel: locate('label'),
        locator: locate('css'),
      };
      const returned = JSON.parse(
        (await new AsyncFunction(
          'page',
          browseScript(fake<BrowseStep>({ timeoutMs: 5000, frameMs: 0, ...step })),
        )(page)) as string,
      );
      assert.deepEqual(calls, expected, `${step.op} ${quote}`);
      if (step.op === 'secret_fill')
        assert.deepEqual(returned, { filled: true }, 'a secret fill never reports the page');
    }
    assert.equal(ran.hostileRan, undefined, quote);
  }
});

test('a browse envelope is reduced to the operation, and a redirect out of the allowlist is refused', () => {
  assert.deepEqual(
    browseOutcome(
      { op: 'open' },
      envelope({ url: 'https://example.com/', title: 'Example', extra: 1 }),
    ),
    { ok: true, op: 'open', url: 'https://example.com/', title: 'Example' },
  );
  assert.deepEqual(
    browseOutcome({ op: 'open' }, envelope({ url: 'https://evil.test/' }), ['example.com']),
    { ok: false, op: 'open', error: 'browse_origin_denied', url: 'https://evil.test/' },
  );
});

test('a secret fill names a credential, never a value, and its result says only whether it happened', () => {
  for (const action of [
    { type: 'browse', op: 'secret_fill', target: 'css=#p' },
    { type: 'browse', op: 'secret_fill', target: 'css=#p', credential: 'x', text: 'a value' },
  ])
    assert.throws(
      () => validateAction(action),
      /invalid_(browse|credential)/,
      JSON.stringify(action),
    );
  assert.deepEqual(
    browseOutcome(
      { op: 'secret_fill' },
      envelope({
        filled: true,
        url: 'https://example.com/',
        text: 'leak',
        frame: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 3)]).toString(
          'base64',
        ),
      }),
    ),
    { ok: true, op: 'secret_fill', filled: true },
  );
});

test('a click follows a link that opens a new tab back into the session page', async () => {
  const state = { url: 'https://example.com/', pages: 1, closed: false };
  const popup = {
    waitForLoadState: async () => {},
    url: () => 'https://www.iana.org/help',
    close: async () => {
      state.closed = true;
    },
  };
  const page = {
    url: () => state.url,
    title: async () => 'Example',
    waitForTimeout: async () => {},
    goto: async (url: string) => {
      state.url = url;
    },
    context: () => ({ pages: () => (state.pages === 1 ? [page] : [page, popup]) }),
    getByText: () => ({
      first() {
        return this;
      },
      async click() {
        state.pages = 2;
      },
    }),
  };
  const result = JSON.parse(
    (await new AsyncFunction(
      'page',
      browseScript(
        fake<BrowseStep>({
          op: 'click',
          target: 'More information...',
          timeoutMs: 5000,
          frameMs: 0,
        }),
      ),
    )(page)) as string,
  );
  assert.deepEqual(
    result,
    { url: 'https://www.iana.org/help', title: 'Example' },
    'the next step reads the page the link opened',
  );
  assert.equal(state.closed, true, 'the popup is closed, so the session keeps one page');
});

test('open and read say when the page shows a password field, and no other step does (D-1092)', async () => {
  const run = async (op: 'open' | 'read', shown: 'visible' | 'collapsed' | 'hidden' | 'none') => {
    const page = {
      url: () => 'https://bank.example/login',
      title: async () => 'Sign in',
      goto: async () => {},
      evaluate: async (probe: () => unknown) => {
        if (!String(probe).includes('password')) return { text: 'Sign in', links: [] };
        const field = { getClientRects: () => (shown === 'collapsed' ? [] : [{}]) };
        return new Function('document', 'getComputedStyle', `return (${probe})()`)(
          {
            querySelectorAll: (selector: string) =>
              selector === 'input[type=password]' && shown !== 'none' ? [field] : [],
          },
          () => ({ visibility: shown === 'hidden' ? 'hidden' : 'visible' }),
        );
      },
    };
    const step =
      op === 'open'
        ? { op, url: 'https://bank.example/login', timeoutMs: 5000, frameMs: 0 }
        : { op, timeoutMs: 5000, frameMs: 0 };
    return JSON.parse(
      (await new AsyncFunction('page', browseScript(fake<BrowseStep>(step)))(page)) as string,
    ) as { signIn: boolean };
  };
  for (const op of ['open', 'read'] as const) {
    assert.equal((await run(op, 'visible')).signIn, true);
    for (const shown of ['collapsed', 'hidden', 'none'] as const)
      assert.equal((await run(op, shown)).signIn, false, `${op} ${shown}`);
  }
  const reached = (op: 'open' | 'read' | 'click', signIn: unknown) =>
    browseOutcome(
      { op },
      envelope({ url: 'https://bank.example/login', title: 'Sign in', signIn }),
    );
  assert.equal((reached('open', true) as { signIn?: boolean }).signIn, true);
  assert.equal((reached('read', true) as { signIn?: boolean }).signIn, true);
  assert.equal((reached('read', false) as { signIn?: boolean }).signIn, undefined);
  assert.equal((reached('read', 'yes') as { signIn?: boolean }).signIn, undefined);
  assert.equal((reached('click', true) as { signIn?: boolean }).signIn, undefined);
});

test('browse read supports offset pagination and compact interactive controls', () => {
  const validated = validateAction({ type: 'browse', op: 'read', offset: 10000 });
  assert.equal(validated.type, 'browse');
  const script = browseScript(fake<BrowseStep>({ op: 'read', offset: 10000, frameMs: 0 }));
  assert.ok(script.includes('page_.text.slice(10000, 20001)'));
  const outcome = browseOutcome(
    { op: 'read' },
    envelope({
      url: 'https://example.com/long',
      title: 'Long page',
      text: 'a'.repeat(10001),
      nextOffset: 20000,
      links: ['https://example.com/next'],
      controls: [
        { tag: 'button', role: 'button', text: 'Continue', name: 'next_btn' },
        { tag: 'input', role: 'email', text: 'Email', name: 'email' },
      ],
    }),
  );
  assert.equal(outcome.ok, true);
  if (outcome.ok && outcome.op === 'read') {
    assert.equal(outcome.truncated, true);
    assert.equal(outcome.nextOffset, 20000);
    assert.deepEqual(outcome.controls, [
      { tag: 'button', role: 'button', text: 'Continue', name: 'next_btn' },
      { tag: 'input', role: 'email', text: 'Email', name: 'email' },
    ]);
  }
});

test('a control with no label never shows what was typed in it (D-1285)', async () => {
  const element = (
    tag: string,
    attributes: Record<string, string>,
    value: string,
    more: Record<string, unknown> = {},
  ) => ({
    tagName: tag.toUpperCase(),
    id: '',
    innerText: '',
    value,
    getAttribute: (name: string) => attributes[name] ?? null,
    getClientRects: () => [{}],
    ...more,
  });
  const form = [
    element('input', { type: 'password', name: 'pw' }, 'typed-secret'),
    element('input', { type: 'text', name: 'code' }, 'typed-secret'),
    element('input', { name: 'plain' }, 'typed-secret'),
    element('input', { type: 'text', role: 'button', name: 'odd' }, 'typed-secret'),
    element('textarea', { name: 'note' }, 'typed-secret'),
    element('input', { type: 'password', placeholder: 'Password' }, 'typed-secret'),
    element('input', { type: 'submit' }, 'Sign in'),
    element('input', { type: 'radio', name: 'plan' }, 'gold', { checked: true }),
    element('input', { type: 'text', 'aria-label': 'Start date' }, '01/02/2027'),
  ];
  const page = {
    url: () => 'https://bank.example/login',
    title: async () => 'Sign in',
    goBack: async () => {},
    evaluate: async (probe: () => unknown) =>
      new Function('document', 'getComputedStyle', `return (${probe})()`)(
        {
          body: { innerText: 'Sign in' },
          querySelectorAll: (selector: string) => (selector.startsWith('input:not') ? form : []),
        },
        () => ({ visibility: 'visible' }),
      ),
  };
  for (const op of ['read', 'back'] as const) {
    const raw = (await new AsyncFunction(
      'page',
      browseScript(fake<BrowseStep>({ op, timeoutMs: 5000, frameMs: 0 })),
    )(page)) as string;
    assert.equal(raw.includes('typed-secret'), false, op);
    const { controls } = JSON.parse(raw) as { controls: { text: string; name: string | null }[] };
    assert.deepEqual(
      controls.map(({ text, name }) => [text, name]),
      [
        ['', 'pw'],
        ['', 'code'],
        ['', 'plain'],
        ['', 'odd'],
        ['', 'note'],
        ['Password', null],
        ['Sign in', null],
        ['gold [checked]', 'plan'],
        ['Start date [01/02/2027]', null],
      ],
      op,
    );
  }
});

test('browse fill handles select dropdowns and checkboxes/radios while click falls back to role/text', async () => {
  const actions: string[] = [];
  const selectLocator = {
    count: async () => 1,
    evaluate: async () => ({
      tag: 'select',
      type: '',
      options: [
        { value: 'eu', label: 'Europe' },
        { value: 'ww_ex_us', label: 'Worldwide excluding USA' },
      ],
    }),
    selectOption: async (val: unknown) => actions.push(`select:${JSON.stringify(val)}`),
    fill: async () => actions.push('fill-should-not-run'),
  };
  const checkLocator = {
    count: async () => 1,
    evaluate: async () => ({ tag: 'input', type: 'checkbox', options: [] }),
    check: async () => actions.push('check'),
    uncheck: async () => actions.push('uncheck'),
    fill: async () => actions.push('fill-should-not-run'),
  };
  const makePage = (locatorObj: unknown) => ({
    url: () => 'https://insurer.example/quote',
    title: async () => 'Quote',
    waitForTimeout: async () => {},
    waitForLoadState: async () => {},
    context: () => ({ pages: () => [] }),
    getByLabel: () => ({ first: () => locatorObj }),
    locator: () => ({ first: () => locatorObj }),
  });

  await new AsyncFunction(
    'page',
    browseScript(
      fake<BrowseStep>({
        op: 'fill',
        target: 'label=Destination',
        text: 'worldwide excluding usa',
        timeoutMs: 5000,
        frameMs: 0,
      }),
    ),
  )(makePage(selectLocator));
  await new AsyncFunction(
    'page',
    browseScript(
      fake<BrowseStep>({
        op: 'fill',
        target: 'css=#agree',
        text: 'true',
        timeoutMs: 5000,
        frameMs: 0,
      }),
    ),
  )(makePage(checkLocator));
  await new AsyncFunction(
    'page',
    browseScript(
      fake<BrowseStep>({
        op: 'fill',
        target: 'css=#agree',
        text: 'false',
        timeoutMs: 5000,
        frameMs: 0,
      }),
    ),
  )(makePage(checkLocator));
  assert.deepEqual(actions, ['select:"ww_ex_us"', 'check', 'uncheck']);

  const clicked: string[] = [];
  const clickPage = {
    url: () => 'https://insurer.example/quote',
    title: async () => 'Quote',
    waitForTimeout: async () => {},
    waitForLoadState: async () => {},
    context: () => ({ pages: () => [] }),
    getByText: () => ({
      first: () => ({ count: async () => 0, click: async () => clicked.push('exact') }),
    }),
    getByRole: (role: string) => ({
      first: () => ({
        count: async () => (role === 'button' ? 1 : 0),
        click: async () => clicked.push(`role:${role}`),
      }),
    }),
    getByLabel: () => ({ first: () => ({ count: async () => 0, click: async () => {} }) }),
    locator: () => ({ first: () => ({ count: async () => 0, click: async () => {} }) }),
  };
  await new AsyncFunction(
    'page',
    browseScript(
      fake<BrowseStep>({
        op: 'click',
        target: 'Get Quote',
        timeoutMs: 5000,
        frameMs: 0,
      }),
    ),
  )(clickPage);
  assert.deepEqual(clicked, ['role:button']);
});

test('browse fill supports batch fields, visible-first click, readonly inputs, and compact snapshots', async () => {
  const validated = validateAction({
    type: 'browse',
    op: 'fill',
    fields: [
      { target: 'day', text: '15' },
      { target: 'month', text: '12' },
    ],
  });
  assert.equal(validated.type, 'browse');
  assert.throws(() =>
    validateAction({
      type: 'browse',
      op: 'fill',
      target: 'day',
      text: '15',
      fields: [{ target: 'day', text: '15' }],
    }),
  );
  assert.equal(
    validateAction({ type: 'shell', command: 'echo ok', timeoutMs: 60_000 }).type,
    'shell',
  );

  const calls: string[] = [];
  const makeField = (name: string, readOnly = false) => ({
    count: async () => 1,
    isVisible: async () => true,
    evaluate: async (_fn: unknown, arg?: unknown) => {
      if (typeof arg === 'string') {
        calls.push(`readonly:${name}=${arg}`);
        return;
      }
      return { tag: 'input', type: 'text', readOnly, options: [] };
    },
    fill: async (val: string) => calls.push(`fill:${name}=${val}`),
  });
  const batchPage = {
    url: () => 'https://insurer.example/quote',
    title: async () => 'Quote',
    waitForTimeout: async () => {},
    locator: (sel: string) => {
      const f = sel.includes('dateannual')
        ? makeField('dateannual', true)
        : makeField(sel.replace(/[^a-z]/gi, ''));
      return { count: async () => 1, nth: () => f, first: () => f };
    },
    evaluate: async () => ({
      text: 'Quote ready £48.90',
      controls: [{ tag: 'button', role: 'button', text: 'Show prices', name: 'submit' }],
    }),
  };
  const raw = (await new AsyncFunction(
    'page',
    browseScript(
      fake<BrowseStep>({
        op: 'fill',
        fields: [
          { target: 'day', text: '15' },
          { target: 'dateannual', text: '15/12/2026' },
        ],
        timeoutMs: 15_000,
        frameMs: 0,
      }),
    ),
  )(batchPage)) as string;
  const parsed = browseOutcome({ op: 'fill' }, envelope(JSON.parse(raw)));
  assert.equal(parsed.ok, true);
  if (parsed.ok && parsed.op === 'fill') {
    assert.equal(parsed.filled, 2);
    assert.equal(parsed.text, 'Quote ready £48.90');
    assert.equal(parsed.controls?.length, 1);
  }
  assert.deepEqual(calls, ['fill:day=15', 'readonly:dateannual=15/12/2026']);

  const clicked: string[] = [];
  const hiddenBtn = { isVisible: async () => false, click: async () => clicked.push('hidden') };
  const visibleBtn = { isVisible: async () => true, click: async () => clicked.push('visible') };
  const visiblePage = {
    url: () => 'https://insurer.example/quote',
    title: async () => 'Quote',
    waitForTimeout: async () => {},
    waitForLoadState: async () => {},
    context: () => ({ pages: () => [] }),
    getByText: () => ({
      count: async () => 2,
      nth: (i: number) => (i === 0 ? hiddenBtn : visibleBtn),
      first: () => hiddenBtn,
    }),
    getByRole: () => ({ count: async () => 0, first: () => hiddenBtn }),
    getByLabel: () => ({ count: async () => 0, first: () => hiddenBtn }),
    locator: () => ({ count: async () => 0, first: () => hiddenBtn }),
  };
  await new AsyncFunction(
    'page',
    browseScript(
      fake<BrowseStep>({ op: 'click', target: 'Get a quote', timeoutMs: 5000, frameMs: 0 }),
    ),
  )(visiblePage);
  assert.deepEqual(clicked, ['visible']);
});

test('an unnamed date field resolves by its displayed value for fill and click', async () => {
  const actions: string[] = [];
  const field = {
    click: async () => actions.push('calendar'),
    fill: async (value: string) => actions.push(value),
  };
  const page = {
    url: () => 'https://example.org',
    title: async () => 'Dates',
    waitForTimeout: async () => {},
    locator: (selector: string) => {
      assert.match(selector, /^input:/);
      return {
        evaluateAll: (fn: (items: { value: string }[], date: string) => number[], date: string) =>
          fn([{ value: '20 May 2027' }, { value: '13 May 2027' }], date),
        nth: (index: number) => {
          assert.equal(index, 1);
          return field;
        },
      };
    },
  };
  const script = browseScript(
    fake<BrowseStep>({
      op: 'fill',
      frameMs: 0,
      timeoutMs: 5000,
      fields: [
        { target: '13 May 2027', text: 'click' },
        { target: '13 May 2027', text: '14 May 2027' },
      ],
    }),
  );
  await new AsyncFunction('page', script)(page);
  assert.deepEqual(actions, ['calendar', '14 May 2027']);
});
