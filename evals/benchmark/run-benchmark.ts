import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createSubscriptionRuntime,
  strongDefault,
  subscriptionChoices,
} from '../../server/models/index.ts';
import { createBenchmarkEnv } from './harness.ts';
import { gradeTaskWithJudge } from './judge.ts';
import { BENCHMARK_TASKS } from './tasks.ts';
import { benchGatewayFromEnv } from '../support/bench-gateway.ts';
import type { BenchmarkReport, PassKStats, TaskResult } from './types.ts';

function parseArgs(argv: string[]) {
  let tag = `run-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  let only: Set<string> | null = null;
  let useJudge = true;
  let runs = 1;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--tag' && argv[i + 1]) {
      tag = argv[++i]!;
    } else if (arg === '--only' && argv[i + 1]) {
      only = new Set(
        argv[++i]!.split(',')
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
      );
    } else if (arg === '--runs' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i]!, 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 10) runs = parsed;
    } else if (arg === '--no-judge') {
      useJudge = false;
    }
  }
  return { tag, only, useJudge, runs };
}

function promptVersion(): string {
  const hash = createHash('sha256');
  for (const file of [
    'server/runtime/bot-operating-principles.ts',
    'server/conversation/prompt/prompt-sections.ts',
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
    `# Botroom Benchmark Report: ${report.tag}`,
    '',
    `- Commit: \`${report.commit}\``,
    `- Prompt version: \`${report.promptVersion}\``,
    `- Started: ${report.startedAt}`,
    `- Finished: ${report.finishedAt}`,
    `- Total score: ${report.totalScore} / ${report.maxScore} (deterministic ${report.deterministicTotal}/${report.deterministicMax}, rubric judge ${report.judgeTotal}/${report.judgeMax})`,
    ...(report.passK
      ? [
          `- Reliability (pass^${report.passK.runs} at >=${report.passK.threshold}/10): ${report.passK.passAllTasks}/${Object.keys(report.passK.taskPassCounts).length} tasks passed all ${report.passK.runs} runs (${Math.round(report.passK.passKRate * 100)}%)`,
        ]
      : []),
    `- Friction totals: approvalCards=${report.totals.approvalCards}, askUser=${report.totals.askUserCount}, stallNotices=${report.totals.stallNotices}, toolErrors=${report.totals.toolErrors}, duration=${Math.round(report.totals.durationMs / 1000)}s`,
    '',
    '| ID | Dimension | Det | Judge | Total | Cards | Asks | Stalls | Time |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  for (const task of report.tasks) {
    const asks = task.telemetry.askUserRequests.length + task.telemetry.intentQuestions.length;
    lines.push(
      `| ${task.id} | ${task.dimension} | ${task.deterministicScore}/${task.deterministicMax} | ${task.judgeScore}/${task.judgeMax} | ${task.totalScore}/${task.maxScore} | ${task.telemetry.approvalCards.length} | ${asks} | ${task.telemetry.stallNotices} | ${Math.round(task.telemetry.durationMs / 1000)}s |`,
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
        `- Judge (${task.judge.score}/${task.judge.maxScore}, ${task.judge.model}): ${task.judge.rationale}`,
      );
    }
    lines.push(
      `- Reply preview: ${task.telemetry.reply.replace(/\s+/g, ' ').slice(0, 320) || '(empty)'}`,
      '',
    );
  }
  return lines.join('\n');
}

async function main() {
  const { tag, only, useJudge, runs } = parseArgs(process.argv.slice(2));
  const selected = BENCHMARK_TASKS.filter((task) => !only || only.has(task.id));
  const startedAt = new Date().toISOString();

  const gatewayJudge = useJudge ? benchGatewayFromEnv('BOTROOM_BENCH_JUDGE_MODEL') : null;
  const subRuntime = useJudge && !gatewayJudge ? await createSubscriptionRuntime() : null;
  const subChoices = subRuntime ? await subscriptionChoices(subRuntime) : [];
  const chosenRef = strongDefault(subChoices) ?? subChoices[0] ?? null;
  const judgeModels = gatewayJudge ? gatewayJudge.models : subRuntime;
  const judgeModel = gatewayJudge
    ? gatewayJudge.model
    : subRuntime && chosenRef
      ? (subRuntime
          .getModels()
          .find((m) => m.provider === chosenRef.provider && m.id === chosenRef.id) ?? null)
      : null;

  const allRuns: TaskResult[][] = [];

  for (let runIndex = 0; runIndex < runs; runIndex += 1) {
    if (runs > 1) console.log(`\n=== Run ${runIndex + 1} / ${runs} ===`);
    const results: TaskResult[] = [];
    for (const task of selected) {
      const env = await createBenchmarkEnv();
      try {
        process.stdout.write(`Running ${task.id} (${task.title})... `);
        const { prompt, telemetry, checks } = await task.run(env);
        const deterministicMax =
          Math.round(checks.reduce((sum, item) => sum + item.weight, 0) * 10) / 10;
        const deterministicScore =
          Math.round(checks.reduce((sum, item) => sum + (item.passed ? item.weight : 0), 0) * 10) /
          10;

        const judge =
          useJudge && judgeModels && judgeModel
            ? await gradeTaskWithJudge({
                models: judgeModels,
                model: judgeModel,
                taskTitle: task.title,
                dimension: task.dimension,
                prompt,
                expectation: task.expectation,
                telemetry,
              })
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

        const asks = telemetry.askUserRequests.length + telemetry.intentQuestions.length;
        console.log(
          `${totalScore}/${maxScore} (det ${deterministicScore}/${deterministicMax}, judge ${judgeScore}/${judgeMax}, cards=${telemetry.approvalCards.length}, asks=${asks}, stalls=${telemetry.stallNotices}, ${Math.round(telemetry.durationMs / 1000)}s)`,
        );
      } finally {
        await env.close();
      }
    }
    allRuns.push(results);
  }

  const results = allRuns.at(-1) ?? [];
  const threshold = 7;
  const passK: PassKStats | undefined =
    runs > 1
      ? (() => {
          const taskPassCounts: Record<string, number> = {};
          for (const task of selected) {
            taskPassCounts[task.id] = allRuns.filter((run) => {
              const found = run.find((r) => r.id === task.id);
              return found && found.totalScore >= threshold;
            }).length;
          }
          const passAllTasks = Object.values(taskPassCounts).filter((n) => n === runs).length;
          return {
            runs,
            threshold,
            taskPassCounts,
            passAllTasks,
            passKRate: selected.length ? passAllTasks / selected.length : 0,
          };
        })()
      : undefined;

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
    ...(passK ? { passK } : {}),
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
  console.log(`Saved: ${jsonPath}`);
  process.exit(0);
}

await main();
