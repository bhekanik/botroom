import type { BotComputerActions } from '../../../contracts/generated/api-types.generated.ts';

type ComputerActionRow = BotComputerActions['actions'][number];

export type ComputerStep = Pick<
  ComputerActionRow,
  'op' | 'host' | 'url' | 'target' | 'actor' | 'decision' | 'outcome'
>;

const quoted = (value: string | null) => (value ? `“${value}”` : 'a control');

function pathOf(url: string | null): string | null {
  if (!url) return null;
  try {
    const { pathname, search } = new URL(url);
    return pathname === '/' && !search ? null : `${pathname}${search}`;
  } catch {
    return null;
  }
}

export function stepDetail(step: ComputerStep): string | null {
  return step.op === 'browse.open' ? pathOf(step.url) : step.host;
}

export function stepWords(step: ComputerStep): string {
  const you = step.actor.startsWith('person:') ? ' (you)' : '';
  const said = (() => {
    switch (step.op) {
      case 'browse.open':
        return `Opened ${step.host ?? 'a page'}`;
      case 'browse.read':
        return 'Read the page';
      case 'browse.back':
        return 'Went back a page';
      case 'browse.click':
        return `Clicked ${quoted(step.target)}`;
      case 'browse.fill':
        return `Filled ${quoted(step.target)}`;
      case 'browse.locate':
        return `Looked for ${quoted(step.target)}`;
      case 'browse.secret_fill': {
        const [credential, field] = (step.target ?? '').split(' · ');
        return credential
          ? `Filled ${credential} into ${quoted(field ?? null)}`
          : 'Filled a saved password';
      }
      case 'screenshot':
        return 'Took a screenshot';
      case 'click':
        return step.target
          ? `Clicked the screen at ${step.target.replace(',', ', ')}`
          : 'Clicked the screen';
      case 'type':
        return 'Typed on the keyboard';
      case 'press':
        return 'Pressed a key';
      case 'scroll':
        return 'Scrolled';
      case 'shell':
        return 'Ran a command';
      case 'browser.restart':
        return 'The browser restarted';
      case 'file_read':
        return `Read ${step.target ?? 'a file'} from the computer`;
      case 'file_write':
        return `Put ${step.target ?? 'a file'} on the computer`;
      default:
        return step.op.replaceAll(/[._]/g, ' ');
    }
  })();
  return `${said}${you}`;
}

export function stepEnding(step: Pick<ComputerStep, 'decision' | 'outcome'>): string | null {
  if (step.decision === 'denied') return 'Denied';
  if (step.decision === 'waited') return 'Waited for you';
  if (step.decision === 'asked') return 'Asked first';
  return (
    { ok: null, failed: 'Failed', unavailable: 'Didn’t run', unknown: 'Outcome unknown' } as const
  )[step.outcome];
}
