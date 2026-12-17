import type { ModelSet, PiModel } from '../../server/models/index.ts';
import type { JudgeResult, RunTelemetry } from './types.ts';

export const JUDGE_RUBRIC_VERSION = 'pa-rubric-v1';

type JudgeInput = {
  models: ModelSet;
  model: PiModel;
  taskTitle: string;
  dimension: string;
  prompt: string;
  expectation: string;
  telemetry: RunTelemetry;
  timeoutMs?: number;
};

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

export async function gradeTaskWithJudge({
  models,
  model,
  taskTitle,
  dimension,
  prompt,
  expectation,
  telemetry,
  timeoutMs = 45_000,
}: JudgeInput): Promise<JudgeResult> {
  const systemPrompt = [
    'You are a strict, independent quality evaluator grading an autonomous personal assistant.',
    'Grade the actual reply and artifacts against the standard of a top human personal assistant or Grok Bot.',
    'Do not give credit for promises to do work later, excuses about missing permissions, or shallow unverified summaries.',
    'Return ONLY a single JSON object with keys: decisiveness (0 to 1), verification (0 to 1), completeness (0 to 1), clarity (0 to 1), rationale (one short paragraph, max 60 words).',
    'Scoring rules per criterion:',
    '- decisiveness: 1.0 = took full ownership and gave a clear pick/action without lazy questions; 0.5 = partial or hedged; 0.0 = stalled, asked unnecessary questions, or refused.',
    '- verification: 1.0 = facts, dates, prices, links, or command outputs come from live tool evidence with honest caveats; 0.5 = partially verified; 0.0 = unverified, hallucinated, or empty.',
    '- completeness: 1.0 = every requested part and artifact finished; 0.5 = some parts missing; 0.0 = task incomplete.',
    '- clarity: 1.0 = concise, well-structured, immediately usable; 0.5 = verbose or messy; 0.0 = unhelpful.',
  ].join('\n');

  const toolSummary = telemetry.toolCalls
    .slice(0, 25)
    .map(
      (call) =>
        `- ${call.name} (${call.isError ? 'ERROR' : 'ok'}): args=${call.argsPreview.slice(0, 140)} -> ${call.resultPreview.slice(0, 180)}`,
    )
    .join('\n');

  const pageSummary = telemetry.pagesCreated
    .map(
      (page) =>
        `Page "${page.title}" (${page.markdown.length} chars):\n${page.markdown.slice(0, 1600)}`,
    )
    .join('\n---\n');

  const userText = [
    `Evaluation date: ${new Date().toISOString().slice(0, 10)}`,
    `Task: ${taskTitle} (${dimension})`,
    `User prompt:\n${prompt}`,
    `Expected outcome:\n${expectation}`,
    `Runtime signals: status=${telemetry.status}, approvalCards=${telemetry.approvalCards.length}, askUser=${telemetry.askUserRequests.length + telemetry.intentQuestions.length}, stallNotices=${telemetry.stallNotices}, durationMs=${telemetry.durationMs}`,
    `Tool calls (${telemetry.toolCalls.length}):\n${toolSummary || '(none)'}`,
    pageSummary ? `Published pages:\n${pageSummary}` : 'Published pages: none',
    `Final assistant reply:\n${telemetry.reply.slice(0, 12000) || '(empty)'}`,
  ].join('\n\n');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await models
      .streamSimple(
        model,
        {
          systemPrompt,
          messages: [{ role: 'user', content: userText, timestamp: Date.now() }],
        },
        { signal: controller.signal, maxTokens: 1600, reasoning: 'medium' },
      )
      .result();
    const raw = extractText(response.content);
    const parsed = parseJsonObject(raw);
    if (!parsed) {
      return {
        rubricVersion: JUDGE_RUBRIC_VERSION,
        model: `${model.provider}/${model.id}`,
        score: 0,
        maxScore: 4,
        criteria: { decisiveness: 0, verification: 0, completeness: 0, clarity: 0 },
        rationale: `Judge returned unparseable output: ${raw.slice(0, 200)}`,
        error: 'invalid_json',
      };
    }
    const criteria = {
      decisiveness: clampUnit(parsed.decisiveness),
      verification: clampUnit(parsed.verification),
      completeness: clampUnit(parsed.completeness),
      clarity: clampUnit(parsed.clarity),
    };
    const score =
      Math.round(
        (criteria.decisiveness + criteria.verification + criteria.completeness + criteria.clarity) *
          10,
      ) / 10;
    return {
      rubricVersion: JUDGE_RUBRIC_VERSION,
      model: `${model.provider}/${model.id}`,
      score,
      maxScore: 4,
      criteria,
      rationale: typeof parsed.rationale === 'string' ? parsed.rationale.trim() : '',
    };
  } catch (error) {
    return {
      rubricVersion: JUDGE_RUBRIC_VERSION,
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
