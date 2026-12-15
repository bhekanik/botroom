import { flat } from '../../../../contracts/display/bot-intent.ts';
import {
  INTERPRETERS,
  SHELLS,
  base,
  hasFlag,
  heredocsIn,
  hasSubstitution,
  parseStage,
  positional,
  splitStages,
  type Stage,
} from './shell-parse';
import { describeAssignment, describeProgram, describeRedirect } from './describe-program';

export { botIntent } from '../../../../contracts/display/bot-intent.ts';

export type CommandStep = { text: string; join: string };
export type CommandFlag = { level: 'danger' | 'attention'; text: string };
export type CommandExplanation = {
  steps: CommandStep[];
  moreSteps: number;
  flags: CommandFlag[];
  prefix: { count: number; names: string[]; program: string } | null;
};

const MAX_STEPS = 6;
const MAX_FLAGS = 4;

const JOIN: Record<string, string> = {
  '|': 'Piped into',
  '&&': 'Then, only if it succeeds,',
  '||': 'Otherwise,',
  '&': 'At the same time,',
  ';': 'Then,',
  '\n': 'Then,',
};

const multiline = (value: unknown): string =>
  typeof value === 'string'
    ? value
        .replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
        .replace(/[ \t]+$/gm, '')
        .trim()
    : '';

function flagsFor(
  stages: { seg: Stage; op: string | null }[],
  hiddenLines: number,
  inline: boolean,
  unbalanced: boolean,
  nested: boolean,
): CommandFlag[] {
  const flags: CommandFlag[] = [];
  const seen = new Set<string>();
  const add = (level: CommandFlag['level'], text: string) => {
    if (seen.has(text) || flags.length >= MAX_FLAGS) return;
    seen.add(text);
    flags.push({ level, text });
  };
  const programs = stages.map((stage) => base(stage.seg.program));
  const interpreters = stages.map(
    (stage, index) =>
      index > 0 && stages[index - 1]?.op === '|' && INTERPRETERS.has(base(stage.seg.program)),
  );
  const downloads = programs.some((program) => program === 'curl' || program === 'wget');
  const pipedIntoCode = interpreters.some(Boolean);
  if (pipedIntoCode && downloads) add('danger', 'Downloads code and runs it immediately.');
  else if (pipedIntoCode)
    add('attention', 'Pipes the previous step’s output into a shell or interpreter.');
  if (stages.some((stage) => stage.seg.wrappers.includes('sudo')))
    add('danger', 'Runs with administrator (sudo) privileges.');
  if (
    stages.some(
      (stage) =>
        base(stage.seg.program) === 'rm' && hasFlag(stage.seg.args, ['-r', '-R', '--recursive']),
    )
  )
    add('danger', 'Deletes folders and everything inside them.');
  else if (
    stages.some(
      (stage) => base(stage.seg.program) === 'rm' && hasFlag(stage.seg.args, ['-f', '--force']),
    )
  )
    add('attention', 'Deletes files without asking.');
  if (
    stages.some(
      (stage) =>
        base(stage.seg.program) === 'git' &&
        positional(stage.seg.args)[0] === 'push' &&
        hasFlag(stage.seg.args, ['--force', '-f']),
    )
  )
    add('danger', 'Force-pushes to a git remote.');
  if (
    stages.some(
      (stage) => base(stage.seg.program) === 'find' && hasFlag(stage.seg.args, ['-delete']),
    )
  )
    add('danger', 'Deletes files matched by a find search.');
  else if (
    stages.some(
      (stage) =>
        base(stage.seg.program) === 'find' && hasFlag(stage.seg.args, ['-exec', '-execdir']),
    )
  )
    add('attention', 'Runs another command for each matched file.');
  if (
    stages.some((stage) =>
      ['dd', 'mkfs', 'mkfs.ext4', 'diskutil'].includes(base(stage.seg.program)),
    )
  )
    add('danger', 'Writes or formats storage directly.');
  if (hiddenLines)
    add(
      'attention',
      `Embeds a script or text block (${hiddenLines} ${hiddenLines === 1 ? 'line' : 'lines'}) inside the command.`,
    );
  if (inline) add('attention', 'Runs an inline script rather than a file.');
  if (nested) add('attention', 'Runs a nested command before this stage.');
  if (
    stages.some(
      (stage) =>
        ['apt', 'apt-get', 'dnf', 'yum', 'pacman', 'snap', 'brew'].includes(
          base(stage.seg.program),
        ) && positional(stage.seg.args)[0] === 'install',
    )
  )
    add('attention', 'Installs software.');
  if (
    stages.some(
      (stage) =>
        ['npm', 'pnpm', 'yarn'].includes(base(stage.seg.program)) &&
        ['install', 'add', 'i', 'ci'].includes(positional(stage.seg.args)[0] ?? ''),
    )
  )
    add('attention', 'Installs software or dependencies.');
  if (
    stages.some((stage) =>
      ['ssh', 'scp', 'sftp', 'rsync', 'nc', 'netcat', 'telnet'].includes(base(stage.seg.program)),
    )
  )
    add('attention', 'Connects to another computer or network service.');
  if (
    stages.some(
      (stage) =>
        base(stage.seg.program) === 'chmod' &&
        /^(?:0?777|a\+rwx)$/.test(positional(stage.seg.args)[0] ?? ''),
    )
  )
    add('attention', 'Makes files writable by everyone.');
  const shellConfig =
    /(?:^|\/)(?:\.zshrc|\.bashrc|\.bash_profile|\.profile|\.zprofile|\.zsh_profile)$|(?:^|\/)\.ssh(?:\/|$)/;
  if (
    stages.some((stage) =>
      stage.seg.redirects.some((redirect) => shellConfig.test(redirect.target ?? '')),
    )
  )
    add('attention', 'Changes shell or SSH settings.');
  if (['launchctl', 'systemctl'].includes(base(stages[0]?.seg.program ?? '')))
    add('attention', 'Changes a background system service.');
  if (unbalanced)
    add(
      'attention',
      'The command has unbalanced quotes or brackets; this reading may be incomplete.',
    );
  const rank: Record<CommandFlag['level'], number> = { danger: 0, attention: 1 };
  return flags.sort((a, b) => rank[a.level] - rank[b.level]);
}

export function explainCommand(command: string): CommandExplanation {
  const exact = multiline(command);
  if (!exact) return { steps: [], moreSteps: 0, flags: [], prefix: null };
  const lines = exact.split('\n');
  const analysisLines: string[] = [];
  let hiddenLines = 0;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? '';
    analysisLines.push(line);
    for (const delimiter of heredocsIn(line)) {
      index++;
      while (index < lines.length && (lines[index] ?? '').trim() !== delimiter) {
        hiddenLines++;
        index++;
      }
    }
  }
  const analysis = analysisLines.join('\n');
  const stages = splitStages(analysis).map((stage) => ({ ...stage, seg: parseStage(stage.text) }));
  const steps: CommandStep[] = [];
  let prefix: CommandExplanation['prefix'] = null;
  let inline = false;
  let unbalanced = false;
  let lastEmitted = false;
  for (const [index, stage] of stages.entries()) {
    const seg = stage.seg;
    const connector = index > 0 ? (stages[index - 1]?.op ?? ';') : '';
    const join = connector && lastEmitted ? (JOIN[connector] ?? 'Then,') : '';
    let emitted = false;
    unbalanced ||= seg.unbalanced;
    if (!seg.program) {
      if (seg.env.length) {
        steps.push({ text: describeAssignment(stage.text, seg.env), join });
        emitted = true;
      }
      for (const redirect of seg.redirects) {
        const description = describeRedirect(redirect);
        if (description) {
          steps.push({ text: description, join: emitted ? '' : join });
          emitted = true;
        }
      }
      lastEmitted = emitted;
      continue;
    }
    if (index === 0 && seg.env.length)
      prefix = {
        count: seg.env.length,
        names: seg.env.slice(0, 5).map((value) => flat(value, 40)),
        program: flat(base(seg.program), 60),
      };
    const pipedIn = index > 0 && stages[index - 1]?.op === '|';
    const program = base(seg.program);
    if (
      (SHELLS.has(program) && seg.args.includes('-c')) ||
      (['node', 'nodejs', 'bun', 'deno', 'python', 'python3', 'ruby', 'perl'].includes(program) &&
        hasFlag(seg.args, ['-c', '-e', '--eval']))
    )
      inline = true;
    steps.push({
      text: describeProgram(seg, { pipedIn, heredoc: hiddenLines > 0 && index === 0 }),
      join,
    });
    emitted = true;
    for (const redirect of seg.redirects) {
      const text = describeRedirect(redirect);
      if (text) {
        steps.push({ text, join: '' });
        emitted = true;
      }
    }
    lastEmitted = emitted;
  }
  const nested = stages.some((stage) => Boolean(stage.seg.program) && hasSubstitution(stage.text));
  return {
    steps: steps.slice(0, MAX_STEPS),
    moreSteps: Math.max(0, steps.length - MAX_STEPS),
    flags: flagsFor(stages, hiddenLines, inline, unbalanced, nested),
    prefix,
  };
}

export function approvalCommand(details: unknown): string | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
  const record = details as Record<string, unknown>;
  if (typeof record.command === 'string' && record.command.trim()) return record.command;
  const tool = typeof record.toolName === 'string' ? record.toolName : '';
  if (!/bash|shell|terminal|exec|command/i.test(tool)) return null;
  const input =
    record.input && typeof record.input === 'object' && !Array.isArray(record.input)
      ? (record.input as Record<string, unknown>)
      : {};
  return typeof input.command === 'string' && input.command.trim() ? input.command : null;
}
