import { sanitizeMermaidSvg } from '@/chat/mermaid-svg';

test('a diagram drawn from bot-written Mermaid loses its scripts, styles and foreignObject', () => {
  const raw =
    '<svg style="--bg:#fff"><style>@import url("https://evil.example/a.css");</style><foreignObject><script>alert(1)</script></foreignObject><path d="M0 0L9 9" /></svg>';
  const clean = sanitizeMermaidSvg(raw, 'mmd-test');
  const diagram = new DOMParser().parseFromString(clean, 'image/svg+xml');
  expect(diagram.querySelector('svg > path')?.getAttribute('d')).toBe('M0 0L9 9');
  expect(clean).not.toContain('evil.example');
  expect(clean).not.toContain('<style');
  expect(clean).not.toContain('style=');
  expect(clean).not.toContain('foreignObject');
  expect(clean).not.toContain('<script');
});
