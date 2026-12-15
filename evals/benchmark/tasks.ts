import { COLLABORATION_TASKS } from './tasks-collaboration.ts';
import { OPERATIONS_TASKS } from './tasks-operations.ts';
import { RESEARCH_TASKS } from './tasks-research.ts';
import type { BenchmarkTaskDef } from './tasks-research.ts';

export type { BenchmarkTaskDef };

export const BENCHMARK_TASKS: readonly BenchmarkTaskDef[] = [
  ...RESEARCH_TASKS,
  ...OPERATIONS_TASKS,
  ...COLLABORATION_TASKS,
];
