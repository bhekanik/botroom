import type { ReactNode } from 'react';
import { cn } from '@/lib';

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-[14px] bg-muted/55 dark:bg-muted/60', className)}>{children}</div>
  );
}
