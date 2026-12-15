import { expect, it } from 'vitest';
import { buildTranscript } from '@/transcript/transcript';
import { snapshot } from '../workspace/harness';

it('returns the original file only when the account can see the successful delivery', () => {
  const file = {
    id: 'receipt',
    name: 'ticket.pdf',
    jobId: 'saved:computer:ticket',
    bytes: 4382,
    created: 1000,
  };
  function rows(files: (typeof file)[], isError = false) {
    const state = snapshot({
      artifacts: files,
      view: {
        entries: [
          {
            id: 1,
            kind: 'pi.assistant',
            model: [
              {
                role: 'assistant',
                timestamp: 1000,
                content: [
                  { type: 'toolCall', id: 'delivery', name: 'save_to_library', arguments: {} },
                ],
              },
              {
                role: 'toolResult',
                toolCallId: 'delivery',
                isError,
                content: [{ type: 'text', text: JSON.stringify({ deliveredArtifactId: file.id }) }],
              },
            ],
          },
        ],
        docs: {},
      },
    });
    return buildTranscript(state, state.chats[0]!.id, state.bots[0]!.id, null).filter(
      (row) => row.kind === 'file',
    );
  }
  expect(rows([file])[0]?.file.name).toBe(file.name);
  expect(rows([])).toHaveLength(0);
  expect(rows([file], true)).toHaveLength(0);
});
