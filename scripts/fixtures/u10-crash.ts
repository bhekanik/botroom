import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { randomUUID } from 'node:crypto';
import { createRuntime } from '../../server/runtime/index.ts';
const models = createModels();
models.setProvider(openaiProvider());
let identity: { chatId: string; fileId: string } | undefined;
models.streamSimple = () => {
  process.stdout.write(JSON.stringify(identity));
  process.exit(0);
};
const runtime = await createRuntime(process.argv[2]!, {
  models,
  modelChoices: [{ provider: 'openai', id: 'gpt-4.1' }],
} as unknown as Parameters<typeof createRuntime>[1]);
const bot = runtime.createBot({ name: 'Recovery' }),
  chat = await runtime.createChat(bot.id);
const file = await runtime.attachments.upload({
  chatId: chat.id,
  accountId: 'fixture',
  id: randomUUID(),
  name: 'recovery.txt',
  mime: 'text/plain',
  bytes: Buffer.from('RECOVERY_DOCUMENT_SENTINEL: the hidden color is ochre.'),
});
identity = { chatId: chat.id, fileId: file.id };
await runtime.submit(chat.id, 'Read the document.', 'crashed-input', null, {
  source: 'owner',
  words: 'person',
  attachmentIds: [file.id],
});
