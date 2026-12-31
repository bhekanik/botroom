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
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { FieldError } from '@/components/ui/field';
import { Label } from '@/components/ui/label';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '@/components/ui/item';
import { Card } from '@/components/ui/card';

export function SectionTitle({ children }: { children: ReactNode }) {
  const { settingsPage: narrow } = useWorkspace();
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
      <Card variant="muted" size="list">
        {children}
      </Card>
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
  const block = onClick ? <span /> : <div />;
  const body = (
    <>
      <ItemContent>
        <ItemTitle render={block}>
          {labelFor ? (
            <Label htmlFor={labelFor} className="block text-base font-normal">
              {label}
            </Label>
          ) : (
            label
          )}
        </ItemTitle>
        {help && <ItemDescription render={block}>{help}</ItemDescription>}
      </ItemContent>
      {children !== undefined && <ItemActions>{children}</ItemActions>}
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
      <Button onClick={onClick} variant="row" className={cn('min-h-11', className)}>
        {body}
      </Button>
    );
  }
  if (below) {
    return (
      <Item className={cn('flex-col items-stretch gap-0', className)}>
        <div className="flex items-center gap-3">{body}</div>
        {below}
      </Item>
    );
  }
  return <Item className={className}>{body}</Item>;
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
    <Button
      onPointerEnter={onIntent}
      onPointerDown={onIntent}
      onFocus={onIntent}
      onClick={onClick}
      variant="row"
      className={cn(
        'min-h-11',
        stackValueOnMobile &&
          value &&
          'max-sm:grid max-sm:grid-cols-[minmax(0,1fr)_auto] max-sm:gap-y-0.5',
      )}
    >
      <ItemContent>
        <ItemTitle>{label}</ItemTitle>
        {help && <ItemDescription>{help}</ItemDescription>}
      </ItemContent>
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
    </Button>
  );
}

export type Option<T extends string = string> = { value: T; label: string };

export function QuietSelect<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
  saving,
  placeholder,
  className,
}: {
  value: T | null;
  options: Option<T>[];
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
  saving?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const choose = (next: unknown) => {
    const option = options.find((o) => o.value === next);
    if (option && option.value !== value) onChange(option.value);
  };
  return (
    <Select
      items={options}
      value={value}
      onValueChange={choose}
      disabled={disabled ?? false}
      readOnly={saving ?? false}
    >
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
  saving,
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
  saving?: boolean;
  required?: boolean;
  size?: 'sm' | 'default';
  className?: string;
}) {
  return (
    <Select
      items={[...options]}
      value={options.some((option) => option.value === value) ? value : null}
      onValueChange={(next) => onChange(next ?? '')}
      disabled={disabled ?? false}
      readOnly={saving ?? false}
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
            value={option.value}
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
  return <FieldError className={cn('px-1', className)}>{message}</FieldError>;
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
    <Collapsible className={cn('px-1', className)}>
      <CollapsibleTrigger
        render={<Button variant="quiet" className="group/disclosure w-fit rounded-sm" />}
      >
        <ChevronRight
          aria-hidden
          className="size-3.5 transition-transform duration-[120ms] group-data-open/disclosure:rotate-90"
          strokeWidth={1.75}
        />
        {summary}
      </CollapsibleTrigger>
      <CollapsibleContent hiddenUntilFound>
        <div className="pt-2">{children}</div>
      </CollapsibleContent>
    </Collapsible>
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
  const { settingsPage: narrow } = useWorkspace();
  return (
    <div
      className={cn(
        'flex items-center gap-1',
        !narrow && 'sticky top-0 z-10 -mx-8 -mb-3 h-14 bg-popover px-8 pr-14',
      )}
    >
      <Button
        onClick={onBack}
        aria-label={`Back to ${backLabel}`}
        variant="ghost"
        size="icon"
        className="-ml-2"
      >
        <ChevronLeft className="size-[18px]" strokeWidth={1.75} />
      </Button>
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
    <Button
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
      variant="ghost"
      size="icon-sm"
      className={className}
    >
      {copied ? (
        <Check className="size-3.5" strokeWidth={2} />
      ) : (
        <Copy className="size-3.5" strokeWidth={1.75} />
      )}
    </Button>
  );
}
