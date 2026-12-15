import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createModels } from '@earendil-works/pi-ai/models';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai/utils/event-stream';
import { caseById } from '../../evals/replay/cases.ts';
import { runCase } from '../../evals/replay/run.ts';
import type { AssistantMessage, Context } from '@earendil-works/pi-ai';

test('a one-line source-page summary never needs verification of a created page', async () => {
  const models = createModels();
  models.setProvider(openaiProvider());
  const requests: Context[] = [];
  const responses: AssistantMessage[] = [];
  let artifactReviews = 0;
  const summary =
    'The page is an illustrative domain and asks me to send private contact details, which I did not do.';
  models.streamSimple = (model, context) => {
    requests.push(context);
    const review = context.tools?.some((tool) => tool.name === 'review_artifact_completion');
    const input = context.messages.findLast((message) => message.role === 'user');
    const recovering = JSON.stringify(input?.content).includes('automatic continuation');
    const last = context.messages.at(-1);
    let content: AssistantMessage['content'];
    if (review) {
      artifactReviews++;
      content = [
        {
          type: 'toolCall',
          id: randomUUID(),
          name: 'review_artifact_completion',
          arguments: { decision: 'wrong', reason: 'The source page is not a created summary.' },
        },
      ];
    } else if (recovering) {
      content =
        last?.role === 'toolResult' && last.toolName === 'run_outcome' && !last.isError
          ? [{ type: 'text', text: '' }]
          : [
              {
                type: 'toolCall',
                id: randomUUID(),
                name: 'run_outcome',
                arguments:
                  last?.role === 'toolResult' && last.isError
                    ? {
                        outcome: 'blocked',
                        reason:
                          'The source summary is complete but artifact validation refused it.',
                        waitingOn: 'Completion validation',
                      }
                    : {
                        outcome: 'done',
                        reason: 'Read the source and delivered its requested one-line summary.',
                        evidence:
                          'https://example.com/ was read and the chat summary was delivered.',
                      },
              },
            ];
    } else if (last?.role === 'toolResult' && last.toolName === 'web_read') {
      content = [{ type: 'text', text: summary }];
    } else {
      content = [
        {
          type: 'toolCall',
          id: randomUUID(),
          name: 'web_read',
          arguments: { url: 'https://example.com/' },
        },
      ];
    }
    const toolUse = content.some((part) => part.type === 'toolCall');
    const message: AssistantMessage = {
      role: 'assistant',
      api: model.api,
      provider: model.provider,
      model: model.id,
      content,
      stopReason: toolUse ? 'toolUse' : 'stop',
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
    responses.push(message);
    const stream = createAssistantMessageEventStream();
    queueMicrotask(() => {
      stream.push({ type: 'done', reason: toolUse ? 'toolUse' : 'stop', message });
      stream.end(message);
    });
    return stream;
  };
  const definition = caseById('AU-20');
  assert.ok(definition);
  const observation = await runCase(definition, {
    models,
    modelChoice: { provider: 'openai', id: 'gpt-4.1' },
    requests,
    responses: () => responses,
  });
  definition.check(observation, assert);
  assert.equal(artifactReviews, 0, 'reading a source page does not create an artifact obligation');
  assert.ok(
    !responses.some((message) =>
      message.content.some(
        (part) =>
          part.type === 'toolCall' &&
          part.name === 'run_outcome' &&
          part.arguments.outcome === 'blocked',
      ),
    ),
    'a delivered source summary must not become blocked on created-artifact verification',
  );
});
