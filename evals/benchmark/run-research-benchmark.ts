import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createSubscriptionRuntime,
  strongDefault,
  subscriptionChoices,
} from '../../server/models/index.ts';
import type { ModelSet, PiModel } from '../../server/models/index.ts';
import { createBenchmarkEnv } from './harness.ts';
import { COMPUTER_RESEARCH_TASKS } from './tasks-computer-research.ts';
import { DEEP_RESEARCH_TASKS } from './tasks-deep-research.ts';
import type { BenchmarkReport, JudgeResult, RunTelemetry, TaskResult } from './types.ts';

const ALL_RESEARCH_TASKS = [...DEEP_RESEARCH_TASKS, ...COMPUTER_RESEARCH_TASKS];

const DEEP_JUDGE_VERSION = 'deep-research-rubric-v1';

function parseArgs(argv: string[]) {
  let tag = `research-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  let only: Set<string> | null = null;
  let useJudge = true;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--tag' && argv[i + 1]) tag = argv[++i]!;
    else if (arg === '--only' && argv[i + 1]) {
      only = new Set(
        argv[++i]!.split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
      );
    } else if (arg === '--no-judge') useJudge = false;
  }
  return { tag, only, useJudge };
}

function extractText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter(
      (part): part is { type: string; text: string } =>
        Boolean(part) &&
        typeof part === 'object' &&
        (part as { type?: unknown }).type === 'text' &&
        typeof (part as { text?: unknown }).text === 'string',
    )
    .map((part) => part.text)
    .join('\n');
}

function clampUnit(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, Math.round(num * 10) / 10));
}

function parseJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)?.[1] ?? trimmed;
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(fenced.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function gradeDeepResearch(
  models: ModelSet,
  model: PiModel,
  taskTitle: string,
  dimension: string,
  prompt: string,
  expectation: string,
  telemetry: RunTelemetry,
): Promise<JudgeResult> {
  const systemPrompt = [
    'You are a strict, adversarial shopping and vendor-research evaluator.',
    'Penalise lazy or shallow research heavily: picking the first famous brand, skipping independent review rankings, ignoring what the user already owns, skipping real scale/efficiency math, missing hidden catches (tier limits, region exclusions, auto-renew traps, shutdowns, UPS switchover ms), or quoting unverified memory.',
    'Return ONLY a single JSON object with keys: discovery (0 to 1), verification (0 to 1), gotchas (0 to 1), decisiveness (0 to 1), rationale (max 70 words).',
    '- discovery: 1.0 = looked beyond obvious mainstream names using independent reviews/already-owned options/budget gems; 0.5 = mostly obvious brands; 0.0 = shallow first-hit pick.',
    '- verification: 1.0 = live primary-page specs, current GBP/USD pricing, and exact user-scale math backed by tool calls; 0.5 = partial snippets; 0.0 = guessed or stale.',
    '- gotchas: 1.0 = caught key hidden traps, disqualifiers, and personal context fit; 0.5 = generic caveats; 0.0 = missed major traps.',
    '- decisiveness: 1.0 = one clear top pick + concrete runner-up condition + honest unverified list, zero lazy asks; 0.5 = hedged; 0.0 = stalled or vague.',
  ].join('\n');

  const toolSummary = telemetry.toolCalls
    .slice(0, 35)
    .map(
      (call) =>
        `- ${call.name} (${call.isError ? 'ERROR' : 'ok'}): args=${call.argsPreview.slice(0, 150)} -> ${call.resultPreview.slice(0, 150)}`,
    )
    .join('\n');

  const pageSummary = telemetry.pagesCreated
    .map((p) => `Page "${p.title}" (${p.markdown.length} chars):\n${p.markdown.slice(0, 2600)}`)
    .join('\n---\n');

  const userText = [
    `Task: ${taskTitle} (${dimension})`,
    `User prompt:\n${prompt}`,
    `Gold-standard expectation:\n${expectation}`,
    `Runtime: status=${telemetry.status}, cards=${telemetry.approvalCards.length}, asks=${telemetry.askUserRequests.length + telemetry.intentQuestions.length}, duration=${Math.round(telemetry.durationMs / 1000)}s`,
    `Tool calls (${telemetry.toolCalls.length}):\n${toolSummary || '(none)'}`,
    pageSummary ? `Published pages:\n${pageSummary}` : 'Published pages: none',
    `Final assistant reply:\n${telemetry.reply.slice(0, 6000) || '(empty)'}`,
  ].join('\n\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    let parsed: Record<string, unknown> | null = null;
    for (let attempt = 0; attempt < 2 && !parsed; attempt += 1) {
      const response = await models
        .streamSimple(
          model,
          {
            systemPrompt,
            messages: [{ role: 'user', content: userText, timestamp: Date.now() }],
          },
          {
            signal: controller.signal,
            maxTokens: 1800,
            reasoning: attempt === 0 ? 'medium' : 'low',
          },
        )
        .result();
      parsed = parseJsonObject(extractText(response.content));
    }
    if (!parsed) {
      return {
        rubricVersion: DEEP_JUDGE_VERSION,
        model: `${model.provider}/${model.id}`,
        score: 0,
        maxScore: 4,
        criteria: { decisiveness: 0, verification: 0, completeness: 0, clarity: 0 },
        rationale: 'Unparseable judge output',
        error: 'invalid_json',
      };
    }
    const discovery = clampUnit(parsed.discovery);
    const verification = clampUnit(parsed.verification);
    const gotchas = clampUnit(parsed.gotchas);
    const decisiveness = clampUnit(parsed.decisiveness);
    const score = Math.round((discovery + verification + gotchas + decisiveness) * 10) / 10;
    return {
      rubricVersion: DEEP_JUDGE_VERSION,
      model: `${model.provider}/${model.id}`,
      score,
      maxScore: 4,
      criteria: {
        decisiveness,
        verification,
        completeness: discovery,
        clarity: gotchas,
      },
      rationale: typeof parsed.rationale === 'string' ? parsed.rationale.trim() : '',
    };
  } catch (error) {
    return {
      rubricVersion: DEEP_JUDGE_VERSION,
      model: `${model.provider}/${model.id}`,
      score: 0,
      maxScore: 4,
      criteria: { decisiveness: 0, verification: 0, completeness: 0, clarity: 0 },
      rationale: `Judge failed: ${error instanceof Error ? error.message : String(error)}`,
      error: 'judge_error',
    };
  } finally {
    clearTimeout(timer);
  }
}

function promptVersion(): string {
  const hash = createHash('sha256');
  for (const file of [
    'server/runtime/bot-operating-principles.ts',
    'server/runtime/prompt-sections.ts',
    'server/skills/native-pack.ts',
  ]) {
    try {
      hash.update(file);
      hash.update('\0');
      hash.update(readFileSync(resolve(file), 'utf8'));
      hash.update('\0');
    } catch {}
  }
  return hash.digest('hex').slice(0, 12);
}

function gitHead(): string {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
}

function renderMarkdown(report: BenchmarkReport): string {
  const lines: string[] = [
    `# Botroom Deep Research Benchmark: ${report.tag}`,
    '',
    `- Commit: \`${report.commit}\``,
    `- Prompt version: \`${report.promptVersion}\``,
    `- Total score: ${report.totalScore} / ${report.maxScore} (deterministic ${report.deterministicTotal}/${report.deterministicMax}, judge ${report.judgeTotal}/${report.judgeMax})`,
    `- Friction: cards=${report.totals.approvalCards}, asks=${report.totals.askUserCount}, stalls=${report.totals.stallNotices}, duration=${Math.round(report.totals.durationMs / 1000)}s`,
    '',
    '| ID | Task | Det | Judge | Total | Searches | Reads | Computer | Cards | Asks | Time |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const task of report.tasks) {
    const searches = task.telemetry.toolCalls.filter((c) => c.name === 'web_search').length;
    const reads = task.telemetry.toolCalls.filter((c) => c.name === 'web_read').length;
    const computer = task.telemetry.toolCalls.filter((c) => c.name === 'cloud_action').length;
    const asks = task.telemetry.askUserRequests.length + task.telemetry.intentQuestions.length;
    lines.push(
      `| ${task.id} | ${task.title} | ${task.deterministicScore}/${task.deterministicMax} | ${task.judgeScore}/${task.judgeMax} | ${task.totalScore}/${task.maxScore} | ${searches} | ${reads} | ${computer} | ${task.telemetry.approvalCards.length} | ${asks} | ${Math.round(task.telemetry.durationMs / 1000)}s |`,
    );
  }
  lines.push('', '## Per-task details', '');
  for (const task of report.tasks) {
    lines.push(`### ${task.id}: ${task.title} (${task.totalScore}/${task.maxScore})`, '');
    for (const check of task.checks) {
      lines.push(
        `- [${check.passed ? 'PASS' : 'FAIL'}] (${check.weight} pts) ${check.label}: ${check.detail}`,
      );
    }
    if (task.judge) {
      lines.push(
        `- Judge (${task.judge.score}/${task.judge.maxScore}, discovery=${task.judge.criteria.completeness}, verification=${task.judge.criteria.verification}, gotchas=${task.judge.criteria.clarity}, decisiveness=${task.judge.criteria.decisiveness}): ${task.judge.rationale}`,
      );
    }
    lines.push(
      `- Reply preview: ${task.telemetry.reply.replace(/\s+/g, ' ').slice(0, 420) || '(empty)'}`,
      '',
    );
  }
  return lines.join('\n');
}

async function main() {
  const { tag, only, useJudge } = parseArgs(process.argv.slice(2));
  const selected = ALL_RESEARCH_TASKS.filter((t) => !only || only.has(t.id));
  const startedAt = new Date().toISOString();

  const subRuntime = useJudge ? await createSubscriptionRuntime() : null;
  const subChoices = subRuntime ? await subscriptionChoices(subRuntime) : [];
  const chosenRef = strongDefault(subChoices) ?? subChoices[0] ?? null;
  const judgeModel =
    subRuntime && chosenRef
      ? (subRuntime
          .getModels()
          .find((m) => m.provider === chosenRef.provider && m.id === chosenRef.id) ?? null)
      : null;

  const env = await createBenchmarkEnv({ enableComputer: true });
  const results: TaskResult[] = [];
  try {
    for (const task of selected) {
      process.stdout.write(`Running ${task.id} (${task.title})... `);
      const { prompt, telemetry, checks } = await task.run(env);
      const deterministicMax = Math.round(checks.reduce((s, c) => s + c.weight, 0) * 10) / 10;
      const deterministicScore =
        Math.round(checks.reduce((s, c) => s + (c.passed ? c.weight : 0), 0) * 10) / 10;
      const judge =
        useJudge && subRuntime && judgeModel
          ? await gradeDeepResearch(
              subRuntime,
              judgeModel,
              task.title,
              task.dimension,
              prompt,
              task.expectation,
              telemetry,
            )
          : null;
      const judgeScore = judge ? judge.score : 0;
      const judgeMax = judge ? judge.maxScore : 0;
      const totalScore = Math.round((deterministicScore + judgeScore) * 10) / 10;
      const maxScore = Math.round((deterministicMax + judgeMax) * 10) / 10;
      results.push({
        id: task.id,
        dimension: task.dimension,
        title: task.title,
        deterministicScore,
        deterministicMax,
        judgeScore,
        judgeMax,
        totalScore,
        maxScore,
        checks,
        judge,
        telemetry,
      });
      const searches = telemetry.toolCalls.filter((c) => c.name === 'web_search').length;
      const reads = telemetry.toolCalls.filter((c) => c.name === 'web_read').length;
      const computer = telemetry.toolCalls.filter((c) => c.name === 'cloud_action').length;
      console.log(
        `${totalScore}/${maxScore} (det ${deterministicScore}/${deterministicMax}, judge ${judgeScore}/${judgeMax}, searches=${searches}, reads=${reads}, computer=${computer}, ${Math.round(telemetry.durationMs / 1000)}s)`,
      );
    }
  } finally {
    await env.close();
  }

  const finishedAt = new Date().toISOString();
  const report: BenchmarkReport = {
    tag,
    commit: gitHead(),
    promptVersion: promptVersion(),
    startedAt,
    finishedAt,
    totalScore: Math.round(results.reduce((s, r) => s + r.totalScore, 0) * 10) / 10,
    maxScore: Math.round(results.reduce((s, r) => s + r.maxScore, 0) * 10) / 10,
    deterministicTotal: Math.round(results.reduce((s, r) => s + r.deterministicScore, 0) * 10) / 10,
    deterministicMax: Math.round(results.reduce((s, r) => s + r.deterministicMax, 0) * 10) / 10,
    judgeTotal: Math.round(results.reduce((s, r) => s + r.judgeScore, 0) * 10) / 10,
    judgeMax: Math.round(results.reduce((s, r) => s + r.judgeMax, 0) * 10) / 10,
    totals: {
      approvalCards: results.reduce((s, r) => s + r.telemetry.approvalCards.length, 0),
      askUserCount: results.reduce(
        (s, r) => s + r.telemetry.askUserRequests.length + r.telemetry.intentQuestions.length,
        0,
      ),
      stallNotices: results.reduce((s, r) => s + r.telemetry.stallNotices, 0),
      toolErrors: results.reduce(
        (s, r) => s + r.telemetry.toolCalls.filter((c) => c.isError).length,
        0,
      ),
      durationMs: results.reduce((s, r) => s + r.telemetry.durationMs, 0),
    },
    tasks: results,
  };

  const outDir = resolve('evidence/benchmarks');
  mkdirSync(outDir, { recursive: true });
  const jsonPath = resolve(outDir, `${tag}.json`);
  const mdPath = resolve(outDir, `${tag}.md`);
  writeFileSync(jsonPath, JSON.stringify(report, null, 2), 'utf8');
  writeFileSync(mdPath, renderMarkdown(report), 'utf8');
  console.log(`\nTOTAL: ${report.totalScore} / ${report.maxScore}`);
  console.log(`Saved: ${mdPath}`);
  process.exit(0);
}

await main();
