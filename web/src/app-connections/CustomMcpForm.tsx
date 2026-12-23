import { useRef, useState } from 'react';
import { Globe, Terminal, Trash2 } from 'lucide-react';
import type { McpServerChange } from '../../../contracts/generated/api-types.generated.ts';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';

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
        <Button
          onClick={() => setTransport('remote_https')}
          variant={transport === 'remote_https' ? 'default' : 'outline'}
        >
          <span className="inline-flex items-center gap-1.5">
            <Globe aria-hidden className="size-3.5" strokeWidth={1.75} />
            <span>Remote HTTPS</span>
          </span>
        </Button>
        <Button
          onClick={() => setTransport('stdio')}
          variant={transport === 'stdio' ? 'default' : 'outline'}
        >
          <span className="inline-flex items-center gap-1.5">
            <Terminal aria-hidden className="size-3.5" strokeWidth={1.75} />
            <span>Command (stdio)</span>
          </span>
        </Button>
      </div>
      <Label className="flex-col items-stretch gap-1.5">
        <span className="font-medium">Name</span>
        <Input
          type="text"
          required
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
          placeholder="e.g. Stripe MCP or Home Inventory"
        />
      </Label>
      {transport === 'remote_https' ? (
        <>
          <Label className="flex-col items-stretch gap-1.5">
            <span className="font-medium">Server URL</span>
            <Input
              type="url"
              required
              value={url}
              onChange={(event) => setUrl(event.currentTarget.value)}
              placeholder="https://mcp.example.com/mcp"
            />
          </Label>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">HTTP headers (encrypted)</span>
              <Button
                variant="outline"
                onClick={() => {
                  const id = nextId.current++;
                  setHeaders((prev) => [...prev, { id, name: '', value: '' }]);
                }}
              >
                Add header
              </Button>
            </div>
            {headers.map((header) => (
              <div key={header.id} className="flex items-center gap-2">
                <Input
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
                  className="flex-1"
                />
                <Input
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
                  className="flex-1"
                />
                <Button
                  aria-label="Remove header"
                  variant="outline"
                  onClick={() => setHeaders((prev) => prev.filter((row) => row.id !== header.id))}
                >
                  <Trash2 aria-hidden className="size-3.5" strokeWidth={1.75} />
                </Button>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <Label className="flex-col items-stretch gap-1.5">
            <span className="font-medium">Command</span>
            <Input
              type="text"
              required
              value={command}
              onChange={(event) => setCommand(event.currentTarget.value)}
              placeholder="npx"
            />
          </Label>
          <Label className="flex-col items-stretch gap-1.5">
            <span className="font-medium">Arguments</span>
            <Input
              type="text"
              value={argsText}
              onChange={(event) => setArgsText(event.currentTarget.value)}
              placeholder="-y @modelcontextprotocol/server-filesystem /path"
            />
          </Label>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>
          {transport === 'remote_https' ? 'Test & add' : 'Add command'}
        </Button>
        <Button variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
