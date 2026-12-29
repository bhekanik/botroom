import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PlayerBarSlot } from '@/voice/PlayerBarSlot';
import { player } from '@/voice/player';
import { playerActivity } from '@/voice/player-activity';

const loaded = vi.hoisted(() => vi.fn());
vi.mock('@/voice/lazy', async () => {
  const { lazy } = await import('react');
  return {
    PlayerBar: lazy(() => {
      loaded();
      return Promise.resolve({ default: () => <div role="status">bar</div> });
    }),
  };
});

describe('the player bar slot', () => {
  it('loads no player code while nothing plays, and mounts the bar once playback starts', async () => {
    const view = render(<PlayerBarSlot />);
    expect(view.container.innerHTML).toBe('');
    expect(loaded).not.toHaveBeenCalled();

    act(() => playerActivity.set({ ...player.snapshot(), status: 'playing' }));
    expect((await view.findByRole('status')).textContent).toBe('bar');
    expect(loaded).toHaveBeenCalledTimes(1);

    act(() => playerActivity.set(null));
    await waitFor(() => expect(view.container.innerHTML).toBe(''));
  });

  it('turns on when the shared player starts and off when it stops', () => {
    player.play({ id: 'm', title: 't', text: 'hello', engine: 'browser', rate: 1 });
    expect(playerActivity.snapshot()).toBe(player.snapshot());
    player.stop();
    expect(playerActivity.snapshot()).toBeNull();
  });
});
