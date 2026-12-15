import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib';
import {
  SOURCE_LABEL,
  VIEW_LABEL,
  VIEW_SOURCES,
  dayLabel,
  dayTotal,
  dayValues,
  formatTick,
  formatValue,
  monthLabel,
  niceMax,
  type Source,
  type Usage,
  type View,
} from '@/data';
import './usage.css';

const AXIS = 48,
  TOP = 10,
  PLOT = 168,
  BAND = 24,
  GAP = 2,
  TOOLTIP = 184;

function useWidth(fallback: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth || fallback);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width) || fallback);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fallback]);
  return [ref, width] as const;
}

function roundedTop(x: number, y: number, w: number, h: number, r: number): string {
  const radius = Math.max(0, Math.min(r, h, w / 2));
  return `M${x},${y + h}V${y + radius}Q${x},${y} ${x + radius},${y}H${x + w - radius}Q${x + w},${y} ${x + w},${y + radius}V${y + h}Z`;
}

export function Legend({ usage, view }: { usage: Usage; view: View }) {
  const totals = VIEW_SOURCES[view]
    .map((source) => ({
      source,
      total: usage.daily.reduce(
        (sum, row) => sum + (dayValues(row, view).find((v) => v.source === source)?.value ?? 0),
        0,
      ),
    }))
    .filter((item) => item.total > 0);
  if (!totals.length) return null;
  return (
    <ul aria-label="Sources" className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {totals.map(({ source, total }) => (
        <li key={source} className="flex items-center gap-1.5 text-sm">
          <span aria-hidden className={cn('size-2.5 shrink-0 rounded-[3px]', `viz-bg-${source}`)} />
          <span className="text-muted-foreground">{SOURCE_LABEL[source]}</span>
          <span className="tabular text-foreground/90">{formatValue(total, view)}</span>
        </li>
      ))}
    </ul>
  );
}

export function SpendChart({ usage, view }: { usage: Usage; view: View }) {
  const [ref, width] = useWidth(560);
  return (
    <div ref={ref} className="relative w-full select-none">
      <Plot key={`${usage.month}:${view}`} usage={usage} view={view} width={width} />
    </div>
  );
}

function Plot({ usage, view, width }: { usage: Usage; view: View; width: number }) {
  const [active, setActive] = useState<number | null>(null);
  const rows = usage.daily;
  const totals = rows.map((row) => dayTotal(row, view));
  const max = niceMax(Math.max(0, ...totals));
  const todayIndex = usage.today
    ? rows.findIndex((row) => row.day === usage.today)
    : rows.length - 1;
  const plotWidth = Math.max(120, width - AXIS);
  const slot = plotWidth / Math.max(1, rows.length);
  const bar = Math.max(4, Math.min(16, Math.floor(slot * 0.62)));
  const y = (value: number) => TOP + PLOT - (value / max) * PLOT;
  const empty = totals.every((total) => total === 0);
  const monthTotal = totals.reduce((sum, value) => sum + value, 0);
  const peak = totals.reduce(
    (best, value, index) => (value > (totals[best] ?? 0) ? index : best),
    0,
  );
  const labelDays = new Set([0, 7, 14, 21, 28].filter((index) => index < rows.length));

  const move = (event: KeyboardEvent) => {
    const last = Math.max(0, todayIndex);
    const from = active ?? last;
    const next =
      event.key === 'ArrowLeft'
        ? from - 1
        : event.key === 'ArrowRight'
          ? from + 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : event.key === 'Escape'
                ? null
                : undefined;
    if (next === undefined) return;
    event.preventDefault();
    setActive(next === null ? null : Math.max(0, Math.min(last, next)));
  };
  const activeRow = active !== null ? rows[active] : undefined;
  const summary = `${VIEW_LABEL[view]} per day, ${monthLabel(usage.month)}. ${empty ? 'Nothing recorded.' : `Total ${formatValue(monthTotal, view)}; highest ${dayLabel(rows[peak]!.day)} at ${formatValue(totals[peak]!, view)}.`}`;
  const centre = active === null ? 0 : AXIS + slot * (active + 0.5);
  const tipLeft = centre + 12 + TOOLTIP <= width ? centre + 12 : Math.max(0, centre - 12 - TOOLTIP);

  return (
    <>
      <div
        role="group"
        tabIndex={empty ? -1 : 0}
        aria-label={`${summary} Use the left and right arrow keys to read each day.`}
        onKeyDown={move}
        onFocus={() => {
          if (active === null && !empty) setActive(Math.max(0, todayIndex));
        }}
        onBlur={() => setActive(null)}
        onPointerLeave={() => setActive(null)}
        className="rounded-[8px] focus-visible:outline-offset-4"
      >
        <svg
          width={width}
          height={TOP + PLOT + BAND}
          aria-hidden
          className="block overflow-visible"
        >
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line
                x1={AXIS}
                x2={width}
                y1={y(max * f)}
                y2={y(max * f)}
                className={f === 0 ? 'viz-axis' : 'viz-grid'}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text
                x={AXIS - 8}
                y={y(max * f)}
                dy="0.32em"
                textAnchor="end"
                className="fill-muted-foreground tabular text-[11px]"
              >
                {formatTick(max * f, view)}
              </text>
            </g>
          ))}
          {rows.map((row, index) => {
            const x = AXIS + slot * index + (slot - bar) / 2;
            const parts = dayValues(row, view).filter((part) => part.value > 0);
            let base = TOP + PLOT;
            const dim = active !== null && active !== index;
            return (
              <g
                key={row.day}
                className={cn('transition-opacity duration-[120ms]', dim && 'opacity-40')}
              >
                {parts.map((part, partIndex) => {
                  const height = Math.max(1.5, (part.value / max) * PLOT);
                  const top = base - height,
                    isTop = partIndex === parts.length - 1;
                  const drawn = isTop ? height : Math.max(0.5, height - GAP);
                  const shape = isTop ? (
                    <path
                      key={part.source}
                      d={roundedTop(x, top, bar, drawn, 4)}
                      className={`viz-fill-${part.source}`}
                    />
                  ) : (
                    <rect
                      key={part.source}
                      x={x}
                      y={top + (height - drawn)}
                      width={bar}
                      height={drawn}
                      className={`viz-fill-${part.source}`}
                    />
                  );
                  base = top;
                  return shape;
                })}
                {labelDays.has(index) && (
                  <text
                    x={AXIS + slot * (index + 0.5)}
                    y={TOP + PLOT + 16}
                    textAnchor="middle"
                    className="fill-muted-foreground tabular text-[11px]"
                  >
                    {Number(row.day.slice(8))}
                  </text>
                )}
                {index === todayIndex && usage.today && !labelDays.has(index) && (
                  <text
                    x={AXIS + slot * (index + 0.5)}
                    y={TOP + PLOT + 16}
                    textAnchor="middle"
                    className="fill-foreground tabular text-[11px]"
                  >
                    {Number(row.day.slice(8))}
                  </text>
                )}
                {index <= todayIndex && !empty && (
                  <rect
                    x={AXIS + slot * index}
                    y={TOP}
                    width={slot}
                    height={PLOT + BAND - 6}
                    fill="transparent"
                    onPointerEnter={() => setActive(index)}
                    onPointerDown={() => setActive(index)}
                    data-day={row.day}
                  />
                )}
              </g>
            );
          })}
        </svg>
        {empty && (
          <p className="pointer-events-none absolute inset-x-0 top-[72px] text-center text-sm text-muted-foreground">
            No {view === 'money' ? 'spend' : view === 'tokens' ? 'tokens' : 'computer time'} in{' '}
            {monthLabel(usage.month)}
          </p>
        )}
      </div>
      {activeRow && <Tooltip row={activeRow} view={view} left={tipLeft} />}
      <p aria-live="polite" className="sr-only">
        {activeRow ? describe(activeRow, view) : ''}
      </p>
    </>
  );
}

function describe(row: Usage['daily'][number], view: View): string {
  const parts = dayValues(row, view)
    .filter((part) => part.value > 0)
    .map((part) => `${SOURCE_LABEL[part.source]} ${formatValue(part.value, view)}`);
  return `${dayLabel(row.day)}: ${formatValue(dayTotal(row, view), view)}${parts.length ? `, ${parts.join(', ')}` : ''}.`;
}

function Tooltip({ row, view, left }: { row: Usage['daily'][number]; view: View; left: number }) {
  const parts = dayValues(row, view);
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute top-0 z-10 flex w-[184px] flex-col gap-1.5 rounded-[10px] border border-border bg-popover px-3 py-2 shadow-[var(--float-shadow)]"
      style={{ left }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm text-muted-foreground">{dayLabel(row.day)}</span>
        <span className="tabular text-sm font-medium">
          {formatValue(dayTotal(row, view), view)}
        </span>
      </div>
      {parts.map(({ source, value }) => (
        <TipRow key={source} source={source} value={formatValue(value, view)} muted={value === 0} />
      ))}
    </div>
  );
}

function TipRow({ source, value, muted }: { source: Source; value: string; muted: boolean }) {
  return (
    <div className={cn('flex items-center gap-2 text-xs', muted && 'opacity-50')}>
      <span aria-hidden className={cn('h-0.5 w-3 shrink-0 rounded-full', `viz-bg-${source}`)} />
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{SOURCE_LABEL[source]}</span>
      <span className="tabular font-medium text-foreground">{value}</span>
    </div>
  );
}
