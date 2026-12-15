import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runNative } from '../../workers/native.ts';
import type { NativeRunOptions } from '../../workers/native.ts';

const TEMP = process.env.BOTROOM_TEST_TMPDIR || tmpdir();
const SESSION = '92a133d4-7133-4b2c-a312-417fd4d9c119';

const CLAUDE = `
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('2.1.314 (Claude Code)'); process.exit(); }
if (args.includes('auth')) { console.log(JSON.stringify({loggedIn:true,authMethod:'claude.ai',subscriptionType:'max'})); process.exit(); }
const send = m => console.log(JSON.stringify({...m, session_id: '${SESSION}'}));
const request = {subtype:'can_use_tool',tool_name:'Bash',tool_use_id:'t1',input:{command:'ls'}};
const ask = () => send({type:'control_request',request_id:'r1',request});
const init = () => send({type:'system',subtype:'init',apiKeySource:'none',permissionMode:'manual',model:'fixture'});
const ok = id => send({type:'control_response',response:{subtype:'success',request_id:id,response:{}}});
const done = () => send({type:'result',subtype:'success',result:'finished',permission_denials:[]});
let initializeId;
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (m.type === 'control_request' && m.request.subtype === 'initialize') {
    initializeId = m.request_id;
    if (config.scenario === 'session-before-handshake') { init(); ok(initializeId); }
    else if (config.scenario === 'request-before-handshake') { ask(); ok(initializeId); }
    else { ok(initializeId); if (config.scenario === 'second-handshake') ok(initializeId); }
  } else if (m.type === 'user') {
    if (config.scenario === 'request-before-session') { ask(); init(); }
    else if (config.scenario === 'second-result') { init(); done(); send({type:'result',subtype:'error_during_execution',is_error:true,result:'replayed'}); }
    else { init(); ask(); }
  } else if (m.type === 'control_response' && m.response.response?.behavior === 'allow') done();
  else if (m.type === 'control_request' && m.request.subtype === 'interrupt') { done(); process.exit(); }
});
process.stdin.on('end', () => process.exit());
`;

const CODEX = `
const args = process.argv.slice(2);
const send = m => console.log(JSON.stringify(m));
const turn = 'turn-1', thread = 'thread-1';
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({id:m.id,result:{}});
  else if (m.method === 'account/read') send({id:m.id,result:{account:{type:'chatgpt',planType:'plus'},requiresOpenaiAuth:true}});
  else if (m.method === 'model/list') send({id:m.id,result:{data:[{id:'fixture',model:'fixture'}]}});
  else if (m.method === 'thread/start') {
    send({id:m.id,result:{thread:{id:thread}}});
  } else if (m.method === 'turn/start') {
    // One write, so the host reads every message of the scenario in one chunk.
    const lines = [{id:m.id,result:{turn:{id:turn}}}, {method:'turn/started',params:{threadId:thread,turn:{id:turn}}},
      {method:'turn/completed',params:{threadId:thread,turn:{id:turn,status:'completed'}}}];
    if (config.scenario === 'second-terminal') lines.push({method:'turn/completed',params:{threadId:thread,turn:{id:turn,status:'failed',error:{message:'replayed'}}}});
    if (config.scenario === 'usage-after-terminal') lines.push({method:'thread/tokenUsage/updated',params:{threadId:thread,turnId:turn,tokenUsage:{total:{totalTokens:9},last:{inputTokens:9,outputTokens:9}}}});
    console.log(lines.map(line => JSON.stringify(line)).join('\\n'));
  }
});
process.stdin.on('end', () => process.exit());
`;

function run(engine: string, scenario: string, callbacks: NativeRunOptions = {}) {
  const dir = mkdtempSync(join(TEMP, 'botroom-native-host-'));
  const binary = join(dir, `${engine}.cjs`);
  writeFileSync(
    binary,
    `#!${process.execPath}\nconst config=${JSON.stringify({ scenario })};\n${engine === 'claude' ? CLAUDE : CODEX}`,
    { mode: 0o700 },
  );
  return runNative(
    engine,
    { binary },
    {
      prompt: 'hello',
      model: 'fixture',
      sessionId: engine === 'claude' ? SESSION : undefined,
      deadline: Date.now() + 4000,
    },
    { cwd: dir, ...callbacks },
  );
}

function owner() {
  let asked = 0;
  return {
    asked: () => asked,
    requestApproval: async () => {
      asked++;
      return false;
    },
  };
}

for (const scenario of [
  'session-before-handshake',
  'request-before-handshake',
  'request-before-session',
  'second-handshake',
]) {
  test(
    `claude: ${scenario} fails the run closed and never asks the owner`,
    { timeout: 10000 },
    async () => {
      const { asked, requestApproval } = owner();
      const result = await run('claude', scenario, { requestApproval });
      assert.equal(asked(), 0);
      assert.equal(result.failed, true);
      assert.equal(result.reason, 'approval_unsupported');
    },
  );
}

test(
  'claude: the first result is final, and a replayed one cannot change the run',
  { timeout: 10000 },
  async () => {
    const { asked, requestApproval } = owner();
    const result = await run('claude', 'second-result', { requestApproval });
    assert.equal(asked(), 0);
    assert.deepEqual([result.failed, result.output], [false, 'finished']);
  },
);

test(
  'codex: a completed turn is final, and a second terminal message cannot change it',
  { timeout: 10000 },
  async () => {
    const result = await run('codex', 'second-terminal');
    assert.deepEqual([result.failed, result.exitCode, result.error], [false, 0, undefined]);
  },
);

test(
  'codex: usage the host reads with the terminal message is still counted, so the cost ledger is not short',
  { timeout: 10000 },
  async () => {
    const result = await run('codex', 'usage-after-terminal');
    assert.equal(result.failed, false);
    assert.deepEqual(result.usage, {
      inputTokens: 9,
      outputTokens: 9,
      cacheRead: 0,
      cacheWrite: 0,
    });
  },
);
