import { describe, expect, it } from 'vitest';
import { buildTranscript } from '@/transcript/transcript';
import { ContentBlock, MessageSchema } from '@/data/schema';
import { htmlCardOf } from '@/transcript/html-cards';
import { clampHeight, frameMessage, savedCardDocument } from '@/chat/cards/html-card-frame';
import { snapshot } from '../workspace/harness';

const call = (id: string, args: unknown, name = 'show_html') => ({
  type: 'toolCall',
  id,
  name,
  arguments: args,
});
const result = (id: string, isError = false) => ({
  role: 'toolResult',
  toolCallId: id,
  isError,
  content: [{ type: 'text', text: isError ? 'refused' : '{"shown":true}' }],
});
const chat = {
  id: 'here',
  botId: 'bot',
  title: 'G',
  parentId: null,
  created: '2026-11-01T00:00:00Z',
  busy: false,
  lastRunStatus: 'completed',
  access: { mine: true },
};
const rows = (model: object[]) =>
  buildTranscript(
    snapshot({
      view: {
        entries: [
          {
            id: 1,
            kind: 'botroom.input',
            data: { runId: 'r1', token: 't' },
            model: [{ role: 'user', content: 'show me', timestamp: 1000 }],
          },
          { id: 2, kind: 'pi.assistant', model },
        ],
        docs: {},
      },
      chats: [chat],
    }),
    'here',
    'bot',
    null,
  );

describe('which show_html calls are cards', () => {
  it('a pending or refused call stays a step, so the server decides what renders', () => {
    const pending = rows([
      {
        role: 'assistant',
        content: [call('c1', { title: 'T', html: '<p>x</p>' })],
        timestamp: 2000,
      },
    ]);
    expect(pending.some((row) => row.kind === 'html')).toBe(false);
    expect(pending.some((row) => row.kind === 'steps')).toBe(true);
    const refused = rows([
      {
        role: 'assistant',
        content: [call('c1', { title: 'T', html: '<p>x</p>' })],
        timestamp: 2000,
      },
      result('c1', true),
    ]);
    expect(refused.some((row) => row.kind === 'html')).toBe(false);
  });
});

describe('a card from a reply that read outside content (D-UI-268)', () => {
  it('follows the server’s scriptless flag on the result, and only a literal true', () => {
    const built = rows([
      {
        role: 'assistant',
        content: [call('c1', { title: 'T', html: '<p>x</p>' })],
        timestamp: 2000,
      },
      { ...result('c1'), scriptless: true },
    ]);
    expect(built.find((row) => row.kind === 'html')).toMatchObject({
      kind: 'html',
      callId: 'c1',
      scripts: false,
    });
    const parsed = (flag: unknown) =>
      htmlCardOf(
        ContentBlock.parse(call('x', { title: 'T', html: '<p>x</p>' })),
        MessageSchema.parse({ ...result('x'), scriptless: flag }),
      )?.scripts;
    expect(parsed(true)).toBe(false);
    expect(parsed(undefined)).toBe(true);
  });
});

describe('the card frame', () => {
  it('hears only well-formed height, escape, or prompt messages from the card, and caps the height it asks for', () => {
    expect(frameMessage({ type: 'botroom-card-height', height: 420 })).toEqual({
      kind: 'height',
      height: 420,
    });
    expect(frameMessage({ type: 'botroom-card-escape', extra: 'ignored' })).toEqual({
      kind: 'escape',
    });
    expect(frameMessage({ type: 'botroom-card-prompt', prompt: '  Compare Q3 vs Q4  ' })).toEqual({
      kind: 'prompt',
      prompt: 'Compare Q3 vs Q4',
    });
    for (const bad of [
      null,
      { type: 'other', height: 4 },
      { type: 'botroom-card-height', height: '9' },
      { type: 'botroom-card-height', height: Number.NaN },
      { type: 'botroom-card-prompt', prompt: '   ' },
      { type: 'botroom-card-prompt', prompt: 42 },
      { type: 'botroom-card-prompt', prompt: 'x'.repeat(2001) },
      { type: 'constructor' },
    ]) {
      expect(frameMessage(bad)).toBeNull();
    }
    expect(clampHeight(99_999, 700)).toBe(700);
  });

  it('a saved copy starts with the network-less policy, and a scriptless card stays scriptless when saved', () => {
    const card =
      '<meta http-equiv="Content-Security-Policy" content="default-src *"><script>1</script>';
    const policy = (saved: string) => {
      const [, content, rest] =
        /^<!doctype html><meta http-equiv="Content-Security-Policy" content="([^"]*)">\n([^]*)$/.exec(
          saved,
        )!;
      expect(rest).toBe(card);
      return content!
        .split(';')
        .map((directive) => directive.trim().split(/\s+/))
        .sort(([a], [b]) => a!.localeCompare(b!));
    };
    const permitted = (scripts: string) => [
      ['base-uri', "'none'"],
      ['default-src', "'none'"],
      ['font-src', 'data:'],
      ['form-action', "'none'"],
      ['img-src', 'data:', 'blob:'],
      ['media-src', 'data:', 'blob:'],
      ['script-src', scripts],
      ['style-src', "'unsafe-inline'"],
    ];
    expect(policy(savedCardDocument(card))).toEqual(permitted("'unsafe-inline'"));
    expect(policy(savedCardDocument(card, { scripts: false }))).toEqual(permitted("'none'"));
  });
});
