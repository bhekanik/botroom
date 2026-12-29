import { renderHook } from '@testing-library/react';
import * as palette from '@/palette';
import * as panel from '@/panel';

test('background preloads pause for Details and resume one per frame', async () => {
  const preloadPanel = vi.spyOn(panel, 'preloadPanel');
  const preloadPalette = vi.spyOn(palette, 'preloadPalette');
  try {
    const { useWarmChunks } = await import('@/app/use-warm-chunks');
    vi.useFakeTimers();
    const { unmount } = renderHook(() => useWarmChunks(true));
    document.body.dataset.panelMoving = '';
    vi.advanceTimersByTime(2000);
    expect(preloadPanel).not.toHaveBeenCalled();
    delete document.body.dataset.panelMoving;
    vi.advanceTimersToNextFrame();
    expect(preloadPanel).toHaveBeenCalledOnce();
    expect(preloadPalette).not.toHaveBeenCalled();
    vi.advanceTimersToNextFrame();
    expect(preloadPalette).toHaveBeenCalledOnce();
    unmount();
    await vi.dynamicImportSettled();
  } finally {
    delete document.body.dataset.panelMoving;
    vi.useRealTimers();
    preloadPanel.mockRestore();
    preloadPalette.mockRestore();
  }
});
