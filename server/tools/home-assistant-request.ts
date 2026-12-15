import { exactHttpsHost } from '../../workers/protocol/computer-browse.ts';
import { isHomeHost } from './web-read.ts';

export type HomeAction = 'states' | 'state' | 'call';
type Members<Item> = { includes(value: unknown): value is Item } & readonly Item[];
type Sentence = `${string}.`;
export type CheckedCall =
  | {
      action: 'states';
      domain: string | null;
      path: string;
      entityId?: undefined;
      problem?: undefined;
    }
  | { action: 'state'; entityId: string; path: string; domain?: undefined; problem?: undefined }
  | {
      action: 'call';
      domain: string;
      service: string;
      entityId: string | null;
      data: Record<string, unknown>;
      path: string;
      problem?: undefined;
    }
  | { problem: Sentence; action?: undefined; domain?: undefined; entityId?: undefined };
export type CallWords = { words: string; title: string; grant?: string };
export type HomeLink = { origin: string; host: string };

export const ACTIONS = Object.freeze(['states', 'state', 'call']) as Members<HomeAction>;
export const NAME = /^[a-z_]+(\.[a-z0-9_]+)?$/;
const DOMAIN = /^[a-z_]+$/;
export const DATA_KEY = /^[a-z_][a-z0-9_]{0,63}$/;
const TARGET_KEYS = new Set([
  'entity_id',
  'device_id',
  'area_id',
  'floor_id',
  'label_id',
  'target',
]);
export const LIMITS = Object.freeze({
  dataBytes: 2048,
  states: 100,
  attributes: 20,
  valueChars: 200,
  nameChars: 120,
  bodyBytes: 4 * 1024 * 1024,
  tokenChars: 4096,
  urlChars: 300,
});

export function homeOrigin(value: unknown): HomeLink | null {
  if (typeof value !== 'string' || !value.trim() || value.length > LIMITS.urlChars) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (
    (url.protocol !== 'https:' && url.protocol !== 'http:') ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['', '/'].includes(url.pathname)
  )
    return null;
  const hostname = url.hostname.toLowerCase();
  const home = isHomeHost(hostname);
  if (url.protocol === 'http:' && !home) return null;
  if (!home && !exactHttpsHost(hostname)) return null;
  return { origin: url.origin, host: url.host.toLowerCase() };
}

const own = (value: object, key: string): unknown =>
  Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
function checkData(data: unknown): Record<string, unknown> {
  if (data === undefined) return {};
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.getPrototypeOf(data) !== Object.prototype
  )
    throw new Error('data must be an object of service fields, like {"brightness_pct": 40}.');
  for (const key of Object.keys(data)) {
    if (!DATA_KEY.test(key))
      throw new Error(
        `data field “${String(key).slice(0, 40)}” is not a Home Assistant field name.`,
      );
    if (TARGET_KEYS.has(key))
      throw new Error(`Name the one entity in entity_id, not in data.${key}.`);
  }
  let encoded: string;
  try {
    encoded = JSON.stringify(data);
  } catch {
    throw new Error('data must be plain JSON.');
  }
  if (Buffer.byteLength(encoded) > LIMITS.dataBytes)
    throw new Error(`data must be at most ${LIMITS.dataBytes} bytes.`);
  return JSON.parse(encoded);
}

export function checkArgs(input: unknown = {}): CheckedCall {
  try {
    const value = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const action = own(value, 'action');
    if (!ACTIONS.includes(action)) throw new Error('action must be states, state or call.');
    if (action === 'states') {
      const domain = own(value, 'domain');
      if (domain !== undefined && (typeof domain !== 'string' || !DOMAIN.test(domain)))
        throw new Error('domain must be a Home Assistant domain, like light.');
      return { action, domain: domain ?? null, path: '/api/states' };
    }
    const entity = own(value, 'entity_id');
    if (action === 'state') {
      if (typeof entity !== 'string' || !NAME.test(entity) || !entity.includes('.'))
        throw new Error('entity_id must be one entity, like light.peg_board.');
      return { action, entityId: entity, path: `/api/states/${entity}` };
    }
    const domain = own(value, 'domain'),
      service = own(value, 'service');
    if (
      typeof domain !== 'string' ||
      typeof service !== 'string' ||
      !DOMAIN.test(domain) ||
      !NAME.test(`${domain}.${service}`)
    )
      throw new Error(
        'domain and service must name one Home Assistant service, like light and turn_on.',
      );
    if (entity !== undefined) {
      if (
        typeof entity !== 'string' ||
        !NAME.test(entity) ||
        (entity !== 'all' && !entity.includes('.'))
      )
        throw new Error('entity_id must be one entity, like light.peg_board, or all.');
      if (entity.includes('.') && entity.split('.')[0] !== domain)
        throw new Error(`entity_id must be a ${domain} entity for a ${domain} service.`);
    }
    return {
      action,
      domain,
      service,
      entityId: entity ?? null,
      data: checkData(own(value, 'data')),
      path: `/api/services/${domain}/${service}`,
    };
  } catch (error) {
    return {
      problem: (error instanceof Error
        ? error.message
        : 'Invalid Home Assistant arguments.') as Sentence,
    };
  }
}

const NOUNS: Readonly<Record<string, readonly [a: string, one: string, many: string]>> =
  Object.freeze({
    light: ['a light', 'light', 'lights'],
    switch: ['a switch', 'switch', 'switches'],
    fan: ['a fan', 'fan', 'fans'],
    climate: ['the heating or cooling', 'thermostat', 'heating and cooling'],
    media_player: ['a media player', 'speaker', 'media players'],
    lock: ['a lock', 'lock', 'locks'],
    cover: ['a door or blind', 'cover', 'doors and blinds'],
    alarm_control_panel: ['the alarm', 'alarm', 'alarms'],
    script: ['a script', 'script', 'scripts'],
    scene: ['a scene', 'scene', 'scenes'],
    vacuum: ['a vacuum', 'vacuum', 'vacuums'],
  });
const VERBS: Readonly<Record<string, string>> = Object.freeze({
  turn_on: 'turn on',
  turn_off: 'turn off',
  toggle: 'switch over',
  lock: 'lock',
  unlock: 'unlock',
  open: 'open',
  open_cover: 'open',
  close_cover: 'close',
  stop_cover: 'stop',
  set_temperature: 'set the temperature of',
  set_hvac_mode: 'change the mode of',
  set_percentage: 'set the speed of',
  media_play: 'play',
  media_pause: 'pause',
  media_stop: 'stop',
  volume_set: 'set the volume of',
  volume_mute: 'mute',
  alarm_arm_away: 'arm',
  alarm_arm_home: 'arm',
  alarm_arm_night: 'arm',
  alarm_disarm: 'disarm',
});
const humanize = (text: string) => text.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const nounsOf = (domain: string): readonly [a: string, one: string, many: string] =>
  Object.hasOwn(NOUNS, domain)
    ? NOUNS[domain]!
    : [`a ${humanize(domain)} device`, `${humanize(domain)} device`, `${humanize(domain)} devices`];

function entityWords(domain: string, entityId: string) {
  const [, one, many] = nounsOf(domain);
  if (entityId === 'all') return `all ${many}`;
  const name = capital(humanize(entityId.split('.')[1] ?? ''));
  return name
    .toLowerCase()
    .split(' ')
    .includes(one.split(' ').at(-1) as string)
    ? name
    : `${name} ${one}`;
}

export function callWords(checked: CheckedCall | null | undefined): CallWords | null {
  if (!checked || checked.problem) return null;
  if (checked.action !== 'call')
    return {
      words: 'read your home’s devices',
      title:
        checked.action === 'state'
          ? `Read ${entityWords(checked.entityId.split('.')[0] as string, checked.entityId)}`
          : 'Read your home’s devices',
    };
  const [a, , many] = nounsOf(checked.domain);
  if (checked.domain === 'script') {
    const name = capital(humanize(checked.service));
    return { words: 'run a script', title: `Run script ${name}`, grant: 'Run scripts' };
  }
  const verb = Object.hasOwn(VERBS, checked.service)
    ? VERBS[checked.service]!
    : `use “${humanize(checked.service)}” on`;
  return {
    words: `${verb} ${a}`,
    title: capital(
      `${verb} ${checked.entityId ? entityWords(checked.domain, checked.entityId) : a}`,
    ),
    grant: `Control ${many}`,
  };
}
