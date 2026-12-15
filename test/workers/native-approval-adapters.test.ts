import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runNative } from '../../workers/native.ts';
import type {
  NativeApprovalRequest,
  NativeEventType,
  NativeJob,
  NativeRunOptions,
  RequestApproval,
} from '../../workers/native.ts';
import type { TestContext } from 'node:test';

type WithResolvers = PromiseConstructor & {
  withResolvers<T>(): {
    promise: Promise<T>;
    resolve(value: T): void;
    reject(reason?: unknown): void;
  };
};
type Config = {
  scenario: string;
  wire: string;
  cwd: string;
  session: string | null;
  prompt: string;
  command: string;
  diff: string;
  input: unknown;
  environmentId?: string;
};
type Extra = Partial<Config> & {
  job?: Partial<NativeJob> & { fullAccess?: boolean };
};
type Event = { type: NativeEventType; payload: Record<string, unknown> };

const TEMP = process.env.BOTROOM_TEST_TMPDIR || tmpdir();
const SESSION = '92a133d4-7133-4b2c-a312-417fd4d9c119';
const DIFF = '@@ -1 +1 @@\n-before\n+after\n';
const COMMAND = "printf '%s\\n' 'owner reviewed'";
const INPUT = {
  command: COMMAND,
  description: 'Exact fixture command',
  nested: { values: [false, null, 'unchanged'] },
};

const COMMON = `
const fs = require('node:fs');
const assert = require('node:assert/strict');
const readline = require('node:readline');
const args = process.argv.slice(2);
const send = m => console.log(JSON.stringify(m));
const record = m => fs.appendFileSync(config.wire, JSON.stringify(m)+'\\n');
`;

const CODEX = `
assert.deepEqual(args, ['app-server','-c','model_provider="openai"','-c','forced_login_method="chatgpt"']);
let session = 'thread-approval-fixture';
const turn = 'turn-approval-fixture';
const rpcId = config.rpcId ?? (config.scenario.startsWith('file') ? 'rpc-file-1' : 900);
let item;
let params;
const rl = readline.createInterface({input:process.stdin});
rl.on('line', line => {
 const m = JSON.parse(line); record(m);
 if (m.method === 'initialize') send({id:m.id,result:{}});
 else if (m.method === 'initialized') {}
 else if (m.method === 'account/read') send({id:m.id,result:{account:{type:'chatgpt',planType:'plus'},requiresOpenaiAuth:true}});
 else if (m.method === 'model/list') send({id:m.id,result:{data:[{id:'fixture',model:'fixture'}]}});
 else if (m.method === 'thread/start' || m.method === 'thread/resume') {
  assert.equal(m.params.approvalPolicy,'on-request'); assert.ok(['read-only','workspace-write'].includes(m.params.sandbox));
  assert.equal(m.params.modelProvider,'openai');
  session = m.params.threadId || session; send({id:m.id,result:{thread:{id:session}}});
 } else if (m.method === 'turn/start') {
  assert.equal(m.params.approvalPolicy,'on-request'); assert.equal(m.params.threadId,session);
  send({id:m.id,result:{turn:{id:turn}}});
  send({method:'turn/started',params:{threadId:session,turn:{id:turn}}});
  const file = config.scenario.startsWith('file');
  item = file ? {id:'item-1',type:'fileChange',status:'inProgress',changes:[{path:config.cwd+'/review.txt',kind:{type:'update',move_path:null},diff:config.diff}]} :
   {id:'item-1',type:'commandExecution',status:'inProgress',command:config.command,cwd:config.cwd,aggregatedOutput:'do-not-forward-raw-output'};
  if (config.scenario === 'file-missing-diff') delete item.changes[0].diff;
  if (config.scenario === 'file-malformed-kind') item.changes[0].kind = {type:'unknown'};
  if (config.scenario === 'command-malformed') item.command = ['not','a command'];
  send({method:'item/started',params:{threadId:session,turnId:turn,item}});
  params = {threadId:session,turnId:turn,itemId:item.id,reason:'Needs exact owner review',startedAtMs:Date.now(),
    ...(file ? {} : {kind:'command',command:config.command,cwd:config.cwd,environmentId:config.environmentId ?? null,proposedExecpolicyAmendment:['printf']})};
  if (config.scenario === 'wrong-thread') params.threadId='other-thread';
  if (config.scenario === 'wrong-turn') params.turnId='other-turn';
  if (config.scenario === 'wrong-item') params.itemId='other-item';
  if (config.scenario === 'missing-context') delete params.turnId;
  if (config.scenario === 'command-mismatch') params.command='a different command';
  if (config.scenario === 'stdin') params.kind='writeStdin';
  if (config.scenario === 'network') params.networkApprovalContext={host:'example.test',protocol:'https'};
  if (config.scenario === 'file-grant-root') params.grantRoot=config.cwd;
  if (config.scenario === 'session-only') params.availableDecisions=['acceptForSession','decline'];
  let method = file ? 'item/fileChange/requestApproval' : 'item/commandExecution/requestApproval';
  if (config.scenario === 'permissions') method='item/permissions/requestApproval';
  if (config.scenario === 'mcp') method='mcpServer/elicitation/request';
  if (config.scenario === 'unknown') method='unknown/control';
  send({id:rpcId,method,params});
  if (config.scenario === 'parallel-approvals') {
   send({method:'item/started',params:{threadId:session,turnId:turn,item:{...item,id:'item-2'}}});
   send({id:901,method,params:{...params,itemId:'item-2'}});
  }
  send({method:'item/agentMessage/delta',params:{threadId:session,turnId:turn,delta:'still streaming while awaiting owner'}});
  if (config.scenario === 'duplicate-pending') send({id:rpcId,method,params});
  if (config.scenario === 'terminal-pending') send({method:'turn/completed',params:{threadId:session,turn:{id:turn,status:'completed'}}});
  if (config.scenario === 'malformed-stream') console.log('{malformed');
  if (config.scenario === 'item-changed') send({method:'item/completed',params:{threadId:session,turnId:turn,item}});
  if (config.scenario === 'exit-pending') { rl.close(); process.stdin.destroy(); }
 } else if (m.method === 'turn/interrupt') {
  assert.equal(m.params.threadId,session); assert.equal(m.params.turnId,turn);
  send({id:m.id,result:{}});
  // Deliberately claim success after cancellation: the adapter must override it.
  send({method:'turn/completed',params:{threadId:session,turn:{id:turn,status:'completed'}}});
  rl.close(); process.stdin.destroy();
 } else if (m.id === rpcId) {
  if (config.scenario === 'permissions') assert.deepEqual(m.result,{permissions:{},scope:'turn'});
  else if (config.scenario === 'mcp') assert.deepEqual(m.result,{action:'decline',content:null});
  else if (config.scenario === 'unknown') assert.equal(m.error.code,-32601);
  else {
   assert.deepEqual(Object.keys(m.result),['decision']);
   assert.ok(['accept','decline'].includes(m.result.decision));
   if (m.result.decision === 'accept') {
    if (config.scenario === 'duplicate-after-allow') {
     send({id:rpcId,method:'item/commandExecution/requestApproval',params}); return;
    }
    send({method:'item/completed',params:{threadId:session,turnId:turn,item}});
    send({method:'turn/completed',params:{threadId:session,turn:{id:turn,status:'completed'}}});
   }
  }
 }
});`;

const CLAUDE = `
if (args[0] === '--version') { console.log('2.1.314 (Claude Code)'); process.exit(); }
if (args.includes('auth')) {
 assert.deepEqual(args,['--setting-sources','','auth','status']);
 send({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'}); process.exit();
}
assert.equal(args[0],'-p');
assert.equal(args[args.indexOf('--permission-mode')+1],'manual');
assert.equal(args[args.indexOf('--permission-prompts')+1],'host');
assert.equal(args[args.indexOf('--input-format')+1],'stream-json');
assert.equal(args[args.indexOf('--permission-prompt-tool')+1],'stdio');
assert.equal(args[args.indexOf('--setting-sources')+1],'');
assert.ok(args.includes('--strict-mcp-config'));
assert.ok(!args.some(a => /bypass|skip-permissions|allowedTools/.test(a)));
assert.ok(!args.includes('--continue'));
assert.ok(!args.includes(config.prompt));
const session = args[args.indexOf(args.includes('--resume') ? '--resume' : '--session-id')+1];
const rpcId = config.rpcId ?? 'claude-rpc-1';
if (config.session === null) assert.match(session,/^[a-f0-9-]{36}$/);
else assert.equal(session,config.session);
let initialized = false;
const request = {subtype:'can_use_tool',tool_name:'Bash',tool_use_id:'tool-use-1',input:config.input,
 decision_reason:'Needs exact owner review',permission_suggestions:[{type:'addRules',destination:'session',behavior:'allow',rules:[{toolName:'Bash'}]}]};
const emit = m => send({...m,session_id:session});
const rl = readline.createInterface({input:process.stdin});
rl.on('line',line => {
 const m=JSON.parse(line); record(m);
 if (m.type === 'control_request' && m.request.subtype === 'initialize') {
  assert.deepEqual(m.request,{subtype:'initialize',hooks:null});
  send({type:'control_response',response:{subtype:config.scenario === 'init-error' ? 'error' : 'success',request_id:m.request_id,response:{},error:'fixture rejected'}});
  initialized=true;
 } else if (m.type === 'user') {
  assert.equal(initialized,true); assert.equal(m.session_id,session);
  assert.deepEqual(m.message,{role:'user',content:config.prompt}); assert.equal(m.client_composed,true);
  emit({type:'system',subtype:'init',apiKeySource:'none',permissionMode:'manual',model:'fixture'});
  if (config.scenario === 'wrong-session') { send({type:'control_request',session_id:'other-session',request_id:'claude-rpc-1',request}); return; }
  if (config.scenario === 'missing-input') delete request.input;
  if (config.scenario === 'array-input') request.input=[];
  if (config.scenario === 'missing-tool-id') delete request.tool_use_id;
  if (config.scenario === 'unknown') request.subtype='set_permission_mode';
  emit({type:'control_request',request_id:rpcId,request});
  if (config.scenario === 'parallel-approvals') emit({type:'control_request',request_id:'claude-rpc-2',request:{...request,tool_use_id:'tool-use-2'}});
  emit({type:'stream_event',event:{delta:{type:'text_delta',text:'still streaming while awaiting owner'}}});
  if (config.scenario === 'duplicate-pending') emit({type:'control_request',request_id:'claude-rpc-1',request});
  if (config.scenario === 'withdrawn') send({type:'control_cancel_request',request_id:'claude-rpc-1'});
  if (config.scenario === 'terminal-pending') emit({type:'result',subtype:'success',result:'not authorized',permission_denials:[]});
  if (config.scenario === 'malformed-stream') console.log('{malformed');
  if (config.scenario === 'exit-pending') { rl.close(); process.stdin.destroy(); }
 } else if (m.type === 'control_response') {
  assert.equal(m.response.request_id,rpcId);
  if (m.response.subtype === 'error') return;
  const answer=m.response.response;
  if (answer.behavior === 'allow') {
   assert.deepEqual(answer,{behavior:'allow',updatedInput:config.input});
   emit({type:'result',subtype:'success',result:'approved exact fixture action',permission_denials:[]});
  } else assert.deepEqual(answer,{behavior:'deny',message:'Botroom owner approval denied or unavailable',interrupt:true});
 } else if (m.type === 'control_request' && m.request.subtype === 'interrupt') {
  send({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{}}});
  emit({type:'result',subtype:'success',result:'native claimed success after interruption',permission_denials:[]});
  rl.close(); process.stdin.destroy();
 } else assert.fail('Unexpected host message');
});
process.stdin.on('end',()=>rl.close());`;

function fixture(engine: string, scenario = 'approve', extra: Extra = {}) {
  const dir = mkdtempSync(join(TEMP, 'botroom-native-approval-'));
  const wire = join(dir, 'wire.jsonl');
  writeFileSync(wire, '');
  const config: Config = {
    scenario,
    wire,
    cwd: dir,
    session: SESSION,
    prompt: '--dangerously-skip-permissions is text, not a flag',
    command: COMMAND,
    diff: DIFF,
    input: INPUT,
    ...extra,
  };
  const binary = join(dir, `${engine}.cjs`);
  writeFileSync(
    binary,
    `#!${process.execPath}\nconst config=${JSON.stringify(config)};\n${COMMON}\n${engine === 'codex' ? CODEX : CLAUDE}`,
    { mode: 0o700 },
  );
  return {
    dir,
    wire,
    config,
    messages: () =>
      readFileSync(wire, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line)),
    run: (callbacks: NativeRunOptions) =>
      runNative(
        engine,
        { binary },
        {
          prompt: config.prompt,
          model: 'fixture',
          sessionId: (engine === 'claude' ? config.session : 'thread-resumed') as
            | string
            | undefined,
          deadline: Date.now() + 5000,
          ...extra.job,
        },
        { cwd: dir, ...callbacks },
      ),
  };
}

for (const [label, job, sandbox, policy] of [
  [
    'a job that writes',
    { writes: true },
    'workspace-write',
    { type: 'workspaceWrite', networkAccess: true },
  ],
  ['a job that does not say it writes', {}, 'read-only', { type: 'readOnly', networkAccess: true }],
] satisfies [string, Partial<NativeJob>, string, Record<string, unknown>][]) {
  test(`Codex runs ${label} as ${sandbox} with on-request approvals and network enabled at Full access`, async () => {
    const f = fixture('codex', 'approve', { job: { ...job, fullAccess: true } });
    let asked = 0;
    const result = await f.run({
      requestApproval: async () => {
        asked++;
        return true;
      },
    });
    assert.equal(result.failed, false);
    assert.equal(asked, 1, 'an on-request approval still reaches the owner callback');
    const messages = f.messages();
    const thread = messages.find(
      (m) => m.method === 'thread/resume' || m.method === 'thread/start',
    );
    const turn = messages.find((m) => m.method === 'turn/start');
    assert.equal(thread.params.sandbox, sandbox);
    assert.equal(thread.params.approvalPolicy, 'on-request');
    assert.equal(turn.params.approvalPolicy, 'on-request');
    assert.deepEqual(turn.params.sandboxPolicy, policy);
    assert.doesNotMatch(
      JSON.stringify([thread.params, { ...turn.params, input: null }]),
      /danger|untrusted/,
    );
  });
}

test('Codex unknown environment never reaches the owner callback or accepts permission', async () => {
  const f = fixture('codex', 'approve', { environmentId: 'unknown-remote' });
  let calls = 0;
  const result = await f.run({
    requestApproval: async () => {
      calls++;
      return true;
    },
  });
  assert.equal(calls, 0);
  assert.equal(result.failed, true);
  assert.equal(result.reason, 'approval_unsupported');
  assert.equal(
    f.messages().some((m) => m.id === 900 && m.result?.decision === 'accept'),
    false,
  );
});

for (const engine of ['codex', 'claude']) {
  test(
    `${engine}: delayed owner allow preserves exact payload, IDs, streaming and once-only authority`,
    { timeout: 10000 },
    async () => {
      const f = fixture(engine);
      const asked = (Promise as WithResolvers).withResolvers<NativeApprovalRequest>();
      const answer = (Promise as WithResolvers).withResolvers<unknown>();
      const streaming = (Promise as WithResolvers).withResolvers<unknown>();
      let settled = false;
      let count = 0;
      const running = f
        .run({
          requestApproval: (request) => {
            count++;
            asked.resolve(request);
            return answer.promise;
          },
          onEvent: (type, payload) => {
            if (type === 'text_delta') streaming.resolve(payload.text);
          },
        })
        .then((result) => {
          settled = true;
          return result;
        });
      const request = await asked.promise;
      assert.equal(await streaming.promise, 'still streaming while awaiting owner');
      assert.equal(settled, false);
      assert.deepEqual(Object.keys(request).sort(), [
        'details',
        'engine',
        'kind',
        'nativeRequestId',
        'sessionId',
      ]);
      assert.equal(request.engine, engine);
      assert.equal(request.nativeRequestId, engine === 'codex' ? '900' : 'claude-rpc-1');
      assert.equal(request.sessionId, engine === 'codex' ? 'thread-resumed' : SESSION);
      assert.deepEqual(
        request.details,
        engine === 'codex'
          ? {
              command: COMMAND,
              cwd: f.dir,
              reason: 'Needs exact owner review',
              turnId: 'turn-approval-fixture',
              itemId: 'item-1',
            }
          : {
              toolName: 'Bash',
              input: INPUT,
              toolUseId: 'tool-use-1',
              cwd: f.dir,
              reason: 'Needs exact owner review',
            },
      );
      assert.doesNotMatch(
        JSON.stringify(request),
        /permission_suggestions|proposedExecpolicy|do-not-forward/,
      );
      assert.equal(
        f
          .messages()
          .some(
            (m) => m.result?.decision === 'accept' || m.response?.response?.behavior === 'allow',
          ),
        false,
      );
      const independent = fixture(engine);
      assert.equal((await independent.run({ requestApproval: async () => true })).failed, false);
      assert.equal(settled, false);
      if (engine === 'claude')
        (request.details.input as typeof INPUT).command = 'unreviewed mutation';
      else request.details.command = 'unreviewed mutation';
      answer.resolve(true);
      const result = await running;
      assert.equal(result.failed, false);
      assert.equal(result.permissionDenials, 0);
      assert.equal(count, 1);
      const messages = f.messages();
      if (engine === 'codex')
        assert.deepEqual(
          messages.find((m) => m.id === 900),
          { id: 900, result: { decision: 'accept' } },
        );
      else
        assert.deepEqual(
          messages.find((m) => m.response?.request_id === 'claude-rpc-1'),
          {
            type: 'control_response',
            response: {
              subtype: 'success',
              request_id: 'claude-rpc-1',
              response: { behavior: 'allow', updatedInput: INPUT },
            },
          },
        );
    },
  );

  test(
    `${engine}: explicit denial interrupts only this task and overrides native success`,
    { timeout: 10000 },
    async () => {
      const f = fixture(engine);
      const events: Event[] = [];
      const result = await f.run({
        requestApproval: async () => false,
        onEvent: (type, payload) => events.push({ type, payload }),
      });
      assert.equal(result.failed, true);
      assert.equal(result.reason, 'approval_denied');
      assert.equal(result.permissionDenials, 1);
      assert.ok(events.some((e) => e.type === 'approval_denied'));
      const messages = f.messages();
      assert.ok(
        messages.some((m) => m.method === 'turn/interrupt' || m.request?.subtype === 'interrupt'),
      );
      assert.equal(
        messages.some(
          (m) => m.result?.decision === 'accept' || m.response?.response?.behavior === 'allow',
        ),
        false,
      );
      if (engine === 'codex')
        assert.deepEqual(
          messages.find((m) => m.id === 900),
          { id: 900, result: { decision: 'decline' } },
        );
      else
        assert.equal(
          messages.find((m) => m.response?.request_id === 'claude-rpc-1').response.response
            .interrupt,
          true,
        );
    },
  );

  for (const cancellation of ['abort', 'deadline']) {
    test(
      `${engine}: ${cancellation} ends a pending approval without waiting for or applying a late allow`,
      { timeout: 10000 },
      async (t) => {
        if (cancellation === 'deadline')
          t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
        const f = fixture(
          engine,
          'approve',
          cancellation === 'deadline' ? { job: { deadline: Date.now() + 900 } } : {},
        );
        const controller = new AbortController();
        const asked = (Promise as WithResolvers).withResolvers<void>();
        const answer = (Promise as WithResolvers).withResolvers<unknown>();
        const running = f.run({
          signal: controller.signal,
          requestApproval: () => {
            asked.resolve();
            return answer.promise;
          },
        });
        await asked.promise;
        if (cancellation === 'abort') controller.abort();
        else t.mock.timers.tick(900);
        const result = await running;
        assert.equal(result.failed, true);
        assert.equal(result.reason, cancellation === 'abort' ? 'cancelled' : 'deadline');
        assert.equal(result.permissionDenials, 0);
        answer.resolve(true);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(
          f
            .messages()
            .some(
              (m) => m.result?.decision === 'accept' || m.response?.response?.behavior === 'allow',
            ),
          false,
        );
        assert.ok(
          f
            .messages()
            .some((m) => m.method === 'turn/interrupt' || m.request?.subtype === 'interrupt'),
        );
      },
    );
  }

  for (const [label, callback] of [
    [
      'rejection',
      async () => {
        throw new Error('private callback diagnostic');
      },
    ],
    ['nonboolean', async () => 'yes'],
  ] satisfies [string, RequestApproval][]) {
    test(
      `${engine}: callback ${label} fails closed without leaking diagnostics`,
      { timeout: 10000 },
      async () => {
        const f = fixture(engine);
        const events: Event[] = [];
        const result = await f.run({
          requestApproval: callback,
          onEvent: (type, payload) => events.push({ type, payload }),
        });
        assert.equal(result.failed, true);
        assert.equal(result.reason, 'approval_unsupported');
        assert.ok(events.some((e) => e.type === 'approval_unsupported' && e.payload.message));
        assert.doesNotMatch(JSON.stringify(events), /private callback diagnostic/);
        assert.equal(
          f
            .messages()
            .some(
              (m) => m.result?.decision === 'accept' || m.response?.response?.behavior === 'allow',
            ),
          false,
        );
      },
    );
  }

  test(
    `${engine}: process exit invalidates its callback even when another process reuses the RPC ID`,
    { timeout: 10000 },
    async () => {
      const first = fixture(engine, 'exit-pending');
      const late = (Promise as WithResolvers).withResolvers<unknown>();
      const result = await first.run({ requestApproval: () => late.promise });
      assert.equal(result.failed, true);
      const second = fixture(engine);
      const asked = (Promise as WithResolvers).withResolvers<void>();
      const answer = (Promise as WithResolvers).withResolvers<unknown>();
      let settled = false;
      const running = second
        .run({
          requestApproval: () => {
            asked.resolve();
            return answer.promise;
          },
        })
        .then((value) => {
          settled = true;
          return value;
        });
      await asked.promise;
      late.resolve(true);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(settled, false);
      for (const f of [first, second])
        assert.equal(
          f
            .messages()
            .some(
              (m) => m.result?.decision === 'accept' || m.response?.response?.behavior === 'allow',
            ),
          false,
        );
      answer.resolve(false);
      assert.equal((await running).reason, 'approval_denied');
    },
  );

  test(
    `${engine}: denial fences other pending owner approvals in the same native task`,
    { timeout: 10000 },
    async () => {
      const f = fixture(engine, 'parallel-approvals');
      const first = (Promise as WithResolvers).withResolvers<unknown>();
      const second = (Promise as WithResolvers).withResolvers<unknown>();
      const bothAsked = (Promise as WithResolvers).withResolvers<void>();
      let count = 0;
      const running = f.run({
        requestApproval: () => {
          count++;
          if (count === 2) bothAsked.resolve();
          return count === 1 ? first.promise : second.promise;
        },
      });
      await bothAsked.promise;
      first.resolve(false);
      assert.equal((await running).reason, 'approval_denied');
      second.resolve(true);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(count, 2);
      assert.equal(
        f
          .messages()
          .some(
            (m) => m.result?.decision === 'accept' || m.response?.response?.behavior === 'allow',
          ),
        false,
      );
    },
  );
}

test(
  'Codex: a file change is reviewed with the exact started-item diff',
  { timeout: 10000 },
  async () => {
    const f = fixture('codex', 'file');
    let review: NativeApprovalRequest | undefined;
    const result = await f.run({
      requestApproval: async (request) => {
        review = request;
        return true;
      },
    });
    assert.equal(result.failed, false);
    assert.equal(review!.kind, 'file_change');
    assert.equal(review!.nativeRequestId, 'rpc-file-1');
    assert.deepEqual(review!.details.changes, [
      { path: `${f.dir}/review.txt`, kind: { type: 'update', move_path: null }, diff: DIFF },
    ]);
    assert.deepEqual(
      f.messages().find((m) => m.id === 'rpc-file-1'),
      { id: 'rpc-file-1', result: { decision: 'accept' } },
    );
  },
);

const UNSUPPORTED = {
  codex: [
    'file-missing-diff',
    'file-malformed-kind',
    'file-grant-root',
    'command-malformed',
    'wrong-thread',
    'wrong-turn',
    'wrong-item',
    'missing-context',
    'command-mismatch',
    'stdin',
    'network',
    'session-only',
    'permissions',
    'mcp',
    'unknown',
    'duplicate-pending',
    'terminal-pending',
    'malformed-stream',
    'item-changed',
  ],
  claude: [
    'wrong-session',
    'missing-input',
    'array-input',
    'missing-tool-id',
    'unknown',
    'duplicate-pending',
    'withdrawn',
    'terminal-pending',
    'malformed-stream',
    'init-error',
  ],
};
for (const engine of ['codex', 'claude']) {
  test(
    `${engine}: every unsupported native request cannot gain owner/native authority`,
    { concurrency: 6, timeout: 30000 },
    async (t) => {
      await Promise.all(
        UNSUPPORTED[engine as keyof typeof UNSUPPORTED].map((scenario) =>
          t.test(scenario, async () => {
            const f = fixture(engine, scenario);
            const events: Event[] = [];
            const result = await f.run({
              requestApproval: () => new Promise(() => {}),
              onEvent: (type, payload) => events.push({ type, payload }),
            });
            assert.equal(result.failed, true);
            assert.equal(result.reason, 'approval_unsupported');
            assert.ok(
              events.some(
                (e) => e.type === 'approval_unsupported' && typeof e.payload.message === 'string',
              ),
            );
            assert.equal(
              f
                .messages()
                .some(
                  (m) =>
                    m.result?.decision === 'accept' || m.response?.response?.behavior === 'allow',
                ),
              false,
            );
          }),
        ),
      );
    },
  );

  if (engine === 'codex')
    test(
      `${engine}: exact review JSON over 256 KiB is denied, never truncated and approved`,
      { timeout: 10000 },
      async () => {
        const oversized = '😀'.repeat(66000);
        const f = fixture(
          engine,
          'approve',
          engine === 'codex' ? { command: oversized } : { input: { command: oversized } },
        );
        let called = false;
        const events: Event[] = [];
        const result = await f.run({
          requestApproval: async () => {
            called = true;
            return true;
          },
          onEvent: (type, payload) => events.push({ type, payload }),
        });
        assert.equal(called, false);
        assert.equal(result.failed, true);
        assert.equal(result.reason, 'approval_unsupported');
        assert.ok(events.some((e) => e.type === 'approval_unsupported'));
        assert.doesNotMatch(JSON.stringify(events), /😀/);
        assert.equal(
          f
            .messages()
            .some(
              (m) => m.result?.decision === 'accept' || m.response?.response?.behavior === 'allow',
            ),
          false,
        );
      },
    );
}

test(
  'Codex: duplicate native ID after allow does not replay the once-only approval',
  { timeout: 10000 },
  async () => {
    const f = fixture('codex', 'duplicate-after-allow');
    let called = 0;
    const result = await f.run({
      requestApproval: async () => {
        called++;
        return true;
      },
    });
    assert.equal(result.failed, true);
    assert.equal(result.reason, 'approval_unsupported');
    assert.equal(called, 1);
    assert.equal(
      f.messages().filter((m) => m.id === 900 && m.result?.decision === 'accept').length,
      1,
    );
  },
);
