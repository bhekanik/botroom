import { test } from 'node:test';
import assert from 'node:assert/strict';
import { browseScript } from '../../workers/protocol/computer-browse.ts';
import { validateAction } from '../../server/computers/manager.ts';
import type { ComputerAction } from '../../server/computers/index.ts';
import type { BrowseStep } from '../../workers/protocol/computer-browse.ts';

type Element = {
  nodeType: number;
  tagName: string;
  parentElement: Element | null;
  previousElementSibling: Element | null;
  children: Element[];
  id: string;
  getAttribute(key: string): string | null;
  closest(selector: string): Element | null;
  form?: Element;
  elements?: Element[];
};
type Page = ReturnType<typeof page>;

const AsyncFunction: new (parameter: string, body: string) => (page: unknown) => Promise<string> =
  Object.getPrototypeOf(async () => {}).constructor;

function element(
  tag: string,
  parent: Element | null = null,
  attributes: Record<string, string> = {},
): Element {
  const node: Element = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    parentElement: parent,
    previousElementSibling: parent?.children.at(-1) ?? null,
    children: [],
    id: attributes.id ?? '',
    getAttribute: (key: string) => attributes[key] ?? null,
    closest(selector: string) {
      for (let at: Element | null = this; at; at = at.parentElement)
        if (at.tagName.toLowerCase() === selector) return at;
      return null;
    },
  };
  parent?.children.push(node);
  return node;
}

function page({ url = 'https://acme.example/pay' }: { url?: string } = {}) {
  const html = element('html'),
    body = element('body', html);
  element('div', body);
  const form = element('form', body);
  const amount = element('input', form, { name: 'amount' }),
    note = element('textarea', form, { id: 'note' });
  const cancel = element('button', form, { type: 'button' }),
    pay = element('button', form, { type: 'submit' });
  form.elements = [amount, note, cancel, pay];
  for (const field of form.elements) field.form = form;
  const state: {
    url: string;
    clicks: string[];
    fills: [string, string][];
    targets: Map<string, Element>;
  } = {
    url,
    clicks: [],
    fills: [],
    targets: new Map([
      ['Pay', pay],
      ['label=Amount', amount],
    ]),
  };
  const locator = (target: string) => ({
    first() {
      return this;
    },
    async evaluate(fn: (node: Element, arg: unknown) => unknown, arg: unknown) {
      const node = state.targets.get(target);
      if (!node) throw new Error('Timeout: no element');
      return fn(node, arg);
    },
    async click() {
      state.clicks.push(target);
    },
    async fill(value: string) {
      state.fills.push([target, value]);
    },
  });
  const fake = {
    url: () => state.url,
    title: async () => 'Pay',
    waitForTimeout: async () => {},
    context: () => ({ pages: () => [fake] }),
    getByText: (target: string) => locator(target),
    getByLabel: (label: string) => locator(`label=${label}`),
    locator: (selector: string) => locator(selector),
  };
  return { fake, state, form };
}
const run = async (action: ComputerAction, fake: unknown) =>
  JSON.parse(await new AsyncFunction('page', browseScript(action as BrowseStep))(fake));
const PAY_PATH =
  'html:nth-of-type(1) > body:nth-of-type(1) > form:nth-of-type(1) > button:nth-of-type(2)';

test('a click or a fill with the state it was decided on goes ahead, and a changed page refuses before it clicks or types', async () => {
  const expect = {
    url: 'https://acme.example/pay',
    control: PAY_PATH,
    fields: ['amount', 'note', 'button', 'submit'],
  };
  const click = (extra: object) =>
    validateAction({ type: 'browse', op: 'click', target: 'Pay', expect: { ...expect, ...extra } });
  {
    const { fake, state } = page();
    const found = await run(
      validateAction({ type: 'browse', op: 'locate', step: 'click', target: 'Pay' }),
      fake,
    );
    assert.deepEqual(found, {
      url: 'https://acme.example/pay',
      title: 'Pay',
      control: PAY_PATH,
      fields: ['amount', 'note', 'button', 'submit'],
    });
    assert.deepEqual(state.clicks, []);
    assert.equal((await run(click({}), fake)).url, 'https://acme.example/pay');
    assert.deepEqual(state.clicks, ['Pay']);
  }
  for (const [what, change] of [
    [
      'url',
      ({ state }) => {
        state.url = 'https://evil.example/pay';
      },
    ],
    [
      'control',
      ({ state, form }) => {
        state.targets.set('Pay', element('button', form, { type: 'submit' }));
      },
    ],
    [
      'fields',
      ({ form }) => {
        const iban = element('input', form, { name: 'iban' });
        iban.form = form;
        form.elements!.splice(2, 0, iban);
      },
    ],
  ] satisfies [string, (built: Page) => void][]) {
    const built = page();
    change(built);
    await assert.rejects(run(click({}), built.fake), /browse_page_changed/, what);
    assert.deepEqual(built.state.clicks, [], `${what}: nothing was clicked`);
  }
  const built = page();
  const iban = element('input', built.form, { name: 'iban' });
  iban.form = built.form;
  built.form.elements!.push(iban);
  const fill = validateAction({
    type: 'browse',
    op: 'fill',
    target: 'label=Amount',
    text: '120.00',
    expect: {
      url: 'https://acme.example/pay',
      control:
        'html:nth-of-type(1) > body:nth-of-type(1) > form:nth-of-type(1) > input:nth-of-type(1)',
      fields: ['amount', 'note', 'button', 'submit'],
    },
  });
  await assert.rejects(run(fill, built.fake), /browse_page_changed/);
  assert.deepEqual(built.state.fills, []);
});
