import '../src/lib/zod-config';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Check, LoaderCircle } from 'lucide-react';
import { Button } from '../src/components/ui/button';
import { buttonVariants } from '../src/components/ui/button-variants';
import { Group, Row } from '../src/forms';
import '../src/index.css';

document.documentElement.classList.toggle(
  'dark',
  new URLSearchParams(location.search).get('theme') !== 'light',
);

function App() {
  const [state, setState] = useState<'failed' | 'checking' | 'fixed'>('failed');
  const [offline, setOffline] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const check = async () => {
    setState('checking');
    await new Promise((resolve) => setTimeout(resolve, 900));
    setAttempted(true);
    setState(offline ? 'failed' : 'fixed');
  };
  return (
    <main className="min-h-screen bg-background px-4 py-6 text-foreground sm:px-8">
      <div className="mx-auto max-w-2xl">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>Connector recovery · Design fixture</span>
          <a
            className={buttonVariants({ variant: 'outline' })}
            href={`?theme=${document.documentElement.classList.contains('dark') ? 'light' : 'dark'}`}
          >
            Change theme
          </a>
        </div>
        <div className="rounded-card border border-border bg-popover p-5 sm:p-8">
          <h2 className="text-xl font-semibold">Tools</h2>
          <div className="mt-7">
            <Group title="On your computers">
              <Row label="Google Drive" help="Search files through your signed-in computer." />
            </Group>
          </div>
          <div className="mt-6">
            <Group title="Needs your attention">
              <Row
                className="flex-col items-stretch sm:flex-row sm:items-center"
                label="Google Drive · bk@example.com · MacBook"
                help={
                  state === 'fixed'
                    ? 'Google Drive is connected. Your blocked work will continue.'
                    : attempted && offline
                      ? 'MacBook is offline. Open it and check again. Your work stays blocked.'
                      : 'Your Google sign-in expired. Sign in on MacBook, then check again. Your blocked work will continue after a successful check.'
                }
              >
                <div className="flex flex-wrap items-center justify-end gap-2" aria-live="polite">
                  {state === 'fixed' ? (
                    <span role="status" className="flex items-center gap-1.5 text-sm">
                      <Check aria-hidden className="size-4" />
                      Connected
                    </span>
                  ) : (
                    <>
                      <a
                        className={buttonVariants({ variant: 'outline' })}
                        href="https://gogcli.sh"
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Open the fix
                      </a>
                      <Button
                        variant="secondary"
                        disabled={state === 'checking'}
                        onClick={() => void check()}
                      >
                        {state === 'checking' && (
                          <LoaderCircle
                            aria-hidden
                            className="size-4 animate-spin motion-reduce:animate-none"
                          />
                        )}
                        {state === 'checking' ? 'Checking…' : 'Check again'}
                      </Button>
                    </>
                  )}
                </div>
              </Row>
            </Group>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <Button
            variant="outline"
            onClick={() => {
              setState('failed');
              setAttempted(false);
            }}
          >
            Reset fixture
          </Button>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={offline}
              onChange={(event) => setOffline(event.target.checked)}
            />
            Computer stays offline
          </label>
        </div>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
