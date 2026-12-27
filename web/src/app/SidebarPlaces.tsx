import { Link } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Blocks, House, ScrollText, Stethoscope } from 'lucide-react';
import { cn } from '@/lib';
import { useDoctorSeen, doctorBadge, useDoctorPrefetch } from '@/doctor';
import { RailTip } from '@/components';
import { useSettingsNavigation } from '@/routes';
import { preloadSettings } from '@/settings';
import { useWorkspace } from '@/workspace-context';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';

export function HomeEntry({ rail }: { rail: boolean }) {
  const { narrow, home, openHome } = useWorkspace();
  if (rail)
    return (
      <div className="flex justify-center pb-1">
        <RailTip label="Home">
          <Button
            data-chat-row
            onClick={openHome}
            aria-current={home ? 'page' : undefined}
            aria-label="Home"
            variant="sidebar"
            size="icon-xl"
            className={cn(home && 'bg-sidebar-accent text-foreground')}
          >
            <House aria-hidden className="size-4" strokeWidth={1.75} />
          </Button>
        </RailTip>
      </div>
    );
  if (narrow) return null;
  return (
    <div className="px-3 pb-1">
      <Button
        data-chat-row
        onClick={openHome}
        aria-current={home ? 'page' : undefined}
        variant="ghost"
        size="lg"
        className={cn(
          'w-full gap-2.5 px-2.5 text-base font-normal text-foreground hover:bg-sidebar-accent',
          home && 'bg-sidebar-accent',
        )}
      >
        <House aria-hidden className="size-4 shrink-0" strokeWidth={1.75} />
        <span className="flex-1 text-left">Home</span>
      </Button>
    </div>
  );
}

export function ConnectAppsEntry({ rail }: { rail: boolean }) {
  const client = useQueryClient();
  const settings = useSettingsNavigation();
  const warm = () => preloadSettings(client);
  const open = () => settings.open('app-connections');
  if (rail)
    return (
      <div className="flex justify-center pb-1">
        <RailTip label="Connect apps">
          <Button
            data-chat-row
            onPointerDown={warm}
            onPointerEnter={warm}
            onFocus={warm}
            onClick={open}
            aria-label="Connect apps"
            variant="sidebar"
            size="icon-xl"
          >
            <Blocks aria-hidden className="size-4" strokeWidth={1.75} />
          </Button>
        </RailTip>
      </div>
    );
  return (
    <div className="px-3 pb-1">
      <Button
        data-chat-row
        onPointerDown={warm}
        onPointerEnter={warm}
        onFocus={warm}
        onClick={open}
        variant="ghost"
        size="lg"
        className="max-md:h-11 w-full gap-2.5 px-2.5 text-base font-normal text-foreground hover:bg-sidebar-accent"
      >
        <Blocks aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <span className="flex-1 text-left">Connect apps</span>
      </Button>
    </div>
  );
}

const needALook = (count: number) => (count === 1 ? 'needs a look' : 'need a look');

export function DoctorEntry({ rail }: { rail: boolean }) {
  const { state } = useWorkspace();
  const count = doctorBadge(state.doctorSettings, useDoctorSeen());
  const prefetch = useDoctorPrefetch();
  if (!state.doctorSettings) return null;
  const intent = { onPointerEnter: prefetch, onPointerDown: prefetch, onFocus: prefetch };
  return rail ? (
    <RailDoctor count={count} intent={intent} />
  ) : (
    <WideDoctor count={count} intent={intent} />
  );
}

type DoctorLinkProps = {
  count: number;
  intent: Record<'onPointerEnter' | 'onPointerDown' | 'onFocus', () => void>;
};

function RailDoctor({ count, intent }: DoctorLinkProps) {
  return (
    <div className="flex justify-center pb-1">
      <RailTip label="Doctor">
        <Link
          to="/doctor"
          {...intent}
          aria-label={count > 0 ? `Doctor, ${count} ${needALook(count)}` : 'Doctor'}
          activeProps={{ className: 'bg-sidebar-accent text-foreground' }}
          className={cn(buttonVariants({ variant: 'sidebar', size: 'icon-xl' }), 'relative')}
        >
          <Stethoscope aria-hidden className="size-4" strokeWidth={1.75} />
          {count > 0 && (
            <span
              aria-hidden
              className="tabular absolute top-0.5 right-0.5 text-[10px] leading-none"
            >
              {count}
            </span>
          )}
        </Link>
      </RailTip>
    </div>
  );
}

function WideDoctor({ count, intent }: DoctorLinkProps) {
  return (
    <div className="px-3 pb-1">
      <Link
        to="/doctor"
        {...intent}
        activeProps={{ className: 'bg-sidebar-accent' }}
        className={cn(
          buttonVariants({ variant: 'ghost', size: 'lg' }),
          'max-md:h-11 w-full gap-2.5 px-2.5 text-base font-normal text-foreground hover:bg-sidebar-accent',
        )}
      >
        <Stethoscope
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
        <span className="flex-1 text-left">Doctor</span>
        {count > 0 && (
          <span className="tabular text-sm text-muted-foreground">
            {count}
            <span className="sr-only"> {needALook(count)}</span>
          </span>
        )}
      </Link>
    </div>
  );
}

export function LogsEntry({ rail }: { rail: boolean }) {
  if (rail)
    return (
      <div className="flex justify-center pb-1">
        <RailTip label="Activity & logs">
          <Link
            to="/logs"
            aria-label="Activity & logs"
            activeProps={{ className: 'bg-sidebar-accent text-foreground' }}
            className={cn(buttonVariants({ variant: 'sidebar', size: 'icon-xl' }), 'relative')}
          >
            <ScrollText aria-hidden className="size-4" strokeWidth={1.75} />
          </Link>
        </RailTip>
      </div>
    );
  return (
    <div className="px-3 pb-1">
      <Link
        to="/logs"
        activeProps={{ className: 'bg-sidebar-accent' }}
        className={cn(
          buttonVariants({ variant: 'ghost', size: 'lg' }),
          'max-md:h-11 w-full gap-2.5 px-2.5 text-base font-normal text-foreground hover:bg-sidebar-accent',
        )}
      >
        <ScrollText
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
        <span className="flex-1 text-left">Activity & logs</span>
      </Link>
    </div>
  );
}
