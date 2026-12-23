import { useMemo } from 'react';
import { encode } from 'uqr';
import { LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CopyButton } from '@/forms';
import type { WhatsAppSettings } from './whatsapp-api';

function qrPath(value: string): { size: number; d: string } {
  const result = encode(value, { ecc: 'M', border: 2 });
  const parts: string[] = [];
  for (let y = 0; y < result.size; y++) {
    const row = result.data[y];
    if (!row) continue;
    for (let x = 0; x < result.size; x++) {
      if (row[x]) parts.push(`M${x},${y}h1v1h-1z`);
    }
  }
  return { size: result.size, d: parts.join('') };
}

function cleanPairingCode(code: string): string {
  return code.replace(/[^A-Za-z0-9]/g, '');
}

function formatPairingCode(code: string): string {
  const clean = cleanPairingCode(code);
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : code;
}

export function WhatsAppQrCard({
  data,
  busy,
  onSwitchMode,
}: {
  data: WhatsAppSettings;
  busy: boolean;
  onSwitchMode: (mode: 'qr' | 'code') => void;
}) {
  const qr = useMemo(() => (data.qr ? qrPath(data.qr) : null), [data.qr]);
  const rawCode = data.pairingCode ? cleanPairingCode(data.pairingCode) : null;
  const formattedCode = data.pairingCode ? formatPairingCode(data.pairingCode) : null;
  const isCodeMode = data.pairingMode === 'code' || Boolean(formattedCode);

  if (isCodeMode) {
    return (
      <div className="flex flex-col gap-3 border-t border-border px-4 py-4">
        {formattedCode && rawCode ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-lg tracking-widest text-foreground">
              {formattedCode}
            </span>
            <CopyButton value={rawCode} label="Copy pairing code" />
          </div>
        ) : (
          <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <LoaderCircle aria-hidden className="size-4 animate-spin" />
            <span>Requesting 8-character pairing code…</span>
          </div>
        )}
        <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
          <li>Open WhatsApp or WhatsApp Business on the phone with your bot number.</li>
          <li>Go to Settings, then Linked Devices, then Link a Device.</li>
          <li>Tap Link with phone number instead and enter the 8-character code above.</li>
        </ol>
        <p className="text-xs text-muted-foreground">
          Pairing codes expire after about 60 seconds.
        </p>
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onSwitchMode('qr')}
          >
            Scan QR code instead
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4 border-t border-border px-4 py-4 sm:flex-row sm:items-start">
      <div className="flex size-[184px] shrink-0 items-center justify-center rounded-[12px] border border-border bg-white p-2">
        {qr ? (
          <svg
            role="img"
            aria-label="WhatsApp device pairing QR code"
            viewBox={`0 0 ${qr.size} ${qr.size}`}
            width={168}
            height={168}
            shapeRendering="crispEdges"
          >
            <rect width={qr.size} height={qr.size} fill="#ffffff" />
            <path d={qr.d} fill="#09090b" />
          </svg>
        ) : (
          <div
            role="status"
            className="flex flex-col items-center gap-2 text-center text-xs text-zinc-600"
          >
            <LoaderCircle aria-hidden className="size-5 animate-spin" />
            <span>Waiting for QR code…</span>
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <p className="text-sm font-medium text-foreground">Scan with your bot’s WhatsApp</p>
        <ol className="list-decimal space-y-1.5 pl-4 text-xs text-muted-foreground">
          <li>Open WhatsApp or WhatsApp Business on the phone holding your bot number.</li>
          <li>Open Settings, then Linked Devices, then tap Link a Device.</li>
          <li>Point the camera at this QR code. It refreshes automatically if it expires.</li>
        </ol>
        <div className="pt-1">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => onSwitchMode('code')}
          >
            Use 8-character code instead
          </Button>
        </div>
      </div>
    </div>
  );
}
