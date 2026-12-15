import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { JsonReport } from 'react-doctor/api';

const doctor = fileURLToPath(
  new URL('../node_modules/react-doctor/bin/react-doctor.js', import.meta.url),
);

export function checkWebReact(cwd: string, scopeLabel: string): boolean {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  const scan = spawnSync(
    process.execPath,
    [
      doctor,
      'web',
      '--scope',
      'full',
      '--warnings',
      '--json',
      '--blocking',
      'warning',
      '--no-telemetry',
      '--no-supply-chain',
    ],
    {
      cwd,
      env: { ...env, REACT_DOCTOR_PARALLEL: env.REACT_DOCTOR_PARALLEL || '5' },
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  );
  if (scan.error) throw scan.error;
  if (scan.signal) throw new Error(`React Doctor stopped with ${scan.signal}.`);

  const report: JsonReport = JSON.parse(scan.stdout);
  if (
    report.schemaVersion !== 3 ||
    !report.ok ||
    !report.reactDetected ||
    report.projects.length === 0 ||
    report.projects.some((project) => !project.complete || project.skippedChecks.length > 0) ||
    report.skippedProjects?.length
  ) {
    throw new Error(
      report.error?.message ?? `React Doctor could not complete the ${scopeLabel} scan.`,
    );
  }

  for (const diagnostic of report.diagnostics) {
    process.stderr.write(
      `${diagnostic.filePath}:${diagnostic.line} ${diagnostic.severity} ${diagnostic.plugin}/${diagnostic.rule}: ${diagnostic.message}\n`,
    );
  }
  if (report.diagnostics.length || scan.status !== 0) return false;
  process.stdout.write(`React Doctor found no issues in ${scopeLabel}.\n`);
  return true;
}

const isEntry = () => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(resolve(entry)) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(entry) === fileURLToPath(import.meta.url);
  }
};

if (isEntry()) {
  if (!checkWebReact(process.cwd(), 'the web tree')) process.exitCode = 1;
}
