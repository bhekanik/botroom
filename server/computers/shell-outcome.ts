import { HOME_FULL_ASK, largestSentence } from './home-full.ts';
import type { LargestFile } from './home-full.ts';

export type ShellResult = {
  exitCode: number;
  output: string;
  truncatedAtBytes?: number;
  largest?: LargestFile[];
};
export type ShellOutcome = ShellResult & {
  code?: 'home_full' | 'needs_input';
  reason?: string;
  question?: string;
};

const ASKED = [
  /\[(?:y\/n|Y\/n|y\/N|yes\/no)\]\s*:?/,
  /\(y(?:\/n)?\)\s*$/i,
  /\b(?:a terminal is required|no tty present|not a tty|inappropriate ioctl for device)\b/i,
  /\bEOF when reading a line\b/,
  /\bunexpected end of (?:file|input)\b.*\b(?:prompt|read|input)\b/i,
  /\bpress (?:any key|enter|return)\b/i,
  /^\? .+[?›]/,
  /\b(?:password|passphrase)(?: for [^:]+)?:\s*$/i,
];
const TAIL_LINES = 6;

export function shellOutcome(result: ShellResult): ShellOutcome {
  if (!result || result.exitCode === 0 || typeof result.output !== 'string') return result;
  if (Array.isArray(result.largest) && /No space left on device/.test(result.output)) {
    const names = largestSentence(result.largest);
    return {
      ...result,
      code: 'home_full',
      reason: [
        'The computer’s disk is full, so the command could not finish.',
        names,
        names && HOME_FULL_ASK,
      ]
        .filter(Boolean)
        .join(' '),
    };
  }
  const tail = result.output
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-TAIL_LINES);
  const question = tail.findLast((line) => ASKED.some((pattern) => pattern.test(line)));
  if (!question) return result;
  return {
    ...result,
    code: 'needs_input',
    question: question.slice(0, 300),
    reason:
      'The command waited for an answer, and commands on this computer have no terminal to answer it. Run it again with the answer given up front, such as -y or --yes, or ask the person.',
  };
}
