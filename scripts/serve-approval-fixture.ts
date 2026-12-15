import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { createRuntime } from '../server/runtime/index.ts';
import { createHttpServer } from '../server/entry/index.ts';
import type { AssistantMessage, JsonObject } from '@earendil-works/pi-ai';
import type { AddressInfo } from 'node:net';
import { WorkerAgent } from '../workers/agent.mjs';

const directory = await mkdtemp(join(tmpdir(), 'botroom-approval-browser-'));
const workspace = join(directory, 'scratch');
await mkdir(workspace);
const binary = join(directory, 'fixture-codex');
await writeFile(
  binary,
  `#!${process.execPath}
const fs=require('node:fs'),rl=require('node:readline'),{randomUUID}=require('node:crypto');
const session='thread-'+randomUUID(),file='approved-'+randomUUID()+'.txt';
const send=m=>console.log(JSON.stringify(m));
rl.createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);
 if(m.method==='initialize')send({id:m.id,result:{}});
 else if(m.method==='account/read')send({id:m.id,result:{account:{type:'chatgpt',planType:'plus'},requiresOpenaiAuth:true}});
 else if(m.method==='model/list')send({id:m.id,result:{data:[{id:'fixture',model:'fixture'}]}});
 else if(m.method==='thread/start'||m.method==='thread/resume')send({id:m.id,result:{thread:{id:m.params.threadId||session}}});
 else if(m.method==='turn/start'){
  send({id:m.id,result:{turn:{id:'turn-fixture'}}});
  send({method:'turn/started',params:{threadId:session,turn:{id:'turn-fixture'}}});
  send({method:'item/started',params:{threadId:session,turnId:'turn-fixture',item:{id:'item-fixture',type:'commandExecution',command:'printf BOTROOM_APPROVED > '+file,cwd:process.cwd()}}});
  send({id:900,method:'item/commandExecution/requestApproval',params:{threadId:session,turnId:'turn-fixture',itemId:'item-fixture',command:'printf BOTROOM_APPROVED > '+file,cwd:process.cwd(),reason:'Write one disposable fixture file'}});
 }else if(m.method==='turn/interrupt'){
  send({id:m.id,result:{}});send({method:'turn/completed',params:{threadId:session,turn:{id:'turn-fixture',status:'interrupted'}}});
 }else if(m.id===900){
  if(m.result?.decision==='accept')fs.writeFileSync(file,'BOTROOM_APPROVED');
  send({method:'item/agentMessage/delta',params:{threadId:session,turnId:'turn-fixture',delta:m.result?.decision==='accept'?'BOTROOM_APPROVED: '+file:'Owner denied the fixture task'}});
  send({method:'turn/completed',params:{threadId:session,turn:{id:'turn-fixture',status:'completed'}}});
 }
});`,
  { mode: 0o700 },
);
const models = createModels();
models.setProvider(openaiProvider());
models.streamSimple = (model, context) => {
  const index = context.messages.findLastIndex((m) => m.role === 'user');
  const input = JSON.stringify(context.messages[index]?.content);
  const results = context.messages.slice(index + 1).filter((m) => m.role === 'toolResult');
  const automatic = input.includes('Botroom task result');
  const plan: [string, JsonObject][] = automatic
    ? []
    : input.includes('unrelated')
      ? [
          [
            'remember',
            { note: { title: 'Unrelated work', body: 'Completed while task A awaited approval.' } },
          ],
        ]
      : [
          [
            'native_agent',
            {
              engine: 'codex',
              workspaceId: 'scratch',
              prompt: 'Request owner permission for the disposable fixture file.',
            },
          ],
          [
            'remember',
            { note: { title: 'Independent B', body: 'B finished before you approved A.' } },
          ],
        ];
  const next = plan[results.length];
  const message: AssistantMessage & { stopReason: 'toolUse' | 'stop' } = {
    role: 'assistant',
    api: model.api,
    provider: model.provider,
    model: model.id,
    content: next
      ? [{ type: 'toolCall', id: randomUUID(), name: next[0], arguments: next[1] }]
      : [
          {
            type: 'text',
            text: automatic
              ? `Task A settled. ${input.includes('BOTROOM_APPROVED') ? 'BOTROOM_APPROVED: the real fixture worker wrote the approved file once.' : 'The task did not finish its requested effect. Inspect the job result.'}`
              : input.includes('unrelated')
                ? 'Your unrelated work is complete; A is still independent.'
                : 'Independent task B is complete. A needs your approval; you can send other work.',
          },
        ],
    stopReason: next ? 'toolUse' : 'stop',
    timestamp: Date.now(),
    usage: {
      input: 1,
      output: 1,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 2,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  };
  const stream = createAssistantMessageEventStream();
  queueMicrotask(() => {
    stream.push({ type: 'start', partial: message });
    stream.push({ type: 'done', reason: message.stopReason, message });
    stream.end(message);
  });
  return stream;
};
const runtime = await createRuntime(join(directory, 'coordinator'), {
  models,
  modelChoices: [{ provider: 'openai', id: 'gpt-4.1', name: 'Scripted fixture only' }],
});
const bot = runtime.createBot({
  name: 'Approval fixture',
  instructions: 'Only disposable fixture tasks. No real accounts or model calls.',
});
const chat = await runtime.createChat(bot.id, 'Nonblocking approval proof');
const server = createHttpServer(runtime);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const { code } = runtime.execution.createEnrollment({
  capabilities: ['workspace:scratch', 'engine:codex', 'auth:codex', 'approval:native'],
  botIds: [bot.id],
});
const worker = new WorkerAgent({
  coordinatorUrl: url,
  name: 'Disposable fixture computer',
  stateDir: join(directory, 'worker'),
  workspaces: { scratch: workspace },
  engines: { codex: { binary } },
  approvals: true,
});
await worker.start({ enroll: code });
await runtime.submit(
  chat.id,
  'Do A with permission and independent B without waiting.',
  'fixture-root',
);
console.log(
  JSON.stringify({
    url,
    directory,
    chatId: chat.id,
    botId: bot.id,
    pid: process.pid,
    fixture: true,
  }),
);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await worker.close();
  await runtime.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    void stop();
  });
const timer = setTimeout(() => {
  void stop();
}, 10 * 60_000);
timer.unref();
