import { useMemo } from 'react';
import { encode } from 'uqr';
import { LoaderCircle } from 'lucide-react';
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

function formatPairingCode(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9]/g, '');
  return clean.length === 8 ? `${clean.slice(0, 4)}-${clean.slice(4)}` : code;
}

export function WhatsAppQrCard({ data }: { data: WhatsAppSettings }) {
  const qr = useMemo(() => (data.qr ? qrPath(data.qr) : null), [data.qr]);
  const formattedCode = data.pairingCode ? formatPairingCode(data.pairingCode) : null;

  if (formattedCode) {
    return (
      <div className="flex flex-col gap-3 border-t border-border px-4 py-4">
        <div className="flex items-center gap-2">
          <span className="rounded-lg border border-border bg-background px-3 py-1.5 font-mono text-lg tracking-widest text-foreground">
            {formattedCode}
          </span>
          <CopyButton value={formattedCode} label="Copy pairing code" />
        </div>
        <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
          <li>Open WhatsApp or WhatsApp Business on the phone with your bot number.</li>
          <li>Go to Settings, then Linked Devices, then Link a Device.</li>
          <li>Tap Link with phone number instead and enter the 8-character code above.</li>
        </ol>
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
          <div className="flex flex-col items-center gap-2 text-center text-xs text-zinc-600">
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
      </div>
    </div>
  );
}
