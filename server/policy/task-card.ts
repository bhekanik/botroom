import { exactHttpsHost } from '../../workers/protocol/computer-browse.ts';
import { addressKey } from '../trust/index.ts';

export type TaskLine =
  | {
      sink: 'net.read';
      hosts: string[];
      address?: string;
      recipients?: undefined;
      methods?: undefined;
    }
  | {
      sink: 'net.send';
      recipients: string[];
      hosts?: undefined;
      methods?: undefined;
      address?: undefined;
    }
  | {
      sink: 'net.send';
      hosts: string[];
      methods: string[];
      recipients?: undefined;
      address?: undefined;
    };
export type LineOrigin = 'token' | 'named' | 'outside' | 'proposed';
export type CardLine = TaskLine & { origin?: LineOrigin; token?: string };
export type OwnerNames = { hosts: Iterable<string>; recipients: Iterable<string> };
export type LineScope = {
  hosts?: string[];
  recipients?: string[];
  methods?: string[];
  address?: string;
  allowQuery?: boolean;
  workItem: string;
};

export const TASK_LINES_MAX = 6;
const PER_LINE_MAX = 3;
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/;
const SEND_METHODS = Object.freeze(['POST', 'PUT', 'PATCH']);

const list = (value: unknown, label: string): string[] => {
  if (!Array.isArray(value) || !value.length || value.length > PER_LINE_MAX)
    throw new Error(`Each line names one to ${PER_LINE_MAX} ${label}.`);
  return [
    ...new Set(value.map((item) => (typeof item === 'string' ? item.trim().toLowerCase() : ''))),
  ];
};

export function parseTaskLines(input: unknown): TaskLine[] {
  if (!Array.isArray(input) || !input.length)
    throw new Error('A task card needs at least one line.');
  if (input.length > TASK_LINES_MAX)
    throw new Error(
      `A task card holds at most ${TASK_LINES_MAX} lines. Ask for the rest when the step comes.`,
    );
  const seen = new Set();
  return input.map((line) => {
    if (!line || typeof line !== 'object' || Array.isArray(line))
      throw new Error('Each line is an object with an action and its destination.');
    const unknown = Object.keys(line).filter(
      (key) => !['action', 'hosts', 'recipients', 'address'].includes(key),
    );
    if (unknown.length)
      throw new Error(
        `A line cannot carry ${unknown.join(', ')}. Only a read or a send to exact hosts or recipients goes on a task card.`,
      );
    let parsed: TaskLine;
    if (line.action === 'read') {
      if (line.recipients !== undefined) throw new Error('A read names hosts, not recipients.');
      if ((line.hosts !== undefined) === (line.address !== undefined))
        throw new Error('A read names hosts, or one exact address when it needs a query.');
      if (line.address !== undefined) {
        const address = addressKey(line.address);
        if (!address) throw new Error('A read address is a complete https address.');
        parsed = { sink: 'net.read', hosts: [new URL(address).hostname], address };
      } else {
        const hosts = list(line.hosts, 'hosts');
        if (!hosts.every(exactHttpsHost))
          throw new Error(
            'A read names exact host names such as airbnb.com, never a pattern or an address.',
          );
        parsed = { sink: 'net.read', hosts: hosts.sort() };
      }
    } else if (line.action === 'send') {
      if ((line.recipients !== undefined) === (line.hosts !== undefined))
        throw new Error('A send names either recipients or hosts.');
      if (line.recipients !== undefined) {
        const recipients = list(line.recipients, 'recipients');
        if (!recipients.every((item) => EMAIL.test(item)))
          throw new Error('A send names exact e-mail addresses.');
        parsed = { sink: 'net.send', recipients: recipients.sort() };
      } else {
        const hosts = list(line.hosts, 'hosts');
        if (!hosts.every(exactHttpsHost))
          throw new Error('A send names exact host names, never a pattern.');
        parsed = { sink: 'net.send', hosts: hosts.sort(), methods: [...SEND_METHODS] };
      }
    } else
      throw new Error(
        'A line’s action is read or send. Paying, deleting, changing a setting and running commands on the person’s computer ask on their own when the step comes.',
      );
    const key = JSON.stringify(parsed);
    if (seen.has(key)) throw new Error('The same line is listed twice.');
    seen.add(key);
    return parsed;
  });
}

export function lineOrigin(
  line: TaskLine,
  owner: OwnerNames,
  { marked, token = null }: { marked: boolean; token?: string | null },
): LineOrigin {
  if (token) return 'token';
  const hosts = new Set(owner.hosts),
    recipients = new Set(owner.recipients);
  const named = line.recipients
    ? line.recipients.every((item) => recipients.has(item))
    : line.hosts.every((item) => hosts.has(item));
  return named ? 'named' : marked ? 'outside' : 'proposed';
}

export function lineScope(line: CardLine, workItem: string): LineScope {
  if (line.sink === 'net.read')
    return {
      hosts: line.hosts,
      methods: ['GET', 'HEAD'],
      ...(line.address
        ? { address: line.address }
        : line.origin === 'named'
          ? { allowQuery: true }
          : {}),
      workItem,
    };
  if (line.recipients) return { recipients: line.recipients, workItem };
  return { hosts: line.hosts, methods: line.methods, workItem };
}
