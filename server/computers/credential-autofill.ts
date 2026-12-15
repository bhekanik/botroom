import { declares } from './secret-use-review.ts';
import { detectMfaPrompt, hostOfUrl } from './sign-in-help.ts';
import type { Cloud } from './cloud.ts';

export type AutoFillStep =
  | { op: 'fill'; field: string; target: string }
  | { op: 'click'; target: string };

export type AutoFillPlanInput = {
  id: string;
  chatId: string;
  account: string;
  botId: string;
  name: string;
  retention: 'until_removed' | 'one_time';
  use: { hosts: readonly string[]; commands: readonly string[] };
  autoFill: {
    jobId: string;
    host: string;
    steps: readonly AutoFillStep[];
  };
};

export type AutoFillOutcome = {
  status: 'completed' | 'failed' | 'host_mismatch' | 'unavailable';
  stepsCompleted: number;
  totalSteps: number;
  url?: string | null;
  title?: string | null;
  signIn?: boolean;
  needs?: string | null;
  mfaPrompt?: boolean;
  text?: string | null;
  controls?: { tag: string; role: string | null; text: string; name: string | null }[];
  error?: string | null;
  nextHint?: string | null;
};

type BrowseRead = {
  ok?: unknown;
  url?: unknown;
  title?: unknown;
  signIn?: unknown;
  needs?: unknown;
  text?: unknown;
  controls?: unknown;
  error?: unknown;
  reason?: unknown;
};

const SETTLE_MS = 450;
const MAX_TEXT_EXCERPT = 4000;
const MAX_CONTROLS = 30;

function pause(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function cleanControls(
  raw: unknown,
): { tag: string; role: string | null; text: string; name: string | null }[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw
    .filter(
      (item): item is { tag: string; role?: string | null; text: string; name?: string | null } =>
        !!item &&
        typeof item === 'object' &&
        typeof (item as { tag?: unknown }).tag === 'string' &&
        typeof (item as { text?: unknown }).text === 'string',
    )
    .slice(0, MAX_CONTROLS)
    .map((item) => ({
      tag: item.tag,
      role: typeof item.role === 'string' ? item.role : null,
      text: item.text,
      name: typeof item.name === 'string' ? item.name : null,
    }));
}

function snapshotFields(
  page: BrowseRead | null | undefined,
  surface: string | null | undefined,
  jobId: string,
): Pick<
  AutoFillOutcome,
  'url' | 'title' | 'signIn' | 'needs' | 'mfaPrompt' | 'text' | 'controls' | 'nextHint'
> {
  if (!page || page.ok !== true) return {};
  const url = typeof page.url === 'string' ? page.url : null;
  const title = typeof page.title === 'string' ? page.title : null;
  const text = typeof page.text === 'string' ? page.text.slice(0, MAX_TEXT_EXCERPT) : null;
  const controls = cleanControls(page.controls);
  const signIn = page.signIn === true;
  const needs = typeof page.needs === 'string' ? page.needs : null;
  const mfaPrompt = detectMfaPrompt({ url, title, text, controls });
  const host = hostOfUrl(url);
  const mobile = surface === 'iphone' || surface === 'mobile-web';
  const nextHint = mfaPrompt
    ? `The page on ${host ?? 'this site'} now asks for a one-time verification/MFA code. Call request_credential immediately with retention: "one_time", a single secret code field, use.hosts: ["${host ?? ''}"], and autoFill armed with jobId "${jobId}", host "${host ?? ''}", and the visible OTP input + Verify button steps so Botroom submits the code automatically before it expires.${mobile ? ' The person is on a phone screen: use this one-time card rather than cloud_request_takeover.' : ''}`
    : null;
  return {
    url,
    title,
    ...(signIn ? { signIn: true } : {}),
    ...(needs ? { needs } : {}),
    ...(mfaPrompt ? { mfaPrompt: true } : {}),
    ...(text ? { text } : {}),
    ...(controls?.length ? { controls } : {}),
    ...(nextHint ? { nextHint } : {}),
  };
}

async function readPage(cloud: Cloud, jobId: string, chatId: string, account: string) {
  try {
    return (await cloud.act({
      jobId,
      chatId,
      account,
      action: { type: 'browse', op: 'read' },
    })) as BrowseRead;
  } catch {
    return null;
  }
}

export async function runCredentialAutoFill(
  cloud: Cloud,
  plan: AutoFillPlanInput,
  { surface = null }: { surface?: string | null } = {},
): Promise<AutoFillOutcome> {
  const { jobId, host, steps } = plan.autoFill;
  const totalSteps = steps.length;
  let stepsCompleted = 0;

  try {
    cloud.clearNeedsHumanForChat(plan.chatId);
    const lease = cloud.lease(jobId, plan.chatId);
    const computer = cloud.manager.checkLease(lease);
    if (computer.profile !== 'protected') {
      return {
        status: 'unavailable',
        stepsCompleted: 0,
        totalSteps,
        error: 'Auto-fill requires a protected computer.',
      };
    }

    const initial = await readPage(cloud, jobId, plan.chatId, plan.account);
    const currentHost = hostOfUrl(initial?.url);
    if (!currentHost || currentHost !== host || !declares(plan.use.hosts, currentHost)) {
      return {
        status: 'host_mismatch',
        stepsCompleted: 0,
        totalSteps,
        ...snapshotFields(initial, surface, jobId),
        error: currentHost
          ? `Page host changed to ${currentHost} (expected ${host}), so auto-fill did not run.`
          : 'Could not verify the current browser page host, so auto-fill did not run.',
      };
    }

    let verifiedHost: string | null = currentHost;

    for (let index = 0; index < steps.length; index++) {
      const step = steps[index]!;
      if (step.op === 'fill') {
        const res = (await cloud.act({
          jobId,
          chatId: plan.chatId,
          account: plan.account,
          action: {
            type: 'browse',
            op: 'secret_fill',
            credential: `${plan.name}.${step.field}`,
            target: step.target,
          },
          verifiedHost,
        })) as BrowseRead;
        if (res?.ok !== true) {
          const after = await readPage(cloud, jobId, plan.chatId, plan.account);
          return {
            status: 'failed',
            stepsCompleted,
            totalSteps,
            ...snapshotFields(after, surface, jobId),
            error:
              typeof res?.reason === 'string'
                ? res.reason
                : typeof res?.error === 'string'
                  ? `Step ${index + 1} (fill ${step.field}) failed: ${res.error}`
                  : `Step ${index + 1} (fill ${step.field}) failed.`,
          };
        }
        stepsCompleted++;
        continue;
      }

      let state = await cloud.pageState(
        jobId,
        plan.chatId,
        { type: 'browse', op: 'click', target: step.target },
        plan.account,
      );
      if (!state) {
        await pause(SETTLE_MS);
        state = await cloud.pageState(
          jobId,
          plan.chatId,
          { type: 'browse', op: 'click', target: step.target },
          plan.account,
        );
      }
      if (!state) {
        const after = await readPage(cloud, jobId, plan.chatId, plan.account);
        return {
          status: 'failed',
          stepsCompleted,
          totalSteps,
          ...snapshotFields(after, surface, jobId),
          error: `Step ${index + 1} (click ${step.target}) could not find the button on the page.`,
        };
      }
      const clickHost = hostOfUrl(state.expect.url);
      if (!clickHost || clickHost !== host || !declares(plan.use.hosts, clickHost)) {
        const after = await readPage(cloud, jobId, plan.chatId, plan.account);
        return {
          status: 'host_mismatch',
          stepsCompleted,
          totalSteps,
          ...snapshotFields(after, surface, jobId),
          error: `Page host changed to ${clickHost ?? 'unknown'} before click step ${index + 1}.`,
        };
      }
      const clicked = (await cloud.act({
        jobId,
        chatId: plan.chatId,
        account: plan.account,
        action: { type: 'browse', op: 'click', target: step.target },
        expect: state.expect,
      })) as BrowseRead;
      if (clicked?.ok !== true) {
        const after = await readPage(cloud, jobId, plan.chatId, plan.account);
        return {
          status: 'failed',
          stepsCompleted,
          totalSteps,
          ...snapshotFields(after, surface, jobId),
          error:
            typeof clicked?.reason === 'string'
              ? clicked.reason
              : typeof clicked?.error === 'string'
                ? `Step ${index + 1} (click ${step.target}) failed: ${clicked.error}`
                : `Step ${index + 1} (click ${step.target}) failed.`,
        };
      }
      stepsCompleted++;
      const nextHost = hostOfUrl(clicked.url);
      verifiedHost =
        nextHost && nextHost === host && declares(plan.use.hosts, nextHost) ? nextHost : null;
      if (index < steps.length - 1) {
        await pause(SETTLE_MS);
      }
    }

    const finalPage = await readPage(cloud, jobId, plan.chatId, plan.account);
    const snap = snapshotFields(finalPage, surface, jobId);
    if (snap.mfaPrompt || (!snap.signIn && !snap.needs)) {
      cloud.clearNeedsHumanForChat(plan.chatId);
    }
    return {
      status: 'completed',
      stepsCompleted,
      totalSteps,
      ...snap,
    };
  } catch (error) {
    return {
      status: 'unavailable',
      stepsCompleted,
      totalSteps,
      error: error instanceof Error ? error.message : 'Auto-fill could not reach the computer.',
    };
  }
}
