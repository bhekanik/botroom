import type { ReactElement } from 'react';
import { IconTip } from './icon-tip';

export const railButton =
  'relative flex size-10 shrink-0 items-center justify-center rounded-[10px] text-muted-foreground transition-colors duration-[120ms] hover:bg-sidebar-accent hover:text-foreground';

export function RailTip(props: { label: string; keys?: string; children: ReactElement }) {
  return <IconTip side="right" sideOffset={8} {...props} />;
}
