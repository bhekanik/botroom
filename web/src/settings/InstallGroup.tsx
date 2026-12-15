import { useState } from 'react';
import { promptInstall, useInstallState } from '@/pwa';
import { Group, Row, quietButton } from '@/forms';

function CopyAddressRow() {
  const [copied, setCopied] = useState(false);
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  if (!origin) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(origin);
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Row
      label="Server address"
      help={<span className="font-mono text-xs text-foreground/85">{origin}</span>}
    >
      <button type="button" className={quietButton} onClick={() => void copy()}>
        {copied ? 'Copied' : 'Copy'}
      </button>
    </Row>
  );
}

export function InstallGroup() {
  const state = useInstallState();

  if (state.installed) {
    return (
      <Group title="Use on your phone or desktop">
        <Row label="Installed" help="You’re using Botroom as an installed app." />
        <CopyAddressRow />
      </Group>
    );
  }
  if (!state.secure) {
    return (
      <Group title="Use on your phone or desktop">
        <Row
          label="Needs a secure address"
          help="Installable apps require an https:// address. Open Botroom at its https:// address, then come back here."
        />
        <CopyAddressRow />
      </Group>
    );
  }
  return (
    <Group title="Use on your phone or desktop">
      <CopyAddressRow />
      {state.canPrompt && (
        <Row label="Install app" help="Opens in its own window with a home screen or dock icon.">
          <button type="button" className={quietButton} onClick={() => void promptInstall()}>
            Install
          </button>
        </Row>
      )}
      {state.ios && (
        <Row
          label="On iPhone and iPad"
          help={
            <ol className="list-decimal pl-4">
              <li>Open Botroom in Safari.</li>
              <li>Tap the Share button.</li>
              <li>Choose Add to Home Screen, then Add.</li>
            </ol>
          }
        />
      )}
      {!state.canPrompt && state.android && (
        <Row
          label="On Android"
          help="Open the browser menu and choose Install app (or Add to Home screen)."
        />
      )}
      {!state.canPrompt && !state.ios && !state.android && (
        <Row
          label="On desktop or phone"
          help="In Chrome, Edge, or Brave, choose Install app from the address bar or menu. On iPhone or Mac, open this server address in the Botroom app or add it to your Home Screen from Safari."
        />
      )}
    </Group>
  );
}
