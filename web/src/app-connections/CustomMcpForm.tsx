import { useRef, useState } from 'react';
import { Globe, Terminal, Trash2 } from 'lucide-react';
import type { McpServerChange } from '../../../contracts/generated/api-types.generated.ts';
import { primaryButton, quietButton } from '@/forms';

type HeaderDraft = { id: number; name: string; value: string };

export function CustomMcpForm({
  busy,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  onSubmit: (change: McpServerChange) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [transport, setTransport] = useState<'remote_https' | 'stdio'>('remote_https');
  const [url, setUrl] = useState('');
  const [command, setCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [headers, setHeaders] = useState<HeaderDraft[]>([]);
  const nextId = useRef(1);

  const submit = async () => {
    if (transport === 'remote_https') {
      const cleanHeaders = headers
        .map((row) => ({ name: row.name.trim(), value: row.value.trim() }))
        .filter((row) => row.name && row.value);
      const ok = await onSubmit({
        action: 'add',
        transport: 'remote_https',
        name: name.trim(),
        url: url.trim(),
        ...(cleanHeaders.length ? { headers: cleanHeaders } : {}),
      });
      if (ok) onCancel();
    } else {
      const args = argsText.trim() ? argsText.trim().split(/\s+/) : [];
      const ok = await onSubmit({
        action: 'add',
        transport: 'stdio',
        name: name.trim(),
        command: command.trim(),
        ...(args.length ? { args } : {}),
      });
      if (ok) onCancel();
    }
  };

  return (
    <form
      className="flex flex-col gap-3 p-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void submit();
      }}
    >
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTransport('remote_https')}
          className={transport === 'remote_https' ? primaryButton : quietButton}
        >
          <span className="inline-flex items-center gap-1.5">
            <Globe aria-hidden className="size-3.5" strokeWidth={1.75} />
            <span>Remote HTTPS</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setTransport('stdio')}
          className={transport === 'stdio' ? primaryButton : quietButton}
        >
          <span className="inline-flex items-center gap-1.5">
            <Terminal aria-hidden className="size-3.5" strokeWidth={1.75} />
            <span>Command (stdio)</span>
          </span>
        </button>
      </div>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Name</span>
        <input
          type="text"
          required
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          placeholder="e.g. Stripe MCP or Home Inventory"
          className="h-9 rounded-[8px] border border-border bg-background px-3 text-sm"
        />
      </label>
      {transport === 'remote_https' ? (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Server URL</span>
            <input
              type="url"
              required
              value={url}
              onChange={(event) => setUrl(event.currentTarget.value)}
              placeholder="https://mcp.example.com/mcp"
              className="h-9 rounded-[8px] border border-border bg-background px-3 text-sm"
            />
          </label>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">HTTP headers (encrypted)</span>
              <button
                type="button"
                className={quietButton}
                onClick={() => {
                  const id = nextId.current++;
                  setHeaders((prev) => [...prev, { id, name: '', value: '' }]);
                }}
              >
                Add header
              </button>
            </div>
            {headers.map((header) => (
              <div key={header.id} className="flex items-center gap-2">
                <input
                  type="text"
                  value={header.name}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setHeaders((prev) =>
                      prev.map((row) => (row.id === header.id ? { ...row, name: value } : row)),
                    );
                  }}
                  placeholder="Authorization"
                  aria-label="Header name"
                  className="h-9 flex-1 rounded-[8px] border border-border bg-background px-2.5 text-sm"
                />
                <input
                  type="password"
                  value={header.value}
                  onChange={(event) => {
                    const value = event.currentTarget.value;
                    setHeaders((prev) =>
                      prev.map((row) => (row.id === header.id ? { ...row, value } : row)),
                    );
                  }}
                  placeholder="Bearer …"
                  aria-label="Header value"
                  className="h-9 flex-1 rounded-[8px] border border-border bg-background px-2.5 text-sm"
                />
                <button
                  type="button"
                  aria-label="Remove header"
                  className={quietButton}
                  onClick={() => setHeaders((prev) => prev.filter((row) => row.id !== header.id))}
                >
                  <Trash2 aria-hidden className="size-3.5" strokeWidth={1.75} />
                </button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Command</span>
            <input
              type="text"
              required
              value={command}
              onChange={(event) => setCommand(event.currentTarget.value)}
              placeholder="npx"
              className="h-9 rounded-[8px] border border-border bg-background px-3 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">Arguments</span>
            <input
              type="text"
              value={argsText}
              onChange={(event) => setArgsText(event.currentTarget.value)}
              placeholder="-y @modelcontextprotocol/server-filesystem /path"
              className="h-9 rounded-[8px] border border-border bg-background px-3 text-sm"
            />
          </label>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className={primaryButton} disabled={busy}>
          {transport === 'remote_https' ? 'Test & add' : 'Add command'}
        </button>
        <button type="button" className={quietButton} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
