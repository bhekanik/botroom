#!/usr/bin/env node
import { CommanderError } from 'commander';
import { program, argumentsFor } from './program.ts';
import { schemaFor, type Command } from './catalog.ts';
import { prepare, type Options } from './input.ts';
import { execute, print } from './transport.ts';
import { live } from './live.ts';
import { followServer } from './follow-server.ts';

const run = async (c: Command, values: Options) => {
  if (values.schema) return print(schemaFor(c));
  const r = await prepare(c, values);
  if (r.dry)
    return print({
      command: c.id,
      method: c.method,
      path: c.path,
      fields: r.names ?? [],
      generated: r.generated,
    });
  if (Object.keys(r.generated).length) console.error(JSON.stringify(r.generated));
  if (c.method === 'WS') return live(c, r);
  await execute(c, r);
};
const cli = await followServer(process.argv[2], () => program(run));
const args = argumentsFor(process.argv.slice(2));
process.stdout.on('error', (error) => {
  if ('code' in error && error.code === 'EPIPE') process.exit(0);
  throw error;
});
try {
  await cli.parseAsync(args, { from: 'user' });
} catch (error) {
  if (error instanceof CommanderError) process.exitCode = error.exitCode;
  else {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
