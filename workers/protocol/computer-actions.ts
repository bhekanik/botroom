export type ComputerProfile = (typeof COMPUTER_PROFILES)[number];
export type PageExpectation = { url: string; control: string | null; fields: string[] | null };
export type ScreenshotAction = { type: 'screenshot' };
export type ClickAction = {
  type: 'click';
  x: number;
  y: number;
  button: 'left' | 'middle' | 'right';
};
export type TypeAction = { type: 'type'; text: string };
export type PressAction = { type: 'press'; keys: string[] };
export type ScrollAction = { type: 'scroll'; direction: 'up' | 'down'; ticks: number };
export type ShellAction = { type: 'shell'; command: string; timeoutMs: number };
export type BrowseFillField = { target: string; text: string };
export type BrowseAction =
  | { type: 'browse'; op: 'open'; url: string; timeoutMs: number }
  | { type: 'browse'; op: 'read'; offset?: number; timeoutMs: number }
  | { type: 'browse'; op: 'back'; timeoutMs: number }
  | { type: 'browse'; op: 'click'; target: string; expect?: PageExpectation; timeoutMs: number }
  | {
      type: 'browse';
      op: 'fill';
      target?: string;
      text?: string;
      fields?: BrowseFillField[];
      expect?: PageExpectation;
      timeoutMs: number;
    }
  | {
      type: 'browse';
      op: 'secret_fill';
      target: string;
      credential: string;
      secret?: string;
      host?: string;
      timeoutMs: number;
    }
  | { type: 'browse'; op: 'locate'; target: string; step: 'click' | 'fill'; timeoutMs: number };
export type BrowseOp = BrowseAction['op'];
export type ComputerAction =
  | ScreenshotAction
  | ClickAction
  | TypeAction
  | PressAction
  | ScrollAction
  | ShellAction
  | BrowseAction;
export type ActionInput = { [field: string]: unknown } | null | undefined;
type PageExpectationInput = { url?: unknown; control?: unknown; fields?: unknown };

export class ComputerError extends Error {
  declare code: string;
  constructor(code: string, detail: string | null = null) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'ComputerError';
    this.code = code;
  }
}

export function text(value: unknown, name: string, max = 200): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    Buffer.byteLength(value) > max ||
    value.includes('\0')
  ) {
    throw new ComputerError(`invalid_${name}`);
  }
  if (['job_id', 'root_id', 'bot_id'].includes(name) && value in Object.prototype)
    throw new ComputerError(`invalid_${name}`);
  return value;
}
export function integer(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}

export const COMPUTER_PROFILES = Object.freeze(['general', 'protected', 'public'] as const);
const PROTECTED_ACTIONS = new Set(['screenshot', 'click', 'scroll', 'browse']);

export function validateProfile(value: unknown = 'general'): ComputerProfile {
  if (!(COMPUTER_PROFILES as readonly unknown[]).includes(value))
    throw new ComputerError('invalid_profile');
  return value as ComputerProfile;
}

export function profileAllows(profile: ComputerProfile, type: unknown): boolean {
  if (typeof type !== 'string') return false;
  return profile === 'protected' ? PROTECTED_ACTIONS.has(type) : true;
}

export function actionAllowed(profile: ComputerProfile, action: ActionInput): boolean {
  if (!profileAllows(profile, action?.type)) return false;
  if (action?.type === 'browse' && action.op === 'secret_fill') return profile === 'protected';
  return true;
}

function pageExpectation(value: PageExpectationInput | null | undefined): PageExpectation {
  const bounded = (item: unknown, limit: number): item is string =>
    typeof item === 'string' && item.length > 0 && item.length <= limit;
  if (!value || Object.getPrototypeOf(value) !== Object.prototype)
    throw new ComputerError('invalid_browse');
  const keys = Object.keys(value).sort();
  if (keys.join() !== 'control,fields,url' || !bounded(value.url, 2048))
    throw new ComputerError('invalid_browse');
  if (value.control !== null && !bounded(value.control, 1000))
    throw new ComputerError('invalid_browse');
  if (
    value.fields !== null &&
    (!Array.isArray(value.fields) ||
      value.fields.length > 200 ||
      value.fields.some((name) => typeof name !== 'string' || name.length > 100))
  ) {
    throw new ComputerError('invalid_browse');
  }
  return {
    url: value.url,
    control: value.control,
    fields: value.fields === null ? null : [...value.fields],
  };
}

export function validateAction(action: unknown): ComputerAction;
export function validateAction<Input extends ActionInput>(action: Input): ComputerAction {
  if (!action || Object.getPrototypeOf(action) !== Object.prototype)
    throw new ComputerError('invalid_action');
  const fields = {
    screenshot: ['type'],
    click: ['type', 'x', 'y', 'button'],
    type: ['type', 'text'],
    press: ['type', 'keys'],
    scroll: ['type', 'direction', 'ticks'],
    shell: ['type', 'command', 'timeoutMs'],
    browse: [
      'type',
      'op',
      'url',
      'target',
      'text',
      'fields',
      'credential',
      'secret',
      'host',
      'step',
      'expect',
      'offset',
      'timeoutMs',
    ],
  }[action.type as ComputerAction['type']];
  if (!Array.isArray(fields) || Object.keys(action).some((key) => !fields.includes(key)))
    throw new ComputerError('invalid_action');
  const copy = { ...action };
  switch (action.type) {
    case 'click':
      if (
        !integer(action.x, 0, 1023) ||
        !integer(action.y, 0, 767) ||
        !(['left', 'middle', 'right'] as unknown[]).includes(action.button ?? 'left')
      )
        throw new ComputerError('invalid_click');
      copy.button ??= 'left';
      break;
    case 'type':
      text(action.text, 'text', 4096);
      break;
    case 'press': {
      const special =
        /^(enter|space|tab|escape|esc|backspace|delete|home|end|page_up|page_down|up|down|left|right|ctrl|control|alt|shift|super|f([1-9]|1[0-2]))$/i;
      if (
        !Array.isArray(action.keys) ||
        !integer(action.keys.length, 1, 4) ||
        action.keys.some(
          (key) => typeof key !== 'string' || !(/^[a-z0-9]$/i.test(key) || special.test(key)),
        )
      ) {
        throw new ComputerError('invalid_keys');
      }
      copy.keys = [...action.keys];
      break;
    }
    case 'scroll':
      if (
        !(['up', 'down'] as unknown[]).includes(action.direction) ||
        !integer(action.ticks, 1, 50)
      )
        throw new ComputerError('invalid_scroll');
      break;
    case 'shell':
      text(action.command, 'command', 8192);
      if (!integer(action.timeoutMs ?? 30_000, 1, 60_000))
        throw new ComputerError('invalid_timeout');
      copy.timeoutMs ??= 30_000;
      break;
    case 'browse': {
      const ops = {
        open: ['type', 'op', 'url', 'timeoutMs'],
        read: ['type', 'op', 'offset', 'timeoutMs'],
        back: ['type', 'op', 'timeoutMs'],
        click: ['type', 'op', 'target', 'expect', 'timeoutMs'],
        fill: ['type', 'op', 'target', 'text', 'fields', 'expect', 'timeoutMs'],
        secret_fill: ['type', 'op', 'target', 'credential', 'secret', 'host', 'timeoutMs'],
        locate: ['type', 'op', 'target', 'step', 'timeoutMs'],
      }[action.op as BrowseOp];
      if (!Array.isArray(ops))
        throw new ComputerError(
          'invalid_browse',
          'a browse step needs op: open with url, read, back, click with target, fill with target and text, or secret_fill. Nothing ran.',
        );
      const extra = Object.keys(action).filter((key) => !ops.includes(key));
      if (extra.length)
        throw new ComputerError(
          'invalid_browse',
          `op ${action.op} does not take ${extra.join(', ')}. Nothing ran.`,
        );
      if (!integer(action.timeoutMs ?? 15_000, 1, 30_000))
        throw new ComputerError('invalid_timeout');
      copy.timeoutMs ??= 15_000;
      if (
        action.op === 'open' &&
        (typeof action.url !== 'string' || !action.url.trim() || action.url.length > 2048)
      )
        throw new ComputerError('invalid_browse_url');
      if (
        action.op === 'read' &&
        action.offset !== undefined &&
        !integer(action.offset, 0, 5_000_000)
      )
        throw new ComputerError('invalid_browse');
      if (action.op === 'click') text(action.target, 'target', 200);
      if (action.op === 'locate') {
        text(action.target, 'target', 200);
        if (!(['click', 'fill'] as unknown[]).includes(action.step))
          throw new ComputerError('invalid_browse');
      }
      if (action.expect !== undefined)
        copy.expect = pageExpectation(action.expect as PageExpectationInput);
      if (action.op === 'fill') {
        if (action.fields !== undefined) {
          if (
            action.target !== undefined ||
            action.text !== undefined ||
            !Array.isArray(action.fields) ||
            action.fields.length < 1 ||
            action.fields.length > 15
          )
            throw new ComputerError('invalid_browse');
          copy.fields = action.fields.map((entry: unknown) => {
            if (!entry || Object.getPrototypeOf(entry) !== Object.prototype)
              throw new ComputerError('invalid_browse');
            const item = entry as Record<string, unknown>;
            if (Object.keys(item).some((key) => key !== 'target' && key !== 'text'))
              throw new ComputerError('invalid_browse');
            return {
              target: text(item.target, 'target', 200),
              text: text(item.text, 'text', 4096),
            };
          });
        } else {
          text(action.target, 'target', 200);
          text(action.text, 'text', 4096);
        }
      }
      if (action.op === 'secret_fill') {
        text(action.target, 'target', 200);
        if (
          typeof action.credential !== 'string' ||
          !/^[a-z][a-z0-9_]{0,47}(\.[a-z][a-z0-9_]{0,31})?$/.test(action.credential)
        )
          throw new ComputerError('invalid_credential');
        if (action.secret !== undefined) {
          if (
            typeof action.secret !== 'string' ||
            !action.secret ||
            Buffer.byteLength(action.secret) > 8192
          )
            throw new ComputerError('invalid_secret');
        }
        if (action.secret !== undefined || action.host !== undefined) {
          if (
            typeof action.host !== 'string' ||
            action.host.length > 253 ||
            !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(action.host)
          )
            throw new ComputerError('invalid_host');
        }
      }
      break;
    }
  }
  return copy as ComputerAction;
}
