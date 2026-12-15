import { firstVerb, flag, isTempPath, positional, reason } from './review-reasons.ts';
import type { Maybe, ReviewReason } from './review-reasons.ts';
import type { Word } from './shell-lexer.ts';

export const MXR_REVIEWED_NOT_SENDS = new Set([
  'read',
  'unread',
  'status',
  'accounts',
  'labels',
  'logs',
  'events',
  'saved',
  'sync',
  'doctor',
  'export',
  'ask',
  'triage',
  'summarize',
  'list',
  'ls',
  'show',
  'get',
  'view',
  'folders',
  'whoami',
  'records',
  'records list',
  'records subscriptions',
  'records show',
  'records ask',
  'records find',
  'records help',
]);

export const READS: { brew: Set<string>; gh: Record<string, readonly Maybe[] | null> } = {
  brew: new Set([
    'list',
    'ls',
    'info',
    'search',
    'outdated',
    'deps',
    'uses',
    'leaves',
    'config',
    'doctor',
    'desc',
    'cat',
    'log',
    'commands',
    'help',
    'shellenv',
    'home',
    'formulae',
    'casks',
  ]),
  gh: {
    pr: ['list', 'view', 'status', 'diff', 'checks'],
    issue: ['list', 'view', 'status'],
    repo: ['view', 'list', 'clone'],
    run: ['list', 'view', 'watch', 'download'],
    release: ['list', 'view', 'download'],
    workflow: ['list', 'view'],
    search: null,
    status: null,
    browse: null,
    help: null,
    gist: ['list', 'view'],
    label: ['list'],
    cache: ['list'],
    codespace: ['list'],
    project: ['list', 'view'],
    ruleset: ['list', 'view', 'check'],
    secret: ['list'],
    variable: ['list', 'get'],
  },
};
const MXR_VALUE_FLAGS = new Set([
  '--account',
  '--format',
  '--limit',
  '--mode',
  '--sort',
  '--verdict',
  '--offset',
  '--label',
  '--search',
  '--since',
  '--until',
  '--max',
]);
export function mxrWords(words: Word[]) {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const text = words[i]!.text;
    if (text.startsWith('-')) {
      if (MXR_VALUE_FLAGS.has(text)) i++;
      continue;
    }
    out.push(text);
  }
  return out;
}
export const NETWORK_VERBS =
  /^(put|post|create|delete|update|remove|attach|detach|run|start|stop|terminate|cp|mv|rm|sync|invoke|send|publish|apply|destroy|deploy|install|upgrade|rollout|scale|patch|edit|set|replace|exec|import|restore|reboot|modify|tag|untag|enable|disable|purge|write|push|upload)(-|$)/;

export function curlReasons(words: Word[]): ReviewReason[] {
  for (let i = 0; i < words.length; i++) {
    const t = words[i]!.text;
    const method =
      /^-X(.+)$/.exec(t)?.[1] ??
      /^--request=(.+)$/.exec(t)?.[1] ??
      (t === '-X' || t === '--request' ? words[i + 1]?.text : null);
    if (method && !/^(GET|HEAD|OPTIONS)$/i.test(method))
      return [reason('network', `curl ${method.toUpperCase()}`)];
    if (
      /^(-d|--data|--data-raw|--data-binary|--data-urlencode|--data-ascii|--json|-F|--form|--form-string|-T|--upload-file)(=|$)/.test(
        t,
      ) ||
      /^-d./.test(t) ||
      /^-F./.test(t)
    )
      return [reason('network', 'curl sends data')];
    if (/^-[a-zA-Z]*[dFT]$/.test(t) && !t.startsWith('--'))
      return [reason('network', 'curl sends data')];
  }
  return [];
}
export function httpieReasons(words: Word[]): ReviewReason[] {
  const items = positional(words);
  if (words.some((w) => /^(--form|-f|--multipart)$/.test(w.text)))
    return [reason('network', 'sends a form')];
  if (/^(POST|PUT|PATCH|DELETE)$/i.test(items[0]?.text ?? ''))
    return [reason('network', `${items[0]!.text.toUpperCase()} request`)];
  if (items.slice(1).some((w) => /^[^=:@/]+(:=|==?|@)/.test(w.text) && !/^[^=]+==/.test(w.text)))
    return [reason('network', 'sends data items')];
  return [];
}
export function ghReasons(words: Word[]): ReviewReason[] {
  const items = positional(
    words.filter(
      (w, i) => !(['-R', '--repo', '-H', '--hostname'] as Maybe[]).includes(words[i - 1]?.text),
    ),
  );
  const [area, verb] = items.map((w) => w.text);
  if (area === 'api') {
    for (let i = 0; i < words.length; i++) {
      const t = words[i]!.text;
      const method =
        /^-X(.+)$/.exec(t)?.[1] ??
        /^--method=(.+)$/.exec(t)?.[1] ??
        (t === '-X' || t === '--method' ? words[i + 1]?.text : null);
      if (method && !/^(GET|HEAD)$/i.test(method))
        return [reason('network', `GitHub API ${method.toUpperCase()}`)];
      if (/^(-f|-F|--field|--raw-field|--input)(=|$)/.test(t) || /^-[fF]./.test(t))
        return [reason('network', 'GitHub API request with fields')];
    }
    return [];
  }
  if (area === 'auth')
    return verb === 'status' ? [] : [reason('credentials', `gh auth ${verb ?? ''}`.trim())];
  if (!area || words.some((w) => ['--help', '-h', '--version'].includes(w.text))) return [];
  if (Object.hasOwn(READS.gh, area) && (READS.gh[area] === null || READS.gh[area]!.includes(verb)))
    return [];
  return [
    reason('network', `changes something on GitHub (gh ${[area, verb].filter(Boolean).join(' ')})`),
  ];
}
export function gitReasons(words: Word[], cwd: string | null) {
  let i = 0;
  while (i < words.length && flag(words[i]!))
    i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(words[i]!.text) ? 2 : 1;
  const verb = words[i]?.text;
  const rest = words.slice(i + 1);
  const has = (...f: string[]) =>
    rest.some(
      (w) =>
        f.includes(w.text) ||
        f.some(
          (x) => /^-[a-zA-Z]$/.test(x) && /^-[a-zA-Z]+$/.test(w.text) && w.text.includes(x[1]!),
        ),
    );
  const tempRepo = cwd && isTempPath({ text: cwd, dynamic: false }, null);
  const out: ReviewReason[] = [];
  if ((['push', 'send-email', 'request-pull'] as Maybe[]).includes(verb))
    out.push(reason(verb === 'push' ? 'network' : 'message', `git ${verb}`));
  if (!tempRepo) {
    if (verb === 'clean' && has('-f', '--force'))
      out.push(reason('delete', 'git clean removes untracked files'));
    if (verb === 'reset' && has('--hard', '--merge', '--keep'))
      out.push(reason('delete', 'git reset discards uncommitted changes'));
    if (
      verb === 'checkout' &&
      (rest.some((w) => w.text === '--') ||
        has('-f', '--force') ||
        positional(rest).some((w) => w.text === '.'))
    )
      out.push(reason('delete', 'git checkout discards changes'));
    if (verb === 'restore' && !has('--staged', '-S'))
      out.push(reason('delete', 'git restore discards changes'));
    if (verb === 'rm') out.push(reason('delete', 'git rm'));
    if (verb === 'stash' && ['drop', 'clear'].includes(firstVerb(rest)))
      out.push(reason('delete', `git stash ${firstVerb(rest)}`));
    if (verb === 'branch' && has('-D')) out.push(reason('delete', 'git branch -D'));
  }
  if (verb === 'config' && rest.some((w) => /credential|token|password/i.test(w.text)))
    out.push(reason('credentials', 'git credential configuration'));
  if (verb === 'credential' || verb === 'credential-cache' || verb === 'credential-store')
    out.push(reason('credentials', `git ${verb}`));
  return out;
}
export function gitRunsCode(words: Word[]) {
  let i = 0;
  for (
    ;
    i < words.length && flag(words[i]!);
    i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env'].includes(
      words[i]!.text,
    )
      ? 2
      : 1
  ) {
    if (words[i]!.text === '-c' || /^--config-env(=|$)/.test(words[i]!.text)) return true;
  }
  return (
    words[i]?.text === 'config' &&
    positional(words.slice(i + 1)).some((w) => w.text.startsWith('!'))
  );
}
