import { useMemo, useState } from 'react';
import { encode } from 'uqr';
import { QrCode, ExternalLink } from 'lucide-react';
import { CopyButton, Row, quietButton } from '@/forms';
import { buildServerConnectUrl } from './connect-apple-url';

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

export function ConnectAppleApp({ origin }: { origin: string }) {
  const [open, setOpen] = useState(false);
  const normalized = origin.replace(/\/+$/, '');
  const connectUrl = useMemo(() => buildServerConnectUrl(normalized), [normalized]);
  const qr = useMemo(() => (open ? qrPath(connectUrl) : null), [open, connectUrl]);

  return (
    <>
      <Row
        label="Botroom for iPhone & Mac"
        help="Scan a QR code or open a link to connect the Apple app to this server."
      >
        <button
          type="button"
          className={quietButton + ' inline-flex items-center gap-1.5'}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <QrCode aria-hidden className="size-3.5" strokeWidth={1.75} />
          {open ? 'Hide QR code' : 'Show QR code'}
        </button>
      </Row>
      {open && qr && (
        <div className="flex flex-col items-center gap-3 border-t border-border px-4 py-4 sm:flex-row sm:items-start">
          <div className="shrink-0 rounded-[12px] border border-border bg-white p-2">
            <svg
              role="img"
              aria-label={`QR code for ${normalized}`}
              viewBox={`0 0 ${qr.size} ${qr.size}`}
              width={148}
              height={148}
              shapeRendering="crispEdges"
            >
              <rect width={qr.size} height={qr.size} fill="#ffffff" />
              <path d={qr.d} fill="#09090b" />
            </svg>
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2 text-center sm:text-left">
            <p className="text-sm text-foreground">
              Open Botroom on your iPhone, tap Scan QR code, and point your camera here.
            </p>
            <div className="flex items-center justify-center gap-1 sm:justify-start">
              <span className="truncate font-mono text-xs text-muted-foreground" title={normalized}>
                {normalized}
              </span>
              <CopyButton value={normalized} label="Copy server address" className="size-6" />
            </div>
            <div className="pt-1">
              <a
                href={connectUrl}
                className={quietButton + ' inline-flex items-center gap-1.5 no-underline'}
              >
                <ExternalLink aria-hidden className="size-3.5" strokeWidth={1.75} />
                Open in Botroom app
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
