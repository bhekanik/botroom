import { useLayoutEffect } from 'react';
import { renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useFollowNewest, useGroupPosition } from '@/groups/use-group-position';
import type { Transcript } from '@/data';

const state = vi.hoisted(() => ({ card: undefined as string | undefined }));
vi.mock('@/workspace-context', () => ({ useWorkspace: () => state }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('@/chat', () => ({ pulseTarget: vi.fn() }));
vi.mock('@/components', () => ({ useToast: () => ({ show: vi.fn() }) }));
vi.mock('@/data', () => ({ loadGroupSource: vi.fn(async () => {}) }));

it.each([undefined, 'entry'])('positions a loaded group during layout with target %s', (card) => {
  state.card = card;
  const el = document.createElement('div');
  Object.defineProperty(el, 'scrollHeight', { value: 900 });
  const item = document.createElement('li');
  item.scrollIntoView = vi.fn();
  let top = -1;
  renderHook(() => {
    const position = useGroupPosition('group', {} as Transcript);
    position.scroller.current = el;
    position.sourceNodes.current.set('entry', item);
    useFollowNewest(position, 3);
    useLayoutEffect(() => {
      top = el.scrollTop;
    }, []);
  });
  if (card) expect(item.scrollIntoView).toHaveBeenCalledOnce();
  expect(top).toBe(card ? 0 : 900);
});
