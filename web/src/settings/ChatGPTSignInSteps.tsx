import { useState, type FormEvent, type ReactNode } from 'react';
import { ExternalLink, Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib';
import type { SubscriptionFlow } from './subscription-data';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { buttonVariants } from '@/components/ui/button-variants';

function safeUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function isRemoteHost(): boolean {
  if (typeof window === 'undefined') return false;
  return !['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
}

function CallbackInput({
  value,
  placeholder,
  disabled,
  onChange,
}: {
  value: string;
  placeholder: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <Input
        id="subscription-callback"
        type={visible ? 'text' : 'password'}
        autoComplete="off"
        spellCheck={false}
        maxLength={8192}
        disabled={disabled}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="pr-10"
      />
      <Button
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? 'Hide callback address' : 'Show callback address'}
        variant="ghost"
        size="icon-lg"
        className="absolute right-0.5"
      >
        {visible ? (
          <EyeOff aria-hidden className="size-4" strokeWidth={1.75} />
        ) : (
          <Eye aria-hidden className="size-4" strokeWidth={1.75} />
        )}
      </Button>
    </div>
  );
}

export function ChatGPTSignInSteps({
  flow,
  busy,
  callback,
  onCallback,
  onRespond,
}: {
  flow: SubscriptionFlow;
  busy: boolean;
  callback: string;
  onCallback: (value: string) => void;
  onRespond: (event: FormEvent, flow: SubscriptionFlow) => void;
}) {
  const link = safeUrl(flow.url ?? null);
  const remote = isRemoteHost();
  return (
    <ol aria-label="Sign-in steps" className="flex flex-col gap-4 px-4 py-4">
      <Step n={1} title="Sign in on OpenAI">
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants(), 'w-fit')}
          >
            Continue on OpenAI
            <ExternalLink aria-hidden className="size-3.5" strokeWidth={1.75} />
          </a>
        ) : (
          <span className="text-sm text-muted-foreground">Preparing the sign-in link…</span>
        )}
      </Step>
      {remote ? (
        <Step n={2} title="Copy the address from the next tab">
          <form onSubmit={(event) => onRespond(event, flow)} className="grid gap-2">
            <Label htmlFor="subscription-callback">
              After you sign in, OpenAI opens a localhost page that says “This site can’t be
              reached”. That is expected when Botroom runs on a server. Copy the full address from
              that tab’s address bar and paste it below. Never paste a password or API key.
            </Label>
            <div className="flex gap-2">
              <CallbackInput
                value={callback}
                disabled={!flow.prompt}
                placeholder={flow.prompt?.placeholder || 'http://127.0.0.1:1455/auth/callback?…'}
                onChange={onCallback}
              />
              <Button
                type="submit"
                size="xl"
                className="h-10 text-sm"
                disabled={busy || !callback || !flow.prompt}
              >
                Finish sign-in
              </Button>
            </div>
          </form>
        </Step>
      ) : (
        <>
          <Step n={2} title="Come back here">
            <span className="text-sm text-muted-foreground">
              Botroom finishes on its own once OpenAI says you’re signed in.
            </span>
          </Step>
          {flow.prompt && (
            <Step n={3} title="Only if it doesn’t finish">
              <form onSubmit={(event) => onRespond(event, flow)} className="grid gap-2">
                <Label htmlFor="subscription-callback">
                  When Botroom runs on another computer, paste the final callback URL from the
                  address bar. Never paste a password or API key.
                </Label>
                <div className="flex gap-2">
                  <CallbackInput
                    value={callback}
                    disabled={false}
                    placeholder={flow.prompt.placeholder || 'http://127.0.0.1:1455/auth/callback?…'}
                    onChange={onCallback}
                  />
                  <Button
                    type="submit"
                    variant="outline"
                    size="xl"
                    className="h-10 text-sm"
                    disabled={busy || !callback}
                  >
                    Finish sign-in
                  </Button>
                </div>
              </form>
            </Step>
          )}
        </>
      )}
    </ol>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[24px_1fr] gap-x-3 gap-y-1.5">
      <span
        aria-hidden
        className="flex size-6 items-center justify-center rounded-full bg-accent text-xs font-medium text-muted-foreground tabular"
      >
        {n}
      </span>
      <span className="text-base leading-6">{title}</span>
      <span />
      <div>{children}</div>
    </li>
  );
}
