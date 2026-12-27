import { pythonDiagnostic } from './python-diagnostic.ts';
import {
  INTERPRETERS,
  SHELLS,
  cantRead,
  firstVerb,
  isTempPath,
  positional,
  reason,
} from './review-reasons.ts';
import type { Maybe, ReviewReason, UnreadableNote } from './review-reasons.ts';
import type { LexSegment, Word } from './shell-lexer.ts';
import {
  MXR_REVIEWED_NOT_SENDS,
  READS,
  NETWORK_VERBS,
  isMxrReadOnlyArgs,
  mxrWords,
  curlReasons,
  httpieReasons,
  ghReasons,
  gitReasons,
  gitRunsCode,
} from './program-network-reasons.ts';
import { systemProgramReasons } from './program-system-reasons.ts';

type ReviewSegmentFn = (
  segment: LexSegment,
  unknownArgs?: boolean,
  unreadable?: UnreadableNote[],
) => ReviewReason[];
type ProgramContext = {
  unknownArgs: boolean;
  piped: boolean;
  review: ReviewSegmentFn;
  unreadable: UnreadableNote[];
  recurse: (script: string) => ReviewReason[];
};

function deletion(program: string, words: Word[], cwd: string | null, unknownArgs: boolean) {
  const paths = positional(words);
  if (unknownArgs || (!paths.length && program !== 'rm'))
    return [reason('delete', `${program} with paths Botroom can’t see`)];
  const outside = paths.filter((w) => !isTempPath(w, cwd));
  return outside.length
    ? [
        reason(
          'delete',
          `${program} ${outside
            .map((w) => w.text)
            .join(' ')
            .slice(0, 160)}`,
        ),
      ]
    : [];
}
function findReasons(
  words: Word[],
  cwd: string | null,
  review: ReviewSegmentFn,
  unreadable: UnreadableNote[],
) {
  const starts: Word[] = [];
  let i = 0;
  for (; i < words.length && !/^[-(!]/.test(words[i]!.text); i++) starts.push(words[i]!);
  const out: ReviewReason[] = [];
  const tail = words.slice(i);
  for (let j = 0; j < tail.length; j++) {
    const t = tail[j]!.text;
    if (t === '-delete' && (!starts.length || starts.some((w) => !isTempPath(w, cwd))))
      out.push(reason('delete', 'find -delete'));
    if (['-exec', '-execdir', '-ok', '-okdir'].includes(t)) {
      unreadable.push(cantRead(`find ${t} runs a further command`));
      const end = tail.findIndex((w, k) => k > j && (w.text === ';' || w.text === '+'));
      const inner = tail.slice(j + 1, end < 0 ? undefined : end).filter((w) => w.text !== '{}');
      const nested = review({ words: inner, redirects: [], piped: false }, true);
      out.push(
        ...nested.filter(
          (r) =>
            r.category !== 'delete' || !starts.length || starts.some((w) => !isTempPath(w, cwd)),
        ),
      );
      if (end < 0) break;
      j = end;
    }
  }
  return out;
}

export function programReasons(
  program: string,
  words: Word[],
  cwd: string | null,
  ctx: ProgramContext,
): ReviewReason[] {
  const verb = firstVerb(words);
  const texts = words.map((w) => w.text);
  const has = (f: string) => texts.includes(f);
  const system = systemProgramReasons(program, words, cwd);
  if (system !== null) return system;
  switch (program) {
    case 'rm':
    case 'rmdir':
    case 'unlink':
    case 'shred':
    case 'srm':
    case 'trash':
    case 'mv':
    case 'truncate':
      return deletion(program, words, cwd, ctx.unknownArgs);
    case 'dd':
      return texts.some(
        (t) => t.startsWith('of=') && !isTempPath({ text: t.slice(3), dynamic: false }, cwd),
      )
        ? [reason('delete', 'dd writes over a file or disk')]
        : [];
    case 'find':
      return findReasons(words, cwd, ctx.review, ctx.unreadable);
    case 'rsync': {
      const out: ReviewReason[] = [];
      if (
        texts.some((t) => /^[^/\s]+:/.test(t) && !t.startsWith('-')) ||
        texts.some((t) => t.startsWith('rsync://'))
      )
        out.push(reason('network', 'rsync to another computer'));
      if (texts.some((t) => t.startsWith('--delete') || t === '--remove-source-files'))
        out.push(reason('delete', 'rsync deletes files'));
      return out;
    }
    case 'git':
      if (gitRunsCode(words))
        ctx.unreadable.push(cantRead('git is given configuration that can run code'));
      return gitReasons(words, cwd);
    case 'awk':
    case 'gawk':
    case 'mawk':
    case 'nawk':
      if (!texts.includes('-f') && texts.some((t) => /system\s*\(|getline|\|/.test(t)))
        ctx.unreadable.push(cantRead(`${program} runs a command from its program`));
      return [];
    case 'curl':
      return curlReasons(words);
    case 'wget':
      return texts.some(
        (t) =>
          /^--(post-data|post-file|body-data|body-file)/.test(t) ||
          (/^--method=/.test(t) && !/=(GET|HEAD)$/i.test(t)),
      )
        ? [reason('network', 'wget sends data')]
        : [];
    case 'http':
    case 'https':
    case 'xh':
    case 'xhs':
      return httpieReasons(words);
    case 'gh':
      return ghReasons(words);
    case 'scp':
    case 'sftp':
    case 'ftp':
      return [reason('network', `${program} copies files to or from another computer`)];
    case 'ssh':
    case 'mosh':
      return [reason('network', `${program} runs commands on another computer`)];
    case 'nc':
    case 'ncat':
    case 'netcat':
    case 'telnet':
    case 'socat':
      return [reason('network', `${program} opens a raw network connection`)];
    case 'mxr': {
      if (has('--help') || has('--version') || isMxrReadOnlyArgs(texts)) return [];
      const [action, sub] = mxrWords(words);
      if (!action || words[0]?.text === '--local-read') return [];
      const named = action === 'records' && sub ? `${action} ${sub}` : action;
      if (MXR_REVIEWED_NOT_SENDS.has(named)) return [reason('network', `mxr ${named}`)];
      return [
        reason(
          ['trash', 'delete', 'purge'].includes(action) ? 'delete' : 'message',
          `mxr ${named}`,
        ),
      ];
    }
    case 'mail':
    case 'mailx':
    case 'sendmail':
    case 'msmtp':
    case 'mutt':
    case 'neomutt':
    case 'imsg':
    case 'imessage':
    case 'slack':
    case 'slack-cli':
    case 'signal-cli':
    case 'telegram-send':
    case 'twilio':
    case 'agentphone':
    case 'ms-todo-write':
      return [reason('message', program)];
    case 'osascript':
      return [
        reason('opaque', 'AppleScript can control other apps, send messages or change settings'),
        ...(texts.some((t) => /administrator privileges/i.test(t))
          ? [reason('admin', 'AppleScript with administrator privileges')]
          : []),
      ];
    case 'shortcuts':
      return verb === 'list' ? [] : [reason('opaque', 'runs a Shortcut')];
    case 'automator':
      return [reason('opaque', 'runs an Automator workflow')];
    case 'open':
      return texts.some((t) => /^(mailto|sms|imessage|tel|facetime):/i.test(t))
        ? [reason('message', 'opens a message to send')]
        : [];
    case 'stripe':
      return texts.some((t) =>
        /^(create|update|delete|pay|confirm|capture|refund|post|cancel|trigger|void|finalize)$/.test(
          t,
        ),
      )
        ? [reason('payment', `stripe ${verb}`)]
        : [];
    case 'security':
    case 'ssh-keygen':
    case 'ssh-add':
    case 'ssh-copy-id':
    case 'passwd':
    case 'op':
    case 'pass':
    case 'keychain':
    case 'bw':
    case 'lpass':
    case 'vault':
    case 'infisical':
    case 'doppler':
    case 'chpasswd':
    case 'htpasswd':
      return [reason('credentials', program)];
    case 'gpg':
    case 'gpg2':
      return texts.every(
        (t) =>
          !t.startsWith('-') ||
          /^(--list-keys|-k|--list-public-keys|--fingerprint|--version|--verify|--help)$/.test(t),
      ) &&
        !texts.some((t) => /^(--list-secret-keys|-K)$/.test(t)) &&
        !positional(words).length
        ? []
        : [reason('credentials', 'gpg')];
    case 'aws':
    case 'gcloud':
    case 'az':
      if (texts.some((t) => /^(configure|login|auth|credentials|sso)$/.test(t)))
        return [reason('credentials', `${program} ${verb}`)];
      return texts.some((t) => NETWORK_VERBS.test(t))
        ? [
            reason(
              'network',
              `${program} ${positional(words)
                .slice(0, 2)
                .map((w) => w.text)
                .join(' ')}`,
            ),
          ]
        : [];
    case 'kubectl':
    case 'helm':
    case 'terraform':
    case 'tofu':
    case 'pulumi':
    case 'flyctl':
    case 'fly':
    case 'vercel':
    case 'netlify':
    case 'wrangler':
    case 'firebase':
    case 'heroku':
    case 'railway':
      return texts.some((t) => NETWORK_VERBS.test(t) || t === '--prod')
        ? [reason('network', `${program} ${verb}`)]
        : [];
    case 'docker':
    case 'podman': {
      if (['login', 'logout'].includes(verb)) return [reason('credentials', `${program} ${verb}`)];
      if (verb === 'push') return [reason('network', `${program} push`)];
      if (
        ['rm', 'rmi', 'prune'].includes(verb) ||
        texts.includes('prune') ||
        (texts.includes('rm') && ['volume', 'image', 'container', 'network'].includes(verb))
      )
        return [reason('delete', `${program} removes data`)];
      return [];
    }
    case 'brew': {
      if (!verb || has('--version') || has('-v') || verb.startsWith('--')) return [];
      if (verb === 'services')
        return (['list', 'info'] as Maybe[]).includes(positional(words)[1]?.text)
          ? []
          : [reason('system', 'brew services')];
      return READS.brew.has(verb) ? [] : [reason('install', `brew ${verb}`)];
    }
    case 'npm':
    case 'pnpm':
    case 'yarn':
    case 'bun': {
      if (
        ['publish', 'unpublish', 'deprecate', 'dist-tag', 'owner', 'access', 'team'].includes(verb)
      )
        return [reason('network', `${program} ${verb}`)];
      if (['login', 'adduser', 'logout', 'token'].includes(verb))
        return [reason('credentials', `${program} ${verb}`)];
      if (
        [
          'install',
          'i',
          'in',
          'ci',
          'add',
          'uninstall',
          'un',
          'remove',
          'rm',
          'r',
          'update',
          'up',
          'upgrade',
          'link',
          'ln',
          'exec',
          'x',
          'dlx',
          'create',
          'init',
          'global',
          'rebuild',
          'dedupe',
          'prune',
        ].includes(verb) ||
        has('-g') ||
        has('--global')
      ) {
        return [reason('install', `${program} ${verb}`)];
      }
      if (program === 'yarn' && !verb) return [reason('install', 'yarn installs dependencies')];
      return [];
    }
    case 'npx':
    case 'bunx':
    case 'pnpx':
    case 'uvx':
      return [reason('install', `${program} downloads and runs a package`)];
    case 'pip':
    case 'pip3':
    case 'pipx':
    case 'gem':
    case 'cargo':
    case 'go':
    case 'apt':
    case 'apt-get':
    case 'yum':
    case 'dnf':
    case 'pacman':
    case 'zypper':
    case 'apk':
    case 'port':
    case 'snap':
    case 'flatpak':
    case 'mas':
    case 'installer':
    case 'uv':
    case 'conda':
    case 'mamba':
    case 'nix-env':
    case 'asdf':
    case 'mise':
    case 'rustup':
      if (program === 'cargo' && verb === 'publish') return [reason('network', 'cargo publish')];
      if (program === 'installer') return [reason('install', 'installer')];
      if (program === 'mas' && verb === 'purchase') return [reason('payment', 'mas purchase')];
      if (program === 'uv' && !['pip', 'tool', 'add', 'remove', 'sync', 'self'].includes(verb))
        return [];
      if (program === 'go' && !['install', 'get'].includes(verb)) return [];
      if (
        program === 'cargo' &&
        !['install', 'uninstall', 'add', 'remove', 'update'].includes(verb)
      )
        return [];
      if (program === 'pacman' && texts.some((t) => /^-[SRU]/.test(t)))
        return [reason('install', 'pacman')];
      return texts.some((t) =>
        /^(install|uninstall|remove|purge|upgrade|update|download|reinstall|add|get|inject|ensurepath|self|-i|-U|-e)$/.test(
          t,
        ),
      )
        ? [reason('install', `${program} ${verb}`)]
        : [];
    case 'twine':
      return verb === 'upload' ? [reason('network', 'twine upload')] : [];
    case 'eval':
    case 'parallel':
      return [reason('opaque', `${program} runs a command built at run time`)];
    default:
      break;
  }
  if (INTERPRETERS.has(program) || /^python\d(\.\d+)?$/.test(program)) {
    if (program === 'python' || /^python/.test(program)) {
      const m = texts.indexOf('-m');
      if (m >= 0 && (['pip', 'ensurepip'] as Maybe[]).includes(texts[m + 1]))
        return programReasons('pip', words.slice(m + 2), cwd, ctx);
    }
    const inline = texts.findIndex(
      (t) =>
        /^(-c|-e|--eval|-p|--print|-E|-r|--command)$/.test(t) ||
        (SHELLS.has(program) && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(t)),
    );
    if (inline >= 0) {
      const script = words[inline + 1];
      if (SHELLS.has(program)) {
        ctx.unreadable.push(cantRead(`${program} is given code to run`));
        if (!script || script.dynamic)
          return [reason('opaque', `${program} -c with a script built at run time`)];
        return ctx.recurse(script.text);
      }
      const code = script?.text ?? '';
      const hasSecretRef = words.some((w) => /\{\{secret:/i.test(w.text));
      if (
        /^python(?:3(?:\.\d+)?)?$/.test(program) &&
        texts[0] === '-c' &&
        words.length === 2 &&
        !script?.dynamic &&
        !hasSecretRef
      ) {
        const diagnostic = pythonDiagnostic(code);
        if (diagnostic) return ctx.recurse(diagnostic);
      }
      const riskyInline =
        hasSecretRef ||
        /\b(rm\s+-rf|rmtree|unlink|sudo|chmod\s+777|subprocess\.(run|Popen|call)|os\.system|execSync|spawnSync|child_process)\b/i.test(
          code,
        ) ||
        /\/etc\/|\/System\/|\.ssh\/|\.aws\//i.test(code);
      if (riskyInline) {
        ctx.unreadable.push(cantRead(`${program} is given risky inline code to run`));
        return [reason('opaque', `${program} runs risky inline code`)];
      }
      return [];
    }
    if (ctx.piped && !positional(words).length)
      return [reason('opaque', `${program} runs code piped into it`)];
  }
  return [];
}
