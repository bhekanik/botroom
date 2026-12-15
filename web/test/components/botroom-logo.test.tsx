import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BotroomIcon, BotroomWordmark } from '@/components';

describe('BotroomLogo', () => {
  it('renders an accessible icon by default and hides decorative icons from assistive tech', () => {
    const { rerender, container } = render(<BotroomIcon size={64} />);
    const img = screen.getByRole('img', { name: 'Botroom' });
    expect(img.getAttribute('width')).toBe('64');
    expect(img.getAttribute('height')).toBe('64');

    rerender(<BotroomIcon size={24} decorative />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('scopes SVG gradient and clipPath identifiers per instance', () => {
    const { container } = render(
      <div>
        <BotroomIcon size={32} variant="app" />
        <BotroomIcon size={64} variant="macos" mode="dark" />
        <BotroomIcon size={64} variant="fullbleed" mode="tinted" />
      </div>,
    );
    const ids = [...container.querySelectorAll('defs [id]')].map((node) => node.getAttribute('id'));
    expect(ids.length).toBeGreaterThan(10);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('renders the wordmark lockup with a decorative mark and visible product name', () => {
    const { container } = render(<BotroomWordmark size="md" />);
    expect(screen.getByText('Botroom')).toBeTruthy();
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});
