import { shellCrossing } from './computer-access.ts';
import type { Crossing } from './computer-access.ts';

type SinkEntry = { readonly sink: string; readonly dataClass: 'run' | 'private' };
export type StepAction = {
  type?: unknown;
  op?: unknown;
  url?: unknown;
  target?: unknown;
  text?: unknown;
  fields?: unknown;
  command?: unknown;
};
type StepPage = string | { url?: unknown } | null;

const observe: SinkEntry = Object.freeze({ sink: 'local_read', dataClass: 'run' });
const navigate: SinkEntry = Object.freeze({ sink: 'net.read', dataClass: 'private' });
const send: SinkEntry = Object.freeze({ sink: 'net.send', dataClass: 'private' });
const press: SinkEntry = Object.freeze({ sink: 'net.send when marked', dataClass: 'run' });

export const COMPUTER_ACTION_SINKS: Readonly<Record<string, SinkEntry | null>> = Object.freeze({
  'browse.open': navigate,
  'browse.back': navigate,
  'browse.read': observe,
  'browse.locate': observe,
  'browse.click': press,
  'browse.fill': send,
  'browse.secret_fill': null,
  screenshot: observe,
  scroll: observe,
  click: press,
  press,
  type: send,
  shell: Object.freeze({ sink: 'per command', dataClass: 'run' }),
});

const stepKey = (action: StepAction | null | undefined) =>
  action?.type === 'browse' ? `browse.${action.op}` : (action?.type as string);

export function computerStepClass(action: StepAction | null | undefined) {
  const entry = COMPUTER_ACTION_SINKS[stepKey(action)];
  return Object.hasOwn(COMPUTER_ACTION_SINKS, stepKey(action)) && entry ? entry.dataClass : 'run';
}

const hostOf = (value: unknown) => {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.hostname ? url : null;
  } catch {
    return null;
  }
};

export function computerCrossing(
  action: StepAction,
  { page = null, marked = true }: { page?: StepPage; marked?: boolean } = {},
): { crossing: Crossing; dataClass: 'run' | 'private' } | null {
  const key = stepKey(action);
  const entry = Object.hasOwn(COMPUTER_ACTION_SINKS, key) ? COMPUTER_ACTION_SINKS[key] : undefined;
  if (entry === null) return null;
  if (entry === undefined) return { crossing: { sink: 'unknown', opaque: true }, dataClass: 'run' };
  const current = hostOf(typeof page === 'string' ? page : page?.url);
  const sendHere = (fields: unknown[]): Crossing =>
    current
      ? { sink: 'net.send', hosts: [current.hostname], methods: ['POST'], fields }
      : { sink: 'net.send', opaque: true };
  let crossing: Crossing;
  switch (key) {
    case 'browse.open': {
      const url = hostOf(action.url);
      crossing = url
        ? {
            sink: 'net.read',
            url: url.href,
            hosts: [url.hostname],
            methods: ['GET'],
            paths: [url.pathname],
            hasQuery: url.search !== '',
          }
        : { sink: 'net.read', opaque: true };
      break;
    }
    case 'browse.back':
      crossing = { sink: 'net.read', opaque: true };
      break;
    case 'browse.click':
      crossing = marked
        ? sendHere([])
        : {
            sink: 'net.read',
            ...(current ? { hosts: [current.hostname], methods: ['GET'] } : { opaque: true }),
          };
      break;
    case 'browse.fill': {
      const batch = Array.isArray(action.fields)
        ? (action.fields as Array<{ target?: unknown; text?: unknown }>)
        : null;
      const targets = batch ? batch.map((item) => item?.target) : [action.target];
      const bytes = batch
        ? batch.reduce(
            (sum, item) =>
              sum + (typeof item?.text === 'string' ? Buffer.byteLength(item.text) : 0),
            0,
          )
        : typeof action.text === 'string'
          ? Buffer.byteLength(action.text)
          : undefined;
      crossing = {
        ...sendHere(targets),
        ...(bytes !== undefined ? { bytes } : {}),
      };
      break;
    }
    case 'click':
    case 'press':
      crossing = { sink: marked ? 'net.send' : 'net.read', opaque: true };
      break;
    case 'type':
      crossing = { sink: 'net.send', opaque: true };
      break;
    case 'shell':
      crossing = shellCrossing(action.command, null);
      break;
    default:
      crossing = { sink: 'local_read', proven: true };
  }
  return { crossing, dataClass: entry.dataClass };
}

export function stepWords(
  action: StepAction | null | undefined,
  crossing: Crossing | null | undefined,
) {
  const host = crossing?.hosts?.[0] ?? null;
  const where = host ? ` on ${host}` : ' on a page Botroom has not checked';
  switch (stepKey(action)) {
    case 'browse.open':
      return host ? `open ${host}` : 'open a page';
    case 'browse.back':
      return 'go back to an earlier page';
    case 'browse.click':
      return crossing?.sink === 'net.send' && host ? `submit${where}` : `click${where}`;
    case 'browse.fill':
      return `fill a field${where}`;
    case 'click':
    case 'press':
      return 'press a control on the screen';
    case 'type':
      return 'type into the screen';
    case 'shell':
      return crossing?.sink === 'credential.change'
        ? 'change the sign-in of a connected account'
        : crossing?.sink === 'net.send'
          ? 'send data from a shell command'
          : 'reach the network from a shell command';
    default:
      return 'use the computer';
  }
}
