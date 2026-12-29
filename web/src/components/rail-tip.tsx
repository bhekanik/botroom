import type { ReactElement } from 'react';
import { IconTip } from './icon-tip';

export function RailTip(props: {
  label: string;
  keys?: string;
  disabled?: boolean;
  children: ReactElement;
}) {
  return <IconTip side="right" sideOffset={8} {...props} />;
}
