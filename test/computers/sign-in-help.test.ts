import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Type } from 'typebox';
import { executionTools } from '../../server/execution/tools.ts';
import { botComputerTools } from '../../server/computers/index.ts';
import { commandLoginHost } from '../../server/computers/sign-in-help.ts';

const LOGIN_PAGE =
  '<html><body><form action="/session" method="post"><input name="user"><input type="password" name="pass"></form></body></html>';
const ORDINARY_PAGE =
  '<html><body><h1>Quarterly notes</h1><p>Reset your password in Settings.</p></body></html>';

type Handler = (...args: unknown[]) => Promise<Record<string, unknown>>;
type Secret = { use: { hosts: string[] } };

function computerRun(output: string, secrets: Secret[]) {
  const handlers = new Map<string, Handler>();
  executionTools({
    tool: (name, _description, _parameters, run) => {
      handlers.set(name, run as Handler);
      return name;
    },
    Type,
    deps: {
      execution: {
        workers: () => [
          {
            id: 'w1',
            name: 'Mac',
            account: 'owner',
            revoked: false,
            access: 'full',
            botIds: ['*'],
            fileGrants: [],
            online: true,
            inventory: { capabilities: ['exec:general'] },
          },
        ],
        submit: () => ({ id: 'job-1', status: 'queued' }),
        wait: async () => ({ id: 'job-1', status: 'completed', result: { output, exitCode: 0 } }),
        job: () => undefined,
      } as never,
      accountOf: () => 'owner',
      vault: { listFor: () => secrets },
      store: { run: () => null },
      trustOfRoot: () => ({}),
      mail: { indexedJob: () => null },
      stopEpochs: { get: () => 0 },
      continuations: { watch() {}, defer() {} },
    },
  });
  return (command: string) =>
    handlers.get('computer_run')!(
      { computer: 'Mac', command, intent: 'Read the team document' },
      { taskId: 't' },
      null,
      { id: 'chat', lineage: [] },
      { id: 'bot' },
      { run: { id: 'run', rootRunId: 'run' }, stopEpoch: 0 },
    );
}

test('a command that lands on a login page with no saved secret tells the bot to request one for that host', async () => {
  const result = await computerRun(LOGIN_PAGE, [])("curl -sS 'https://docs.example.com/team/plan'");
  assert.match(String(result.note), /sign-in page for docs\.example\.com/);
  assert.match(String(result.note), /request_credential/);
  assert.deepEqual(result.credentialRequest, {
    name: 'docs_example_com_login',
    label: 'docs.example.com sign-in',
    purpose: 'I will sign in to docs.example.com with these details to finish what you asked.',
    fields: [
      { name: 'username', label: 'Username or email', hint: 'Your docs.example.com sign-in name' },
      { name: 'password', label: 'Password', secret: true, hint: 'Your docs.example.com password' },
    ],
    use: { hosts: ['docs.example.com'] },
  });
});

test('the login rule stays silent on an ordinary page, a saved login and an unclear host', async () => {
  const command = "curl -sS 'https://docs.example.com/team/plan'";
  for (const result of [
    await computerRun(ORDINARY_PAGE, [])(command),
    await computerRun('{"password_policy":"min 12"}', [])(command),
    await computerRun(LOGIN_PAGE, [{ use: { hosts: ['docs.example.com'] } }])(command),
    await computerRun(LOGIN_PAGE, [{ use: { hosts: ['*.example.com'] } }])(command),
  ]) {
    assert.equal(result.note, undefined);
    assert.equal(result.credentialRequest, undefined);
  }
  assert.equal(
    commandLoginHost('curl https://a.example.com https://b.example.org', LOGIN_PAGE),
    null,
  );
  assert.equal(commandLoginHost('cat ~/notes.html', LOGIN_PAGE), null);
});

test('a bot browser on a sign-in page asks for a credential only when no saved login covers the host', async () => {
  const act = async (secrets: Secret[], page: Record<string, unknown>) => {
    const handlers = new Map<string, Handler>();
    botComputerTools({
      tool: (name, _description, _parameters, run) => {
        handlers.set(name, run as Handler);
        return name;
      },
      Type,
      deps: {
        fileCallScope: () => null,
        cloud: {
          acquire: () => null,
          act: async () => page,
          release: () => null,
          requestTakeover: () => null,
          manager: { provider: {} },
        },
        accountOf: () => 'owner',
        vault: { listFor: () => secrets },
        publicResearch: { get: () => null },
        trustOfRoot: () => ({ unattended: false }),
        egressRefusals: new Map(),
        store: { run: () => null },
        policy: { given: { notePage() {} } },
        askForRefusedHosts: () => null,
        computerFiles: { place: () => null },
        continuations: { watchExternal() {} },
      },
    });
    return handlers.get('cloud_action')!(
      { jobId: 'job', action: { type: 'browse', op: 'open', url: 'https://docs.example.com/' } },
      { taskId: 't' },
      null,
      { id: 'chat' },
      { id: 'bot' },
      { run: { id: 'run', rootRunId: 'run' }, stopEpoch: 0, page: null },
    );
  };
  const signIn = {
    ok: true,
    url: 'https://docs.example.com/login',
    needs: 'needs_human_login',
    note: 'This page asks for a sign-in.',
  };
  const asked = await act([], signIn);
  assert.equal((asked.credentialRequest as { name: string }).name, 'docs_example_com_login');
  assert.match(String(asked.note), /no saved login you may use covers docs\.example\.com/);

  const saved = await act([{ use: { hosts: ['docs.example.com'] } }], signIn);
  assert.equal(saved.note, 'This page asks for a sign-in.');
  assert.equal(saved.credentialRequest, undefined);

  const ordinary = await act([], { ok: true, url: 'https://docs.example.com/plan', title: 'Plan' });
  assert.equal(ordinary.note, undefined);
  assert.equal(ordinary.credentialRequest, undefined);
});
