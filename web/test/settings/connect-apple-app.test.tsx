import { expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ConnectAppleApp } from '@/settings/ConnectAppleApp';
import { buildServerConnectUrl } from '@/settings/connect-apple-url';

test('buildServerConnectUrl strips trailing slashes and encodes the server origin', () => {
  expect(buildServerConnectUrl('https://my-box.tail1234.ts.net/')).toBe(
    'botroom://connect?server=https%3A%2F%2Fmy-box.tail1234.ts.net',
  );
});

test('ConnectAppleApp toggles a scannable QR code and deep link for the server', () => {
  render(<ConnectAppleApp origin="https://botroom.example.com/" />);
  const toggle = screen.getByRole('button', { name: 'Show QR code' });
  expect(screen.queryByRole('img', { name: 'QR code for https://botroom.example.com' })).toBeNull();

  fireEvent.click(toggle);
  const qr = screen.getByRole('img', { name: 'QR code for https://botroom.example.com' });
  expect(qr.querySelector('path')?.getAttribute('d')).toBeTruthy();

  const link = screen.getByRole('link', { name: 'Open in Botroom app' }) as HTMLAnchorElement;
  expect(link.getAttribute('href')).toBe(
    'botroom://connect?server=https%3A%2F%2Fbotroom.example.com',
  );

  fireEvent.click(screen.getByRole('button', { name: 'Hide QR code' }));
  expect(screen.queryByRole('img', { name: 'QR code for https://botroom.example.com' })).toBeNull();
});
