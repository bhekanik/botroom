import { ApplicationFailure } from '../../access/index.ts';
import { LocalProblem, type MailRoute as Route } from './mail-schemas.ts';
import { arrivalIndexedQuery, parseIndexedMail } from './mxr-read.ts';

type Context = { active: () => boolean; signal?: AbortSignal };
type Reads<Scope> = {
  route: () => Route | null;
  assertPrivate: () => void;
  localSearch: (
    route: Route,
    query: string,
    context: Scope,
  ) => Promise<{ output?: string; problem?: unknown }>;
  cancelLocal?: (jobId: string) => void;
};

const failure = (reason: string, message: string) =>
  new ApplicationFailure('operation_denied', message, 'not_accepted', reason);

export async function indexedArrivalIds<Scope extends Context>(
  query: unknown,
  context: Scope,
  reads: Reads<Scope>,
) {
  const compiled = arrivalIndexedQuery(query);
  const check = () => {
    context.signal?.throwIfAborted();
    reads.assertPrivate();
    if (!context.active()) throw failure('run_stopped', 'The watch is no longer active.');
  };
  check();
  const route = reads.route();
  if (!route)
    throw failure(
      'local_unavailable',
      'No granted computer is online for this indexed mailbox. Nothing was searched elsewhere.',
    );
  const done = await reads.localSearch(route, compiled, context);
  check();
  if (done.problem || done.output === undefined) {
    const problem = LocalProblem.safeParse(done.problem);
    if (problem.success && problem.data.jobId) reads.cancelLocal?.(problem.data.jobId);
    throw failure('local_unavailable', 'The indexed mail check did not complete.');
  }
  if (reads.route()?.workerId !== route.workerId)
    throw failure('access_changed', 'Mail access changed. The indexed results were discarded.');
  const found = parseIndexedMail(route.cli, done.output);
  const times = found.messages.map((message) => Date.parse(message.date)).filter(Number.isFinite);
  return {
    ids: found.messages.map((message) => message.id),
    newestAt: times.length ? Math.max(...times) : null,
  };
}
