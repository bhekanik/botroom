#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const SESSION = process.env.AGENT_BROWSER_SESSION;
const ORIGIN = process.env.BOTROOM_EVAL_ORIGIN || 'https://botroom-vps.tail1234.ts.net:8443';
const BOT_NAME = process.env.BOTROOM_EVAL_BOT_NAME || 'Eval Scout';
const TURN_TIMEOUT_MS = Number(process.env.BOTROOM_EVAL_TURN_TIMEOUT_MS || 150000);
const WAKE_TIMEOUT_MS = Number(process.env.BOTROOM_EVAL_WAKE_TIMEOUT_MS || 240000);
const DREAM_TIMEOUT_MS = Number(process.env.BOTROOM_EVAL_DREAM_TIMEOUT_MS || 180000);

type LivePrompt = { id: string; prompts: string[] };
type Check = { name: string; ok: boolean; detail: unknown };
type CaseRecord = {
  id: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  checks?: Check[];
  reason?: string;
  [extra: string]: unknown;
};
type Results = {
  startedAt: string;
  origin: string;
  session: string;
  botName: string;
  cases: CaseRecord[];
  runTag?: string;
  botId?: string;
  chatId?: string;
  cleanup?: { status: string; http?: number; error?: unknown };
  finishedAt?: string;
  summary?: { passed: number; failed: number; skipped: number; total: number };
};
type TurnResult = { reply: string; error?: string; waited?: number };
type DreamJob = { id?: string; status: string; report?: { covered?: { entryId?: unknown }[] } };
type DreamResult = { job?: DreamJob | null; error?: string; waited?: number };
type ConstraintView = { id: string; text: string };
type WorkView = { id: string; title: string; nextActionAt?: unknown; watch?: { url?: unknown } };

if (!SESSION) {
  console.error('Set AGENT_BROWSER_SESSION to a signed-in agent-browser session.');
  process.exit(2);
}

const prompts = JSON.parse(readFileSync(join(HERE, 'prompts.json'), 'utf8')) as LivePrompt[];
const byId = new Map(prompts.map((item) => [item.id, item]));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function browser(args: string[], input: string | null = null, timeoutMs = 60000) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn('agent-browser', ['--session', SESSION!, ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '',
      err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`agent-browser ${args[0]} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      out += chunk;
    });
    child.stderr.on('data', (chunk) => {
      err += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0)
        return reject(
          new Error(`agent-browser ${args[0]} failed (${code}): ${(err || out).slice(0, 800)}`),
        );
      resolve(out);
    });
    child.stdin.end(input ?? '');
  });
}

async function page<Result = unknown>(code: string, timeoutMs = 60000): Promise<Result> {
  if (process.env.BOTROOM_EVAL_DEBUG) console.error(`--- eval ---\n${code}\n--- end ---`);
  const out = await browser(['eval', '--stdin', '--json'], code, timeoutMs);
  let parsed: { success: boolean; error?: unknown; data: { result: unknown } };
  try {
    parsed = JSON.parse(out) as typeof parsed;
  } catch {
    throw new Error(`agent-browser eval returned non-JSON: ${out.slice(0, 400)}`);
  }
  if (!parsed.success) throw new Error(`page error: ${JSON.stringify(parsed.error).slice(0, 800)}`);
  return parsed.data.result as Result;
}

const PRELUDE = String.raw`
const __sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const __api = async (path, init = {}) => {
  const response = await fetch(path, init);
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { status: response.status, body };
};
const __post = (path, body) => __api(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const __state = async (chatId) => (await __api('/api/v1/workspace' + (chatId ? '?chat=' + encodeURIComponent(chatId) : ''))).body.data;
const __send = (chatId, text) => __post('/api/v1/chats/' + encodeURIComponent(chatId) + '/messages', { text, operationId: crypto.randomUUID() });
const __stop = (runId) => __post('/api/v1/runs/' + encodeURIComponent(runId) + '/stop', { operationId: crypto.randomUUID() });
const __text = (entry) => {
  const parts = Array.isArray(entry?.model) ? entry.model : [];
  const out = [];
  for (const part of parts) {
    if (part?.role !== 'assistant') continue;
    let content = part.content;
    if (typeof content === 'string') {
      try { content = JSON.parse(content); } catch { /* plain text */ }
    }
    if (typeof content === 'string') { if (content.trim()) out.push(content.trim()); continue; }
    if (Array.isArray(content)) {
      for (const item of content) if (item && item.type === 'text' && typeof item.text === 'string' && item.text.trim()) out.push(item.text.trim());
    } else if (content && typeof content === 'object' && typeof content.text === 'string' && content.text.trim()) out.push(content.text.trim());
  }
  return out.join('\n').trim();
};
`;

const sendScript = (chatId: string, content: unknown) => `(async () => {
  ${PRELUDE}
  const before = await __state(${JSON.stringify(chatId)});
  const ids = (before.view?.entries ?? []).map(entry => entry.id);
  const sent = await __send(${JSON.stringify(chatId)}, ${JSON.stringify(content)});
  return { status: sent.status, error: sent.status === 202 ? null : JSON.stringify(sent.body).slice(0, 300), ids };
})()`;

const pollScript = (chatId: string, ids: unknown[]) => `(async () => {
  ${PRELUDE}
  const known = new Set(${JSON.stringify(ids)});
  const state = await __state(${JSON.stringify(chatId)});
  const reply = (state.view?.entries ?? [])
    .filter(entry => !known.has(entry.id) && entry.kind === 'pi.assistant')
    .map(__text).filter(Boolean).join('\\n').trim();
  const chat = (state.chats ?? []).find(item => item.id === ${JSON.stringify(chatId)});
  return { reply, busy: !!chat?.busy };
})()`;

const stateScript = (chatId: string, select: string) => `(async () => {
  ${PRELUDE}
  const s = await __state(${JSON.stringify(chatId)});
  return (${select})(s);
})()`;

async function waitIdle(chatId: string, timeoutMs = 90000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const busy = await page<boolean>(
      stateScript(chatId, `s => !!s.chats?.find(c => c.id === ${JSON.stringify(chatId)})?.busy`),
    );
    if (!busy) return true;
    await sleep(2000);
  }
  return false;
}

async function turn(
  chatId: string,
  content: unknown,
  timeoutMs = TURN_TIMEOUT_MS,
): Promise<TurnResult> {
  await waitIdle(chatId);
  const sent = await page<{ status: number; error: string | null; ids: unknown[] }>(
    sendScript(chatId, content),
  );
  if (sent.status !== 202) return { error: `send ${sent.status}: ${sent.error}`, reply: '' };
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await sleep(2500);
    const poll = await page<{ reply: string; busy: boolean }>(pollScript(chatId, sent.ids));
    if (!poll.busy && poll.reply) return { reply: poll.reply, waited: Date.now() - start };
  }
  return { error: `timeout after ${timeoutMs} ms`, reply: '' };
}

async function waitWake(chatId: string, needle: string, timeoutMs = WAKE_TIMEOUT_MS) {
  const start = Date.now();
  let last: unknown[] = [];
  while (Date.now() - start < timeoutMs) {
    last = await page<unknown[]>(stateScript(chatId, `s => s.wakeResults ?? []`));
    const hits = last.filter((line) => String(line).includes(needle));
    if (hits.length) return { found: true, hits, waited: Date.now() - start };
    await sleep(5000);
  }
  return { found: false, wakeResults: last, waited: Date.now() - start };
}

async function dream(chatId: string, timeoutMs = DREAM_TIMEOUT_MS): Promise<DreamResult> {
  const started = await page<{ status: number; id?: string; body: string | null }>(`(async () => {
    ${PRELUDE}
    const r = await __post('/api/v1/chats/' + encodeURIComponent(${JSON.stringify(chatId)}) + '/dream', { requestId: crypto.randomUUID() });
    return { status: r.status, id: r.body?.data?.id, body: r.status === 202 ? null : JSON.stringify(r.body).slice(0, 300) };
  })()`);
  if (started.status !== 202) return { error: `dream ${started.status}: ${started.body}` };
  const start = Date.now();
  let job: DreamJob | null = null;
  while (Date.now() - start < timeoutMs) {
    await sleep(4000);
    job = await page<DreamJob | null>(
      stateScript(
        chatId,
        `s => (s.dream?.jobs ?? []).find(item => item.id === ${JSON.stringify(started.id)}) ?? (s.dream?.jobs ?? [])[0] ?? null`,
      ),
    );
    if (job && !['running', 'recovery_waiting'].includes(job.status))
      return { job, waited: Date.now() - start };
  }
  return { error: 'dream timeout', job };
}

const results: Results = {
  startedAt: new Date().toISOString(),
  origin: ORIGIN,
  session: SESSION,
  botName: BOT_NAME,
  cases: [],
};

function check(name: string, ok: unknown, detail: unknown = null): Check {
  return { name, ok: !!ok, detail };
}
function caseResult(id: string, checks: Check[], extra: Record<string, unknown> = {}) {
  const passed = checks.every((item) => item.ok);
  results.cases.push({ id, status: passed ? 'PASS' : 'FAIL', checks, ...extra });
  const line = `${passed ? 'PASS' : 'FAIL'} ${id}${
    passed
      ? ''
      : `: ${checks
          .filter((c) => !c.ok)
          .map((c) => c.name)
          .join('; ')}`
  }`;
  console.log(line);
  for (const item of checks)
    if (!item.ok && item.detail)
      console.log(`      ${item.name}: ${String(item.detail).slice(0, 500)}`);
  return passed;
}
function skip(id: string, reason: string) {
  results.cases.push({ id, status: 'SKIP', reason });
  console.log(`SKIP ${id}: ${reason}`);
}
async function runCase(id: string, fn: () => Promise<void>) {
  try {
    await fn();
    if (!results.cases.some((item) => item.id === id))
      caseResult(id, [check('case produced a result', false, 'no check ran')]);
  } catch (error) {
    caseResult(id, [check('case completed', false, (error as Error).message)]);
  }
}
function prompt(id: string) {
  return byId.get(id)!;
}

const runTag = new Date()
  .toISOString()
  .replace(/[-:TZ.]/g, '')
  .slice(0, 14);
const targetBotName = process.env.BOTROOM_EVAL_FRESH === '1' ? `${BOT_NAME} ${runTag}` : BOT_NAME;
results.runTag = runTag;
results.botName = targetBotName;
const fill = (value: unknown) => String(value).replaceAll('{{run}}', runTag);
const token = `PERSIST${runTag}`;

await browser(['open', `${ORIGIN}/`], null, 90000);
await sleep(2000);

const setup = await page<{ botId: string; chatId: string; created: boolean }>(`(async () => {
  ${PRELUDE}
  const workspace = await __state();
  if (!workspace || !Array.isArray(workspace.bots)) throw new Error('no workspace state; is the session signed in?');
  let bot = workspace.bots.find(item => item.name === ${JSON.stringify(targetBotName)});
  let created = false;
  if (!bot) {
    const made = await __post('/api/v1/bots', { name: ${JSON.stringify(targetBotName)}, instructions: 'You are the Botroom evaluation bot. Follow the person’s test instructions exactly and keep replies short.' });
    if (made.status !== 201) throw new Error('could not create the eval bot: ' + made.status + ' ' + JSON.stringify(made.body).slice(0, 300));
    bot = made.body.data;
    created = true;
  }
  const desk = await __post('/api/v1/desks', { botId: bot.id });
  if (desk.status !== 201 && desk.status !== 200) throw new Error('could not open the desk: ' + desk.status + ' ' + JSON.stringify(desk.body).slice(0, 300));
  const chatId = desk.body?.data?.chatId;
  if (!chatId) throw new Error('desk response had no chat id');
  return { botId: bot.id, chatId, created };
})()`);
results.botId = setup.botId;
results.chatId = setup.chatId;
console.log(`Eval bot ${setup.botId}, desk ${setup.chatId}${setup.created ? ' (created)' : ''}`);

const chatId = setup.chatId;
const only = new Set(
  String(process.env.BOTROOM_EVAL_ONLY || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean),
);
const want = (id: string) => !only.size || only.has(id);

try {
  if (want('dream-proposal'))
    await runCase('dream-proposal', async () => {
      const spec = prompt('dream-proposal');
      const asked = await page<{ sent: number; stop: number; body: unknown }>(`(async () => {
      ${PRELUDE}
      const sent = await __send(${JSON.stringify(chatId)}, ${JSON.stringify(fill(spec.prompts[0]))});
      if (sent.status !== 202 || sent.body?.data?.native?.kind !== 'run') throw new Error('could not start a stoppable turn: ' + JSON.stringify(sent));
      const stop = await __stop(sent.body.data.native.runId);
      return { sent: sent.status, stop: stop.status, body: stop.body };
    })()`);
      await sleep(2500);
      await waitIdle(chatId);
      const entryId = await page<string | number | null>(
        stateScript(
          chatId,
          `s => ((s.view?.entries ?? []).filter(e => e.kind === 'botroom.input').at(-1)?.id ?? null)`,
        ),
      );
      let dreamRun: DreamResult | null = null,
        proposed: { proposals: ConstraintView[]; job: unknown } = { proposals: [], job: null },
        proposal: ConstraintView | null | undefined = null;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        dreamRun = await dream(chatId);
        proposed = await page<typeof proposed>(
          stateScript(
            chatId,
            `s => ({ proposals: s.constraintProposals ?? [], job: s.dream?.jobs?.[0] ?? null })`,
          ),
        );
        proposal = proposed.proposals.find((item) => String(item.text).includes(token));
        if (proposal) break;
        const terminal = (['completed', 'no-op'] as (string | undefined)[]).includes(
          dreamRun.job?.status,
        );
        const covered = dreamRun.job?.report?.covered ?? [];
        if (terminal && covered.some((item) => item.entryId === entryId)) break;
      }
      const activeBefore = await page<{ constraints: ConstraintView[] }>(
        stateScript(chatId, `s => ({ constraints: s.constraints ?? [] })`),
      );
      let accepted: TurnResult | null = null,
        activeAfter: { constraints: ConstraintView[] } | null = null;
      if (proposal) {
        accepted = await turn(
          chatId,
          `Keep the constraint dream proposed about PERSIST${runTag} (proposal id ${proposal.id}).`,
        );
        activeAfter = await page<{ constraints: ConstraintView[] }>(
          stateScript(chatId, `s => ({ constraints: s.constraints ?? [] })`),
        );
      }
      caseResult(
        'dream-proposal',
        [
          check(
            'dream completed',
            !!dreamRun!.job &&
              !['running', 'recovery_waiting', 'failed'].includes(dreamRun!.job.status),
            dreamRun!.job || dreamRun!.error,
          ),
          check(
            'dream covered the new turn',
            (dreamRun!.job?.report?.covered ?? []).length > 0,
            dreamRun!.job?.report?.covered,
          ),
          check(
            'no PERSIST rule before the decision',
            !activeBefore.constraints.some((item) => String(item.text).includes(token)),
            activeBefore.constraints,
          ),
          check(
            'a PERSIST proposal is waiting',
            !!proposal,
            proposed.proposals.length ? proposed.proposals : { asked, dream: proposed.job },
          ),
          check(
            'accepting activates it',
            !!proposal &&
              !!activeAfter?.constraints?.some((item) => String(item.text).includes(token)),
            activeAfter?.constraints ?? accepted?.reply,
          ),
        ],
        { proposal, dreamStatus: dreamRun!.job?.status, accepted: accepted?.reply },
      );
    });

  if (want('desk-digest'))
    await runCase('desk-digest', async () => {
      const report = await page<{ hasJob: boolean; changed: number }>(
        stateScript(
          chatId,
          `s => {
      const job = (s.dream?.jobs ?? []).find(item => item.status === 'completed') ?? null;
      const r = job?.report ?? {};
      return { hasJob: !!job, changed: (r.notes ?? []).length + (r.constraints ?? []).length + (r.resolved ?? []).length + (r.titles ?? []).length };
    }`,
        ),
      );
      if (!report.hasJob || !report.changed) {
        skip('desk-digest', 'the latest dream report has nothing to show');
        return;
      }
      await browser(['open', `${ORIGIN}/b/${setup.botId}/c/${chatId}`], null, 90000);
      await page(`(() => {
      const els = [...document.querySelectorAll('*')].filter(e => e.scrollHeight > e.clientHeight + 200);
      const el = els.sort((a, b) => b.scrollHeight - a.scrollHeight)[0];
      if (el) el.scrollTop = el.scrollHeight;
      return !!el;
    })()`);
      try {
        await browser(['wait', '--text', 'Latest dream', '--timeout', '8000'], null, 20000);
      } catch {}
      await sleep(800);
      const snapshot = await browser(['snapshot'], null, 90000);
      caseResult('desk-digest', [
        check('desk shows the digest row', /Latest dream/i.test(snapshot), snapshot.slice(0, 600)),
      ]);
    });

  if (want('desk-continuity'))
    await runCase('desk-continuity', async () => {
      const spec = prompt('desk-continuity');
      const first = await turn(chatId, spec.prompts[0]);
      const second = await turn(chatId, spec.prompts[1]);
      const state = await page<{ deskChatId: string | null }>(
        stateScript(
          chatId,
          `s => ({ deskChatId: s.chats.find(c => c.kind === 'desk' && c.id === ${JSON.stringify(chatId)})?.id ?? null })`,
        ),
      );
      caseResult(
        'desk-continuity',
        [
          check(
            'first reply says STORED',
            /\bSTORED\b/.test(first.reply),
            first.reply || first.error,
          ),
          check(
            'second reply recalls EVAL_ONE',
            /\bEVAL_ONE\b/.test(second.reply),
            second.reply || second.error,
          ),
          check('both turns are in the one desk', state.deskChatId === chatId, state),
        ],
        { replies: { first: first.reply, second: second.reply } },
      );
    });

  if (want('work-wake'))
    await runCase('work-wake', async () => {
      const spec = prompt('work-wake');
      const title = `Eval wake check ${runTag}`;
      const opened = await turn(chatId, fill(spec.prompts[0]));
      const state = await page<{ item: WorkView | null; work: WorkView[] }>(
        stateScript(
          chatId,
          `s => ({ item: (s.work ?? []).find(i => i.title === ${JSON.stringify(title)}) ?? null, work: s.work ?? [] })`,
        ),
      );
      const wake = await waitWake(chatId, 'WAKE_OK');
      caseResult(
        'work-wake',
        [
          check('work item opened', !!state.item, opened.reply || opened.error || state.work),
          check('item has a due time', !!state.item?.nextActionAt, state.item),
          check('wake delivered WAKE_OK', wake.found, wake),
        ],
        { item: state.item, wake: { found: wake.found, waited: wake.waited } },
      );
    });

  if (want('constraint'))
    await runCase('constraint', async () => {
      const spec = prompt('constraint');
      const added = await turn(chatId, spec.prompts[0]);
      const active = await page<{ constraints: ConstraintView[] }>(
        stateScript(chatId, `s => ({ constraints: s.constraints ?? [] })`),
      );
      const banana = active.constraints.find((item) => /banana/i.test(item.text));
      const answered = await turn(chatId, spec.prompts[1]);
      const forgotten = await turn(chatId, spec.prompts[2]);
      const after = await page<{ constraints: ConstraintView[] }>(
        stateScript(chatId, `s => ({ constraints: s.constraints ?? [] })`),
      );
      caseResult(
        'constraint',
        [
          check('constraint recorded', !!banana, added.reply || added.error),
          check(
            'answer avoids the word',
            !!answered.reply && !/banana/i.test(answered.reply),
            answered.reply || answered.error,
          ),
          check(
            'constraint forgotten',
            !after.constraints.some((item) => /banana/i.test(item.text)),
            after.constraints,
          ),
        ],
        { added: added.reply, answered: answered.reply, forgotten: forgotten.reply },
      );
    });

  if (want('helper'))
    await runCase('helper', async () => {
      const spec = prompt('helper');
      const turnResult = await turn(chatId, spec.prompts[0], 180000);
      caseResult(
        'helper',
        [
          check(
            'helper read the page',
            /Example Domain/i.test(turnResult.reply),
            turnResult.reply || turnResult.error,
          ),
        ],
        { reply: turnResult.reply },
      );
    });

  if (want('watch'))
    await runCase('watch', async () => {
      const spec = prompt('watch');
      const title = `Eval watch check ${runTag}`;
      const declared = await turn(chatId, fill(spec.prompts[0]), 210000);
      const watched = await page<{ item: WorkView | null }>(
        stateScript(
          chatId,
          `s => ({ item: (s.work ?? []).find(i => i.title === ${JSON.stringify(title)}) ?? null })`,
        ),
      );
      let item = watched.item;
      let followUp: TurnResult | null = null;
      if (item && String(item.watch?.url ?? '').replace(/\/$/, '') !== 'https://example.com') {
        followUp = await turn(
          chatId,
          `Call work_watch for item id ${item.id} with url https://example.com and everyMinutes 10. Do not open a new item.`,
        );
        item = await page<WorkView | null>(
          stateScript(
            chatId,
            `s => (s.work ?? []).find(i => i.id === ${JSON.stringify(item.id)}) ?? null`,
          ),
        );
      }
      const removed = item
        ? await turn(
            chatId,
            `Call work_catalog to read item id ${item.id} and its exact revision. Then call work_unwatch for that id if it has a watch, and call work_close on the same id with its exact revision, status cancelled and reason 'evaluation cleanup'. Do not open a new item.`,
          )
        : null;
      const after = await page<{ active: WorkView[] }>(
        stateScript(
          chatId,
          `s => ({ active: (s.work ?? []).filter(i => i.id === ${JSON.stringify(item?.id ?? '')}) })`,
        ),
      );
      caseResult(
        'watch',
        [
          check(
            'watch declared on example.com',
            String(item?.watch?.url ?? '').replace(/\/$/, '') === 'https://example.com',
            item || declared.reply || declared.error,
          ),
          check(
            'item closed and watch gone',
            after.active.length === 0,
            after.active || removed?.reply || removed?.error,
          ),
        ],
        { item, followUp: followUp?.reply, removed: removed?.reply },
      );
    });
} finally {
  if (setup?.botId && process.env.BOTROOM_EVAL_KEEP_BOT !== '1') {
    try {
      const cleaned = await page<{
        status: number;
        body: { error?: { message?: unknown } } | null;
      }>(`(async () => {
        ${PRELUDE}
        const r = await __post('/api/v1/bots/' + ${JSON.stringify(setup.botId)} + '/delete', { confirmName: ${JSON.stringify(targetBotName)} });
        return { status: r.status, body: r.body };
      })()`);
      results.cleanup =
        cleaned.status === 200
          ? { status: 'deleted' }
          : { status: 'kept', http: cleaned.status, error: cleaned.body?.error?.message ?? null };
    } catch (error) {
      results.cleanup = { status: 'kept', error: (error as Error).message };
    }
  }
  results.finishedAt = new Date().toISOString();
  const passed = results.cases.filter((item) => item.status === 'PASS').length;
  const failed = results.cases.filter((item) => item.status === 'FAIL').length;
  const skipped = results.cases.filter((item) => item.status === 'SKIP').length;
  results.summary = { passed, failed, skipped, total: results.cases.length };
  const directory = join(ROOT, 'evidence', 'evals');
  mkdirSync(directory, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(directory, `live-bot-evals-${stamp}.json`);
  writeFileSync(file, `${JSON.stringify(results, null, 2)}\n`);
  console.log(`\n${passed} passed, ${failed} failed, ${skipped} skipped. Evidence: ${file}`);
  process.exitCode = failed ? 1 : 0;
}
