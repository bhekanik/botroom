import type { ReactElement } from 'react';
import { Link } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Blocks, House, ScrollText, Stethoscope } from 'lucide-react';
import { cn } from '@/lib';
import { useDoctorSeen, doctorBadge, useDoctorPrefetch } from '@/doctor';
import { IconTip, RailTip } from '@/components';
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

const PLACE_ROW =
  'h-11 w-full gap-2.5 px-2.5 text-base font-normal text-foreground hover:bg-sidebar-accent';
const PLACE_ICON = 'relative pointer-coarse:size-11';

type PlaceProps = { rail?: boolean; row?: boolean };

export function PlaceRows() {
  return (
    <div className="flex flex-col gap-1 px-3 pb-1">
      <ConnectApps row />
      <Doctor row />
      <Logs row />
    </div>
  );
}

export function PlaceButtons({ rail = false }: { rail?: boolean }) {
  return (
    <div className={cn('flex shrink-0 items-center', rail && 'flex-col gap-1 pt-2')}>
      <ConnectApps rail={rail} />
      <Doctor rail={rail} />
      <Logs rail={rail} />
    </div>
  );
}

function PlaceTip({
  label,
  rail,
  children,
}: {
  label: string;
  rail: boolean;
  children: ReactElement;
}) {
  return rail ? (
    <RailTip label={label}>{children}</RailTip>
  ) : (
    <IconTip label={label} side="top">
      {children}
    </IconTip>
  );
}

function ConnectApps({ rail = false, row = false }: PlaceProps) {
  const client = useQueryClient();
  const settings = useSettingsNavigation();
  const warm = () => preloadSettings(client);
  const action = {
    onPointerDown: warm,
    onPointerEnter: warm,
    onFocus: warm,
    onClick: () => settings.open('app-connections'),
  };
  if (row)
    return (
      <Button {...action} data-chat-row variant="ghost" size="lg" className={PLACE_ROW}>
        <Blocks aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
        <span className="flex-1 text-left">Connect apps</span>
      </Button>
    );
  return (
    <PlaceTip label="Connect apps" rail={rail}>
      <Button
        {...action}
        aria-label="Connect apps"
        variant="sidebar"
        size={rail ? 'icon-xl' : 'icon'}
        className={PLACE_ICON}
      >
        <Blocks aria-hidden className="size-4" strokeWidth={1.75} />
      </Button>
    </PlaceTip>
  );
}

const needALook = (count: number) => (count === 1 ? 'needs a look' : 'need a look');

function Doctor({ rail = false, row = false }: PlaceProps) {
  const { state } = useWorkspace();
  const count = doctorBadge(state.doctorSettings, useDoctorSeen());
  const prefetch = useDoctorPrefetch();
  if (!state.doctorSettings) return null;
  const intent = { onPointerEnter: prefetch, onPointerDown: prefetch, onFocus: prefetch };
  if (row)
    return (
      <Link
        to="/doctor"
        {...intent}
        activeProps={{ className: 'bg-sidebar-accent' }}
        className={cn(buttonVariants({ variant: 'ghost', size: 'lg' }), PLACE_ROW)}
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
    );
  return (
    <PlaceTip label="Doctor" rail={rail}>
      <Link
        to="/doctor"
        {...intent}
        aria-label={count > 0 ? `Doctor, ${count} ${needALook(count)}` : 'Doctor'}
        activeProps={{ className: 'bg-sidebar-accent text-foreground' }}
        className={cn(
          buttonVariants({ variant: 'sidebar', size: rail ? 'icon-xl' : 'icon' }),
          PLACE_ICON,
        )}
      >
        <Stethoscope aria-hidden className="size-4" strokeWidth={1.75} />
        {count > 0 && (
          <span aria-hidden className="tabular absolute top-0.5 right-0.5 text-[10px] leading-none">
            {count}
          </span>
        )}
      </Link>
    </PlaceTip>
  );
}

function Logs({ rail = false, row = false }: PlaceProps) {
  if (row)
    return (
      <Link
        to="/logs"
        activeProps={{ className: 'bg-sidebar-accent' }}
        className={cn(buttonVariants({ variant: 'ghost', size: 'lg' }), PLACE_ROW)}
      >
        <ScrollText
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
        <span className="flex-1 text-left">Activity & logs</span>
      </Link>
    );
  return (
    <PlaceTip label="Activity & logs" rail={rail}>
      <Link
        to="/logs"
        aria-label="Activity & logs"
        activeProps={{ className: 'bg-sidebar-accent text-foreground' }}
        className={cn(
          buttonVariants({ variant: 'sidebar', size: rail ? 'icon-xl' : 'icon' }),
          PLACE_ICON,
        )}
      >
        <ScrollText aria-hidden className="size-4" strokeWidth={1.75} />
      </Link>
    </PlaceTip>
  );
}
