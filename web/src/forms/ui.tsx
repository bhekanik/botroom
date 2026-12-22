import { useEffect, useState, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy } from 'lucide-react';
import { cn } from '@/lib';
import { Face } from '@/workspace-context';
import { useWorkspace } from '@/workspace-context';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export function SectionTitle({ children }: { children: ReactNode }) {
  const { narrow } = useWorkspace();
  if (narrow)
    return (
      <h2 data-section-title tabIndex={-1} className="sr-only">
        {children}
      </h2>
    );
  return (
    <h2
      data-section-title
      tabIndex={-1}
      className="sticky top-0 z-10 -mx-8 -mb-3 flex h-14 items-center bg-popover px-8 pr-14 text-xl font-semibold outline-none"
    >
      {children}
    </h2>
  );
}

export function Group({
  title,
  headingLevel = 'h3',
  action,
  children,
  className,
}: {
  title?: string;
  headingLevel?: 'h2' | 'h3';
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const Wrapper = title ? 'section' : 'div';
  const Heading = headingLevel;
  return (
    <Wrapper
      className={cn('flex flex-col gap-2', className)}
      {...(title ? { 'aria-label': title } : {})}
    >
      {(title || action) && (
        <div className="flex min-h-7 items-center justify-between gap-3 px-1">
          {title && (
            <Heading className="text-sm font-medium text-muted-foreground">{title}</Heading>
          )}
          {action && <div className="ml-auto">{action}</div>}
        </div>
      )}
      <div className="flex flex-col divide-y divide-border/70 overflow-hidden rounded-[14px] bg-muted/55 dark:bg-muted/60">
        {children}
      </div>
    </Wrapper>
  );
}

export function SectionHeading({ title, help }: { title: string; help?: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 px-1">
      <h3 className="text-base font-semibold">{title}</h3>
      {help && <p className="text-sm text-muted-foreground">{help}</p>}
    </div>
  );
}

export function Row({
  label,
  help,
  children,
  below,
  onClick,
  className,
  labelFor,
}: {
  label: ReactNode;
  help?: ReactNode;
  children?: ReactNode;
  below?: ReactNode;
  onClick?: () => void;
  className?: string;
  labelFor?: string;
}) {
  const Text = labelFor ? 'label' : onClick ? 'span' : 'div';
  const body = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
        <Text {...(labelFor ? { htmlFor: labelFor } : {})} className="text-base">
          {label}
        </Text>
        {help && <Text className="text-sm text-muted-foreground">{help}</Text>}
      </span>
      {children !== undefined && (
        <span className="flex shrink-0 items-center gap-2">{children}</span>
      )}
      {onClick && children === undefined && (
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
          strokeWidth={1.75}
        />
      )}
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          'flex min-h-11 w-full items-center gap-3 px-3.5 py-2.5 transition-colors duration-[120ms] hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none',
          className,
        )}
      >
        {body}
      </button>
    );
  }
  if (below) {
    return (
      <div className={cn('flex min-h-11 flex-col px-3.5 py-2.5', className)}>
        <div className="flex items-center gap-3">{body}</div>
        {below}
      </div>
    );
  }
  return (
    <div className={cn('flex min-h-11 items-center gap-3 px-3.5 py-2.5', className)}>{body}</div>
  );
}

export function LinkRow({
  label,
  help,
  value,
  onClick,
  onIntent,
  stackValueOnMobile,
}: {
  label: ReactNode;
  help?: ReactNode;
  value?: ReactNode;
  onClick: () => void;
  onIntent?: () => void;
  stackValueOnMobile?: boolean;
}) {
  return (
    <button
      type="button"
      onPointerEnter={onIntent}
      onPointerDown={onIntent}
      onFocus={onIntent}
      onClick={onClick}
      className={cn(
        'flex min-h-11 w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors duration-[120ms] hover:bg-accent/70 focus-visible:-outline-offset-2',
        stackValueOnMobile &&
          value &&
          'max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-y-0.5',
      )}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-base">{label}</span>
        {help && <span className="text-sm text-muted-foreground">{help}</span>}
      </span>
      {value && (
        <span
          className={cn(
            'truncate text-sm text-muted-foreground',
            stackValueOnMobile &&
              'max-sm:row-start-2 max-sm:whitespace-normal max-sm:wrap-anywhere',
          )}
        >
          {value}
        </span>
      )}
      <ChevronRight
        aria-hidden
        className={cn(
          'size-4 shrink-0 text-muted-foreground',
          stackValueOnMobile && value && 'max-sm:col-start-2 max-sm:row-span-2 max-sm:row-start-1',
        )}
        strokeWidth={1.75}
      />
    </button>
  );
}

export type Option<T extends string = string> = { value: T; label: string };

export function QuietSelect<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
  placeholder,
  className,
}: {
  value: T | null;
  options: Option<T>[];
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const choose = (next: unknown) => {
    const option = options.find((o) => o.value === next);
    if (option && option.value !== value) onChange(option.value);
  };
  return (
    <Select items={options} value={value} onValueChange={choose} disabled={disabled ?? false}>
      <SelectTrigger
        aria-label={label}
        className={cn(
          'h-8 max-w-[260px] border-0 bg-transparent px-2 text-sm text-muted-foreground shadow-none hover:bg-accent hover:text-foreground dark:bg-transparent dark:hover:bg-accent aria-expanded:bg-accent',
          className,
        )}
      >
        <SelectValue placeholder={placeholder ?? 'Choose…'} />
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false} className="max-h-72 min-w-48">
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export type FieldOption = { value: string; label: string; disabled?: boolean };

export function SelectField({
  id,
  value,
  options,
  onChange,
  label,
  placeholder,
  disabled,
  required,
  size = 'default',
  className,
}: {
  id?: string;
  value: string;
  options: readonly FieldOption[];
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  size?: 'sm' | 'default';
  className?: string;
}) {
  const items = options.map((option) => ({
    value: option.value === '' ? null : option.value,
    label: option.label,
  }));
  return (
    <Select
      items={items}
      value={value === '' ? null : value}
      onValueChange={(next) => onChange(typeof next === 'string' ? next : '')}
      disabled={disabled ?? false}
      required={required ?? false}
    >
      <SelectTrigger
        id={id}
        aria-label={label}
        className={cn(
          'w-full min-w-0 bg-background/60 dark:bg-background/60',
          size === 'sm'
            ? 'h-7 rounded-[8px] pr-1.5 pl-2 text-xs data-[size=default]:h-7'
            : 'h-9 rounded-[10px] pr-2.5 pl-3 text-sm data-[size=default]:h-9',
          className,
        )}
      >
        <SelectValue placeholder={placeholder ?? 'Choose…'} className="min-w-0 truncate" />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className="max-h-72">
        {options.map((option) => (
          <SelectItem
            key={option.value}
            value={option.value === '' ? null : option.value}
            disabled={option.disabled ?? false}
            className={size === 'sm' ? 'text-xs' : undefined}
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function InlineError({
  message,
  className,
}: {
  message: string | null | undefined;
  className?: string;
}) {
  if (!message) return null;
  return (
    <p role="alert" className={cn('px-1 text-sm text-destructive', className)}>
      {message}
    </p>
  );
}

export function Help({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('px-1 text-sm text-muted-foreground', className)}>{children}</p>;
}

export function Disclosure({
  summary = 'Technical details',
  children,
  className,
}: {
  summary?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <details className={cn('group/disclosure px-1', className)}>
      <summary className="flex w-fit cursor-default list-none items-center gap-1 rounded-[6px] text-sm text-muted-foreground transition-colors duration-[120ms] hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-3.5 transition-transform duration-[120ms] group-open/disclosure:rotate-90"
          strokeWidth={1.75}
        />
        {summary}
      </summary>
      <div className="mt-2">{children}</div>
    </details>
  );
}

export function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <pre
      className={cn(
        'max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-[10px] bg-background/70 p-3 font-mono text-xs text-muted-foreground',
        className,
      )}
    >
      {children}
    </pre>
  );
}

export function SubPageHeader({
  title,
  onBack,
  backLabel,
}: {
  title: string;
  onBack: () => void;
  backLabel: string;
}) {
  const { narrow } = useWorkspace();
  return (
    <div
      className={cn(
        'flex items-center gap-1',
        !narrow && 'sticky top-0 z-10 -mx-8 -mb-3 h-14 bg-popover px-8 pr-14',
      )}
    >
      <button
        type="button"
        onClick={onBack}
        aria-label={`Back to ${backLabel}`}
        className="-ml-2 flex size-8 items-center justify-center rounded-[8px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground"
      >
        <ChevronLeft className="size-[18px]" strokeWidth={1.75} />
      </button>
      <h2 className={narrow ? 'text-lg font-semibold' : 'text-xl font-semibold'}>{title}</h2>
    </div>
  );
}

export type Tone = 'online' | 'offline' | 'off' | 'attention';
export function StatusDot({ tone }: { tone: Tone }) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-block size-2 shrink-0 rounded-full',
        tone === 'online'
          ? 'bg-[oklch(0.72_0.17_150)]'
          : tone === 'attention'
            ? 'bg-[oklch(0.8_0.15_80)]'
            : tone === 'offline'
              ? 'bg-muted-foreground/70'
              : 'bg-muted-foreground/30',
      )}
    />
  );
}

export function FaceStack({ botIds, max = 5 }: { botIds: string[]; max?: number }) {
  const shown = botIds.slice(0, max);
  const extra = botIds.length - shown.length;
  return (
    <span className="flex items-center">
      {shown.map((id, index) => (
        <span
          key={id}
          className={cn(
            'flex size-6 items-center justify-center rounded-full bg-muted ring-2 ring-popover',
            index > 0 && '-ml-1.5',
          )}
        >
          <Face botId={id} size={20} paused decorative />
        </span>
      ))}
      {extra > 0 && (
        <span className="-ml-1.5 flex h-6 min-w-6 items-center justify-center rounded-full bg-accent px-1.5 text-xs text-muted-foreground ring-2 ring-popover tabular">
          +{extra}
        </span>
      )}
    </span>
  );
}

export function CopyButton({
  value,
  label,
  className,
  onFallback,
}: {
  value: string;
  label: string;
  className?: string;
  onFallback?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={copied ? 'Copied' : label}
      title={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          onFallback?.();
        }
      }}
      className={cn(
        'flex size-7 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground',
        className,
      )}
    >
      {copied ? (
        <Check className="size-3.5" strokeWidth={2} />
      ) : (
        <Copy className="size-3.5" strokeWidth={1.75} />
      )}
    </button>
  );
}

export const groupAction =
  'flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-sm font-medium text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:opacity-50 disabled:pointer-events-none';
export const ghostButton =
  'h-8 rounded-[8px] px-2.5 text-sm text-muted-foreground transition-colors duration-[120ms] hover:bg-accent hover:text-foreground disabled:opacity-50 disabled:pointer-events-none';
export const quietButton =
  'inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] border border-input bg-transparent px-3 text-sm font-medium transition-colors duration-[120ms] hover:bg-accent disabled:opacity-50 disabled:pointer-events-none';
export const primaryButton =
  'h-8 rounded-[8px] bg-primary px-3 text-sm font-medium text-primary-foreground transition-opacity duration-[120ms] hover:opacity-90 disabled:opacity-50 disabled:pointer-events-none';
export const destructiveButton =
  'h-8 rounded-[8px] border border-destructive/60 bg-transparent px-3 text-sm font-medium text-destructive transition-colors duration-[120ms] hover:bg-destructive/10 disabled:opacity-50 disabled:pointer-events-none';
export const fieldClass =
  'h-9 w-full rounded-[10px] border border-input bg-background/60 px-3 text-base outline-none transition-[color,border-color,box-shadow] duration-[120ms] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring aria-invalid:border-destructive disabled:opacity-60';
