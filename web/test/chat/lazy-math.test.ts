import { renderHook, waitFor } from '@testing-library/react';
import { renderReply } from '@/chat/markdown';
import { useKatex } from '@/chat/math';

test('maths shows as its source until KaTeX loads, then renders as MathML', async () => {
  const before = renderReply('Area is $\\pi r^2$.', undefined);
  expect(before.html).toContain('$\\pi r^2$');
  expect(before.html).not.toContain('<math');

  const { result } = renderHook(useKatex);
  await waitFor(() => expect(result.current).not.toBeNull());
  const after = renderReply('Area is $\\pi r^2$.', undefined, undefined, { katex: result.current });

  expect(after.html).toContain('<math');
});
