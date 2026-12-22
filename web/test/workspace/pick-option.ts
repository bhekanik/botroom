import { fireEvent, screen } from '@testing-library/react';

export async function pickOption(trigger: HTMLElement, option: string | RegExp) {
  fireEvent.click(trigger);
  const item = await screen.findByRole('option', { name: option });
  fireEvent.pointerDown(item, { pointerType: 'mouse' });
  fireEvent.click(item);
}
