import type { ReactElement } from 'react';
import {
  ArrowUpRight,
  Clock,
  Code,
  Download,
  History,
  Link2,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { NETWORK_OFF_REASON, VISIBILITIES, WHO, type Visibility } from './page-model';

const ITEM = 'min-h-11 md:min-h-8';

export type PageMenuProps = {
  where: 'bar' | 'library';
  trigger: ReactElement;
  canManage: boolean;
  visibility: Visibility;
  networkAllowed: boolean;
  keep: boolean;
  openHref?: string;
  manageHref?: string;
  summary?: string;
  versions?: { n: number; label: string }[];
  version?: number;
  scriptsOff?: boolean;
  downloadHref?: string;
  onCopy: () => void;
  onVersion?: (n: number) => void;
  onViewSource?: () => void;
  onVisibility: (next: Visibility) => void;
  onAskScripts?: () => void;
  onKeep: (keep: boolean) => void;
  onAskDelete: () => void;
  align?: 'start' | 'end';
};

export function PageMenu(p: PageMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={p.trigger} />
      <DropdownMenuContent align={p.align ?? 'end'} sideOffset={4} className="w-64">
        {p.where === 'bar' && p.summary && (
          <>
            <DropdownMenuGroup>
              <DropdownMenuLabel className="px-2 py-1.5 text-xs">{p.summary}</DropdownMenuLabel>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
          </>
        )}
        {p.where === 'library' && p.openHref && (
          <DropdownMenuItem
            className={ITEM}
            render={
              <a href={p.openHref} target="_blank" rel="noopener noreferrer" aria-label="Open" />
            }
          >
            <ArrowUpRight aria-hidden strokeWidth={1.75} />
            Open
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className={ITEM} onClick={p.onCopy}>
          <Link2 aria-hidden strokeWidth={1.75} />
          Copy link
        </DropdownMenuItem>
        {p.where === 'bar' && <BarMenuItems {...p} />}
        {!p.canManage && p.manageHref && (
          <DropdownMenuItem
            className={ITEM}
            render={<a href={p.manageHref} aria-label="Sign in to manage this page" />}
          >
            <Users aria-hidden strokeWidth={1.75} />
            Sign in to manage this page
          </DropdownMenuItem>
        )}
        {p.canManage && <ManageMenu {...p} />}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function VersionMenu({
  versions,
  version,
  onVersion,
}: Pick<PageMenuProps, 'version' | 'onVersion'> & {
  versions: NonNullable<PageMenuProps['versions']>;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className={ITEM}>
        <History aria-hidden strokeWidth={1.75} />
        Versions
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="max-h-72 w-56">
        <DropdownMenuRadioGroup
          value={String(version)}
          onValueChange={(v) => onVersion?.(Number(v))}
        >
          {versions.map((v) => (
            <DropdownMenuRadioItem key={v.n} value={String(v.n)} className={ITEM}>
              Version {v.n}
              <span className="ml-auto pr-2 text-xs text-muted-foreground">{v.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function ManageMenu(p: PageMenuProps) {
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger className={ITEM}>
          <Users aria-hidden strokeWidth={1.75} />
          Who can open
          <span className="ml-auto pr-1 text-xs text-muted-foreground">
            {WHO[p.visibility].short}
          </span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="w-72">
          <DropdownMenuRadioGroup
            value={p.visibility}
            onValueChange={(v) => {
              const next = VISIBILITIES.find((option) => option === v);
              if (next && next !== p.visibility) p.onVisibility(next);
            }}
          >
            {VISIBILITIES.map((v) => {
              const off = v === 'network' && !p.networkAllowed;
              return (
                <DropdownMenuRadioItem
                  key={v}
                  value={v}
                  disabled={off}
                  className="min-h-12 items-start py-2 md:min-h-10"
                >
                  <span className="flex flex-col">
                    <span>{WHO[v].label}</span>
                    <span className="text-xs text-muted-foreground">
                      {off ? NETWORK_OFF_REASON : WHO[v].help}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {p.where === 'bar' && p.scriptsOff && p.onAskScripts && (
        <DropdownMenuItem className={ITEM} onClick={p.onAskScripts}>
          <ShieldAlert aria-hidden strokeWidth={1.75} />
          Turn scripts on…
        </DropdownMenuItem>
      )}
      <DropdownMenuItem className={ITEM} onClick={() => p.onKeep(!p.keep)}>
        <Clock aria-hidden strokeWidth={1.75} />
        {p.keep ? 'Let it expire' : 'Keep this page'}
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem variant="destructive" className={ITEM} onClick={p.onAskDelete}>
        <Trash2 aria-hidden strokeWidth={1.75} />
        Delete page…
      </DropdownMenuItem>
    </>
  );
}

function BarMenuItems(p: PageMenuProps) {
  return (
    <>
      {p.versions && p.versions.length > 1 && (
        <VersionMenu versions={p.versions} version={p.version} onVersion={p.onVersion} />
      )}
      {p.onViewSource && (
        <DropdownMenuItem className={ITEM} onClick={p.onViewSource}>
          <Code aria-hidden strokeWidth={1.75} />
          View source
        </DropdownMenuItem>
      )}
      {p.downloadHref && (
        <DropdownMenuItem
          className={ITEM}
          render={<a href={p.downloadHref} download aria-label="Download" />}
        >
          <Download aria-hidden strokeWidth={1.75} />
          Download
        </DropdownMenuItem>
      )}
    </>
  );
}
