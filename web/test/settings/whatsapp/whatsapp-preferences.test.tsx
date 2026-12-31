import { fireEvent, screen, waitFor } from '@testing-library/react';
import { WhatsAppSection } from '@/settings/whatsapp';
import { renderWorkspace, snapshot, stubFetch, workspaceValue } from '../../workspace/harness';

afterEach(() => vi.unstubAllGlobals());

const connected = {
  storage: true,
  connected: true,
  status: 'connected',
  ownerPhone: '+447700900123',
  botPhone: '+447700900456',
  defaultBotId: null,
  voiceReplies: 'auto',
  followUps: true,
  qr: null,
  pairingCode: null,
  pairingMode: null,
  lastError: null,
  lastConnectedAt: null,
  lastMessageAt: null,
};

it('saves when bots speak and whether later updates arrive, and shows the saved state', async () => {
  let saved = connected;
  const { calls } = stubFetch((_, body) => {
    if (body) saved = { ...saved, ...(body as Partial<typeof connected>) };
    return saved;
  });
  renderWorkspace(<WhatsAppSection />, workspaceValue(snapshot()));
  const updates = await screen.findByRole('switch', { name: 'Send later updates to WhatsApp' });
  expect(updates.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(updates);
  await waitFor(() => expect(updates.getAttribute('aria-checked')).toBe('false'));
  const voice = screen.getByRole('combobox', { name: 'When bots answer with a voice note' });
  fireEvent.click(voice);
  fireEvent.click(await screen.findByRole('option', { name: 'Always' }));
  await waitFor(() => expect(voice.textContent).toContain('Always'));
  expect(calls.filter((call) => call.body).map((call) => call.body)).toEqual([
    { followUps: false },
    { voiceReplies: 'always' },
  ]);
});
