import { formatMicros, type Usage } from '@/data';
import { BudgetStatus, Meter } from './Budgets';
import { Delta, Tile } from './UsageTile';
import { spendAgainstLimits } from './usage-glance';

export function SpentTile({ usage }: { usage: Usage }) {
  const limits = spendAgainstLimits(usage);
  const isCurrent = usage.month === usage.currentMonth;
  return (
    <Tile label="Spent" value={formatMicros(usage.totals.moneyMicros)}>
      <Delta
        current={usage.totals.moneyMicros}
        previous={usage.previous.moneyMicros}
        usage={usage}
      />
      {isCurrent && limits.cap > 0 && (
        <div className="mt-1.5 flex flex-col gap-1">
          <Meter
            spent={limits.spent}
            cap={limits.cap}
            state={limits.state}
            label={
              limits.overall
                ? 'Spent against your overall monthly limit'
                : 'Spent against your monthly limits'
            }
          />
          <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="tabular">
              {limits.overall ? 'Overall limit' : 'Limits'}: {formatMicros(limits.spent)} of{' '}
              {formatMicros(limits.cap)}
            </span>
            <BudgetStatus state={limits.state} />
          </span>
          {limits.shared > 0 && (
            <span className="text-xs text-muted-foreground">
              Includes {formatMicros(limits.shared)} other accounts used on your keys
            </span>
          )}
        </div>
      )}
    </Tile>
  );
}
