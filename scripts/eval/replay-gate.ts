#!/usr/bin/env node
import { describe, replayAll } from '../../evals/replay/gate.ts';

const report = await replayAll();
for (const result of report.cases) console.log(describe(result));
console.log(JSON.stringify({ replay: report }));
const passed = report.cases.filter((entry) => entry.verdict === 'passed').length;
process.exit(report.blocking.length || (report.cases.length > 0 && passed === 0) ? 1 : 0);
