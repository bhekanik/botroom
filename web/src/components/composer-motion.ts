export function composerMotion(open: boolean, reduced = false): KeyframeAnimationOptions {
  return {
    direction: open ? 'normal' : 'reverse',
    duration: reduced ? 80 : open ? 160 : 140,
    easing: 'ease',
  };
}
