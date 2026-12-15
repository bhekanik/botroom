import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { parseState } from '@/data/schema';
import { MemoryTab } from '@/panel/memory/MemoryTab';
import { PolicyCardView } from '@/chat/cards/ApprovalCards';
import { resetDecisions } from '@/decision-cards';
import {
  BOT,
  CHAT,
  renderWorkspace,
  snapshot,
  stubFetch,
  workspaceValue,
} from '../workspace/harness';
import { knowledgeNote } from './knowledge-fixtures';

vi.mock('@/faces/BotFace', () => ({
  BotFace: ({ label }: { label?: string }) => <span data-face={label ?? ''} />,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  resetDecisions();
});

const bot = parseState({ bots: [BOT] }).bots[0]!;
const note = knowledgeNote({
  id: 'note',
  title: '<script>title</script>',
  body: '<img src=x onerror=bad()>',
  scope: 'private',
  type: 'project',
  revision: 4,
  tags: ['space/moon'],
  links: [],
  sources: [{ chatId: '123.0', entryId: 17, timestamp: 123 }],
  citation: 'knowledge:note@4',
});
const chats = [
  { ...CHAT, id: 'original' },
  { ...CHAT, id: 'other', title: 'Other' },
];
const at = (knowledge: unknown[], chatId = 'original') =>
  workspaceValue(snapshot({ chats, knowledge }), { chatId });
const row = (title: string | RegExp) =>
  screen.getByRole('button', {
    name:
      typeof title === 'string'
        ? new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`)
        : title,
  });
const NOTES = '/api/v1/chats/original/knowledge/notes';

test('U5 production editor sends private revision guards and rejects changed-chat drafts instead of retargeting', async () => {
  const { calls } = stubFetch(() =>
    knowledgeNote({
      ...note,
      revision: 5,
      title: 'Correction',
      body: 'Actual revision',
      citation: 'knowledge:note@5',
    }),
  );
  const view = renderWorkspace(<MemoryTab bot={bot} />, at([note]));
  fireEvent.click(row(note.title));
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  fireEvent.change(await screen.findByLabelText('Title'), { target: { value: 'Correction' } });
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Actual revision' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  await waitFor(() => expect(calls.some((c) => c.path === NOTES)).toBe(true));
  const save = calls.find((c) => c.path === NOTES)!;
  expect(save.body).toMatchObject({
    id: 'note',
    expectedRevision: 4,
    note: { title: 'Correction', body: 'Actual revision', tags: ['space/moon'] },
  });
  view.unmount();

  const changed = stubFetch();
  const second = renderWorkspace(<MemoryTab bot={bot} />, at([note]));
  fireEvent.click(row(note.title));
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  await screen.findByLabelText('Note');
  second.rerenderWith(at([note], 'other'));
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  expect(await screen.findByText(/The chat changed/)).toBeTruthy();
  expect(changed.calls.filter((c) => c.path.includes('/knowledge/'))).toHaveLength(0);
  expect((screen.getByLabelText('Note') as HTMLTextAreaElement).value).toBe(note.body);
});

test('Forget asks "Forget this note?" first, and only the confirmation sends the note and its revision', async () => {
  const { calls } = stubFetch(() => ({ id: note.id, revision: 5, status: 'forgotten' }));
  renderWorkspace(<MemoryTab bot={bot} />, at([note]));
  fireEvent.click(row(note.title));
  fireEvent.click(screen.getByRole('button', { name: 'Forget' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toContain('Forget this note?');
  expect(calls.some((c) => c.path === `${NOTES}/note/forget`)).toBe(false);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Forget' }));
  await waitFor(() =>
    expect(calls.find((c) => c.path === `${NOTES}/note/forget`)?.body).toEqual({
      expectedRevision: 4,
    }),
  );
});

test('U5 production share preparation is not consent and exact review labels disclose transcript boundaries', async () => {
  const prepared = {
    id: 'review',
    chatId: 'original',
    requestKey: 'fixture-share',
    fingerprint: 'exact',
    revision: 0,
    status: 'pending',
    deadline: 2_000_000_000_000,
    created: 1,
    payload: {
      kind: 'knowledge',
      id: note.id,
      expectedRevision: note.revision,
      scope: 'workspace-shared',
      content: {
        title: note.title,
        body: note.body,
        type: note.type,
        tags: note.tags,
        links: note.links,
        claim: note.claim,
        eventTime: note.eventTime,
        validFrom: note.validFrom,
        validUntil: note.validUntil,
        confidence: note.confidence,
        sensitivity: note.sensitivity,
      },
      sourceIdentities: note.sources,
      digest: 'fixture-digest',
      effect: { action: 'memory', resource: 'knowledge_share' },
      principals: [bot.id],
    },
  };
  const { calls } = stubFetch(() => prepared);
  const value = at([note]);
  const panel = renderWorkspace(<MemoryTab bot={bot} />, value);
  fireEvent.click(row(note.title));
  fireEvent.click(screen.getByRole('button', { name: 'Share review' }));
  await waitFor(() => expect(calls.some((c) => c.path === `${NOTES}/note/share`)).toBe(true));
  const share = calls.find((c) => c.path === `${NOTES}/note/share`)!;
  expect(share.body).toEqual({ expectedRevision: 4, requestId: expect.any(String) });
  expect(Object.hasOwn(share.body as object, 'confirmed')).toBe(false);
  expect(await screen.findByText(/Nothing is shared until you approve it/)).toBeTruthy();
  await waitFor(() => expect(value.refresh).toHaveBeenCalledTimes(1));
  const decisions = () => calls.filter((call) => call.path.endsWith('/decision'));
  expect(decisions()).toEqual([]);
  panel.unmount();

  const state = snapshot({ chats, policyCards: [prepared] });
  const { container } = renderWorkspace(
    <PolicyCardView card={state.policyCards[0]!} />,
    workspaceValue(state, { chatId: 'original' }),
  );
  expect(screen.getByRole('button', { name: 'Share this exact note' })).toBeTruthy();
  expect(container.textContent).toMatch(/Private source transcripts/);
  fireEvent.click(screen.getByRole('button', { name: /Show exact action/ }));
  expect(container.textContent).toContain(note.body);
  expect(container.textContent).toContain('"expectedRevision": 4');
  expect(container.querySelector('img, script')).toBeNull();
  expect(decisions()).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Share this exact note' }));
  await waitFor(() =>
    expect(decisions()).toEqual([
      expect.objectContaining({
        path: '/api/v1/policy-cards/review/decision',
        body: {
          fingerprint: 'exact',
          decision: 'allow',
          remember: false,
          dwellMs: expect.any(Number),
        },
      }),
    ]),
  );
});
