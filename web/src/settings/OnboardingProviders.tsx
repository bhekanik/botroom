import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, KeyRound, MessageSquare, Server, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib';
import { InlineError, StorageNotice, primaryButton, quietButton, useAction } from '@/forms';
import { ChatGPTSignInSteps } from './ChatGPTSignInSteps';
import { KeyForm } from './OpenRouterKeyForm';
import {
  AddProviderForm,
  CustomProviderRows,
  useCustomReload,
  type Preset,
} from './CustomProvidersSection';
import { customProvidersQuery } from './settings-queries';
import { useChatGPTSignIn } from './use-chatgpt-sign-in';
import { useOpenRouter } from './use-openrouter';

type ActiveSection = 'openrouter' | 'custom' | null;

function ProviderOptionRow({
  icon,
  title,
  badge,
  description,
  action,
  expanded,
  error,
}: {
  icon: ReactNode;
  title: string;
  badge?: ReactNode;
  description: string;
  action: ReactNode;
  expanded?: ReactNode;
  error?: string | null;
}) {
  return (
    <div className="flex flex-col">
      <div className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-3.5">
          <span
            aria-hidden
            className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-secondary text-foreground"
          >
            {icon}
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold text-foreground">{title}</span>
              {badge}
            </div>
            <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:pl-3">{action}</div>
      </div>
      {expanded}
      <InlineError message={error ?? null} className="px-5 pb-4" />
    </div>
  );
}

function ConnectedPill() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-foreground">
      <Check aria-hidden className="size-3 text-emerald-500" strokeWidth={2.25} />
      Connected
    </span>
  );
}

function ChatGPTOption({ onStart }: { onStart: () => void }) {
  const chatgpt = useChatGPTSignIn();
  const connected = Boolean(chatgpt.data?.connected || chatgpt.data?.usingHouseholdSignIn);
  const pending = chatgpt.pending && Boolean(chatgpt.flow);
  const error =
    chatgpt.action.error ?? chatgpt.flow?.error ?? (chatgpt.query.error?.message || null);
  const label =
    chatgpt.action.pending === 'start'
      ? 'Starting…'
      : connected
        ? 'Reconnect'
        : 'Sign in with ChatGPT';

  return (
    <ProviderOptionRow
      icon={<MessageSquare className="size-[18px]" strokeWidth={1.75} />}
      title="ChatGPT"
      badge={
        connected ? (
          <ConnectedPill />
        ) : (
          <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-muted-foreground">
            Fastest start
          </span>
        )
      }
      description="Use the models included with your ChatGPT subscription."
      action={
        pending && chatgpt.flow ? (
          <button
            type="button"
            className={cn(quietButton, 'h-10 w-full px-4 sm:w-auto')}
            disabled={!!chatgpt.action.pending}
            onClick={() => void chatgpt.cancel(chatgpt.flow!.id)}
          >
            Cancel sign-in
          </button>
        ) : (
          <button
            type="button"
            data-primary-cta=""
            className={cn(primaryButton, 'h-10 w-full px-4 sm:w-auto')}
            disabled={
              !!chatgpt.action.pending || chatgpt.flow?.status === 'finishing' || !chatgpt.data
            }
            onClick={() => {
              onStart();
              void chatgpt.start();
            }}
          >
            {label}
          </button>
        )
      }
      expanded={
        pending && chatgpt.flow ? (
          <div className="border-t border-border/70 bg-background/50">
            <ChatGPTSignInSteps
              flow={chatgpt.flow}
              busy={!!chatgpt.action.pending}
              callback={chatgpt.callback}
              onCallback={chatgpt.setCallback}
              onRespond={chatgpt.respond}
            />
          </div>
        ) : undefined
      }
      error={error}
    />
  );
}

function OpenRouterOption({
  open,
  onToggle,
  onClose,
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const openrouter = useOpenRouter();
  const connected = Boolean(openrouter.data?.connected || openrouter.data?.usingHouseholdKey);
  const error = openrouter.action.error ?? (openrouter.query.error?.message || null);
  const buttonLabel = open ? 'Close' : connected ? 'Replace key' : 'Add API key';

  return (
    <ProviderOptionRow
      icon={<KeyRound className="size-[18px]" strokeWidth={1.75} />}
      title="OpenRouter"
      badge={connected ? <ConnectedPill /> : undefined}
      description="Pay per use for Claude, Gemini, Grok, and more with your own API key."
      action={
        <button
          type="button"
          className={cn(quietButton, 'h-10 w-full px-4 sm:w-auto')}
          disabled={!!openrouter.action.pending || !openrouter.data?.storage}
          onClick={onToggle}
        >
          {buttonLabel}
        </button>
      }
      expanded={
        <>
          {open && (
            <div className="border-t border-border/70 bg-background/50 py-1">
              <KeyForm
                replacing={connected}
                action={openrouter.action}
                apply={openrouter.apply}
                onDone={onClose}
              />
            </div>
          )}
          {openrouter.data && !openrouter.data.storage && (
            <StorageNotice available={false} className="px-5 pb-4" />
          )}
        </>
      }
      error={error}
    />
  );
}

function CustomProviderOption({
  open,
  onToggle,
  onClose,
}: {
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}) {
  const query = useQuery(customProvidersQuery);
  const action = useAction();
  const reload = useCustomReload();
  const [preset, setPreset] = useState<Preset>('ollama');
  const providers = query.data?.providers ?? [];
  const error = action.error ?? (query.error?.message || null);

  return (
    <ProviderOptionRow
      icon={<Server className="size-[18px]" strokeWidth={1.75} />}
      title="Ollama or custom provider"
      description="Run local models on a computer you control or any OpenAI-compatible server."
      action={
        <button
          type="button"
          className={cn(quietButton, 'h-10 w-full px-4 sm:w-auto')}
          disabled={!!action.pending}
          onClick={onToggle}
        >
          {open ? 'Close' : 'Connect'}
        </button>
      }
      expanded={
        <>
          {providers.length > 0 && (
            <div className="divide-y divide-border/70 border-t border-border/70">
              {providers.map((provider) => (
                <div key={provider.id}>
                  <CustomProviderRows provider={provider} action={action} reload={reload} />
                  {provider.models.length === 0 && (
                    <p className="px-4 pb-3 text-xs text-amber-600 dark:text-amber-400">
                      Connected, but no models were found yet. Pull a model (for example{' '}
                      <span className="font-mono">ollama pull llama3.2</span>) and click Test
                      connection.
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
          {open && (
            <div className="border-t border-border/70 bg-background/50 pt-3 pb-1">
              <div
                role="tablist"
                aria-label="Provider type"
                className="mx-4 mb-1 inline-flex rounded-[10px] border border-border bg-card p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={preset === 'ollama'}
                  onClick={() => setPreset('ollama')}
                  className={cn(
                    'h-9 rounded-[7px] px-3 text-sm font-medium transition-colors duration-[120ms]',
                    preset === 'ollama'
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  Ollama on a computer
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={preset === 'compatible'}
                  onClick={() => setPreset('compatible')}
                  className={cn(
                    'h-9 rounded-[7px] px-3 text-sm font-medium transition-colors duration-[120ms]',
                    preset === 'compatible'
                      ? 'bg-secondary text-foreground'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  OpenAI-compatible
                </button>
              </div>
              <AddProviderForm
                key={preset}
                preset={preset}
                action={action}
                onDone={async (saved) => {
                  onClose();
                  if (saved) await reload();
                }}
              />
            </div>
          )}
        </>
      }
      error={error}
    />
  );
}

export function OnboardingProviders() {
  const [expanded, setExpanded] = useState<ActiveSection>(null);

  return (
    <div className="flex w-full flex-col gap-3">
      <div className="divide-y divide-border overflow-hidden rounded-[16px] border border-border bg-card shadow-card">
        <ChatGPTOption onStart={() => setExpanded(null)} />
        <OpenRouterOption
          open={expanded === 'openrouter'}
          onToggle={() => setExpanded((prev) => (prev === 'openrouter' ? null : 'openrouter'))}
          onClose={() => setExpanded(null)}
        />
        <CustomProviderOption
          open={expanded === 'custom'}
          onToggle={() => setExpanded((prev) => (prev === 'custom' ? null : 'custom'))}
          onClose={() => setExpanded(null)}
        />
      </div>

      <p className="flex items-center justify-center gap-2 px-2 text-center text-xs text-muted-foreground">
        <ShieldCheck aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
        <span>Keys stay encrypted on your server. Messages go only to providers you connect.</span>
      </p>
    </div>
  );
}
