import type { ComputerManager } from './manager.ts';
import type { ComputerAction, ComputerRecord } from './records.ts';
import type { ActResult } from './provider.ts';

export const NEEDS_HUMAN_LOGIN = 'needs_human_login';
export const NEEDS_HUMAN_VERIFY = 'needs_human_verify';

const SIGN_IN_NOTE =
  'This page asks for a sign-in. If this is a protected computer and you have a saved login for the site, use secret_fill. Otherwise call cloud_request_takeover, tell the person the site needs them to sign in, and stop without releasing the computer: they can take over this computer and sign in themselves. Do not guess a password and do not type one.';

const VERIFY_NOTE =
  'This page asks for human verification or a CAPTCHA. Keep the computer open (do not call cloud_release), call cloud_request_takeover with a short plain reason, tell the person in one short sentence to tap Take control and Hand back when done, and end your turn.';

const CHALLENGE_URL =
  /\/cdn-cgi\/challenge-platform|challenges\.cloudflare\.com|\/captcha(?:[/?#]|$)|perimeterx|datadome/i;

const CHALLENGE_TITLE =
  /^(?:just a moment|attention required|human verification|security check|verify you(?:'|’)?re human|verify you are human|let(?:'|’)?s make sure you(?:'|’)?re human|make sure you(?:'|’)?re human|make sure you are human|are you a robot|robot or human|access to this page has been denied|one more step|checking your browser)\b/i;

const CHALLENGE_TEXT =
  /\b(?:verify you(?:'|’)?re human|verify you are human|verify that you are human|confirm you(?:'|’)?re human|confirm you are a human|please confirm you are a human|let(?:'|’)?s make sure you(?:'|’)?re human|make sure you(?:'|’)?re human|make sure you are human|prove you are human|complete the security check|checking if the site connection is secure|enable javascript and cookies to continue|press\s*(?:&|and)\s*hold(?:\s+to\s+confirm)?|i(?:'|’)?m not a robot|i am not a robot|cloudflare ray id|solve this puzzle to prove you(?:'|’)?re a human|enter the characters you see below)\b/i;

function hostOf(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

export function verificationReason(result: ActResult): string | null {
  const url = typeof result.url === 'string' ? result.url.trim() : '';
  const title = typeof result.title === 'string' ? result.title.trim() : '';
  const text = typeof result.text === 'string' ? result.text.trim() : '';
  if (CHALLENGE_URL.test(url)) return 'This site asks for a quick human verification check.';
  if (CHALLENGE_TITLE.test(title)) return 'This site asks for a quick human verification check.';
  if (text.length > 0 && text.length < 3500 && CHALLENGE_TEXT.test(text)) {
    return 'This site asks for a quick human verification check.';
  }
  return null;
}

export function noteSignIn(
  manager: ComputerManager,
  c: ComputerRecord,
  action: ComputerAction,
  result: ActResult,
): ActResult {
  if (action.type !== 'browse' || result.ok !== true) return result;
  if (result.signIn === true) {
    c.needsHuman = {
      at: manager.now(),
      host: hostOf(result.url),
      reason: 'This site asks you to sign in.',
    };
    return { ...result, needs: NEEDS_HUMAN_LOGIN, note: SIGN_IN_NOTE };
  }
  const verify = verificationReason(result);
  if (verify) {
    c.needsHuman = {
      at: manager.now(),
      host: hostOf(result.url),
      reason: verify,
    };
    return { ...result, needs: NEEDS_HUMAN_VERIFY, note: VERIFY_NOTE };
  }
  if (
    action.op === 'open' ||
    action.op === 'secret_fill' ||
    (action.op === 'read' && !c.needsHuman?.requested)
  )
    c.needsHuman = null;
  return result;
}
