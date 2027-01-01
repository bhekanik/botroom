import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { LogOut, RefreshCw, RotateCw, Settings } from 'lucide-react';
import { accessRequest, errorMessage, drafts, accessUnavailable } from '@/data';
import { DismissButton } from '@/components';
import { useUpdateReady } from '@/pwa';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useSettingsNavigation } from '@/routes';
import { disablePush } from '@/notifications';
import { SHORTCUTS, keyText } from '@/shortcuts';
import { preloadSettings } from '@/settings';
import { cn } from '@/lib';
import { useWorkspace } from '@/workspace-context';
import { Avatar, AvatarBadge, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';

type Access = { user: { name: string; email: string } | null };

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('') || 'B'
  );
}

function useAccount() {
  const access = useQuery({
    queryKey: ['access'],
    queryFn: () => accessRequest<Access>('/api/access'),
    retry: false,
    staleTime: 60_000,
  });
  return {
    user: access.data?.user ?? null,
    loadFailed: !!access.error && !accessUnavailable(access.error),
    reload: () => void access.refetch(),
  };
}

function useSignOut() {
  const navigate = useNavigate();
  const [problem, setProblem] = useState<string | null>(null);
  const signOut = async () => {
    setProblem(null);
    try {
      await disablePush();
      await accessRequest('/api/auth/sign-out', {});
    } catch (error) {
      setProblem(`Couldn’t sign out. ${errorMessage(error)}`);
      return;
    }
    drafts.clear();
    void navigate({ to: '/sign-in' });
  };
  return {
    problem,
    dismiss: () => setProblem(null),
    signOut: () => void signOut(),
  };
}

export function AccountMenu({
  rail = false,
  compact = false,
  bottom = false,
  children,
}: {
  rail?: boolean;
  compact?: boolean;
  bottom?: boolean;
  children?: ReactNode;
}) {
  const account = useAccount();
  const update = useUpdateReady();
  const client = useQueryClient();
  const { problem, dismiss, signOut } = useSignOut();
  const warmSettings = () => preloadSettings(client);
  const iconOnly = rail || compact || bottom;
  return (
    <>
      {problem && <SignOutProblem problem={problem} retry={signOut} dismiss={dismiss} />}
      <div
        className={cn(
          'flex shrink-0 items-center gap-1',
          compact || bottom
            ? 'h-11'
            : 'h-16 border-t border-sidebar-border pb-[env(safe-area-inset-bottom)] sm:border-t-0',
          iconOnly ? 'justify-center' : 'px-2',
        )}
      >
        <DropdownMenu onOpenChange={(open) => open && warmSettings()}>
          <DropdownMenuTrigger
            render={
              <Button
                aria-label={compact ? `${account.user?.name || 'Account'} menu` : undefined}
                variant="bare"
                className={cn(
                  'flex h-11 min-w-0 items-center gap-2 rounded-[10px] text-left transition-colors duration-[120ms] hover:bg-sidebar-accent aria-expanded:bg-sidebar-accent',
                  iconOnly
                    ? 'w-11 justify-center'
                    : 'flex-1 flex-wrap content-start overflow-clip px-1',
                )}
              >
                <TriggerFace
                  name={account.user?.name || 'Botroom'}
                  rail={iconOnly}
                  bottom={bottom}
                  hasUpdate={!!update}
                />
              </Button>
            }
          />
          <DropdownMenuContent
            side={compact ? 'bottom' : rail ? 'right' : 'top'}
            align={compact ? 'end' : rail ? 'end' : 'start'}
            sideOffset={6}
            className="home-menu w-72 p-1.5"
          >
            <AccountItems {...account} signOut={signOut} />
          </DropdownMenuContent>
        </DropdownMenu>
        {children}
      </div>
    </>
  );
}

function SignOutProblem({
  problem,
  retry,
  dismiss,
}: {
  problem: string;
  retry: () => void;
  dismiss: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex w-full shrink-0 items-center gap-2 border-t border-sidebar-border px-4 py-2 text-sm text-destructive"
    >
      <span className="min-w-0 flex-1">{problem}</span>
      <Button
        onClick={retry}
        variant="ghost"
        size="sm"
        className="text-foreground hover:bg-sidebar-accent"
      >
        Try again
      </Button>
      <DismissButton label="Dismiss this problem" onClick={dismiss} />
    </div>
  );
}

function TriggerFace({
  bottom,
  name,
  rail,
  hasUpdate,
}: {
  name: string;
  rail: boolean;
  bottom: boolean;
  hasUpdate: boolean;
}) {
  return (
    <>
      <Avatar
        aria-hidden
        className={cn(bottom && 'size-[clamp(32px,2.5em,44px)]', !rail && 'my-1.5')}
      >
        <AvatarFallback>{initials(name)}</AvatarFallback>
        {hasUpdate && <AvatarBadge className="-top-0.5 -right-0.5 bottom-auto ring-sidebar" />}
      </Avatar>
      <span className={rail ? 'sr-only' : 'flex-none text-sm leading-11 whitespace-nowrap'}>
        <span className="sr-only">Account and more:</span> {name}
        {hasUpdate && <span className="sr-only"> (update ready)</span>}
      </span>
    </>
  );
}

function AccountItems({
  user,
  loadFailed,
  reload,
  signOut,
}: ReturnType<typeof useAccount> & { signOut: () => void }) {
  const client = useQueryClient();
  const settings = useSettingsNavigation();
  const { narrow, settingsPage } = useWorkspace();
  const update = useUpdateReady();
  return (
    <>
      {user && (
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 py-1.5">
            <span className="block truncate text-sm font-medium text-foreground">{user.name}</span>
            <span className="block truncate text-xs text-muted-foreground">{user.email}</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
      )}
      {loadFailed && (
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 py-1.5 text-sm font-normal text-muted-foreground">
            Couldn’t load your account
          </DropdownMenuLabel>
          <DropdownMenuItem closeOnSelect={false} onSelect={reload}>
            <RotateCw strokeWidth={1.75} />
            Try again
          </DropdownMenuItem>
        </DropdownMenuGroup>
      )}
      <DropdownMenuGroup>
        <DropdownMenuItem
          onPointerEnter={() => preloadSettings(client)}
          onFocus={() => preloadSettings(client)}
          onClick={() => settings.open(settingsPage ? 'menu' : 'general')}
        >
          <Settings strokeWidth={1.75} />
          Settings
          {!narrow && (
            <DropdownMenuShortcut>{keyText(SHORTCUTS.settings.keys[0])}</DropdownMenuShortcut>
          )}
        </DropdownMenuItem>
      </DropdownMenuGroup>
      {update && (
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={update}>
            <RefreshCw strokeWidth={1.75} />
            Update ready · Reload
          </DropdownMenuItem>
        </DropdownMenuGroup>
      )}
      {(user || loadFailed) && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={signOut}>
            <LogOut strokeWidth={1.75} />
            Sign out
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}
