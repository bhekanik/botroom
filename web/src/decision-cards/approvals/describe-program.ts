import { flat } from '../../../../contracts/display/bot-intent.ts';
import {
  SHELLS,
  base,
  hasFlag,
  parseStage,
  positional,
  splitStages,
  takeValue,
  type Stage,
  type Token,
} from './shell-parse';

const MAX_PATH = 120;

const path = (value: string): string => flat(value, MAX_PATH);
const expandHome = (value: string): string => value.replace(/^\$(?:\{HOME\}|HOME)/, '~');
function displayUrl(value: string): string {
  try {
    const url = new URL(value);
    const pathname = url.pathname
      .split('/')
      .map((segment) =>
        segment.length > 28 ? `${segment.slice(0, 10)}…${segment.slice(-4)}` : segment,
      )
      .join('/');
    const search = url.search.length > 56 ? `${url.search.slice(0, 53)}…` : url.search;
    return `${url.origin}${pathname}${search}`;
  } catch {
    return path(value);
  }
}
const quoteText = (list: string[]): string =>
  list.length === 1
    ? `\`${list[0] ?? ''}\``
    : `\`${list.slice(0, -1).join('`, `')}\` and \`${list.at(-1) ?? ''}\``;

export function describeRedirect(redirect: Extract<Token, { redirect: string }>): string | null {
  const target = redirect.target;
  if (!target || /^\d+$/.test(target) || /^&-?$/.test(target)) return null;
  const fd = redirect.fd === '2' ? 'error output' : 'output';
  if (target === '/dev/null')
    return redirect.fd === '2' ? 'Discards error output' : 'Discards the output';
  if (redirect.redirect === '<') return `Reads input from \`${path(target)}\``;
  if (redirect.redirect === '<<' || redirect.redirect === '<<-') return null;
  if (redirect.redirect === '>>' || redirect.redirect === '&>>')
    return `Appends the ${fd} to \`${path(target)}\``;
  if (redirect.redirect === '>&') return `Sends the ${fd} to \`${path(target)}\``;
  return `Writes the ${fd} to \`${path(target)}\``;
}

function describeGit(args: string[]): string {
  const sub = positional(args)[0] ?? '';
  if (sub === 'clone') return 'Clones a git repository';
  if (sub === 'push')
    return hasFlag(args, ['--force', '-f'])
      ? 'Force-pushes to a git remote'
      : 'Pushes commits to a git remote';
  if (['pull', 'fetch'].includes(sub)) return 'Fetches changes with git';
  if (sub === 'commit') return 'Creates a git commit';
  if (['checkout', 'switch'].includes(sub)) return 'Switches the git branch or revision';
  if (sub === 'reset' && args.includes('--hard')) return 'Discards local git changes';
  if (sub === 'clean') return 'Deletes untracked git files';
  if (sub === 'add') return 'Stages files in git';
  if (['status', 'diff', 'log', 'show'].includes(sub)) return 'Reads git history or status';
  if (sub === 'merge') return 'Merges a git branch';
  if (sub === 'rebase') return 'Rebases git commits';
  return `Runs \`git${sub ? ` ${path(sub)}` : ''}\``;
}

function describePackageManager(program: string, args: string[]): string {
  const sub = positional(args)[0] ?? '';
  if (['install', 'add', 'i', 'ci'].includes(sub)) return `Installs dependencies with ${program}`;
  if (['run', 'run-script'].includes(sub)) {
    const script = positional(args)[1];
    return script ? `Runs the ${program} script \`${path(script)}\`` : `Runs a ${program} script`;
  }
  if (sub === 'test' || sub === 't') return `Runs tests with ${program}`;
  if (sub === 'publish') return `Publishes a package with ${program}`;
  if (['remove', 'rm', 'uninstall'].includes(sub)) return `Removes packages with ${program}`;
  if (sub === 'exec' || sub === 'dlx') return `Runs a package binary with ${program}`;
  return `Runs \`${program}${sub ? ` ${path(sub)}` : ''}\``;
}

function describeCurl(program: string, args: string[]): string {
  const url = args.find((arg) => /^https?:\/\//i.test(arg));
  const shown = url ? `\`${displayUrl(url)}\`` : 'a URL';
  const output = takeValue(args, ['-o', '--output']);
  if (program === 'wget')
    return `Downloads ${shown} with wget${output ? ` into \`${path(output)}\`` : ''}`;
  const method = (takeValue(args, ['-X', '--request']) ?? '').toUpperCase();
  const sendsData = hasFlag(args, [
    '-d',
    '--data',
    '--data-raw',
    '--data-binary',
    '--data-urlencode',
    '--json',
    '-F',
    '--form',
    '--form-string',
    '-T',
    '--upload-file',
  ]);
  if (hasFlag(args, ['-I', '--head'])) return `Checks the response from ${shown} with curl`;
  if (hasFlag(args, ['-G', '--get']))
    return `Fetches ${shown} with curl${sendsData ? ' using query data' : ''}`;
  if (method === 'DELETE') return `Sends a DELETE request to ${shown} with curl`;
  if (sendsData || ['POST', 'PUT', 'PATCH'].includes(method))
    return `Sends a request to ${shown} with curl`;
  if (output) return `Saves the response from ${shown} into \`${path(output)}\` with curl`;
  if (hasFlag(args, ['-O', '--remote-name'])) return `Downloads ${shown} with curl`;
  return `Fetches ${shown} with curl`;
}

export function describeProgram(
  stage: Stage,
  options: { pipedIn: boolean; heredoc: boolean },
): string {
  const program = base(stage.program);
  const args = stage.args;
  const paths = positional(args);
  const control: string | undefined = (
    {
      if: 'Starts a conditional check',
      elif: 'Checks another condition',
      then: 'Runs the branch when the check passes',
      else: 'Runs the alternative branch',
      fi: 'Ends the conditional',
      for: 'Starts a loop',
      while: 'Starts a loop while a condition holds',
      until: 'Starts a loop until a condition holds',
      do: 'Runs the loop body',
      done: 'Ends the loop',
      case: 'Starts a case match',
      esac: 'Ends the case match',
      function: 'Defines a shell function',
      '{': 'Groups commands',
      '}': 'Ends the group',
    } as Record<string, string>
  )[program];
  if (control) return control;
  if (program === 'curl' || program === 'wget') return describeCurl(program, args);
  if (program === 'rm') {
    const recursive = hasFlag(args, ['-r', '-R', '--recursive']);
    const list = paths.slice(0, 3);
    if (recursive)
      return list.length
        ? `Deletes ${quoteText(list.map(path))} and everything inside them`
        : 'Deletes folders and everything inside them';
    return `Deletes${list.length ? ` ${quoteText(list.map(path))}` : ' files'}`;
  }
  if (SHELLS.has(program)) {
    if (options.pipedIn) return `\`${program}\` runs the previous step’s output as shell code`;
    if (args.includes('-c')) return `\`${program}\` runs an inline shell script`;
    if (options.heredoc) return `\`${program}\` runs an embedded script in the command`;
    return paths[0]
      ? `\`${program}\` runs the script \`${path(paths[0])}\``
      : `\`${program}\` starts a shell`;
  }
  if (['node', 'nodejs', 'bun', 'deno'].includes(program)) {
    if (options.pipedIn) return `\`${program}\` runs the previous step’s output as JavaScript`;
    if (hasFlag(args, ['-e', '--eval', '-p', '--print']))
      return `\`${program}\` runs inline JavaScript`;
    if (paths[0] === '-') return `\`${program}\` runs code from standard input`;
    return paths[0]
      ? `\`${program}\` runs \`${path(paths[0])}\``
      : `\`${program}\` runs JavaScript`;
  }
  if (['python', 'python3', 'ruby', 'perl'].includes(program)) {
    if (options.pipedIn) return `\`${program}\` runs the previous step’s output as code`;
    if (hasFlag(args, ['-c', '-e'])) return `\`${program}\` runs inline code`;
    return paths[0] ? `\`${program}\` runs \`${path(paths[0])}\`` : `\`${program}\` runs code`;
  }
  if (program === 'git') return describeGit(args);
  if (['npm', 'pnpm', 'yarn', 'npx', 'bunx'].includes(program))
    return describePackageManager(program, args);
  if (['pip', 'pip3'].includes(program))
    return positional(args)[0] === 'install' ? 'Installs Python packages' : 'Runs pip';
  if (['brew', 'apt', 'apt-get', 'dnf', 'yum', 'pacman', 'snap'].includes(program)) {
    return positional(args)[0] === 'install'
      ? `Installs software with ${program}`
      : `Runs ${program}`;
  }
  if (['ssh', 'scp', 'sftp', 'rsync', 'nc', 'netcat', 'telnet'].includes(program)) {
    const host = paths[0];
    return `${program === 'ssh' ? 'Connects' : 'Transfers or connects'}${host ? ` to \`${path(host)}\`` : ' to another computer'} with ${program}`;
  }
  if (program === 'docker') {
    const sub = positional(args)[0] ?? '';
    if (sub === 'run' || sub === 'create') return 'Starts a Docker container';
    if (sub === 'build') return 'Builds a Docker image';
    if (sub === 'push') return 'Publishes a Docker image';
    if (sub === 'pull') return 'Downloads a Docker image';
    return `Runs \`docker${sub ? ` ${path(sub)}` : ''}\``;
  }
  if (program === 'kubectl') return 'Runs a kubectl command against a cluster';
  if (program === 'systemctl' || program === 'launchctl')
    return 'Changes a background system service';
  if (program === 'defaults') return 'Changes a macOS preference';
  if (program === 'osascript') return 'Runs an AppleScript';
  if (program === 'chmod') {
    const [mode, ...targets] = paths;
    return `Changes permissions${targets.length ? ` of ${quoteText(targets.slice(0, 3).map(path))}` : ''}${mode ? ` to \`${path(mode)}\`` : ''}`;
  }
  if (program === 'chown')
    return `Changes ownership${paths.length ? ` of ${quoteText(paths.slice(0, 3).map(path))}` : ''}`;
  if (program === 'kill' || program === 'pkill' || program === 'killall')
    return `Stops ${paths[0] ? `the process \`${path(paths[0])}\`` : 'a process'}`;
  if (program === 'sleep') return `Waits${paths[0] ? ` ${path(paths[0])} seconds` : ''}`;
  if (program === 'cd') return `Changes directory to \`${path(paths[0] || 'the home folder')}\``;
  if (program === 'eval') return 'Evaluates text as shell code';
  if (program === 'export') return 'Sets a shell variable';
  if (program === 'source' || program === '.')
    return `Runs the shell file \`${path(paths[0] || program)}\``;
  if (program === 'cat') {
    if (options.heredoc) return 'Prints the embedded text in the command';
    return paths.length
      ? `Prints ${quoteText(paths.slice(0, 3).map(path))}`
      : 'Prints standard input';
  }
  if (['echo', 'printf', 'yes'].includes(program)) return 'Prints text';
  if (program === 'mkdir')
    return `Creates ${paths.length ? quoteText(paths.slice(0, 3).map(path)) : 'a folder'}`;
  if (program === 'touch')
    return `Creates ${paths.length ? quoteText(paths.slice(0, 3).map(path)) : 'an empty file'}`;
  if (program === 'cp') return 'Copies files';
  if (program === 'mv') return 'Moves or renames files';
  if (program === 'ln') return 'Creates a link';
  if (program === 'find') {
    if (hasFlag(args, ['-delete'])) return 'Deletes matched files';
    if (hasFlag(args, ['-exec', '-execdir'])) return 'Runs a command on each match';
    return 'Searches for files';
  }
  if (['grep', 'egrep', 'fgrep'].includes(program)) return 'Searches text';
  if (program === 'jq') return 'Extracts or prints data with jq';
  if (program === 'sed')
    return hasFlag(args, ['-i', '--in-place']) ? 'Edits files in place' : 'Transforms text';
  if (['awk', 'sort', 'uniq', 'tr', 'cut', 'head', 'tail', 'wc', 'xargs'].includes(program)) {
    return program === 'xargs' ? 'Runs a command on each input item' : 'Transforms text';
  }
  if (['tar', 'zip', 'unzip', 'gzip', 'gunzip'].includes(program))
    return `Works with an archive using ${program}`;
  if (['open', 'xdg-open'].includes(program)) return 'Opens a file or app';
  if (program === 'pbcopy') return 'Copies to the clipboard';
  if (program === 'pbpaste') return 'Reads the clipboard';
  if (['make', 'cmake', 'cargo', 'go', 'rustc', 'tsc', 'vite', 'next'].includes(program))
    return `Builds or runs the project with ${program}`;
  if (['jest', 'vitest', 'pytest', 'mocha', 'playwright'].includes(program))
    return `Runs tests with ${program}`;
  if (['dd', 'mkfs', 'mkfs.ext4', 'diskutil'].includes(program))
    return `Writes or formats storage with ${program}`;
  if (['ps', 'top', 'lsof'].includes(program))
    return `Inspects running ${program === 'lsof' ? 'files and processes' : 'processes'}`;
  if (!program) return 'Runs a shell redirect';
  if (program.startsWith('$')) return 'Runs a program named by a variable';
  if (stage.program.includes('/')) return `Runs the local program \`${path(program)}\``;
  return `Runs \`${path(program)}\`${args.length ? ` with ${args.length} argument${args.length === 1 ? '' : 's'}` : ''}`;
}

export function describeAssignment(text: string, names: string[]): string {
  const label = names.map((value) => `\`${value}\``).join(', ');
  const match = /(?:^|\s)[A-Za-z_][A-Za-z0-9_]*=(?:\$\(([\s\S]*?)\)|`([\s\S]*?)`)/.exec(text);
  const inner = match?.[1] ?? match?.[2];
  if (!inner) return `Sets ${label}`;
  const stages = splitStages(inner.trim());
  const stage = stages.length === 1 ? parseStage(stages[0]!.text.trim()) : null;
  if (stage?.program && base(stage.program) === 'cat') {
    const file = positional(stage.args)[0];
    if (file) return `Reads \`${path(expandHome(file))}\` into ${label}`;
  }
  return `Runs a nested command and stores its output in ${label}`;
}
