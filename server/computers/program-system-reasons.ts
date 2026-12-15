import { firstVerb, normalized, positional, reason, systemPath } from './review-reasons.ts';
import type { ReviewReason } from './review-reasons.ts';
import type { Word } from './shell-lexer.ts';

export function systemProgramReasons(
  program: string,
  words: Word[],
  cwd: string | null,
): ReviewReason[] | null {
  const verb = firstVerb(words);
  const texts = words.map((w) => w.text);
  const has = (f: string) => texts.includes(f);
  switch (program) {
    case 'defaults':
      return ['write', 'delete', 'import', 'rename'].includes(verb)
        ? [reason('system', `defaults ${verb}`)]
        : [];
    case 'scutil':
      return texts.includes('--set') ? [reason('system', 'scutil --set')] : [];
    case 'networksetup':
    case 'systemsetup':
      return texts.some((t) => /^-(set|add|remove|create|delete|switch|order|detect)/i.test(t))
        ? [reason('system', program)]
        : [];
    case 'pmset':
      return texts.length &&
        !texts.every((t) => t === '-g' || (!t.startsWith('-') && texts[0] === '-g'))
        ? [reason('system', 'pmset')]
        : [];
    case 'launchctl':
      return [
        'list',
        'print',
        'blame',
        'print-disabled',
        'procinfo',
        'help',
        'version',
        'managerpid',
        'manageruid',
        'managername',
        'hostinfo',
        'resolveport',
        'examine',
        'dumpstate',
        'dumpjpcategory',
        'getenv',
        'error',
      ].includes(verb)
        ? []
        : [reason('system', `launchctl ${verb}`)];
    case 'csrutil':
    case 'nvram':
    case 'fdesetup':
    case 'profiles':
    case 'kextload':
    case 'kextunload':
    case 'kmutil':
    case 'sysadminctl':
    case 'tccutil':
    case 'chsh':
    case 'shutdown':
    case 'reboot':
    case 'halt':
    case 'mount':
    case 'umount':
    case 'pfctl':
    case 'iptables':
    case 'ufw':
    case 'chown':
    case 'chgrp':
    case 'chflags':
    case 'dseditgroup':
    case 'at':
    case 'visudo':
    case 'hostname':
      if (program === 'nvram' && (has('-p') || !texts.length)) return [];
      if (program === 'hostname' && !positional(words).length) return [];
      if (program === 'csrutil' && verb === 'status') return [];
      if (program === 'fdesetup' && verb === 'status') return [];
      if (program === 'profiles' && ['list', 'show', 'status'].includes(verb)) return [];
      if (program === 'mount' && !texts.length) return [];
      return [reason('system', program)];
    case 'spctl':
      return texts.some((t) =>
        /^--(master-disable|global-disable|add|remove|enable|disable)$/.test(t),
      )
        ? [reason('system', 'spctl')]
        : [];
    case 'sysctl':
      return texts.some((t) => t === '-w' || /^[a-z]+\.[\w.]+=/.test(t))
        ? [reason('system', 'sysctl')]
        : [];
    case 'tmutil':
      return [
        'listbackups',
        'latestbackup',
        'machinedirectory',
        'status',
        'destinationinfo',
        'isexcluded',
        'version',
        'compare',
        'listlocalsnapshots',
        'listlocalsnapshotdates',
      ].includes(verb)
        ? []
        : [reason('system', `tmutil ${verb}`)];
    case 'diskutil':
      return ['list', 'info', 'activity', 'listFilesystems', 'verifyVolume', 'verifyDisk'].includes(
        verb,
      ) ||
        (verb === 'apfs' && /^list/.test(texts[1] ?? ''))
        ? []
        : [reason('system', `diskutil ${verb}`)];
    case 'crontab':
      return texts.length === 1 && texts[0] === '-l' ? [] : [reason('system', 'crontab')];
    case 'dscl':
      return texts.some((t) => /^-(create|delete|passwd|append|change|merge)$/.test(t))
        ? [reason('system', 'dscl')]
        : [];
    case 'systemctl':
    case 'service':
      return /^(status|list|show|is-|cat|help)/.test(verb)
        ? []
        : [reason('system', `${program} ${verb}`)];
    case 'xattr':
      return texts.some((t) => /^-[a-zA-Z]*[dcw]/.test(t))
        ? [reason('system', 'xattr changes file attributes')]
        : [];
    case 'chmod': {
      const targets = positional(words).slice(1);
      if (
        texts.some((t) => /^-[a-zA-Z]*R/.test(t)) ||
        (/s/.test(positional(words)[0]?.text ?? '') &&
          /^[ugoa]*[+=]/.test(positional(words)[0]?.text ?? '')) ||
        /^[2467]\d{3}$/.test(positional(words)[0]?.text ?? '')
      )
        return [reason('system', 'chmod changes permissions broadly')];
      return targets.some((w) => systemPath(normalized(w.text, cwd)))
        ? [reason('system', 'chmod on system files')]
        : [];
    }
    case 'softwareupdate':
      return texts.some((t) =>
        /^(-i|--install|-a|--all|-r|--recommended|--install-rosetta|--fetch-full-installer)$/.test(
          t,
        ),
      )
        ? [reason('install', 'softwareupdate')]
        : texts.some((t) => /^--schedule$/.test(t))
          ? [reason('system', 'softwareupdate --schedule')]
          : [];
    default:
      return null;
  }
}
