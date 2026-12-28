import { act, renderHook } from '@testing-library/react';
import { haptic, useHaptics } from '@/lib';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.removeItem('botroom.haptics');
});

function touchscreen() {
  const vibrate = vi.fn(() => true);
  const userActivation = { isActive: true };
  vi.stubGlobal('navigator', { vibrate, maxTouchPoints: 1, userActivation });
  const focus = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  return { vibrate, userActivation, focus };
}

test('a late receipt, hidden tab or disabled switch cannot vibrate', () => {
  const { vibrate, userActivation, focus } = touchscreen();
  haptic('send');
  expect(vibrate).not.toHaveBeenCalled();
  const { result } = renderHook(useHaptics);
  act(() => result.current.set(true));
  expect(vibrate).toHaveBeenCalledOnce();
  userActivation.isActive = false;
  haptic('copy');
  userActivation.isActive = true;
  focus.mockReturnValue(false);
  haptic('reaction');
  focus.mockReturnValue(true);
  localStorage.setItem('botroom.haptics', 'off');
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: 'botroom.haptics' }));
  });
  expect(result.current.on).toBe(false);
  haptic('send');
  expect(vibrate).toHaveBeenCalledOnce();
});

test('a blocked vibration leaves the switch off and cannot interrupt a message', () => {
  const { vibrate } = touchscreen();
  const { result } = renderHook(useHaptics);
  const blocked = () => {
    throw new DOMException('Blocked', 'NotAllowedError');
  };
  vibrate.mockImplementationOnce(blocked);
  act(() => result.current.set(true));
  expect(result.current).toMatchObject({ blocked: true, on: false });
  act(() => result.current.set(true));
  expect(result.current).toMatchObject({ blocked: false, on: true });
  vibrate.mockImplementationOnce(blocked);
  expect(() => haptic('send')).not.toThrow();
  expect(vibrate).toHaveBeenCalledTimes(3);
});
